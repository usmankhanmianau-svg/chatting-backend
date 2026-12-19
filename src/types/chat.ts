export type PresenceStatus = 'online' | 'away' | 'in-call' | 'offline';
export type MessageType = 'text' | 'voice' | 'video' | 'system';
export type RoomType = 'group' | 'direct';
export type CallMode = 'audio' | 'video';
export type CallStatus =
  | 'ringing'
  | 'active'
  | 'ended'
  | 'rejected'
  | 'missed'
  | 'cancelled'
  | 'busy';

export interface PublicUser {
  id: string;
  username: string;
  displayName: string;
  bio: string;
  avatarColor: string;
  presence: PresenceStatus;
  lastSeenAt: string;
  createdAt: string;
}

export interface MediaAttachment {
  id: string;
  kind: 'voice' | 'video';
  filename: string;
  originalName: string;
  mimeType: string;
  sizeBytes: number;
  durationSec: number;
  waveform?: number[];
  width?: number;
  height?: number;
  url: string;
}

export interface ReactionGroup {
  emoji: string;
  userIds: string[];
}

export interface Message {
  id: string;
  clientMessageId?: string;
  roomId: string;
  senderId: string;
  type: MessageType;
  content: string;
  media?: MediaAttachment;
  replyToId?: string;
  reactions: ReactionGroup[];
  readBy: string[];
  editedAt?: string;
  deletedAt?: string;
  createdAt: string;
}

export interface RoomSummary {
  id: string;
  name: string;
  description: string;
  type: RoomType;
  memberIds: string[];
  createdBy: string;
  createdAt: string;
  updatedAt: string;
  lastMessage?: Message;
  unreadCount: number;
  members: PublicUser[];
}

export interface CallRecord {
  id: string;
  roomId: string;
  callerId: string;
  calleeIds: string[];
  acceptedBy: string[];
  mode: CallMode;
  status: CallStatus;
  startedAt: string;
  answeredAt?: string;
  endedAt?: string;
  durationSec: number;
  endReason?: string;
}

export interface ApiDocEndpoint {
  method: 'GET' | 'POST' | 'PATCH' | 'DELETE';
  path: string;
  category: string;
  authRequired: boolean;
  summary: string;
  requestBody?: string;
  responseExample: string;
}

export interface SocketDocEvent {
  event: string;
  direction: string;
  category: string;
  summary: string;
  payload: string;
}

export interface HealthResponse {
  status: string;
  service: string;
  uptimeSec: number;
  connectedSockets: number;
  capabilities: string[];
  timestamp: string;
}

export interface SocketLogEntry {
  id: string;
  direction: 'in' | 'out';
  event: string;
  payload: unknown;
  at: string;
}
