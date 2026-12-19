import http from 'node:http';
import path from 'node:path';
import fs from 'node:fs';
import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import rateLimit from 'express-rate-limit';
import { Server as SocketIOServer } from 'socket.io';
import { ensureDirectories, IS_PRODUCTION, isOriginAllowed, PORT } from './server/config';
import { ChatStore } from './server/store';
import { REST_ENDPOINTS, SOCKET_EVENTS } from './server/docs/spec';
import { createAuthRouter } from './server/routes/auth';
import { createRoomsRouter } from './server/routes/rooms';
import { createMediaRouter } from './server/routes/media';
import { createCallsRouter } from './server/routes/calls';
import { attachSocketHandlers } from './server/socket';

async function startServer(): Promise<void> {
  ensureDirectories();

  const app = express();
  app.set('trust proxy', 1);

  const server = http.createServer(app);
  const store = new ChatStore();
  const startedAt = Date.now();

  const io = new SocketIOServer(server, {
    cors: {
      origin: (origin, callback) => {
        if (isOriginAllowed(origin)) {
          callback(null, true);
          return;
        }
        callback(new Error('Origin not allowed by CORS policy.'));
      },
      credentials: true,
      methods: ['GET', 'POST', 'PATCH', 'DELETE'],
    },
    maxHttpBufferSize: 1e6, // 1 MB max signaling/chat socket payload (binaries upload over HTTP)
    pingInterval: 25000,
    pingTimeout: 20000,
  });

  attachSocketHandlers(io, store);

  // Security headers (relaxed CSP in dev for Vite inline script/HMR compatibility)
  app.use(
    helmet({
      contentSecurityPolicy: IS_PRODUCTION ? undefined : false,
      crossOriginEmbedderPolicy: false,
      crossOriginResourcePolicy: { policy: 'cross-origin' },
      frameguard: false,
    }),
  );

  // Origin-checked CORS (never wildcard '*' for authenticated APIs)
  app.use((req, res, next) => {
    const requestHost = req.headers['x-forwarded-host']?.toString() ?? req.headers.host;
    cors({
      origin: (origin, cb) => {
        if (isOriginAllowed(origin, requestHost)) {
          cb(null, true);
          return;
        }
        cb(new Error('CORS origin denied'));
      },
      credentials: true,
      methods: ['GET', 'POST', 'PATCH', 'DELETE', 'OPTIONS'],
      allowedHeaders: ['Content-Type', 'Authorization', 'Range'],
      exposedHeaders: ['Content-Range', 'Accept-Ranges', 'Content-Length'],
    })(req, res, next);
  });

  app.use(express.json({ limit: '1mb' }));

  const apiLimiter = rateLimit({
    windowMs: 60 * 1000,
    limit: 300,
    standardHeaders: 'draft-7',
    legacyHeaders: false,
    message: { error: 'Too many requests. Please slow down.' },
  });

  const authLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: 60,
    standardHeaders: 'draft-7',
    legacyHeaders: false,
    message: { error: 'Too many authentication attempts. Try again shortly.' },
  });

  app.use('/api', apiLimiter);
  app.use('/api/auth/login', authLimiter);
  app.use('/api/auth/register', authLimiter);

  // Health & Live Documentation Specification
  app.get('/api/health', (_req, res) => {
    res.json({
      status: 'ok',
      service: 'relaychat-backend',
      uptimeSec: Math.floor((Date.now() - startedAt) / 1000),
      connectedSockets: io.engine.clientsCount,
      capabilities: ['chat', 'text-messages', 'voice-messages', 'video-messages', 'audio-calls', 'video-calls'],
      timestamp: new Date().toISOString(),
    });
  });

  app.get('/api/docs', (_req, res) => {
    res.json({
      rest: REST_ENDPOINTS,
      socket: SOCKET_EVENTS,
    });
  });

  // Feature routers
  app.use('/api', createAuthRouter(store, io));
  app.use('/api', createRoomsRouter(store, io));
  app.use('/api', createMediaRouter(store));
  app.use('/api', createCallsRouter(store));

  // Unknown API route handler
  app.use('/api', (_req, res) => {
    res.status(404).json({ error: 'API endpoint not found.' });
  });

  // Global error handler for API errors (e.g. malformed JSON, CORS denial)
  app.use((err: Error, req: express.Request, res: express.Response, next: express.NextFunction) => {
    if (req.path.startsWith('/api')) {
      const status = err.message.includes('CORS') ? 403 : 400;
      res.status(status).json({ error: err.message || 'Bad request.' });
      return;
    }
    next(err);
  });

  // Mount Vite dev server in development or static dist/ in production
  if (!IS_PRODUCTION) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    if (fs.existsSync(distDir)) {
      app.use(express.static(distDir));
      app.get('*', (_req, res) => {
        res.sendFile(path.resolve(distDir, 'index.html'));
      });
    }
  }

  server.listen(PORT, '0.0.0.0', () => {
    console.log(`RelayChat server listening on http://localhost:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start RelayChat server:', err);
  process.exit(1);
});
