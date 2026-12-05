import { Router } from 'express';
import type { TelemetryEventName } from '../../shared/types';
import {
  mutateDb,
  recordTelemetryConsent,
  recordTelemetryEvent,
  TELEMETRY_EVENT_ALLOWLIST,
} from '../db';
import { type AuthedRequest, optionalAuth } from '../middleware/auth';
import { createRateLimiter } from '../middleware/rateLimit';

export const telemetryRouter = Router();

const telemetryRateLimiter = createRateLimiter({
  windowMs: 60 * 1000,
  maxRequests: 120,
  message: 'Telemetry rate limit exceeded.',
});

function sanitizeMetadata(
  raw: unknown
): Record<string, string | number | boolean> | undefined {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined;
  const entries = Object.entries(raw as Record<string, unknown>).slice(0, 10);
  const out: Record<string, string | number | boolean> = {};
  for (const [k, v] of entries) {
    const cleanKey = String(k || '').trim().slice(0, 48);
    if (!cleanKey) continue;
    if (typeof v === 'string') {
      out[cleanKey] = v.trim().slice(0, 260);
    } else if (typeof v === 'number' && Number.isFinite(v)) {
      out[cleanKey] = v;
    } else if (typeof v === 'boolean') {
      out[cleanKey] = v;
    }
  }
  return Object.keys(out).length > 0 ? out : undefined;
}

telemetryRouter.post(
  '/',
  telemetryRateLimiter,
  optionalAuth,
  async (req: AuthedRequest, res) => {
    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as {
      type?: unknown;
      consent?: unknown;
      eventName?: unknown;
      page?: unknown;
      sessionId?: unknown;
      metadata?: unknown;
      timestamp?: unknown;
    };

    if (body.type === 'consent') {
      if (body.consent !== 'all' && body.consent !== 'essential') {
        res.status(400).json({ ok: false, error: 'Invalid consent choice.' });
        return;
      }
      const consentChoice = body.consent;
      const counts = await mutateDb((db) => recordTelemetryConsent(db, consentChoice));
      res.status(201).json({ ok: true, recorded: 'consent', consentStats: counts });
      return;
    }

    const rawEventName = typeof body.eventName === 'string' ? body.eventName.trim() : '';
    if (!TELEMETRY_EVENT_ALLOWLIST.has(rawEventName as TelemetryEventName)) {
      res.status(400).json({ ok: false, error: 'Unsupported telemetry eventName.' });
      return;
    }

    const sessionId = typeof body.sessionId === 'string' ? body.sessionId.trim() : '';
    if (!sessionId) {
      res.status(400).json({ ok: false, error: 'sessionId is required.' });
      return;
    }

    const page = typeof body.page === 'string' && body.page.trim() ? body.page.trim() : '/';
    const timestamp =
      typeof body.timestamp === 'string' && Number.isFinite(Date.parse(body.timestamp))
        ? body.timestamp
        : undefined;
    const metadata = sanitizeMetadata(body.metadata);

    const recorded = await mutateDb((db) =>
      recordTelemetryEvent(db, {
        eventName: rawEventName as TelemetryEventName,
        page,
        sessionId,
        userId: req.user?.id,
        userEmail: req.user?.email,
        metadata,
        timestamp,
      })
    );

    res.status(201).json({ ok: true, id: recorded.id });
  }
);
