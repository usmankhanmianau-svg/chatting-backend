# RelayChat — Node.js, Express.js & Socket.IO Chat Backend

A complete real-time chatting backend server built with **Node.js**, **Express.js**, and **Socket.IO** supporting:

- **Chat & Rooms**: Public group channels, private 1:1 direct messages, presence (`online` / `away` / `in-call` / `offline`), typing indicators, read receipts, emoji reactions, replies, editing, deletion, search, and cursor pagination.
- **Text Messages**: Dual REST + Socket.IO sending with `clientMessageId` idempotency so retries or reconnect races never duplicate messages.
- **Voice Messages**: Validated audio file uploads (`multipart/form-data`), waveform peaks + duration metadata, and HTTP `206 Partial Content` byte-range streaming for smooth playback and scrubbing.
- **Video Messages**: Validated video clip uploads (`.webm`, `.mp4`, `.mov`, `.ogv`) with dimensions, duration metadata, and secure byte-range streaming.
- **Audio Calls & Video Calls**: Full peer-to-peer **WebRTC signaling** over Socket.IO (`call:initiate`, `call:accept`, `call:reject`, `call:cancel`, `call:end`, `webrtc:offer`, `webrtc:answer`, `webrtc:ice-candidate`, `call:media-state`, `call:switch-mode`), STUN/TURN ICE configuration, busy detection, disconnect cleanup, and persistent call history.

A live React client is included on the same port (`http://localhost:3000`) so you can register two accounts in two browser tabs, test chat/voice/video messaging, place real WebRTC calls, and browse the live API specification directly.

---

## 1. Architecture Overview

```text
┌────────────────────────────────────────────────────────────────────┐
│                        Client (Web / Mobile)                       │
│  REST (fetch)  │  WebSocket (socket.io-client)  │  WebRTC Media    │
└────────┬───────────────────────┬────────────────────────┬──────────┘
         │ HTTPS + Bearer        │ WSS + handshake token  │ P2P SRTP
         ▼                       ▼                        │ (STUN/TURN)
┌────────────────────────────────────────────────┐        │
│      HTTP Server (Node.js, port 3000)          │        │
│  ┌──────────────────────────────────────────┐  │        │
│  │ Express.js REST API (/api/*)             │  │        │
│  │  • Auth & Users (/api/auth, /api/users)  │  │        │
│  │  • Rooms & Messages (/api/rooms, /msgs)  │  │        │
│  │  • Voice/Video Uploads (/api/uploads/*)  │  │        │
│  │  • Range Streaming (/api/media/*)        │  │        │
│  │  • WebRTC Config & Calls (/api/rtc, etc) │  │        │
│  └──────────────────────────────────────────┘  │        │
│  ┌──────────────────────────────────────────┐  │        │
│  │ Socket.IO Real-Time Server               │  │◄───────┘
│  │  • Presence & Room Subscriptions         │  │ Signaling only
│  │  • Text / Voice / Video Message Events   │  │ (SDP + ICE)
│  │  • Typing, Reactions & Read Receipts     │  │
│  │  • WebRTC Call Signaling & Disconnects   │  │
│  └──────────────────────────────────────────┘  │
│  ┌──────────────────────────────────────────┐  │
│  │ ChatStore (Atomic JSON + Upload Folders) │  │
│  │  • server/data/store.json                │  │
│  │  • server/uploads/voice/*                │  │
│  │  • server/uploads/video/*                │  │
│  └──────────────────────────────────────────┘  │
└────────────────────────────────────────────────┘
```

### Why WebRTC media is peer-to-peer
Audio and video call streams travel **directly between browsers** (SRTP/DTLS) for low latency and high quality. The Express + Socket.IO server handles authentication, ringing/presence state, ICE server distribution (`/api/rtc/config`), and authorized SDP/ICE signaling relay. For calls across strict corporate NATs/firewalls, configure a TURN server via environment variables.

---

## 2. Project Structure

