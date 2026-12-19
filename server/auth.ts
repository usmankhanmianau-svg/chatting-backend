import crypto from 'node:crypto';
import type { Request, Response, NextFunction } from 'express';
import type { Socket } from 'socket.io';
import { MEDIA_TOKEN_TTL_MS, SESSION_SECRET, SESSION_TTL_MS } from './config';
import type { AuthenticatedSession } from './types';

export interface AuthedRequest extends Request {
  auth?: AuthenticatedSession;
}

export interface AuthedSocket extends Socket {
  data: {
    userId: string;
    username: string;
  };
}

export function hashPassword(password: string): { salt: string; hash: string } {
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = crypto.scryptSync(password, salt, 64).toString('hex');
  return { salt, hash };
}

export function verifyPassword(password: string, salt: string, expectedHash: string): boolean {
  const derived = crypto.scryptSync(password, salt, 64);
  const expectedBuf = Buffer.from(expectedHash, 'hex');
  if (derived.length !== expectedBuf.length) {
    return false;
  }
  return crypto.timingSafeEqual(derived, expectedBuf);
}

function signPayload(encodedPayload: string): string {
  return crypto
    .createHmac('sha256', SESSION_SECRET)
    .update(encodedPayload)
    .digest('base64url');
}

function safeCompareSignatures(actual: string, expected: string): boolean {
  const actualBuf = Buffer.from(actual);
  const expectedBuf = Buffer.from(expected);
  if (actualBuf.length !== expectedBuf.length) return false;
  return crypto.timingSafeEqual(actualBuf, expectedBuf);
}

export function createSessionToken(userId: string, username: string): string {
  const now = Date.now();
  const payload: AuthenticatedSession = {
    userId,
    username,
    issuedAt: now,
    expiresAt: now + SESSION_TTL_MS,
  };
  const encoded = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const signature = signPayload(encoded);
  return `${encoded}.${signature}`;
}

export function verifySessionToken(token: string | undefined): AuthenticatedSession | null {
  if (!token || typeof token !== 'string') return null;
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [encoded, providedSig] = parts;
  if (!encoded || !providedSig) return null;

  const expectedSig = signPayload(encoded);
  if (!safeCompareSignatures(providedSig, expectedSig)) return null;

  try {
    const payload = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8')) as AuthenticatedSession;
    if (!payload.userId || !payload.username || typeof payload.expiresAt !== 'number') {
      return null;
    }
    if (Date.now() > payload.expiresAt) {
      return null;
    }
    return payload;
  } catch {
    return null;
  }
}

export function createMediaToken(userId: string, kind: 'voice' | 'video', filename: string): string {
  const payload = {
    purpose: 'media',
    userId,
    kind,
    filename,
    exp: Date.now() + MEDIA_TOKEN_TTL_MS,
  };
  const encoded = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const signature = signPayload(encoded);
  return `${encoded}.${signature}`;
}

export function verifyMediaToken(
  token: string | undefined,
  expectedKind: 'voice' | 'video',
  expectedFilename: string,
): string | null {
  if (!token || typeof token !== 'string') return null;
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [encoded, providedSig] = parts;
  if (!encoded || !providedSig) return null;

  const expectedSig = signPayload(encoded);
  if (!safeCompareSignatures(providedSig, expectedSig)) return null;

  try {
    const payload = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8')) as {
      purpose?: string;
      userId?: string;
      kind?: string;
      filename?: string;
      exp?: number;
    };
    if (
      payload.purpose !== 'media' ||
      payload.kind !== expectedKind ||
      payload.filename !== expectedFilename ||
      typeof payload.userId !== 'string' ||
      typeof payload.exp !== 'number' ||
      Date.now() > payload.exp
    ) {
      return null;
    }
    return payload.userId;
  } catch {
    return null;
  }
}

export function extractBearerToken(headerValue: string | undefined): string | undefined {
  if (!headerValue) return undefined;
  const [scheme, value] = headerValue.split(' ');
  if (scheme?.toLowerCase() !== 'bearer' || !value) return undefined;
  return value.trim();
}

export function requireAuth(req: AuthedRequest, res: Response, next: NextFunction): void {
  const token = extractBearerToken(req.headers.authorization);
  const session = verifySessionToken(token);
  if (!session) {
    res.status(401).json({ error: 'Authentication required. Provide a valid Bearer token.' });
    return;
  }
  req.auth = session;
  next();
}
