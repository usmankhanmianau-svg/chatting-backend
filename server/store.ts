import crypto from 'node:crypto';
import fs from 'node:fs';
import { ensureDirectories, STORE_FILE_PATH } from './config';
import { createMediaToken } from './auth';
import type {
  CallMode,
  CallRecord,
  CallStatus,
  MediaAttachment,
  Message,
  MessageType,
  PersistedState,
  PresenceStatus,
  PublicUser,
  Room,
  RoomSummary,
  RoomType,
  StoredUser,
} from './types';

const AVATAR_COLORS = [
  '#2563EB',
  '#0F766E',
  '#B45309',
  '#4338CA',
  '#BE123C',
  '#0369A1',
  '#15803D',
  '#6D28D9',
];

const DEFAULT_GENERAL_ROOM_ID = 'room-general';

export class ChatStore {
  private users = new Map<string, StoredUser>();
  private rooms = new Map<string, Room>();
  private messages = new Map<string, Message>();
  private messagesByRoom = new Map<string, string[]>();
  private clientMessageIndex = new Map<string, string>(); // `${roomId}:${senderId}:${clientMessageId}` -> messageId
  private calls = new Map<string, CallRecord>();
  private uploadedOwners = new Map<string, string>(); // `${kind}:${filename}` -> uploaderId

  // Ephemeral runtime presence tracked from active Socket.IO connections
  private socketsByUser = new Map<string, Set<string>>();
  private manualPresence = new Map<string, Exclude<PresenceStatus, 'offline' | 'in-call'>>();
  private activeCallByUser = new Map<string, string>();

  private persistTimer: NodeJS.Timeout | null = null;

  constructor() {
    ensureDirectories();
    this.loadFromDisk();
    this.ensureDefaultRoom();
  }

  private loadFromDisk(): void {
    if (!fs.existsSync(STORE_FILE_PATH)) return;
    try {
      const raw = fs.readFileSync(STORE_FILE_PATH, 'utf8');
      const parsed = JSON.parse(raw) as Partial<PersistedState>;

      for (const user of parsed.users ?? []) {
        this.users.set(user.id, user);
      }
      for (const room of parsed.rooms ?? []) {
        this.rooms.set(room.id, room);
        this.messagesByRoom.set(room.id, []);
      }
      for (const message of parsed.messages ?? []) {
        this.messages.set(message.id, message);
        const list = this.messagesByRoom.get(message.roomId) ?? [];
        list.push(message.id);
        this.messagesByRoom.set(message.roomId, list);
        if (message.clientMessageId) {
          this.clientMessageIndex.set(
            `${message.roomId}:${message.senderId}:${message.clientMessageId}`,
            message.id,
          );
        }
        if (message.media) {
          this.uploadedOwners.set(
            `${message.media.kind}:${message.media.filename}`,
            message.senderId,
          );
        }
      }
      for (const call of parsed.calls ?? []) {
        // Recover cleanly from server restarts while calls were ringing/active
        if (call.status === 'ringing' || call.status === 'active') {
          call.status = 'ended';
          call.endedAt = new Date().toISOString();
          call.endReason = 'server-restart';
        }
        this.calls.set(call.id, call);
      }
    } catch {
      // Corrupt or unreadable store file: start clean without crashing
    }
  }

  private schedulePersist(): void {
    if (this.persistTimer) return;
    this.persistTimer = setTimeout(() => {
      this.persistTimer = null;
      this.persistNow();
    }, 150);
  }

  private persistNow(): void {
    ensureDirectories();
    const state: PersistedState = {
      users: Array.from(this.users.values()),
      rooms: Array.from(this.rooms.values()),
      messages: Array.from(this.messages.values()),
      calls: Array.from(this.calls.values()),
    };
    const tempPath = `${STORE_FILE_PATH}.tmp`;
    fs.writeFileSync(tempPath, JSON.stringify(state, null, 2), 'utf8');
    fs.renameSync(tempPath, STORE_FILE_PATH);
  }

  private ensureDefaultRoom(): void {
    if (!this.rooms.has(DEFAULT_GENERAL_ROOM_ID)) {
      const now = new Date().toISOString();
      const room: Room = {
        id: DEFAULT_GENERAL_ROOM_ID,
        name: 'general',
        description: 'Default workspace channel for real-time text, voice, and video testing.',
        type: 'group',
        memberIds: Array.from(this.users.keys()),
        createdBy: 'system',
        createdAt: now,
        updatedAt: now,
      };
      this.rooms.set(room.id, room);
      this.messagesByRoom.set(room.id, []);
      this.schedulePersist();
    }
  }

