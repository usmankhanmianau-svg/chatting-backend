import { Server as SocketIOServer, type Socket } from 'socket.io';
import { z } from 'zod';
import { extractBearerToken, verifySessionToken, type AuthedSocket } from '../auth';
import type { ChatStore } from '../store';

const sendMessageSchema = z.object({
  roomId: z.string().min(1),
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
  messageId: z.string().min(1),
  content: z.string().trim().min(1).max(4000),
});

const reactSchema = z.object({
  messageId: z.string().min(1),
  emoji: z.string().trim().min(1).max(16),
});

const readSchema = z.object({
  roomId: z.string().min(1),
  upToMessageId: z.string().optional(),
});

const callInitiateSchema = z.object({
  roomId: z.string().min(1),
  calleeId: z.string().min(1),
  mode: z.enum(['audio', 'video']),
});

const callIdSchema = z.object({
  callId: z.string().min(1),
  reason: z.string().max(120).optional(),
});

const sdpSchema = z.object({
  callId: z.string().min(1),
  targetUserId: z.string().min(1),
  sdp: z.object({
    type: z.enum(['offer', 'answer', 'pranswer', 'rollback']),
    sdp: z.string().optional(),
  }),
});

const iceSchema = z.object({
  callId: z.string().min(1),
  targetUserId: z.string().min(1),
  candidate: z.object({
    candidate: z.string(),
    sdpMid: z.string().nullable().optional(),
    sdpMLineIndex: z.number().nullable().optional(),
    usernameFragment: z.string().nullable().optional(),
  }),
});

const mediaStateSchema = z.object({
  callId: z.string().min(1),
  audioEnabled: z.boolean(),
  videoEnabled: z.boolean(),
  screenSharing: z.boolean(),
});

const switchModeSchema = z.object({
  callId: z.string().min(1),
  mode: z.enum(['audio', 'video']),
});

type AckCallback = (response: Record<string, unknown>) => void;

function safeAck(cb: unknown, payload: Record<string, unknown>): void {
  if (typeof cb === 'function') {
    (cb as AckCallback)(payload);
  }
}

