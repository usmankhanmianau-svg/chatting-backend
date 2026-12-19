import type {
  ApiDocEndpoint,
  CallRecord,
  HealthResponse,
  MediaAttachment,
  Message,
  MessageType,
  PublicUser,
  RoomSummary,
  SocketDocEvent,
} from '../types/chat';

async function request<T>(
  path: string,
  options: RequestInit = {},
  token?: string | null,
): Promise<T> {
  const headers = new Headers(options.headers);
  if (token) {
    headers.set('Authorization', `Bearer ${token}`);
  }
  if (options.body && !(options.body instanceof FormData) && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }

  const res = await fetch(`/api${path}`, {
    ...options,
    headers,
  });

  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error((data as { error?: string }).error || `Request failed (${res.status})`);
  }
  return data as T;
}

export const api = {
  health: () => request<HealthResponse>('/health'),

  docs: () => request<{ rest: ApiDocEndpoint[]; socket: SocketDocEvent[] }>('/docs'),

  register: (payload: { username: string; displayName: string; email: string; password: string }) =>
    request<{ token: string; user: PublicUser }>('/auth/register', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  login: (payload: { identifier: string; password: string }) =>
    request<{ token: string; user: PublicUser }>('/auth/login', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  logout: (token: string) =>
    request<{ ok: boolean }>('/auth/logout', { method: 'POST' }, token),

  updateProfile: (
    token: string,
    payload: { displayName?: string; bio?: string; status?: 'online' | 'away' },
  ) =>
    request<{ user: PublicUser }>(
      '/users/me',
      { method: 'PATCH', body: JSON.stringify(payload) },
      token,
    ),

  listUsers: (token: string) => request<{ users: PublicUser[] }>('/users', {}, token),

  listRooms: (token: string) => request<{ rooms: RoomSummary[] }>('/rooms', {}, token),

  createRoom: (
    token: string,
    payload: { name: string; description?: string; type: 'group' | 'direct'; memberIds?: string[] },
  ) =>
    request<{ room: RoomSummary }>(
      '/rooms',
      { method: 'POST', body: JSON.stringify(payload) },
      token,
    ),

  joinRoom: (token: string, roomId: string) =>
    request<{ room: RoomSummary }>(`/rooms/${encodeURIComponent(roomId)}/join`, { method: 'POST' }, token),

  listMessages: (
    token: string,
    roomId: string,
    params: { limit?: number; before?: string; q?: string; type?: MessageType } = {},
  ) => {
    const qs = new URLSearchParams();
    if (params.limit) qs.set('limit', String(params.limit));
    if (params.before) qs.set('before', params.before);
    if (params.q) qs.set('q', params.q);
    if (params.type) qs.set('type', params.type);
    const suffix = qs.toString() ? `?${qs.toString()}` : '';
    return request<{ messages: Message[]; hasMore: boolean; nextCursor: string | null }>(
      `/rooms/${encodeURIComponent(roomId)}/messages${suffix}`,
      {},
      token,
    );
  },

  uploadVoice: (
    token: string,
    file: Blob,
    durationSec: number,
    waveform: number[],
    filename = 'voice-message.webm',
  ) => {
    const form = new FormData();
    form.append('file', file, filename);
    form.append('durationSec', String(durationSec));
    form.append('waveform', JSON.stringify(waveform));
    return request<{ media: MediaAttachment }>(
      '/uploads/voice',
      { method: 'POST', body: form },
      token,
    );
  },

  uploadVideo: (
    token: string,
    file: Blob,
    filename: string,
    meta: { durationSec?: number; width?: number; height?: number } = {},
  ) => {
    const form = new FormData();
    form.append('file', file, filename);
    if (meta.durationSec !== undefined) form.append('durationSec', String(meta.durationSec));
    if (meta.width !== undefined) form.append('width', String(meta.width));
    if (meta.height !== undefined) form.append('height', String(meta.height));
    return request<{ media: MediaAttachment }>(
      '/uploads/video',
      { method: 'POST', body: form },
      token,
    );
  },

  rtcConfig: (token: string) =>
    request<RTCConfiguration>('/rtc/config', {}, token),

  callHistory: (token: string) =>
    request<{ calls: CallRecord[] }>('/calls/history', {}, token),
};

export function formatDuration(seconds: number): string {
  const safe = Math.max(0, Math.round(seconds));
  const mins = Math.floor(safe / 60);
  const secs = safe % 60;
  return `${mins}:${secs.toString().padStart(2, '0')}`;
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function formatClock(iso: string): string {
  const d = new Date(iso);
  return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}
