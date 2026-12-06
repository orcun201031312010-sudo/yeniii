import 'dotenv/config';
import express from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { createServer as createViteServer } from 'vite';
import {
  authRouter,
  leaderboardRouter,
  settingsRouter,
  supportRouter,
  userRouter,
} from './server/routes/authAndSettings';
import {
  activitiesRouter,
  analyzeBatchRouter,
  campaignsRouter,
  copilotRouter,
  hooksRouter,
  publicRouter,
} from './server/routes/campaignsAndCopilot';
import { analyzeRawRouter } from './server/routes/analyzeRaw';
import {
  adminRouter,
  remixRouter,
  uploadsRouter,
} from './server/routes/remixAndAdmin';
import { ensureDefaultAdminAccount, flushDbWrites, initDb } from './server/db';
import { trackerRouter } from './server/routes/tracker';
import { billingRouter, whopWebhookRouter } from './server/routes/billing';
import { timestampsRouter } from './server/routes/timestamps';
import { folderInspectorRouter } from './server/routes/folderInspector';
import {
  captionVariationsRouter,
  channelsRouter,
  clipperDnaRouter,
} from './server/routes/channels';
import { reverseEngineerRouter } from './server/routes/reverseEngineer';
import { reviewsRouter } from './server/routes/reviews';
import { snapshotsRouter } from './server/routes/snapshots';
import { sliceRouter } from './server/routes/sliceChat';
import { telemetryRouter } from './server/routes/telemetry';
import { creditsRouter } from './server/routes/credits';
import { pulseRouter } from './server/routes/pulse';
import {
  maintenanceGateMiddleware,
  maintenancePublicRouter,
} from './server/routes/maintenance';