  // ---- Presence ----

  public addSocketConnection(userId: string, socketId: string): PresenceStatus {
    const existing = this.socketsByUser.get(userId) ?? new Set<string>();
    existing.add(socketId);
    this.socketsByUser.set(userId, existing);
    const user = this.users.get(userId);
    if (user) {
      user.lastSeenAt = new Date().toISOString();
      this.schedulePersist();
    }
    return this.getPresence(userId);
  }

  public removeSocketConnection(userId: string, socketId: string): { presence: PresenceStatus; wentOffline: boolean } {
    const existing = this.socketsByUser.get(userId);
    if (existing) {
      existing.delete(socketId);
      if (existing.size === 0) {
        this.socketsByUser.delete(userId);
        const user = this.users.get(userId);
        if (user) {
          user.lastSeenAt = new Date().toISOString();
          this.schedulePersist();
        }
        return { presence: 'offline', wentOffline: true };
      }
    }
    return { presence: this.getPresence(userId), wentOffline: false };
  }

  public setManualPresence(userId: string, status: 'online' | 'away'): PresenceStatus {
    this.manualPresence.set(userId, status);
    return this.getPresence(userId);
  }

  public isUserOnline(userId: string): boolean {
    const sockets = this.socketsByUser.get(userId);
    return Boolean(sockets && sockets.size > 0);
  }

  public getPresence(userId: string): PresenceStatus {
    if (!this.isUserOnline(userId)) return 'offline';
    if (this.activeCallByUser.has(userId)) return 'in-call';
    return this.manualPresence.get(userId) ?? 'online';
  }

  public getActiveCallIdForUser(userId: string): string | undefined {
    return this.activeCallByUser.get(userId);
  }

  public setUserActiveCall(userId: string, callId: string | undefined): void {
    if (callId) {
      this.activeCallByUser.set(userId, callId);
    } else {
      this.activeCallByUser.delete(userId);
    }
  }

  // ---- Users ----

  public createUser(params: {
    username: string;
    displayName: string;
    email: string;
    passwordHash: string;
    passwordSalt: string;
  }): StoredUser {
    const now = new Date().toISOString();
    const id = `usr-${crypto.randomUUID()}`;
    const avatarColor = AVATAR_COLORS[this.users.size % AVATAR_COLORS.length];
    const user: StoredUser = {
      id,
      username: params.username.toLowerCase(),
      displayName: params.displayName,
      email: params.email.toLowerCase(),
      bio: '',
      avatarColor,
      passwordHash: params.passwordHash,
      passwordSalt: params.passwordSalt,
      createdAt: now,
      lastSeenAt: now,
    };
    this.users.set(id, user);

    // Auto-enroll new user in the default general room so they can chat immediately
    const general = this.rooms.get(DEFAULT_GENERAL_ROOM_ID);
    if (general && !general.memberIds.includes(id)) {
      general.memberIds.push(id);
      general.updatedAt = now;
    }

    this.schedulePersist();
    return user;
  }

  public getUserById(userId: string): StoredUser | undefined {
    return this.users.get(userId);
  }

  public getUserByEmailOrUsername(identifier: string): StoredUser | undefined {
    const normalized = identifier.trim().toLowerCase();
    for (const user of this.users.values()) {
      if (user.email === normalized || user.username === normalized) {
        return user;
      }
    }
    return undefined;
  }

  public updateUserProfile(
    userId: string,
    patch: { displayName?: string; bio?: string },
  ): PublicUser | null {
    const user = this.users.get(userId);
    if (!user) return null;
    if (patch.displayName !== undefined) user.displayName = patch.displayName;
    if (patch.bio !== undefined) user.bio = patch.bio;
    this.schedulePersist();
    return this.toPublicUser(user);
  }

  public toPublicUser(user: StoredUser): PublicUser {
    return {
      id: user.id,
      username: user.username,
      displayName: user.displayName,
      bio: user.bio,
      avatarColor: user.avatarColor,
      presence: this.getPresence(user.id),
      lastSeenAt: user.lastSeenAt,
      createdAt: user.createdAt,
    };
  }

