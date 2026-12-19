import { Router } from 'express';
import { requireAuth, type AuthedRequest } from '../auth';
import { getIceServers } from '../config';
import type { ChatStore } from '../store';

export function createCallsRouter(store: ChatStore): Router {
  const router = Router();

  router.get('/rtc/config', requireAuth, (_req, res) => {
    res.json({
      iceServers: getIceServers(),
      iceCandidatePoolSize: 4,
    });
  });

  router.get('/calls/history', requireAuth, (req: AuthedRequest, res) => {
    const userId = req.auth!.userId;
    res.json({ calls: store.listCallsForUser(userId) });
  });

  router.get('/calls/active', requireAuth, (req: AuthedRequest, res) => {
    const userId = req.auth!.userId;
    res.json({ calls: store.listActiveCallsForUser(userId) });
  });

  return router;
}
