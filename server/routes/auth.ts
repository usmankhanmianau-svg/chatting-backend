import { Router } from 'express';
import { z } from 'zod';
import type { Server as SocketIOServer } from 'socket.io';
import {
  createSessionToken,
  hashPassword,
  requireAuth,
  verifyPassword,
  type AuthedRequest,
} from '../auth';
import type { ChatStore } from '../store';

const registerSchema = z.object({
  username: z
    .string()
    .trim()
    .min(2)
    .max(32)
    .regex(/^[a-zA-Z0-9._-]+$/, 'Username may contain letters, numbers, dots, underscores, and hyphens.'),
  displayName: z.string().trim().min(2).max(60),
  email: z.string().trim().email().max(120),
  password: z.string().min(6).max(128),
});

const loginSchema = z.object({
  identifier: z.string().trim().min(2).max(120),
  password: z.string().min(1).max(128),
});

const updateProfileSchema = z.object({
  displayName: z.string().trim().min(2).max(60).optional(),
  bio: z.string().trim().max(240).optional(),
  status: z.enum(['online', 'away']).optional(),
});

export function createAuthRouter(store: ChatStore, io: SocketIOServer): Router {
  const router = Router();

  router.post('/auth/register', (req, res) => {
    const parsed = registerSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid registration payload.' });
      return;
    }

    const { username, displayName, email, password } = parsed.data;
    if (store.getUserByEmailOrUsername(username) || store.getUserByEmailOrUsername(email)) {
      res.status(409).json({ error: 'An account with that username or email already exists.' });
      return;
    }

    const { hash, salt } = hashPassword(password);
    const stored = store.createUser({
      username,
      displayName,
      email,
      passwordHash: hash,
      passwordSalt: salt,
    });

    const token = createSessionToken(stored.id, stored.username);
    const user = store.toPublicUser(stored);

    io.emit('user:registered', { user });

    res.status(201).json({ token, user });
  });

  router.post('/auth/login', (req, res) => {
    const parsed = loginSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Provide both identifier (username or email) and password.' });
      return;
    }

    const { identifier, password } = parsed.data;
    const stored = store.getUserByEmailOrUsername(identifier);
    if (!stored || !verifyPassword(password, stored.passwordSalt, stored.passwordHash)) {
      res.status(401).json({ error: 'Invalid credentials.' });
      return;
    }

    const token = createSessionToken(stored.id, stored.username);
    res.json({ token, user: store.toPublicUser(stored) });
  });

  router.post('/auth/logout', requireAuth, (_req, res) => {
    // Stateless HMAC Bearer token — client discards token and disconnects socket.
    res.json({ ok: true });
  });

  router.get('/auth/me', requireAuth, (req: AuthedRequest, res) => {
    const stored = req.auth ? store.getUserById(req.auth.userId) : undefined;
    if (!stored) {
      res.status(404).json({ error: 'User not found.' });
      return;
    }
    res.json({ user: store.toPublicUser(stored) });
  });

  router.get('/users', requireAuth, (_req, res) => {
    res.json({ users: store.listPublicUsers() });
  });

  router.patch('/users/me', requireAuth, (req: AuthedRequest, res) => {
    if (!req.auth) {
      res.status(401).json({ error: 'Authentication required.' });
      return;
    }
    const parsed = updateProfileSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid profile update.' });
      return;
    }

    let updated = store.updateUserProfile(req.auth.userId, {
      displayName: parsed.data.displayName,
      bio: parsed.data.bio,
    });
    if (!updated) {
      res.status(404).json({ error: 'User not found.' });
      return;
    }

    if (parsed.data.status) {
      const presence = store.setManualPresence(req.auth.userId, parsed.data.status);
      updated = { ...updated, presence };
      io.emit('presence:update', {
        userId: updated.id,
        presence,
        lastSeenAt: updated.lastSeenAt,
      });
    }

    io.emit('user:updated', { user: updated });
    res.json({ user: updated });
  });

  return router;
}
