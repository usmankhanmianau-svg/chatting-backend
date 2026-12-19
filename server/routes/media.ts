import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { Router } from 'express';
import multer from 'multer';
import {
  createMediaToken,
  extractBearerToken,
  requireAuth,
  verifyMediaToken,
  verifySessionToken,
  type AuthedRequest,
} from '../auth';
import {
  ALLOWED_VIDEO_TYPES,
  ALLOWED_VOICE_TYPES,
  MAX_VIDEO_BYTES,
  MAX_VOICE_BYTES,
  PATHS,
  resolveConfinedPath,
} from '../config';
import type { ChatStore } from '../store';
import type { MediaAttachment } from '../types';

function makeStorage(kind: 'voice' | 'video', mimeMap: Record<string, string>) {
  const dir = kind === 'voice' ? PATHS.voiceDir : PATHS.videoDir;
  return multer.diskStorage({
    destination: (_req, _file, cb) => {
      cb(null, dir);
    },
    filename: (_req, file, cb) => {
      const normalizedMime = file.mimetype.split(';')[0].trim().toLowerCase();
      const ext = mimeMap[normalizedMime] ?? '.bin';
      cb(null, `${kind}-${crypto.randomUUID()}${ext}`);
    },
  });
}

function makeFileFilter(mimeMap: Record<string, string>, label: string) {
  return (
    _req: Express.Request,
    file: Express.Multer.File,
    cb: multer.FileFilterCallback,
  ) => {
    const normalizedMime = file.mimetype.split(';')[0].trim().toLowerCase();
    if (mimeMap[normalizedMime]) {
      cb(null, true);
      return;
    }
    cb(new Error(`Unsupported ${label} MIME type: ${normalizedMime}`));
  };
}

const voiceUpload = multer({
  storage: makeStorage('voice', ALLOWED_VOICE_TYPES),
  limits: { fileSize: MAX_VOICE_BYTES },
  fileFilter: makeFileFilter(ALLOWED_VOICE_TYPES, 'audio'),
});

const videoUpload = multer({
  storage: makeStorage('video', ALLOWED_VIDEO_TYPES),
  limits: { fileSize: MAX_VIDEO_BYTES },
  fileFilter: makeFileFilter(ALLOWED_VIDEO_TYPES, 'video'),
});

function parseDuration(raw: unknown): number {
  const value = Number(raw);
  if (!Number.isFinite(value) || value < 0) return 0;
  return Math.min(value, 36000);
}

function parseWaveform(raw: unknown): number[] | undefined {
  if (typeof raw !== 'string' || !raw.trim()) return undefined;
  try {
    const arr = JSON.parse(raw);
    if (!Array.isArray(arr)) return undefined;
    return arr
      .slice(0, 120)
      .map((n) => (Number.isFinite(Number(n)) ? Math.min(1, Math.max(0.05, Number(n))) : 0.1));
  } catch {
    return undefined;
  }
}

function getContentTypeByExt(filename: string, kind: 'voice' | 'video'): string {
  const ext = path.extname(filename).toLowerCase();
  const map: Record<string, string> = {
    '.webm': kind === 'voice' ? 'audio/webm' : 'video/webm',
    '.ogg': 'audio/ogg',
    '.ogv': 'video/ogg',
    '.mp3': 'audio/mpeg',
    '.m4a': 'audio/mp4',
    '.wav': 'audio/wav',
    '.aac': 'audio/aac',
    '.mp4': 'video/mp4',
    '.mov': 'video/quicktime',
  };
  return map[ext] ?? (kind === 'voice' ? 'application/octet-stream' : 'application/octet-stream');
}