```text
├── server.ts                  # Main Express + HTTP + Socket.IO entry point
├── server/
│   ├── config.ts              # Env vars, CORS allowlist, upload limits, ICE servers
│   ├── types.ts               # Shared TypeScript interfaces
│   ├── auth.ts                # scrypt hashing, HMAC Bearer tokens, media tokens
│   ├── store.ts               # Server-authoritative ChatStore (atomic JSON persistence)
│   ├── docs/
│   │   └── spec.ts            # Structured REST & Socket.IO spec served at GET /api/docs
│   ├── routes/
│   │   ├── auth.ts            # Register, login, logout, profile, user directory
│   │   ├── rooms.ts           # Rooms, DMs, messages, pagination, search, reactions
│   │   ├── media.ts           # Multer voice/video uploads + HTTP 206 Range streaming
│   │   └── calls.ts           # WebRTC ICE config, call history, active calls
│   └── socket/
│       └── index.ts           # Socket.IO auth middleware, chat, presence & WebRTC signaling
├── src/                       # Live React test client & interactive docs viewer
└── README.md                  # Technical documentation & frontend integration guide
```

> **Database note:** `server/store.ts` persists state atomically to `server/data/store.json` so the backend runs immediately with zero external setup. To move to PostgreSQL, MongoDB, or Redis in production, keep the method signatures of `ChatStore` and replace the internal `Map` calls with your database adapter. For multi-node horizontal scaling, attach `@socket.io/redis-adapter` to `io` and move uploaded media to object storage (S3 / GCS).

---

## 3. Running Locally

```bash
# Install dependencies
npm install

# Start the development server (Express + Socket.IO + Vite UI on port 3000)
npm run dev

# Build the frontend bundle
npm run build

# Run TypeScript checks
npm run lint
```

### Environment Variables

Configure these in `.env` or your hosting platform's secrets panel (see `.env.example`):

| Variable | Default | Purpose |
| --- | --- | --- |
| `PORT` | `3000` | Port for HTTP, Express REST, and Socket.IO |
| `APP_URL` | `http://localhost:3000` | Primary allowed origin for CORS and Socket.IO |
| `ALLOWED_ORIGINS` | `""` | Comma-separated extra allowed origins (e.g. mobile/web client URLs) |
| `SESSION_SECRET` | Ephemeral CSPRNG key | HMAC-SHA256 signing secret (set a 32+ byte secret in production so tokens survive restarts) |
| `MAX_VOICE_MB` | `15` | Max voice message upload size in megabytes |
| `MAX_VIDEO_MB` | `100` | Max video clip upload size in megabytes |
| `STUN_URL` | `stun:stun.l.google.com:19302` | STUN server URL for WebRTC |
| `TURN_URL` | `""` | Optional TURN server URL (e.g. `turn:turn.example.com:3478`) |
| `TURN_USERNAME` | `""` | Optional TURN username |
| `TURN_CREDENTIAL` | `""` | Optional TURN credential |

---

## 4. Security Safeguards

- **Password storage**: Per-user 16-byte random salt with `crypto.scryptSync` and constant-time `crypto.timingSafeEqual` verification.
- **Session & media tokens**: HMAC-SHA256 signed Bearer tokens (`7d` expiry) held in client memory, plus short-lived (`15m`) scoped media tokens (`?token=...`) so HTML `<audio>` and `<video>` elements can stream private room media securely.
- **Upload validation & path confinement**: Strict MIME allowlists for voice and video, server-generated UUID filenames, explicit size caps, and `path.resolve` + `path.sep` boundary checks before reading files from disk.
- **Authorized WebRTC signaling**: Offers, answers, ICE candidates, and call state updates are forwarded **only** between verified participants of the referenced `callId`.
- **Origin-checked CORS & rate limiting**: Explicit origin allowlist for HTTP and Socket.IO (no wildcard `*`), Helmet security headers, Zod schema validation on every REST route and Socket.IO event, and `express-rate-limit` throttling.

---

## 5. REST API Reference

Base URL: `/api`  
Protected routes require: `Authorization: Bearer <token>`

### System

| Method | Endpoint | Auth | Description |
| --- | --- | --- | --- |
| `GET` | `/api/health` | No | Liveness check returning uptime, connected socket count, and capabilities. |
| `GET` | `/api/docs` | No | Full machine-readable REST & Socket.IO specification. |

### Auth & Users

| Method | Endpoint | Auth | Description |
| --- | --- | --- | --- |
| `POST` | `/api/auth/register` | No | Create an account (`username`, `displayName`, `email`, `password`). Auto-joins `#general`. |
| `POST` | `/api/auth/login` | No | Sign in with `identifier` (username or email) and `password`. |
| `POST` | `/api/auth/logout` | Yes | Logout confirmation (client discards token and disconnects socket). |
| `GET` | `/api/auth/me` | Yes | Get the signed-in user's profile. |
| `GET` | `/api/users` | Yes | List all users with live presence (`online`, `away`, `in-call`, `offline`). |
| `PATCH` | `/api/users/me` | Yes | Update `displayName`, `bio`, or manual `status` (`online` / `away`). |

