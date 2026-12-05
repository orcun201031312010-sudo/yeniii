import { Router, type NextFunction, type Request, type Response } from 'express';
import type {
  MaintenanceConfig,
  MaintenanceMode,
  PublicMaintenanceStatus,
} from '../../shared/types';
import {
  DEFAULT_MAINTENANCE_HEADLINE,
  DEFAULT_MAINTENANCE_MESSAGE,
  appendActivity,
  appendAdminAuditLog,
  getDbSnapshot,
  mutateDb,
  normalizeMaintenanceConfig,
} from '../db';
import { type AuthedRequest, requireAdmin } from '../middleware/auth';
import { createRateLimiter } from '../middleware/rateLimit';
import { verifySessionToken } from '../vault';

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

const maintenanceNotifyRateLimiter = createRateLimiter({
  windowMs: 60 * 1000,
  maxRequests: 12,
  message: 'Too many notification requests. Please wait a minute and try again.',
});

export function buildPublicMaintenanceStatus(
  rawConfig: MaintenanceConfig | undefined
): PublicMaintenanceStatus {
  const config = normalizeMaintenanceConfig(rawConfig);
  return {
    ok: true,
    mode: config.mode,
    headline: config.headline,
    message: config.message,
    etaIso: config.etaIso,
    ...(config.updatedAt ? { updatedAt: config.updatedAt } : {}),
  };
}

export function isMaintenanceExemptPath(rawPath: string): boolean {
  const normalized = (rawPath || '/').split('?')[0].replace(/^\/api(?=\/|$)/, '') || '/';
  if (
    normalized === '/health' ||
    normalized === '/status' ||
    normalized === '/maintenance/notify'
  ) {
    return true;
  }
  return (
    normalized === '/auth' ||
    normalized.startsWith('/auth/') ||
    normalized === '/admin' ||
    normalized.startsWith('/admin/') ||
    normalized === '/webhooks' ||
    normalized.startsWith('/webhooks/')
  );
}

function isAdminBearerRequest(req: Request): boolean {
  const authHeader = req.headers.authorization || '';
  const bearer = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
  if (!bearer) return false;
  const payload = verifySessionToken(bearer);
  if (!payload?.userId) return false;
  const db = getDbSnapshot();
  const user = db.users.find((u) => u.id === payload.userId);
  return Boolean(user && !user.suspended && user.is_admin);
}

export function maintenanceGateMiddleware(
  req: Request,
  res: Response,
  next: NextFunction
): void {
  const db = getDbSnapshot();
  const config = normalizeMaintenanceConfig(db.systemConfig.maintenanceConfig);
  if (config.mode !== 'full') {
    next();
    return;
  }

  if (isMaintenanceExemptPath(req.path)) {
    next();
    return;
  }

  if (isAdminBearerRequest(req)) {
    next();
    return;
  }

  res.status(503).json({
    ok: false,
    maintenance: true,
    mode: config.mode,
    headline: config.headline,
    message: config.message,
    etaIso: config.etaIso,
    error:
      config.message ||
      'Clipfy Studio is undergoing scheduled calibration. Please check back shortly.',
  });
}

export const maintenancePublicRouter = Router();

maintenancePublicRouter.get('/status', (_req, res) => {
  const db = getDbSnapshot();
  res.json(buildPublicMaintenanceStatus(db.systemConfig.maintenanceConfig));
});

maintenancePublicRouter.post(
  '/maintenance/notify',
  maintenanceNotifyRateLimiter,
  async (req, res) => {
    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as {
      email?: unknown;
    };
    const rawEmail = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';

    if (!rawEmail || rawEmail.length > 254 || !EMAIL_PATTERN.test(rawEmail)) {
      res.status(400).json({
        ok: false,
        error: 'Please enter a valid email address.',
      });
      return;
    }

    const result = await mutateDb((db) => {
      const current = normalizeMaintenanceConfig(db.systemConfig.maintenanceConfig);
      const exists = current.notifyEmails.some(
        (entry) => entry.email.toLowerCase() === rawEmail
      );
      if (!exists) {
        const nextEntries = [
          { email: rawEmail, createdAt: new Date().toISOString() },
          ...current.notifyEmails,
        ].slice(0, 2000);
        current.notifyEmails = nextEntries;
        db.systemConfig.maintenanceConfig = current;
      } else if (!db.systemConfig.maintenanceConfig) {
        db.systemConfig.maintenanceConfig = current;
      }

      return {
        alreadyRegistered: exists,
        count: current.notifyEmails.length,
      };
    });

    res.json({
      ok: true,
      email: rawEmail,
      alreadyRegistered: result.alreadyRegistered,
      count: result.count,
      message: result.alreadyRegistered
        ? 'You are already on the reopen notification list.'
        : 'Subscribed. We will notify you as soon as the studio reopens.',
    });
  }
);

