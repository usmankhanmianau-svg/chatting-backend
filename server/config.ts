import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import dotenv from 'dotenv';

dotenv.config();

const ROOT_DIR = process.cwd();
const DATA_DIR = path.resolve(ROOT_DIR, 'server', 'data');
const UPLOAD_ROOT = path.resolve(ROOT_DIR, 'server', 'uploads');
const VOICE_UPLOAD_DIR = path.resolve(UPLOAD_ROOT, 'voice');
const VIDEO_UPLOAD_DIR = path.resolve(UPLOAD_ROOT, 'video');

export const STORE_FILE_PATH = path.resolve(DATA_DIR, 'store.json');

export const PORT = Number(process.env.PORT) || 3000;
export const IS_PRODUCTION = process.env.NODE_ENV === 'production';

// Ephemeral fallback avoids committing or writing a signing secret to disk.
// In production, supply SESSION_SECRET via environment secrets.
export const SESSION_SECRET =
  process.env.SESSION_SECRET && process.env.SESSION_SECRET.trim().length >= 16
    ? process.env.SESSION_SECRET.trim()
    : crypto.randomBytes(32).toString('hex');

export const SESSION_TTL_MS = 1000 * 60 * 60 * 24 * 7; // 7 days
export const MEDIA_TOKEN_TTL_MS = 1000 * 60 * 15; // 15 minutes

export const MAX_VOICE_BYTES = (Number(process.env.MAX_VOICE_MB) || 15) * 1024 * 1024;
export const MAX_VIDEO_BYTES = (Number(process.env.MAX_VIDEO_MB) || 100) * 1024 * 1024;

export const ALLOWED_VOICE_TYPES: Record<string, string> = {
  'audio/webm': '.webm',
  'audio/ogg': '.ogg',
  'audio/mpeg': '.mp3',
  'audio/mp3': '.mp3',
  'audio/mp4': '.m4a',
  'audio/x-m4a': '.m4a',
  'audio/wav': '.wav',
  'audio/x-wav': '.wav',
  'audio/aac': '.aac',
};

export const ALLOWED_VIDEO_TYPES: Record<string, string> = {
  'video/webm': '.webm',
  'video/mp4': '.mp4',
  'video/quicktime': '.mov',
  'video/ogg': '.ogv',
};

export const PATHS = {
  dataDir: DATA_DIR,
  uploadRoot: UPLOAD_ROOT,
  voiceDir: VOICE_UPLOAD_DIR,
  videoDir: VIDEO_UPLOAD_DIR,
};

export function ensureDirectories(): void {
  for (const dir of [DATA_DIR, UPLOAD_ROOT, VOICE_UPLOAD_DIR, VIDEO_UPLOAD_DIR]) {
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }
  }
}

export function getAllowedOrigins(): string[] {
  const origins = new Set<string>([
    `http://localhost:${PORT}`,
    `http://127.0.0.1:${PORT}`,
  ]);

  if (process.env.APP_URL) {
    try {
      origins.add(new URL(process.env.APP_URL).origin);
    } catch {
      // Ignore malformed APP_URL
    }
  }

  if (process.env.ALLOWED_ORIGINS) {
    for (const raw of process.env.ALLOWED_ORIGINS.split(',')) {
      const trimmed = raw.trim();
      if (!trimmed) continue;
      try {
        origins.add(new URL(trimmed).origin);
      } catch {
        // Ignore malformed entries
      }
    }
  }

  return Array.from(origins);
}

export function isOriginAllowed(origin: string | undefined, requestHost?: string): boolean {
  if (!origin) return true; // Same-origin or non-browser client
  try {
    const parsed = new URL(origin);
    if (requestHost && parsed.host === requestHost) {
      return true;
    }
    return getAllowedOrigins().includes(parsed.origin);
  } catch {
    return false;
  }
}

export interface IceServerConfig {
  urls: string | string[];
  username?: string;
  credential?: string;
}

export function getIceServers(): IceServerConfig[] {
  const stunUrl = process.env.STUN_URL?.trim() || 'stun:stun.l.google.com:19302';
  const servers: IceServerConfig[] = [
    { urls: [stunUrl, 'stun:stun1.l.google.com:19302'] },
  ];

  const turnUrl = process.env.TURN_URL?.trim();
  const turnUsername = process.env.TURN_USERNAME?.trim();
  const turnCredential = process.env.TURN_CREDENTIAL?.trim();

  if (turnUrl && turnUsername && turnCredential) {
    servers.push({
      urls: turnUrl,
      username: turnUsername,
      credential: turnCredential,
    });
  }

  return servers;
}

export function resolveConfinedPath(baseDir: string, unsafeFilename: string): string | null {
  if (!unsafeFilename || unsafeFilename.includes('\0')) return null;
  const normalizedBase = path.resolve(baseDir);
  const candidate = path.resolve(normalizedBase, path.basename(unsafeFilename));
  if (!candidate.startsWith(normalizedBase + path.sep)) {
    return null;
  }
  return candidate;
}