  public listPublicUsers(): PublicUser[] {
    return Array.from(this.users.values())
      .map((u) => this.toPublicUser(u))
      .sort((a, b) => {
        if (a.presence !== 'offline' && b.presence === 'offline') return -1;
        if (a.presence === 'offline' && b.presence !== 'offline') return 1;
        return a.displayName.localeCompare(b.displayName);
      });
  }

  // ---- Media Ownership ----

  public registerUploadedMedia(kind: 'voice' | 'video', filename: string, uploaderId: string): void {
    this.uploadedOwners.set(`${kind}:${filename}`, uploaderId);
  }

  public canUserAccessMedia(userId: string, kind: 'voice' | 'video', filename: string): boolean {
    const owner = this.uploadedOwners.get(`${kind}:${filename}`);
    if (owner === userId) return true;

    for (const msg of this.messages.values()) {
      if (msg.media && msg.media.kind === kind && msg.media.filename === filename) {
        const room = this.rooms.get(msg.roomId);
        if (room && room.memberIds.includes(userId)) {
          return true;
        }
      }
    }
    return false;
  }

  public decorateMessageForUser(message: Message, viewerUserId: string): Message {
    if (!message.media) return message;
    const token = createMediaToken(viewerUserId, message.media.kind, message.media.filename);
    const url = `/api/media/${message.media.kind}/${encodeURIComponent(message.media.filename)}?token=${encodeURIComponent(token)}`;
    return {
      ...message,
      media: {
        ...message.media,
        url,
      },
    };
  }

  // ---- Rooms ----

  public getRoomById(roomId: string): Room | undefined {
    return this.rooms.get(roomId);
  }

  public findDirectRoom(userA: string, userB: string): Room | undefined {
    for (const room of this.rooms.values()) {
      if (
        room.type === 'direct' &&
        room.memberIds.length === 2 &&
        room.memberIds.includes(userA) &&
        room.memberIds.includes(userB)
      ) {
        return room;
      }
    }
    return undefined;
  }

  public createRoom(params: {
    name: string;
    description: string;
    type: RoomType;
    createdBy: string;
    memberIds: string[];
  }): Room {
    const uniqueMembers = Array.from(new Set([params.createdBy, ...params.memberIds])).filter((id) =>
      this.users.has(id),
    );

    if (params.type === 'direct' && uniqueMembers.length === 2) {
      const existing = this.findDirectRoom(uniqueMembers[0], uniqueMembers[1]);
      if (existing) return existing;
    }

    const now = new Date().toISOString();
    const room: Room = {
      id: `room-${crypto.randomUUID()}`,
      name: params.name,
      description: params.description,
      type: params.type,
      memberIds: uniqueMembers,
      createdBy: params.createdBy,
      createdAt: now,
      updatedAt: now,
    };
    this.rooms.set(room.id, room);
    this.messagesByRoom.set(room.id, []);
    this.schedulePersist();
    return room;
  }

  public addMemberToRoom(roomId: string, userId: string): Room | null {
    const room = this.rooms.get(roomId);
    if (!room || !this.users.has(userId)) return null;
    if (!room.memberIds.includes(userId)) {
      room.memberIds.push(userId);
      room.updatedAt = new Date().toISOString();
      this.schedulePersist();
    }
    return room;
  }

  public removeMemberFromRoom(roomId: string, userId: string): Room | null {
    const room = this.rooms.get(roomId);
    if (!room) return null;
    room.memberIds = room.memberIds.filter((id) => id !== userId);
    room.updatedAt = new Date().toISOString();
    this.schedulePersist();
    return room;
  }

  public listRoomsForUser(userId: string): RoomSummary[] {
    const summaries: RoomSummary[] = [];
    for (const room of this.rooms.values()) {
      const isMember = room.memberIds.includes(userId);
      // Expose public group rooms so new users can discover and join them
      if (!isMember && room.type !== 'group') continue;
      summaries.push(this.buildRoomSummary(room, userId));
    }
    return summaries.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  }