export function registerMaintenanceAdminRoutes(adminRouter: Router): void {
  adminRouter.get('/maintenance', requireAdmin, (_req: AuthedRequest, res) => {
    const db = getDbSnapshot();
    const maintenanceConfig = normalizeMaintenanceConfig(
      db.systemConfig.maintenanceConfig
    );
    res.json({ ok: true, maintenanceConfig });
  });

  adminRouter.post('/maintenance', requireAdmin, async (req: AuthedRequest, res) => {
    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as {
      mode?: unknown;
      headline?: unknown;
      message?: unknown;
      etaIso?: unknown;
      clearNotifyEmails?: unknown;
    };

    if (
      body.mode !== undefined &&
      body.mode !== 'off' &&
      body.mode !== 'banner' &&
      body.mode !== 'full'
    ) {
      res.status(400).json({
        ok: false,
        error: 'Invalid maintenance mode. Expected "off", "banner", or "full".',
      });
      return;
    }

    let parsedEtaIso: string | null | undefined = undefined;
    if (body.etaIso !== undefined) {
      if (body.etaIso === null || body.etaIso === '') {
        parsedEtaIso = null;
      } else if (typeof body.etaIso === 'string') {
        const ts = Date.parse(body.etaIso.trim());
        if (!Number.isFinite(ts)) {
          res.status(400).json({
            ok: false,
            error: 'Invalid ETA timestamp.',
          });
          return;
        }
        parsedEtaIso = new Date(ts).toISOString();
      } else {
        res.status(400).json({
          ok: false,
          error: 'Invalid ETA timestamp format.',
        });
        return;
      }
    }

    const maintenanceConfig = await mutateDb((db) => {
      const current = normalizeMaintenanceConfig(db.systemConfig.maintenanceConfig);

      const nextMode: MaintenanceMode =
        body.mode === 'off' || body.mode === 'banner' || body.mode === 'full'
          ? body.mode
          : current.mode;

      const nextHeadline =
        body.headline === undefined
          ? current.headline
          : typeof body.headline === 'string' && body.headline.trim()
          ? body.headline.trim().slice(0, 140)
          : DEFAULT_MAINTENANCE_HEADLINE;

      const nextMessage =
        body.message === undefined
          ? current.message
          : typeof body.message === 'string' && body.message.trim()
          ? body.message.trim().slice(0, 500)
          : DEFAULT_MAINTENANCE_MESSAGE;

      const nextEtaIso = parsedEtaIso !== undefined ? parsedEtaIso : current.etaIso;

      const nextNotifyEmails =
        body.clearNotifyEmails === true ? [] : current.notifyEmails;

      const nowIso = new Date().toISOString();
      const updated: MaintenanceConfig = {
        mode: nextMode,
        headline: nextHeadline,
        message: nextMessage,
        etaIso: nextEtaIso,
        notifyEmails: nextNotifyEmails,
        updatedAt: nowIso,
        updatedBy: req.user!.email,
      };

      db.systemConfig.maintenanceConfig = updated;

      const modeLabel =
        nextMode === 'full'
          ? 'Full Studio Lock'
          : nextMode === 'banner'
          ? 'Soft Maintenance Banner'
          : 'Live (Off)';

      appendActivity(db, {
        userId: req.user!.id,
        type: 'admin_adjustment',
        title: `Studio Maintenance: ${modeLabel}`,
        detail: nextEtaIso
          ? `${nextHeadline} (ETA ${nextEtaIso})`
          : nextHeadline,
        creditsDelta: 0,
      });

      appendAdminAuditLog(db, {
        actorEmail: req.user!.email,
        action: 'maintenance_update',
        detail: `Set maintenance mode to ${modeLabel}${
          body.clearNotifyEmails === true ? ' and cleared waitlist emails' : ''
        }`,
      });

      return updated;
    });

    res.json({ ok: true, maintenanceConfig });
  });
}