export function createMediaRouter(store: ChatStore): Router {
  const router = Router();

  router.post('/uploads/voice', requireAuth, (req: AuthedRequest, res) => {
    voiceUpload.single('file')(req, res, (err: unknown) => {
      if (err) {
        const message = err instanceof Error ? err.message : 'Voice upload failed.';
        res.status(400).json({ error: message });
        return;
      }
      const file = req.file;
      if (!file) {
        res.status(400).json({ error: 'Attach an audio file under the "file" field.' });
        return;
      }

      const userId = req.auth!.userId;
      store.registerUploadedMedia('voice', file.filename, userId);

      const token = createMediaToken(userId, 'voice', file.filename);
      const attachment: MediaAttachment = {
        id: `att-${crypto.randomUUID()}`,
        kind: 'voice',
        filename: file.filename,
        originalName: path.basename(file.originalname || 'voice-message.webm').slice(0, 160),
        mimeType: file.mimetype.split(';')[0].trim().toLowerCase(),
        sizeBytes: file.size,
        durationSec: parseDuration(req.body?.durationSec),
        waveform: parseWaveform(req.body?.waveform),
        url: `/api/media/voice/${encodeURIComponent(file.filename)}?token=${encodeURIComponent(token)}`,
      };

      res.status(201).json({ media: attachment });
    });
  });

  router.post('/uploads/video', requireAuth, (req: AuthedRequest, res) => {
    videoUpload.single('file')(req, res, (err: unknown) => {
      if (err) {
        const message = err instanceof Error ? err.message : 'Video upload failed.';
        res.status(400).json({ error: message });
        return;
      }
      const file = req.file;
      if (!file) {
        res.status(400).json({ error: 'Attach a video file under the "file" field.' });
        return;
      }

      const userId = req.auth!.userId;
      store.registerUploadedMedia('video', file.filename, userId);

      const token = createMediaToken(userId, 'video', file.filename);
      const width = Number(req.body?.width);
      const height = Number(req.body?.height);

      const attachment: MediaAttachment = {
        id: `att-${crypto.randomUUID()}`,
        kind: 'video',
        filename: file.filename,
        originalName: path.basename(file.originalname || 'video-clip.webm').slice(0, 160),
        mimeType: file.mimetype.split(';')[0].trim().toLowerCase(),
        sizeBytes: file.size,
        durationSec: parseDuration(req.body?.durationSec),
        width: Number.isFinite(width) && width > 0 ? Math.round(width) : undefined,
        height: Number.isFinite(height) && height > 0 ? Math.round(height) : undefined,
        url: `/api/media/video/${encodeURIComponent(file.filename)}?token=${encodeURIComponent(token)}`,
      };

      res.status(201).json({ media: attachment });
    });
  });

  // Stream voice notes and video clips with HTTP 206 Partial Content byte-range seeking
  router.get('/media/:kind/:filename', (req, res) => {
    const kind = req.params.kind;
    if (kind !== 'voice' && kind !== 'video') {
      res.status(400).json({ error: 'Invalid media kind.' });
      return;
    }

    const filename = path.basename(req.params.filename);
    const bearerSession = verifySessionToken(extractBearerToken(req.headers.authorization));
    const mediaTokenUserId = verifyMediaToken(
      typeof req.query.token === 'string' ? req.query.token : undefined,
      kind,
      filename,
    );
    const viewerUserId = bearerSession?.userId ?? mediaTokenUserId;

    if (!viewerUserId) {
      res.status(401).json({ error: 'Valid Bearer token or scoped media token required.' });
      return;
    }

    if (!store.canUserAccessMedia(viewerUserId, kind, filename)) {
      res.status(403).json({ error: 'Access denied for this media resource.' });
      return;
    }

    const baseDir = kind === 'voice' ? PATHS.voiceDir : PATHS.videoDir;
    const resolvedPath = resolveConfinedPath(baseDir, filename);
    if (!resolvedPath || !fs.existsSync(resolvedPath)) {
      res.status(404).json({ error: 'Media file not found.' });
      return;
    }

    const stat = fs.statSync(resolvedPath);
    const totalSize = stat.size;
    const contentType = getContentTypeByExt(filename, kind);
    const rangeHeader = req.headers.range;

    res.setHeader('Accept-Ranges', 'bytes');
    res.setHeader('Content-Type', contentType);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cache-Control', 'private, max-age=300');

    if (rangeHeader) {
      const match = /^bytes=(\d*)-(\d*)$/.exec(rangeHeader.trim());
      if (!match) {
        res.status(416).setHeader('Content-Range', `bytes */${totalSize}`).end();
        return;
      }

      const start = match[1] ? Number.parseInt(match[1], 10) : 0;
      const end = match[2] ? Number.parseInt(match[2], 10) : totalSize - 1;

      if (Number.isNaN(start) || Number.isNaN(end) || start > end || end >= totalSize) {
        res.status(416).setHeader('Content-Range', `bytes */${totalSize}`).end();
        return;
      }

      res.status(206);
      res.setHeader('Content-Range', `bytes ${start}-${end}/${totalSize}`);
      res.setHeader('Content-Length', end - start + 1);
      fs.createReadStream(resolvedPath, { start, end }).pipe(res);
      return;
    }

    res.setHeader('Content-Length', totalSize);
    fs.createReadStream(resolvedPath).pipe(res);
  });

  return router;
}
