import { Router } from 'express';
import { z } from 'zod';
import type { Server as SocketIOServer } from 'socket.io';
import { requireAuth, type AuthedRequest } from '../auth';
import type { ChatStore } from '../store';
import type { MessageType } from '../types';

const createRoomSchema = z.object({
  name: z.string().trim().min(1).max(60),
  description: z.string().trim().max(240).optional().default(''),
  type: z.enum(['group', 'direct']).optional().default('group'),
  memberIds: z.array(z.string().min(1)).optional().default([]),
});

const sendMessageSchema = z.object({
  type: z.enum(['text', 'voice', 'video']).optional().default('text'),
  content: z.string().max(4000).optional().default(''),
  clientMessageId: z.string().max(100).optional(),
  replyToId: z.string().max(100).optional(),
  media: z
    .object({
      id: z.string().min(1),
      kind: z.enum(['voice', 'video']),
      filename: z.string().min(1).max(200),
      originalName: z.string().min(1).max(240),
      mimeType: z.string().min(1).max(120),
      sizeBytes: z.number().int().positive(),
      durationSec: z.number().min(0).max(36000),
      waveform: z.array(z.number().min(0).max(1)).max(120).optional(),
      width: z.number().int().positive().optional(),
      height: z.number().int().positive().optional(),
      url: z.string().optional().default(''),
    })
    .optional(),
});

const editMessageSchema = z.object({
  content: z.string().trim().min(1).max(4000),
});

const reactionSchema = z.object({
  emoji: z.string().trim().min(1).max(16),
});