### Rooms & Messages

| Method | Endpoint | Auth | Description |
| --- | --- | --- | --- |
| `GET` | `/api/rooms` | Yes | List rooms & direct conversations with `lastMessage`, `unreadCount`, and `members`. |
| `POST` | `/api/rooms` | Yes | Create a `group` room or open/reuse a 1:1 `direct` room. |
| `GET` | `/api/rooms/:roomId` | Yes | Get room details and members. |
| `POST` | `/api/rooms/:roomId/join` | Yes | Join a group room. |
| `POST` | `/api/rooms/:roomId/leave` | Yes | Leave a room. |
| `GET` | `/api/rooms/:roomId/messages` | Yes | Fetch history. Supports `?limit=50`, `?before=<msgId>`, `?q=<search>`, `?type=text\|voice\|video`. |
| `POST` | `/api/rooms/:roomId/messages` | Yes | Send a text, voice, or video message (broadcasts via Socket.IO). Supports `clientMessageId`. |
| `PATCH` | `/api/messages/:messageId` | Yes | Edit your own message. |
| `DELETE` | `/api/messages/:messageId` | Yes | Soft-delete your own message. |
| `POST` | `/api/messages/:messageId/reactions` | Yes | Toggle an emoji reaction (`{ emoji }`). |

### Voice & Video Media

| Method | Endpoint | Auth | Description |
| --- | --- | --- | --- |
| `POST` | `/api/uploads/voice` | Yes | Upload audio (`multipart/form-data` field `file`, optional `durationSec`, JSON `waveform`). |
| `POST` | `/api/uploads/video` | Yes | Upload video (`multipart/form-data` field `file`, optional `durationSec`, `width`, `height`). |
| `GET` | `/api/media/:kind/:filename` | Yes | Stream `voice` or `video` with HTTP `206 Partial Content` range requests (`Authorization: Bearer` or `?token=`). |

### Audio & Video Calls

| Method | Endpoint | Auth | Description |
| --- | --- | --- | --- |
| `GET` | `/api/rtc/config` | Yes | Returns `{ iceServers, iceCandidatePoolSize }` for `RTCPeerConnection`. |
| `GET` | `/api/calls/history` | Yes | Returns up to 100 recent call records for the signed-in user. |
| `GET` | `/api/calls/active` | Yes | Returns active or ringing calls the user participates in. |

---

## 6. Socket.IO Event Contract

Authenticate the handshake by passing `{ auth: { token } }` when creating the Socket.IO client.

### Presence & Rooms

| Event | Direction | Payload |
| --- | --- | --- |
| `presence:list` | Server → Client | `{ users: PublicUser[] }` |
| `presence:update` | Server → Client | `{ userId, presence, lastSeenAt }` |
| `presence:set` | Client → Server | `{ status: 'online' \| 'away' }` |
| `room:join` | Client → Server (ack) | `{ roomId }` → `{ ok, room }` |
| `room:leave` | Client → Server (ack) | `{ roomId }` → `{ ok, roomId }` |
| `room:created` | Server → Client | `{ room: RoomSummary }` |
| `room:member-joined` / `left` | Server → Client | `{ roomId, userId, memberIds }` |

### Chat & Messaging

| Event | Direction | Payload |
| --- | --- | --- |
| `message:send` | Client → Server (ack) | `{ roomId, type, content, clientMessageId?, replyToId?, media? }` → `{ ok, duplicate, message }` |
| `message:new` | Server → Client | `{ message }` (with per-user signed media URL) |
| `message:edit` / `message:updated` | Bidirectional | `{ messageId, content }` / `{ message }` |
| `message:delete` / `message:deleted` | Bidirectional | `{ messageId }` / `{ messageId, roomId, deletedAt }` |
| `message:react` / `message:reacted` | Bidirectional | `{ messageId, emoji }` / `{ messageId, roomId, reactions }` |
| `message:read` / `message:read-receipt` | Bidirectional | `{ roomId, upToMessageId? }` / `{ roomId, userId, messageIds }` |
| `typing:start` / `typing:stop` | Bidirectional | `{ roomId }` / `{ roomId, userId }` |

### WebRTC Audio & Video Call Signaling