async function startServer() {
  await initDb();
  await ensureDefaultAdminAccount();

  const app = express();
  const PORT = 3000;

  app.set('trust proxy', 1);
  app.use(
    express.json({
      limit: '15mb',
      verify: (req, _res, buf) => {
        (req as express.Request & { rawBody?: Buffer }).rawBody = buf;
      },
    })
  );
  app.use(express.urlencoded({ extended: true, limit: '15mb' }));

  // Strict JSON error handling middleware for body-parser (entity.too.large / 413, invalid JSON, etc.)
  app.use((err: unknown, _req: express.Request, res: express.Response, next: express.NextFunction) => {
    if (err && typeof err === 'object' && ('type' in err || 'status' in err || (err as any).statusCode)) {
      const status = Number((err as any).status || (err as any).statusCode) || 400;
      const message = (err as any).message || 'Invalid payload or entity too large.';
      if (!res.headersSent) {
        res.status(status).json({ ok: false, error: message });
        return;
      }
    }
    next(err);
  });

  // API routes
  app.get('/api/health', (_req, res) => {
    res.json({ ok: true, service: 'clipfy-creator-os' });
  });
  app.use('/api', maintenancePublicRouter);
  app.use('/api', maintenanceGateMiddleware);

  app.use('/api/public', publicRouter);
  app.use('/api/auth', authRouter);
  app.use('/api/user', userRouter);
  app.use('/api/settings', settingsRouter);
  app.use('/api', leaderboardRouter);
  app.use('/api/support', supportRouter);
  app.use('/api/billing', billingRouter);
  app.use('/api/webhooks', whopWebhookRouter);
  app.use('/api/timestamps', timestampsRouter);
  app.use('/api/youtube-timestamps', timestampsRouter);
  app.use('/api/inspect-folder', folderInspectorRouter);
  app.use('/api/campaigns', campaignsRouter);
  app.post('/api/analyze', (req, res, next) => {
    req.url = '/analyze';
    campaignsRouter(req, res, next);
  });
  app.use('/api/analyze-batch', analyzeBatchRouter);
  app.use('/api/analyze-raw', analyzeRawRouter);
  app.use('/api/copilot', copilotRouter);
  app.use('/api/activities', activitiesRouter);
  app.use('/api/remix', remixRouter);
  app.use('/api/admin', adminRouter);
  app.use('/api/tracker', trackerRouter);
  app.use('/api/clips', trackerRouter);
  app.post('/api/verify-payout', (req, res, next) => {
    req.url = '/verify-payout';
    trackerRouter(req, res, next);
  });
  app.post('/api/clips/:id/verify-payout', (req, res, next) => {
    req.url = `/${encodeURIComponent(req.params.id)}/verify-payout`;
    trackerRouter(req, res, next);
  });
  app.post('/api/clips/manual-review', (req, res, next) => {
    req.url = '/manual-review';
    trackerRouter(req, res, next);
  });
  app.post('/api/clips/:id/manual-review', (req, res, next) => {
    req.url = `/${encodeURIComponent(req.params.id)}/manual-review`;
    trackerRouter(req, res, next);
  });
  app.post('/api/manual-review', (req, res, next) => {
    req.url = '/manual-review';
    trackerRouter(req, res, next);
  });
  app.post('/api/track-clip', (req, res, next) => {
    req.url = '/';
    trackerRouter(req, res, next);
  });
  app.post('/api/my-clips', (req, res, next) => {
    req.url = '/';
    trackerRouter(req, res, next);
  });
  app.post('/api/clips/log', (req, res, next) => {
    req.url = '/log';
    trackerRouter(req, res, next);
  });
  app.use('/api/channels', channelsRouter);
  app.use('/api/clipper-dna', clipperDnaRouter);
  app.use('/api/hooks', hooksRouter);
  app.use('/api/caption-variations', captionVariationsRouter);
  app.use('/api/reverse-engineer', reverseEngineerRouter);
  app.use('/api/reviews', reviewsRouter);
  app.use('/api/snapshots', snapshotsRouter);
  app.use('/api/uploads', uploadsRouter);
  app.use('/api/slice', sliceRouter);
  app.post('/api/slice-chat', (req, res, next) => {
    req.url = '/chat';
    sliceRouter(req, res, next);
  });
  app.use('/api/telemetry', telemetryRouter);
  app.use('/api/credits', creditsRouter);
  app.use('/api/pulse', pulseRouter);

  // Ensure unknown /api/* paths never fall through to Vite/SPA HTML and always return JSON
  app.all('/api/*', (req, res) => {
    res.status(404).json({ error: `API endpoint not found: ${req.method} ${req.originalUrl}` });
  });
  app.all('/api', (req, res) => {
    res.status(404).json({ error: `API endpoint not found: ${req.method} ${req.originalUrl}` });
  });

  // Ensure body-parser or middleware errors on /api/* always return JSON
  app.use(
    '/api',
    (
      err: unknown,
      _req: express.Request,
      res: express.Response,
      next: express.NextFunction
    ) => {
      if (res.headersSent) {
        next(err);
        return;
      }
      const status =
        typeof (err as { status?: number })?.status === 'number'
          ? (err as { status: number }).status
          : 500;
      const message =
        err instanceof Error ? err.message : 'Internal server error.';
      res.status(status).json({ ok: false, error: message });
    }
  );

  // Global fallback error handler to guarantee /api/* requests never return HTML
  app.use(
    (
      err: unknown,
      req: express.Request,
      res: express.Response,
      next: express.NextFunction
    ) => {
      if (req.path.startsWith('/api')) {
        if (res.headersSent) {
          next(err);
          return;
        }
        const status =
          typeof (err as { status?: number })?.status === 'number'
            ? (err as { status: number }).status
            : 500;
        const message =
          err instanceof Error ? err.message : 'Internal server error.';
        res.status(status).json({ ok: false, error: message });
        return;
      }
      next(err);
    }
  );

  const isProd = process.env.NODE_ENV === 'production';
  const distDir = path.resolve(process.cwd(), 'dist');

  if (!isProd || !fs.existsSync(distDir)) {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  const server = app.listen(PORT, '0.0.0.0', () => {
    console.log(`Clipfy Creator OS listening on http://localhost:${PORT}`);
  });

  const handleShutdown = async (signal: string) => {
    console.log(`Received ${signal}; flushing pending database writes...`);
    await flushDbWrites();
    server.close(() => process.exit(0));
  };

  process.once('SIGINT', () => void handleShutdown('SIGINT'));
  process.once('SIGTERM', () => void handleShutdown('SIGTERM'));
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