export function createRoomsRouter(store: ChatStore, io: SocketIOServer): Router {
  const router = Router();

  router.get('/rooms', requireAuth, (req: AuthedRequest, res) => {
    const userId = req.auth!.userId;
    res.json({ rooms: store.listRoomsForUser(userId) });
  });

  router.post('/rooms', requireAuth, (req: AuthedRequest, res) => {
    const parsed = createRoomSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid room payload.' });
      return;
    }

    const userId = req.auth!.userId;
    const room = store.createRoom({
      name: parsed.data.name,
      description: parsed.data.description,
      type: parsed.data.type,
      createdBy: userId,
      memberIds: parsed.data.memberIds,
    });

    // Notify all room members (and broadcast public group rooms so others can join)
    if (room.type === 'group') {
      io.emit('room:created', { room: store.buildRoomSummary(room, userId) });
    } else {
      for (const memberId of room.memberIds) {
        io.to(`user:${memberId}`).emit('room:created', {
          room: store.buildRoomSummary(room, memberId),
        });
      }
    }

    res.status(201).json({ room: store.buildRoomSummary(room, userId) });
  });

  router.get('/rooms/:roomId', requireAuth, (req: AuthedRequest, res) => {
    const userId = req.auth!.userId;
    const room = store.getRoomById(req.params.roomId);
    if (!room) {
      res.status(404).json({ error: 'Room not found.' });
      return;
    }
    if (room.type === 'direct' && !room.memberIds.includes(userId)) {
      res.status(403).json({ error: 'You are not a member of this direct conversation.' });
      return;
    }
    res.json({ room: store.buildRoomSummary(room, userId) });
  });

  router.post('/rooms/:roomId/join', requireAuth, (req: AuthedRequest, res) => {
    const userId = req.auth!.userId;
    const room = store.getRoomById(req.params.roomId);
    if (!room) {
      res.status(404).json({ error: 'Room not found.' });
      return;
    }
    if (room.type === 'direct' && !room.memberIds.includes(userId)) {
      res.status(403).json({ error: 'Cannot join a private direct conversation.' });
      return;
    }
    const updated = store.addMemberToRoom(room.id, userId)!;
    const summary = store.buildRoomSummary(updated, userId);
    io.to(`room:${updated.id}`).emit('room:member-joined', {
      roomId: updated.id,
      userId,
      memberIds: updated.memberIds,
    });
    res.json({ room: summary });
  });

  router.post('/rooms/:roomId/leave', requireAuth, (req: AuthedRequest, res) => {
    const userId = req.auth!.userId;
    const room = store.getRoomById(req.params.roomId);
    if (!room) {
      res.status(404).json({ error: 'Room not found.' });
      return;
    }
    const updated = store.removeMemberFromRoom(room.id, userId)!;
    io.to(`room:${updated.id}`).emit('room:member-left', {
      roomId: updated.id,
      userId,
      memberIds: updated.memberIds,
    });
    res.json({ ok: true, roomId: updated.id });
  });

  router.get('/rooms/:roomId/messages', requireAuth, (req: AuthedRequest, res) => {
    const userId = req.auth!.userId;
    const room = store.getRoomById(req.params.roomId);
    if (!room) {
      res.status(404).json({ error: 'Room not found.' });
      return;
    }
    if (room.type === 'direct' && !room.memberIds.includes(userId)) {
      res.status(403).json({ error: 'You are not a member of this direct conversation.' });
      return;
    }

    const limit = Number(req.query.limit) || 50;
    const before = typeof req.query.before === 'string' ? req.query.before : undefined;
    const query = typeof req.query.q === 'string' ? req.query.q : undefined;
    const rawType = typeof req.query.type === 'string' ? req.query.type : undefined;
    const allowedTypes: MessageType[] = ['text', 'voice', 'video', 'system'];
    const type = rawType && allowedTypes.includes(rawType as MessageType)
      ? (rawType as MessageType)
      : undefined;

    const result = store.getRoomMessages({
      roomId: room.id,
      viewerUserId: userId,
      limit,
      before,
      query,
      type,
    });
    res.json(result);
  });

  router.post('/rooms/:roomId/messages', requireAuth, (req: AuthedRequest, res) => {
    const userId = req.auth!.userId;
    const room = store.getRoomById(req.params.roomId);
    if (!room) {
      res.status(404).json({ error: 'Room not found.' });
      return;
    }
    if (!room.memberIds.includes(userId)) {
      if (room.type === 'group') {
        store.addMemberToRoom(room.id, userId);
      } else {
        res.status(403).json({ error: 'You are not a member of this conversation.' });
        return;
      }
    }

    const parsed = sendMessageSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid message payload.' });
      return;
    }

    const { type, content, clientMessageId, replyToId, media } = parsed.data;
    if (type === 'text' && !content.trim()) {
      res.status(400).json({ error: 'Text message content cannot be empty.' });
      return;
    }
    if ((type === 'voice' || type === 'video') && !media) {
      res.status(400).json({ error: `${type} messages require a media attachment.` });
      return;
    }

    if (media && !store.canUserAccessMedia(userId, media.kind, media.filename)) {
      res.status(403).json({ error: 'You do not have access to the specified media attachment.' });
      return;
    }

    const { message, duplicate } = store.createMessage({
      roomId: room.id,
      senderId: userId,
      type,
      content: content.trim(),
      clientMessageId,
      replyToId,
      media,
    });

    if (!duplicate) {
      // Deliver individually signed media URLs to each connected room member
      for (const memberId of room.memberIds) {
        io.to(`user:${memberId}`).emit('message:new', {
          message: store.decorateMessageForUser(message, memberId),
        });
      }
    }

    res.status(duplicate ? 200 : 201).json({
      message: store.decorateMessageForUser(message, userId),
      duplicate,
    });
  });

  router.patch('/messages/:messageId', requireAuth, (req: AuthedRequest, res) => {
    const userId = req.auth!.userId;
    const parsed = editMessageSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid content.' });
      return;
    }

    const updated = store.editMessage(req.params.messageId, userId, parsed.data.content);
    if (!updated) {
      res.status(404).json({ error: 'Message not found or you cannot edit it.' });
      return;
    }

    const room = store.getRoomById(updated.roomId);
    if (room) {
      for (const memberId of room.memberIds) {
        io.to(`user:${memberId}`).emit('message:updated', {
          message: store.decorateMessageForUser(updated, memberId),
        });
      }
    }

    res.json({ message: store.decorateMessageForUser(updated, userId) });
  });

  router.delete('/messages/:messageId', requireAuth, (req: AuthedRequest, res) => {
    const userId = req.auth!.userId;
    const deleted = store.deleteMessage(req.params.messageId, userId);
    if (!deleted) {
      res.status(404).json({ error: 'Message not found or you cannot delete it.' });
      return;
    }

    const room = store.getRoomById(deleted.roomId);
    if (room) {
      io.to(`room:${room.id}`).emit('message:deleted', {
        messageId: deleted.id,
        roomId: deleted.roomId,
        deletedAt: deleted.deletedAt,
      });
    }

    res.json({ ok: true, messageId: deleted.id });
  });

  router.post('/messages/:messageId/reactions', requireAuth, (req: AuthedRequest, res) => {
    const userId = req.auth!.userId;
    const parsed = reactionSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Provide a valid emoji reaction.' });
      return;
    }

    const existing = store.getMessageById(req.params.messageId);
    if (!existing) {
      res.status(404).json({ error: 'Message not found.' });
      return;
    }
    const room = store.getRoomById(existing.roomId);
    if (!room || !room.memberIds.includes(userId)) {
      res.status(403).json({ error: 'You are not a member of this room.' });
      return;
    }

    const updated = store.toggleReaction(existing.id, userId, parsed.data.emoji);
    if (!updated) {
      res.status(404).json({ error: 'Message unavailable.' });
      return;
    }

    io.to(`room:${room.id}`).emit('message:reacted', {
      messageId: updated.id,
      roomId: room.id,
      reactions: updated.reactions,
    });

    res.json({ messageId: updated.id, reactions: updated.reactions });
  });

  return router;
}