| Event | Direction | Payload |
| --- | --- | --- |
| `call:initiate` | Client → Server (ack) | `{ roomId, calleeId, mode: 'audio' \| 'video' }` → `{ ok, call, callee }` |
| `call:incoming` | Server → Client | `{ call, caller }` |
| `call:accept` / `call:accepted` | Bidirectional | `{ callId }` / `{ call, acceptedBy }` |
| `call:reject` / `call:rejected` | Bidirectional | `{ callId, reason? }` / `{ call, rejectedBy, reason }` |
| `call:cancel` | Client → Server (ack) | `{ callId, reason? }` |
| `call:end` / `call:ended` | Bidirectional | `{ callId, reason? }` / `{ call, endedBy, reason }` |
| `webrtc:offer` | Bidirectional | `{ callId, targetUserId, sdp }` / `{ callId, fromUserId, sdp }` |
| `webrtc:answer` | Bidirectional | `{ callId, targetUserId, sdp }` / `{ callId, fromUserId, sdp }` |
| `webrtc:ice-candidate` | Bidirectional | `{ callId, targetUserId, candidate }` / `{ callId, fromUserId, candidate }` |
| `call:media-state` | Bidirectional | `{ callId, audioEnabled, videoEnabled, screenSharing }` |
| `call:switch-mode` | Bidirectional | `{ callId, mode: 'audio' \| 'video' }` |

### WebRTC Signaling Sequence

```text
Caller                          Server (Socket.IO)                      Callee
  │  call:initiate (audio|video)        │                                 │
  ├────────────────────────────────────►│  call:incoming                  │
  │                                     ├────────────────────────────────►│
  │  call:accepted                      │  call:accept                    │
  │◄────────────────────────────────────┼─────────────────────────────────┤
  │  createOffer() + setLocalDesc()     │                                 │
  │  webrtc:offer (SDP)                 │  webrtc:offer (SDP)             │
  ├────────────────────────────────────►├────────────────────────────────►│
  │                                     │  setRemoteDesc() + createAnswer │
  │  webrtc:answer (SDP)                │  webrtc:answer (SDP)            │
  │◄────────────────────────────────────┼─────────────────────────────────┤
  │◄──────────── webrtc:ice-candidate (trickle both ways) ───────────────►│
  │◄──────────── Direct P2P Audio / Video Media (SRTP) ──────────────────►│
```

---

## 7. Frontend Integration Guide

Follow these six steps to connect any web (React, Vue, Next.js, vanilla TS) or mobile frontend to this backend.

### Step 1: Authenticate and keep the token in memory

```ts
const API_BASE = 'http://localhost:3000/api'; // Use your deployed origin in production

export async function login(identifier: string, password: string) {
  const res = await fetch(`${API_BASE}/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ identifier, password }),
  });
  if (!res.ok) throw new Error((await res.json()).error);
  return res.json() as Promise<{ token: string; user: PublicUser }>;
}
```

### Step 2: Connect Socket.IO with the session token

```ts
import { io, Socket } from 'socket.io-client';

export function createChatSocket(token: string): Socket {
  const socket = io('http://localhost:3000', {
    auth: { token },
    transports: ['websocket', 'polling'],
    reconnection: true,
    reconnectionAttempts: 10,
  });

  socket.on('connect', () => {
    console.log('Connected to RelayChat:', socket.id);
  });

  socket.on('message:new', ({ message }) => {
    // Idempotently append message if message.id is not already in state
  });

  return socket;
}
```

### Step 3: Send idempotent text messages

```ts
socket.emit(
  'message:send',
  {
    roomId,
    type: 'text',
    content: 'Hello from the frontend!',
    clientMessageId: crypto.randomUUID(),
  },
  (ack: { ok: boolean; message?: Message; error?: string }) => {
    if (!ack.ok) console.error(ack.error);
  },
);
```

### Step 4: Record and send a voice message

```ts
// 1. Capture microphone stream with MediaRecorder
const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
const recorder = new MediaRecorder(stream, { mimeType: 'audio/webm' });
const chunks: BlobPart[] = [];
recorder.ondataavailable = (e) => e.data.size && chunks.push(e.data);
recorder.start();