  public buildRoomSummary(room: Room, viewerUserId: string): RoomSummary {
    const msgIds = this.messagesByRoom.get(room.id) ?? [];
    const lastId = msgIds[msgIds.length - 1];
    const lastRaw = lastId ? this.messages.get(lastId) : undefined;
    const lastMessage = lastRaw ? this.decorateMessageForUser(lastRaw, viewerUserId) : undefined;

    let unreadCount = 0;
    for (let i = msgIds.length - 1; i >= 0; i -= 1) {
      const m = this.messages.get(msgIds[i]);
      if (!m || m.deletedAt) continue;
      if (m.senderId === viewerUserId || m.readBy.includes(viewerUserId)) {
        break;
      }
      unreadCount += 1;
    }

    const members = room.memberIds
      .map((id) => this.users.get(id))
      .filter((u): u is StoredUser => Boolean(u))
      .map((u) => this.toPublicUser(u));

    return {
      ...room,
      lastMessage,
      unreadCount,
      members,
    };
  }

  // ---- Messages ----

  public createMessage(params: {
    roomId: string;
    senderId: string;
    type: MessageType;
    content: string;
    clientMessageId?: string;
    media?: MediaAttachment;
    replyToId?: string;
  }): { message: Message; duplicate: boolean } {
    if (params.clientMessageId) {
      const dedupeKey = `${params.roomId}:${params.senderId}:${params.clientMessageId}`;
      const existingId = this.clientMessageIndex.get(dedupeKey);
      if (existingId) {
        const existing = this.messages.get(existingId);
        if (existing) {
          return { message: existing, duplicate: true };
        }
      }
    }

    const now = new Date().toISOString();
    const message: Message = {
      id: `msg-${crypto.randomUUID()}`,
      clientMessageId: params.clientMessageId,
      roomId: params.roomId,
      senderId: params.senderId,
      type: params.type,
      content: params.content,
      media: params.media,
      replyToId: params.replyToId,
      reactions: [],
      readBy: [params.senderId],
      createdAt: now,
    };

    this.messages.set(message.id, message);
    const list = this.messagesByRoom.get(params.roomId) ?? [];
    list.push(message.id);
    this.messagesByRoom.set(params.roomId, list);

    if (params.clientMessageId) {
      this.clientMessageIndex.set(
        `${params.roomId}:${params.senderId}:${params.clientMessageId}`,
        message.id,
      );
    }
    if (params.media) {
      this.uploadedOwners.set(
        `${params.media.kind}:${params.media.filename}`,
        params.senderId,
      );
    }

    const room = this.rooms.get(params.roomId);
    if (room) {
      room.updatedAt = now;
    }

    this.schedulePersist();
    return { message, duplicate: false };
  }

  public getMessageById(messageId: string): Message | undefined {
    return this.messages.get(messageId);
  }

  public getRoomMessages(params: {
    roomId: string;
    viewerUserId: string;
    limit?: number;
    before?: string;
    query?: string;
    type?: MessageType;
  }): { messages: Message[]; hasMore: boolean; nextCursor: string | null } {
    const allIds = this.messagesByRoom.get(params.roomId) ?? [];
    let items = allIds
      .map((id) => this.messages.get(id))
      .filter((m): m is Message => Boolean(m));

    if (params.type) {
      items = items.filter((m) => m.type === params.type);
    }

    if (params.query) {
      const q = params.query.trim().toLowerCase();
      if (q) {
        items = items.filter(
          (m) =>
            !m.deletedAt &&
            (m.content.toLowerCase().includes(q) ||
              m.media?.originalName.toLowerCase().includes(q)),
        );
      }
    }

    if (params.before) {
      const beforeIdx = items.findIndex((m) => m.id === params.before);
      if (beforeIdx >= 0) {
        items = items.slice(0, beforeIdx);
      }
    }

    const limit = Math.min(Math.max(params.limit ?? 50, 1), 100);
    const hasMore = items.length > limit;
    const sliced = hasMore ? items.slice(items.length - limit) : items;
    const nextCursor = hasMore ? sliced[0]?.id ?? null : null;

    return {
      messages: sliced.map((m) => this.decorateMessageForUser(m, params.viewerUserId)),
      hasMore,
      nextCursor,
    };
  }

  public editMessage(messageId: string, editorUserId: string, newContent: string): Message | null {
    const message = this.messages.get(messageId);
    if (!message || message.deletedAt || message.senderId !== editorUserId) return null;
    message.content = newContent;
    message.editedAt = new Date().toISOString();
    this.schedulePersist();
    return message;
  }

  public deleteMessage(messageId: string, requesterUserId: string): Message | null {
    const message = this.messages.get(messageId);
    if (!message || message.senderId !== requesterUserId) return null;
    message.content = '';
    message.media = undefined;
    message.deletedAt = new Date().toISOString();
    this.schedulePersist();
    return message;
  }