export function attachSocketHandlers(io: SocketIOServer, store: ChatStore): void {
  // Authenticate every Socket.IO handshake using the signed Bearer token
  io.use((socket: Socket, next) => {
    const authToken =
      typeof socket.handshake.auth?.token === 'string'
        ? socket.handshake.auth.token
        : extractBearerToken(socket.handshake.headers.authorization);

    const session = verifySessionToken(authToken);
    if (!session) {
      next(new Error('Unauthorized: valid session token required.'));
      return;
    }

    const user = store.getUserById(session.userId);
    if (!user) {
      next(new Error('Unauthorized: user account no longer exists.'));
      return;
    }

    (socket as AuthedSocket).data = {
      userId: user.id,
      username: user.username,
    };
    next();
  });

  io.on('connection', (rawSocket: Socket) => {
    const socket = rawSocket as AuthedSocket;
    const { userId } = socket.data;

    // Personal room allows targeted per-user events (DMs, signed media URLs, incoming calls)
    socket.join(`user:${userId}`);

    // Join all rooms this user already belongs to
    for (const room of store.listRoomsForUser(userId)) {
      if (room.memberIds.includes(userId)) {
        socket.join(`room:${room.id}`);
      }
    }

    const presence = store.addSocketConnection(userId, socket.id);
    const currentUser = store.getUserById(userId);

    // Send initial authoritative presence snapshot to the connecting client
    socket.emit('presence:list', { users: store.listPublicUsers() });

    // Notify everyone else
    socket.broadcast.emit('presence:update', {
      userId,
      presence,
      lastSeenAt: currentUser?.lastSeenAt ?? new Date().toISOString(),
    });

    // ---- Rooms ----

    socket.on('room:join', (payload: unknown, ack?: unknown) => {
      const roomId = typeof (payload as { roomId?: unknown })?.roomId === 'string'
        ? (payload as { roomId: string }).roomId
        : '';
      const room = store.getRoomById(roomId);
      if (!room) {
        safeAck(ack, { ok: false, error: 'Room not found.' });
        return;
      }
      if (room.type === 'direct' && !room.memberIds.includes(userId)) {
        safeAck(ack, { ok: false, error: 'Access denied for direct room.' });
        return;
      }
      if (!room.memberIds.includes(userId)) {
        store.addMemberToRoom(room.id, userId);
        io.to(`room:${room.id}`).emit('room:member-joined', {
          roomId: room.id,
          userId,
          memberIds: room.memberIds,
        });
      }
      socket.join(`room:${room.id}`);
      safeAck(ack, { ok: true, room: store.buildRoomSummary(room, userId) });
    });

    socket.on('room:leave', (payload: unknown, ack?: unknown) => {
      const roomId = typeof (payload as { roomId?: unknown })?.roomId === 'string'
        ? (payload as { roomId: string }).roomId
        : '';
      socket.leave(`room:${roomId}`);
      safeAck(ack, { ok: true, roomId });
    });

    // ---- Presence ----

    socket.on('presence:set', (payload: unknown) => {
      const status = (payload as { status?: unknown })?.status;
      if (status !== 'online' && status !== 'away') return;
      const nextPresence = store.setManualPresence(userId, status);
      io.emit('presence:update', {
        userId,
        presence: nextPresence,
        lastSeenAt: new Date().toISOString(),
      });
    });

    // ---- Typing Indicators ----

    socket.on('typing:start', (payload: unknown) => {
      const roomId = typeof (payload as { roomId?: unknown })?.roomId === 'string'
        ? (payload as { roomId: string }).roomId
        : '';
      const room = store.getRoomById(roomId);
      if (!room || !room.memberIds.includes(userId)) return;
      socket.to(`room:${roomId}`).emit('typing:start', { roomId, userId });
    });

    socket.on('typing:stop', (payload: unknown) => {
      const roomId = typeof (payload as { roomId?: unknown })?.roomId === 'string'
        ? (payload as { roomId: string }).roomId
        : '';
      const room = store.getRoomById(roomId);
      if (!room || !room.memberIds.includes(userId)) return;
      socket.to(`room:${roomId}`).emit('typing:stop', { roomId, userId });
    });

    // ---- Messaging (Text, Voice, Video) ----

    socket.on('message:send', (payload: unknown, ack?: unknown) => {
      const parsed = sendMessageSchema.safeParse(payload);
      if (!parsed.success) {
        safeAck(ack, { ok: false, error: parsed.error.issues[0]?.message ?? 'Invalid message payload.' });
        return;
      }

      const { roomId, type, content, clientMessageId, replyToId, media } = parsed.data;
      const room = store.getRoomById(roomId);
      if (!room) {
        safeAck(ack, { ok: false, error: 'Room not found.' });
        return;
      }

      if (!room.memberIds.includes(userId)) {
        if (room.type === 'group') {
          store.addMemberToRoom(room.id, userId);
          socket.join(`room:${room.id}`);
        } else {
          safeAck(ack, { ok: false, error: 'Not a member of this room.' });
          return;
        }
      }

      if (type === 'text' && !content.trim()) {
        safeAck(ack, { ok: false, error: 'Message content cannot be empty.' });
        return;
      }

      if ((type === 'voice' || type === 'video') && !media) {
        safeAck(ack, { ok: false, error: `${type} messages require uploaded media metadata.` });
        return;
      }

      if (media && !store.canUserAccessMedia(userId, media.kind, media.filename)) {
        safeAck(ack, { ok: false, error: 'Media access denied.' });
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
        // Send each room member a message copy containing a scoped signed media URL
        for (const memberId of room.memberIds) {
          io.to(`user:${memberId}`).emit('message:new', {
            message: store.decorateMessageForUser(message, memberId),
          });
        }
      }

      safeAck(ack, {
        ok: true,
        duplicate,
        message: store.decorateMessageForUser(message, userId),
      });
    });

    socket.on('message:edit', (payload: unknown, ack?: unknown) => {
      const parsed = editMessageSchema.safeParse(payload);
      if (!parsed.success) {
        safeAck(ack, { ok: false, error: 'Invalid edit payload.' });
        return;
      }

      const updated = store.editMessage(parsed.data.messageId, userId, parsed.data.content);
      if (!updated) {
        safeAck(ack, { ok: false, error: 'Message not found or edit forbidden.' });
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

      safeAck(ack, { ok: true, message: store.decorateMessageForUser(updated, userId) });
    });

    socket.on('message:delete', (payload: unknown, ack?: unknown) => {
      const messageId = typeof (payload as { messageId?: unknown })?.messageId === 'string'
        ? (payload as { messageId: string }).messageId
        : '';
      const deleted = store.deleteMessage(messageId, userId);
      if (!deleted) {
        safeAck(ack, { ok: false, error: 'Message not found or delete forbidden.' });
        return;
      }

      io.to(`room:${deleted.roomId}`).emit('message:deleted', {
        messageId: deleted.id,
        roomId: deleted.roomId,
        deletedAt: deleted.deletedAt,
      });

      safeAck(ack, { ok: true, messageId: deleted.id });
    });

    socket.on('message:react', (payload: unknown, ack?: unknown) => {
      const parsed = reactSchema.safeParse(payload);
      if (!parsed.success) {
        safeAck(ack, { ok: false, error: 'Invalid reaction payload.' });
        return;
      }

      const existing = store.getMessageById(parsed.data.messageId);
      if (!existing) {
        safeAck(ack, { ok: false, error: 'Message not found.' });
        return;
      }
      const room = store.getRoomById(existing.roomId);
      if (!room || !room.memberIds.includes(userId)) {
        safeAck(ack, { ok: false, error: 'Forbidden.' });
        return;
      }

      const updated = store.toggleReaction(existing.id, userId, parsed.data.emoji);
      if (!updated) {
        safeAck(ack, { ok: false, error: 'Message unavailable.' });
        return;
      }

      io.to(`room:${room.id}`).emit('message:reacted', {
        messageId: updated.id,
        roomId: room.id,
        reactions: updated.reactions,
      });

      safeAck(ack, { ok: true, reactions: updated.reactions });
    });

    socket.on('message:read', (payload: unknown) => {
      const parsed = readSchema.safeParse(payload);
      if (!parsed.success) return;
      const room = store.getRoomById(parsed.data.roomId);
      if (!room || !room.memberIds.includes(userId)) return;

      const updatedIds = store.markRoomRead(room.id, userId, parsed.data.upToMessageId);
      if (updatedIds.length > 0) {
        io.to(`room:${room.id}`).emit('message:read-receipt', {
          roomId: room.id,
          userId,
          messageIds: updatedIds,
        });
      }
    });

    // ---- WebRTC Audio & Video Call Signaling ----

    socket.on('call:initiate', (payload: unknown, ack?: unknown) => {
      const parsed = callInitiateSchema.safeParse(payload);
      if (!parsed.success) {
        safeAck(ack, { ok: false, error: 'Invalid call initiation payload.' });
        return;
      }

      const { roomId, calleeId, mode } = parsed.data;
      if (calleeId === userId) {
        safeAck(ack, { ok: false, error: 'Cannot call yourself.' });
        return;
      }

      const callee = store.getUserById(calleeId);
      const caller = store.getUserById(userId);
      if (!callee || !caller) {
        safeAck(ack, { ok: false, error: 'Caller or callee account not found.' });
        return;
      }

      if (!store.isUserOnline(calleeId)) {
        safeAck(ack, { ok: false, error: `${callee.displayName} is currently offline.` });
        return;
      }

      if (store.getActiveCallIdForUser(calleeId)) {
        const busyCall = store.createCall({ roomId, callerId: userId, calleeIds: [calleeId], mode });
        store.finishCall(busyCall.id, 'busy', 'callee-busy');
        safeAck(ack, { ok: false, busy: true, error: `${callee.displayName} is currently in another call.` });
        return;
      }

      const call = store.createCall({
        roomId,
        callerId: userId,
        calleeIds: [calleeId],
        mode,
      });

      io.to(`user:${calleeId}`).emit('call:incoming', {
        call,
        caller: store.toPublicUser(caller),
      });

      safeAck(ack, { ok: true, call, callee: store.toPublicUser(callee) });
    });

    socket.on('call:accept', (payload: unknown, ack?: unknown) => {
      const parsed = callIdSchema.safeParse(payload);
      if (!parsed.success) {
        safeAck(ack, { ok: false, error: 'Invalid callId.' });
        return;
      }

      const call = store.getCallById(parsed.data.callId);
      if (!call || !store.isCallParticipant(call, userId)) {
        safeAck(ack, { ok: false, error: 'Call not found or access denied.' });
        return;
      }

      if (call.status !== 'ringing') {
        safeAck(ack, { ok: false, error: `Call is no longer ringing (status: ${call.status}).` });
        return;
      }

      const updated = store.markCallAccepted(call.id, userId)!;
      const participants = [updated.callerId, ...updated.calleeIds];

      for (const participantId of participants) {
        io.to(`user:${participantId}`).emit('call:accepted', {
          call: updated,
          acceptedBy: userId,
        });
        io.emit('presence:update', {
          userId: participantId,
          presence: store.getPresence(participantId),
          lastSeenAt: new Date().toISOString(),
        });
      }

      safeAck(ack, { ok: true, call: updated });
    });

    socket.on('call:reject', (payload: unknown, ack?: unknown) => {
      const parsed = callIdSchema.safeParse(payload);
      if (!parsed.success) {
        safeAck(ack, { ok: false, error: 'Invalid callId.' });
        return;
      }

      const call = store.getCallById(parsed.data.callId);
      if (!call || !store.isCallParticipant(call, userId)) {
        safeAck(ack, { ok: false, error: 'Call not found or access denied.' });
        return;
      }

      const finished = store.finishCall(call.id, 'rejected', parsed.data.reason ?? 'declined');
      if (finished) {
        for (const participantId of [finished.callerId, ...finished.calleeIds]) {
          io.to(`user:${participantId}`).emit('call:rejected', {
            call: finished,
            rejectedBy: userId,
            reason: finished.endReason,
          });
        }
      }

      safeAck(ack, { ok: true, call: finished });
    });

    socket.on('call:cancel', (payload: unknown, ack?: unknown) => {
      const parsed = callIdSchema.safeParse(payload);
      if (!parsed.success) {
        safeAck(ack, { ok: false, error: 'Invalid callId.' });
        return;
      }

      const call = store.getCallById(parsed.data.callId);
      if (!call || call.callerId !== userId) {
        safeAck(ack, { ok: false, error: 'Only the caller can cancel a ringing call.' });
        return;
      }

      const finished = store.finishCall(call.id, 'cancelled', parsed.data.reason ?? 'caller-cancelled');
      if (finished) {
        for (const participantId of [finished.callerId, ...finished.calleeIds]) {
          io.to(`user:${participantId}`).emit('call:ended', {
            call: finished,
            endedBy: userId,
            reason: finished.endReason,
          });
        }
      }

      safeAck(ack, { ok: true, call: finished });
    });

    socket.on('call:end', (payload: unknown, ack?: unknown) => {
      const parsed = callIdSchema.safeParse(payload);
      if (!parsed.success) {
        safeAck(ack, { ok: false, error: 'Invalid callId.' });
        return;
      }

      const call = store.getCallById(parsed.data.callId);
      if (!call || !store.isCallParticipant(call, userId)) {
        safeAck(ack, { ok: false, error: 'Call not found or access denied.' });
        return;
      }

      const status = call.status === 'ringing' ? 'missed' : 'ended';
      const finished = store.finishCall(call.id, status, parsed.data.reason ?? 'hangup');
      if (finished) {
        for (const participantId of [finished.callerId, ...finished.calleeIds]) {
          io.to(`user:${participantId}`).emit('call:ended', {
            call: finished,
            endedBy: userId,
            reason: finished.endReason,
          });
          io.emit('presence:update', {
            userId: participantId,
            presence: store.getPresence(participantId),
            lastSeenAt: new Date().toISOString(),
          });
        }
      }

      safeAck(ack, { ok: true, call: finished });
    });

    socket.on('webrtc:offer', (payload: unknown) => {
      const parsed = sdpSchema.safeParse(payload);
      if (!parsed.success) return;
      const call = store.getCallById(parsed.data.callId);
      if (
        !call ||
        !store.isCallParticipant(call, userId) ||
        !store.isCallParticipant(call, parsed.data.targetUserId)
      ) {
        return;
      }
      io.to(`user:${parsed.data.targetUserId}`).emit('webrtc:offer', {
        callId: call.id,
        fromUserId: userId,
        sdp: parsed.data.sdp,
      });
    });

    socket.on('webrtc:answer', (payload: unknown) => {
      const parsed = sdpSchema.safeParse(payload);
      if (!parsed.success) return;
      const call = store.getCallById(parsed.data.callId);
      if (
        !call ||
        !store.isCallParticipant(call, userId) ||
        !store.isCallParticipant(call, parsed.data.targetUserId)
      ) {
        return;
      }
      io.to(`user:${parsed.data.targetUserId}`).emit('webrtc:answer', {
        callId: call.id,
        fromUserId: userId,
        sdp: parsed.data.sdp,
      });
    });

    socket.on('webrtc:ice-candidate', (payload: unknown) => {
      const parsed = iceSchema.safeParse(payload);
      if (!parsed.success) return;
      const call = store.getCallById(parsed.data.callId);
      if (
        !call ||
        !store.isCallParticipant(call, userId) ||
        !store.isCallParticipant(call, parsed.data.targetUserId)
      ) {
        return;
      }
      io.to(`user:${parsed.data.targetUserId}`).emit('webrtc:ice-candidate', {
        callId: call.id,
        fromUserId: userId,
        candidate: parsed.data.candidate,
      });
    });

    socket.on('call:media-state', (payload: unknown) => {
      const parsed = mediaStateSchema.safeParse(payload);
      if (!parsed.success) return;
      const call = store.getCallById(parsed.data.callId);
      if (!call || !store.isCallParticipant(call, userId)) return;

      for (const participantId of [call.callerId, ...call.calleeIds]) {
        if (participantId === userId) continue;
        io.to(`user:${participantId}`).emit('call:media-state', {
          callId: call.id,
          userId,
          audioEnabled: parsed.data.audioEnabled,
          videoEnabled: parsed.data.videoEnabled,
          screenSharing: parsed.data.screenSharing,
        });
      }
    });

    socket.on('call:switch-mode', (payload: unknown) => {
      const parsed = switchModeSchema.safeParse(payload);
      if (!parsed.success) return;
      const call = store.getCallById(parsed.data.callId);
      if (!call || !store.isCallParticipant(call, userId)) return;

      const updated = store.updateCallMode(call.id, parsed.data.mode);
      if (!updated) return;

      for (const participantId of [updated.callerId, ...updated.calleeIds]) {
        io.to(`user:${participantId}`).emit('call:switch-mode', {
          callId: updated.id,
          mode: updated.mode,
          requestedBy: userId,
        });
      }
    });

    // ---- Disconnect Cleanup ----

    socket.on('disconnect', () => {
      const { presence: nextPresence, wentOffline } = store.removeSocketConnection(userId, socket.id);

      if (wentOffline) {
        const activeCallId = store.getActiveCallIdForUser(userId);
        if (activeCallId) {
          const finished = store.finishCall(activeCallId, 'ended', 'peer-disconnected');
          if (finished) {
            for (const participantId of [finished.callerId, ...finished.calleeIds]) {
              io.to(`user:${participantId}`).emit('call:ended', {
                call: finished,
                endedBy: userId,
                reason: 'peer-disconnected',
              });
              io.emit('presence:update', {
                userId: participantId,
                presence: store.getPresence(participantId),
                lastSeenAt: new Date().toISOString(),
              });
            }
          }
        }
      }

      io.emit('presence:update', {
        userId,
        presence: nextPresence,
        lastSeenAt: new Date().toISOString(),
      });
    });
  });
}