// 2. When recording stops, upload the audio blob then emit message:send
recorder.onstop = async () => {
  stream.getTracks().forEach((t) => t.stop());
  const blob = new Blob(chunks, { type: 'audio/webm' });
  const form = new FormData();
  form.append('file', blob, 'voice-note.webm');
  form.append('durationSec', String(durationSec));
  form.append('waveform', JSON.stringify(waveformPeaks));

  const uploadRes = await fetch('/api/uploads/voice', {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}` },
    body: form,
  });
  const { media } = await uploadRes.json();

  socket.emit('message:send', {
    roomId,
    type: 'voice',
    content: 'Voice message',
    clientMessageId: crypto.randomUUID(),
    media,
  });
};
```

Play back the returned `message.media.url` directly in `<audio src={message.media.url} controls />`. The URL carries a short-lived signed token and supports range scrubbing.

### Step 5: Upload and stream video messages

```ts
const form = new FormData();
form.append('file', videoFile, videoFile.name);
form.append('durationSec', String(videoDurationSec));

const uploadRes = await fetch('/api/uploads/video', {
  method: 'POST',
  headers: { Authorization: `Bearer ${token}` },
  body: form,
});
const { media } = await uploadRes.json();

socket.emit('message:send', {
  roomId,
  type: 'video',
  content: caption || '',
  clientMessageId: crypto.randomUUID(),
  media,
});
```

Render `<video src={message.media.url} controls playsInline preload="metadata" />`. The server answers byte-range requests with `206 Partial Content`.

### Step 6: Wire WebRTC Audio & Video Calls

```ts
// 1. Fetch STUN/TURN config from the backend
const rtcConfig = await fetch('/api/rtc/config', {
  headers: { Authorization: `Bearer ${token}` },
}).then((r) => r.json());

// 2. Create peer connection & attach local media
const pc = new RTCPeerConnection(rtcConfig);
const localStream = await navigator.mediaDevices.getUserMedia({
  audio: true,
  video: mode === 'video',
});
localStream.getTracks().forEach((track) => pc.addTrack(track, localStream));

pc.ontrack = (event) => {
  remoteVideoEl.srcObject = event.streams[0];
};

pc.onicecandidate = (event) => {
  if (event.candidate) {
    socket.emit('webrtc:ice-candidate', {
      callId,
      targetUserId: peerId,
      candidate: event.candidate.toJSON(),
    });
  }
};

// 3. Caller initiates the call, then creates SDP offer upon `call:accepted`
socket.on('call:accepted', async ({ call }) => {
  const offer = await pc.createOffer();
  await pc.setLocalDescription(offer);
  socket.emit('webrtc:offer', {
    callId: call.id,
    targetUserId: peerId,
    sdp: offer,
  });
});

// 4. Callee answers the incoming offer
socket.on('webrtc:offer', async ({ callId, fromUserId, sdp }) => {
  await pc.setRemoteDescription(new RTCSessionDescription(sdp));
  const answer = await pc.createAnswer();
  await pc.setLocalDescription(answer);
  socket.emit('webrtc:answer', { callId, targetUserId: fromUserId, sdp: answer });
});

// 5. Caller applies answer; both sides add trickled ICE candidates
socket.on('webrtc:answer', async ({ sdp }) => {
  await pc.setRemoteDescription(new RTCSessionDescription(sdp));
});
socket.on('webrtc:ice-candidate', async ({ candidate }) => {
  await pc.addIceCandidate(new RTCIceCandidate(candidate));
});
```

---

## 8. Quick Verification with cURL

```bash
# Health check
curl http://localhost:3000/api/health

# Register user
curl -X POST http://localhost:3000/api/auth/register \
  -H "Content-Type: application/json" \
  -d '{"username":"alex","displayName":"Alex Rivera","email":"alex@example.com","password":"password123"}'

# Send a text message to #general (replace TOKEN)
curl -X POST http://localhost:3000/api/rooms/room-general/messages \
  -H "Content-Type: application/json" \
  -H "Authorization: Bearer TOKEN" \
  -d '{"type":"text","content":"Backend check passed","clientMessageId":"curl-test-1"}'
```

## 9. Deployment Checklist

1. Set `NODE_ENV=production` and a strong random `SESSION_SECRET` (32+ bytes).
2. Set `APP_URL` and `ALLOWED_ORIGINS` to your production frontend domain(s).
3. Configure a **TURN** server (`TURN_URL`, `TURN_USERNAME`, `TURN_CREDENTIAL`) for reliable audio/video calls behind symmetric NATs.
4. For multi-instance deployments, swap `ChatStore` to PostgreSQL/MongoDB, add `@socket.io/redis-adapter`, and move `server/uploads/*` to S3/GCS.
5. Run `npm run build` and start the server with `node server.ts` (or compile via `esbuild`/`tsc`).