  public toggleReaction(messageId: string, userId: string, emoji: string): Message | null {
    const message = this.messages.get(messageId);
    if (!message || message.deletedAt) return null;
    const cleanEmoji = emoji.trim().slice(0, 16);
    if (!cleanEmoji) return null;

    let group = message.reactions.find((r) => r.emoji === cleanEmoji);
    if (!group) {
      group = { emoji: cleanEmoji, userIds: [userId] };
      message.reactions.push(group);
    } else if (group.userIds.includes(userId)) {
      group.userIds = group.userIds.filter((id) => id !== userId);
      if (group.userIds.length === 0) {
        message.reactions = message.reactions.filter((r) => r.emoji !== cleanEmoji);
      }
    } else {
      group.userIds.push(userId);
    }
    this.schedulePersist();
    return message;
  }

  public markRoomRead(roomId: string, userId: string, upToMessageId?: string): string[] {
    const msgIds = this.messagesByRoom.get(roomId) ?? [];
    const updatedIds: string[] = [];
    for (const id of msgIds) {
      const m = this.messages.get(id);
      if (!m) continue;
      if (!m.readBy.includes(userId)) {
        m.readBy.push(userId);
        updatedIds.push(id);
      }
      if (upToMessageId && id === upToMessageId) break;
    }
    if (updatedIds.length > 0) {
      this.schedulePersist();
    }
    return updatedIds;
  }

  // ---- Calls ----

  public createCall(params: {
    roomId: string;
    callerId: string;
    calleeIds: string[];
    mode: CallMode;
  }): CallRecord {
    const call: CallRecord = {
      id: `call-${crypto.randomUUID()}`,
      roomId: params.roomId,
      callerId: params.callerId,
      calleeIds: Array.from(new Set(params.calleeIds)).filter((id) => id !== params.callerId),
      acceptedBy: [],
      mode: params.mode,
      status: 'ringing',
      startedAt: new Date().toISOString(),
      durationSec: 0,
    };
    this.calls.set(call.id, call);
    this.schedulePersist();
    return call;
  }

  public getCallById(callId: string): CallRecord | undefined {
    return this.calls.get(callId);
  }

  public isCallParticipant(call: CallRecord, userId: string): boolean {
    return call.callerId === userId || call.calleeIds.includes(userId);
  }

  public markCallAccepted(callId: string, userId: string): CallRecord | null {
    const call = this.calls.get(callId);
    if (!call) return null;
    if (!call.acceptedBy.includes(userId)) {
      call.acceptedBy.push(userId);
    }
    if (call.status === 'ringing') {
      call.status = 'active';
      call.answeredAt = new Date().toISOString();
    }
    this.setUserActiveCall(call.callerId, call.id);
    this.setUserActiveCall(userId, call.id);
    this.schedulePersist();
    return call;
  }

  public updateCallMode(callId: string, mode: CallMode): CallRecord | null {
    const call = this.calls.get(callId);
    if (!call) return null;
    call.mode = mode;
    this.schedulePersist();
    return call;
  }

  public finishCall(callId: string, status: CallStatus, reason?: string): CallRecord | null {
    const call = this.calls.get(callId);
    if (!call) return null;
    call.status = status;
    call.endReason = reason;
    const endedAt = new Date();
    call.endedAt = endedAt.toISOString();
    if (call.answeredAt) {
      call.durationSec = Math.max(
        0,
        Math.round((endedAt.getTime() - new Date(call.answeredAt).getTime()) / 1000),
      );
    }

    // Clear active call locks
    if (this.activeCallByUser.get(call.callerId) === call.id) {
      this.setUserActiveCall(call.callerId, undefined);
    }
    for (const calleeId of call.calleeIds) {
      if (this.activeCallByUser.get(calleeId) === call.id) {
        this.setUserActiveCall(calleeId, undefined);
      }
    }

    this.schedulePersist();
    return call;
  }

  public listCallsForUser(userId: string): CallRecord[] {
    return Array.from(this.calls.values())
      .filter((c) => this.isCallParticipant(c, userId))
      .sort((a, b) => b.startedAt.localeCompare(a.startedAt))
      .slice(0, 100);
  }

  public listActiveCallsForUser(userId: string): CallRecord[] {
    return Array.from(this.calls.values()).filter(
      (c) => this.isCallParticipant(c, userId) && (c.status === 'ringing' || c.status === 'active'),
    );
  }
}
