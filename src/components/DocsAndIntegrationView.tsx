import { useEffect, useState } from 'react';
import { Check, Copy, RefreshCw } from 'lucide-react';
import { api } from '../lib/api';
import type { ApiDocEndpoint, HealthResponse, SocketDocEvent } from '../types/chat';

interface DocsAndIntegrationViewProps {
  mode: 'api' | 'integration';
  standalone?: boolean;
  onBackToAuth?: () => void;
}

const INTEGRATION_SNIPPETS: Array<{ title: string; summary: string; code: string }> = [
  {
    title: '01. Authenticate and keep the token in memory',
    summary:
      'Register or sign in via Express REST endpoints. Keep the returned HMAC-signed Bearer token in React state or memory rather than localStorage.',
    code: `const res = await fetch('/api/auth/login', {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ identifier: 'alex@example.com', password: 'password123' }),
});
const { token, user } = await res.json();`,
  },
  {
    title: '02. Connect Socket.IO with handshake authentication',
    summary:
      'Pass the Bearer token in auth.token so the server verifies the user before joining their personal room (user:<id>) and group rooms.',
    code: `import { io } from 'socket.io-client';

const socket = io(window.location.origin, {
  auth: { token },
  transports: ['websocket', 'polling'],
  reconnection: true,
});

socket.on('presence:list', ({ users }) => setUsers(users));
socket.on('message:new', ({ message }) => appendMessageIdempotent(message));`,
  },
  {
    title: '03. Send idempotent text messages',
    summary:
      'Include a clientMessageId UUID so retries and reconnect races never produce duplicate messages in the room timeline.',
    code: `socket.emit(
  'message:send',
  {
    roomId,
    type: 'text',
    content: 'Hello team!',
    clientMessageId: crypto.randomUUID(),
  },
  (ack) => {
    if (!ack.ok) console.error(ack.error);
  },
);`,
  },
  {
    title: '04. Record, upload, and stream voice messages',
    summary:
      'Upload audio blobs via multipart/form-data to /api/uploads/voice with optional durationSec and waveform peaks, then emit message:send. Returned URLs include a scoped 15-minute media token and support HTTP 206 byte-range seeking.',
    code: `const form = new FormData();
form.append('file', audioBlob, 'voice-note.webm');
form.append('durationSec', String(durationSec));
form.append('waveform', JSON.stringify(peaks));

const { media } = await fetch('/api/uploads/voice', {
  method: 'POST',
  headers: { Authorization: \`Bearer \${token}\` },
  body: form,
}).then((r) => r.json());

socket.emit('message:send', {
  roomId,
  type: 'voice',
  content: 'Voice message',
  clientMessageId: crypto.randomUUID(),
  media,
});`,
  },
  {
    title: '05. Upload and stream video messages',
    summary:
      'Post MP4, WebM, MOV, or OGG video clips to /api/uploads/video. Render the returned media.url inside a native <video controls playsInline preload="metadata" /> tag.',
    code: `const form = new FormData();
form.append('file', videoFile, videoFile.name);
form.append('durationSec', String(videoDurationSec));

const { media } = await fetch('/api/uploads/video', {
  method: 'POST',
  headers: { Authorization: \`Bearer \${token}\` },
  body: form,
}).then((r) => r.json());

socket.emit('message:send', {
  roomId,
  type: 'video',
  content: caption,
  clientMessageId: crypto.randomUUID(),
  media,
});`,
  },
  {
    title: '06. Place peer-to-peer WebRTC audio and video calls',
    summary:
      'Fetch STUN/TURN ICE config from /api/rtc/config, open an RTCPeerConnection, and relay SDP offers/answers and ICE candidates through Socket.IO.',
    code: `const rtcConfig = await fetch('/api/rtc/config', {
  headers: { Authorization: \`Bearer \${token}\` },
}).then((r) => r.json());

const pc = new RTCPeerConnection(rtcConfig);
const stream = await navigator.mediaDevices.getUserMedia({ audio: true, video: mode === 'video' });
stream.getTracks().forEach((track) => pc.addTrack(track, stream));

pc.onicecandidate = (e) => {
  if (e.candidate) {
    socket.emit('webrtc:ice-candidate', { callId, targetUserId: peerId, candidate: e.candidate.toJSON() });
  }
};

socket.on('call:accepted', async ({ call }) => {
  const offer = await pc.createOffer();
  await pc.setLocalDescription(offer);
  socket.emit('webrtc:offer', { callId: call.id, targetUserId: peerId, sdp: offer });
});`,
  },
];

const METHOD_TEXT_COLOR: Record<string, string> = {
  GET: 'text-[#0369A1]',
  POST: 'text-[#15803D]',
  PATCH: 'text-[#B45309]',
  DELETE: 'text-[#B91C1C]',
};

export function DocsAndIntegrationView({
  mode: initialMode,
  standalone = false,
  onBackToAuth,
}: DocsAndIntegrationViewProps) {
  const [tab, setTab] = useState<'api' | 'integration'>(initialMode);
  const [restDocs, setRestDocs] = useState<ApiDocEndpoint[]>([]);
  const [socketDocs, setSocketDocs] = useState<SocketDocEvent[]>([]);
  const [health, setHealth] = useState<HealthResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [checkingHealth, setCheckingHealth] = useState(false);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [filterCategory, setFilterCategory] = useState<string>('All');

  useEffect(() => {
    setTab(initialMode);
  }, [initialMode]);

  useEffect(() => {
    let active = true;
    Promise.all([api.docs(), api.health()])
      .then(([docsRes, healthRes]) => {
        if (!active) return;
        setRestDocs(docsRes.rest);
        setSocketDocs(docsRes.socket);
        setHealth(healthRes);
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);

  const refreshHealth = async () => {
    setCheckingHealth(true);
    try {
      const h = await api.health();
      setHealth(h);
    } finally {
      setCheckingHealth(false);
    }
  };

  const copyText = async (id: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedId(id);
      setTimeout(() => setCopiedId((curr) => (curr === id ? null : curr)), 1600);
    } catch {
      // Clipboard API unavailable
    }
  };

  const categories = ['All', 'Auth & Users', 'Rooms & Messages', 'Voice & Video Media', 'Audio & Video Calls', 'System'];
  const visibleRest =
    filterCategory === 'All' ? restDocs : restDocs.filter((r) => r.category === filterCategory);

  const body = (
    <div className="max-w-5xl mx-auto px-6 py-8 space-y-8">
      <div className="flex flex-wrap items-start justify-between gap-4 border-b border-[#E2E8F0] pb-6">
        <div className="space-y-1.5">
          <h2 className="text-2xl font-bold tracking-tight text-[#0F172A]">
            {tab === 'api' ? 'Backend API & Socket.IO Reference' : 'Frontend Integration Guide'}
          </h2>
          <p className="text-sm text-[#64748B]">
            Full technical documentation mirrors <span className="font-mono text-[#334155]">README.md</span> in the project root.
          </p>
        </div>

        <div className="flex items-center gap-3">
          {standalone && (
            <div className="flex items-center gap-1 p-1 bg-[#F1F5F9] rounded-lg">
              <button
                type="button"
                onClick={() => setTab('api')}
                className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors cursor-pointer whitespace-nowrap ${
                  tab === 'api' ? 'bg-white text-[#0F172A] shadow-xs' : 'text-[#64748B]'
                }`}
              >
                API &amp; Socket Spec
              </button>
              <button
                type="button"
                onClick={() => setTab('integration')}
                className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors cursor-pointer whitespace-nowrap ${
                  tab === 'integration' ? 'bg-white text-[#0F172A] shadow-xs' : 'text-[#64748B]'
                }`}
              >
                Integration Guide
              </button>
            </div>
          )}

          <button
            type="button"
            onClick={refreshHealth}
            disabled={checkingHealth}
            className="h-9 px-3 text-xs font-medium text-[#0F172A] bg-white border border-[#CBD5E1] hover:bg-[#F1F5F9] rounded-lg flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${checkingHealth ? 'animate-spin' : ''}`} />
            Run Health Check
          </button>
        </div>
      </div>

      {health && (
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-6 border-b border-[#E2E8F0] pb-6">
          <div>
            <p className="text-xs text-[#64748B]">Server State</p>
            <p className="text-sm font-semibold text-[#15803D] mt-0.5 capitalize">{health.status}</p>
          </div>
          <div>
            <p className="text-xs text-[#64748B]">Uptime</p>
            <p className="text-sm font-mono tabular-nums font-medium text-[#0F172A] mt-0.5">
              {health.uptimeSec}s
            </p>
          </div>
          <div>
            <p className="text-xs text-[#64748B]">Connected Sockets</p>
            <p className="text-sm font-mono tabular-nums font-medium text-[#0F172A] mt-0.5">
              {health.connectedSockets}
            </p>
          </div>
          <div>
            <p className="text-xs text-[#64748B]">Capabilities</p>
            <p className="text-sm font-medium text-[#0F172A] mt-0.5">
              {health.capabilities.length} active modules
            </p>
          </div>
        </div>
      )}

      {tab === 'api' ? (
        loading ? (
          <div className="py-12 text-sm text-[#64748B]">Loading specification from /api/docs...</div>
        ) : (
          <div className="space-y-10">
            <section className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <h3 className="text-base font-semibold text-[#0F172A]">REST API Endpoints</h3>
                <div className="flex flex-wrap items-center gap-1 p-1 bg-[#F1F5F9] rounded-lg">
                  {categories.map((cat) => (
                    <button
                      key={cat}
                      type="button"
                      onClick={() => setFilterCategory(cat)}
                      className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors cursor-pointer whitespace-nowrap ${
                        filterCategory === cat
                          ? 'bg-white text-[#0F172A] shadow-xs'
                          : 'text-[#64748B] hover:text-[#0F172A]'
                      }`}
                    >
                      {cat}
                    </button>
                  ))}
                </div>
              </div>

              <div className="bg-white border border-[#E2E8F0] rounded-xl divide-y divide-[#E2E8F0] overflow-hidden">
                {visibleRest.map((ep) => {
                  const id = `${ep.method}-${ep.path}`;
                  const curl =
                    ep.method === 'GET'
                      ? `curl ${window.location.origin}${ep.path}${ep.authRequired ? ' -H "Authorization: Bearer TOKEN"' : ''}`
                      : `curl -X ${ep.method} ${window.location.origin}${ep.path}${ep.authRequired ? ' -H "Authorization: Bearer TOKEN"' : ''} -H "Content-Type: application/json" -d '${ep.requestBody ?? '{}'}'`;

                  return (
                    <div key={id} className="p-4 sm:p-5 space-y-2.5">
                      <div className="flex flex-wrap items-center justify-between gap-3">
                        <div className="flex items-center gap-3 min-w-0">
                          <span className={`text-xs font-mono font-semibold w-14 shrink-0 ${METHOD_TEXT_COLOR[ep.method] ?? 'text-[#0F172A]'}`}>
                            {ep.method}
                          </span>
                          <span className="text-sm font-mono text-[#0F172A] break-all">
                            {ep.path}
                          </span>
                          <span className="text-xs text-[#64748B] hidden sm:inline">
                            · {ep.authRequired ? 'Bearer Auth' : 'Public'}
                          </span>
                        </div>
                        <button
                          type="button"
                          onClick={() => copyText(id, curl)}
                          className="text-xs text-[#475569] hover:text-[#0F172A] flex items-center gap-1 cursor-pointer whitespace-nowrap shrink-0"
                        >
                          {copiedId === id ? <Check className="w-3.5 h-3.5 text-[#16A34A]" /> : <Copy className="w-3.5 h-3.5" />}
                          {copiedId === id ? 'Copied' : 'Copy cURL'}
                        </button>
                      </div>
                      <p className="text-sm text-[#475569]">{ep.summary}</p>
                      {ep.requestBody && (
                        <pre className="text-xs font-mono bg-[#F8FAFC] border border-[#E2E8F0] rounded-lg p-3 overflow-x-auto text-[#334155]">
                          {ep.requestBody}
                        </pre>
                      )}
                      <pre className="text-xs font-mono bg-[#0F172A] text-slate-200 rounded-lg p-3 overflow-x-auto">
                        {ep.responseExample}
                      </pre>
                    </div>
                  );
                })}
              </div>
            </section>

            <section className="space-y-4">
              <h3 className="text-base font-semibold text-[#0F172A]">Socket.IO Event Contract</h3>
              <div className="bg-white border border-[#E2E8F0] rounded-xl overflow-x-auto">
                <table className="w-full text-left border-collapse min-w-[680px]">
                  <thead>
                    <tr className="border-b border-[#E2E8F0] text-xs font-medium text-[#64748B]">
                      <th className="py-3 px-4">Event</th>
                      <th className="py-3 px-4">Direction</th>
                      <th className="py-3 px-4">Summary</th>
                      <th className="py-3 px-4">Payload</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#E2E8F0] text-sm">
                    {socketDocs.map((ev) => (
                      <tr key={ev.event} className="align-top hover:bg-[#F8FAFC]">
                        <td className="py-3 px-4 font-mono text-xs text-[#2563EB] whitespace-nowrap">
                          {ev.event}
                        </td>
                        <td className="py-3 px-4 text-xs text-[#475569] whitespace-nowrap">
                          {ev.direction}
                        </td>
                        <td className="py-3 px-4 text-xs text-[#334155] leading-relaxed">
                          {ev.summary}
                        </td>
                        <td className="py-3 px-4 font-mono text-xs text-[#475569] max-w-[260px] break-words">
                          {ev.payload}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>
          </div>
        )
      ) : (
        <div className="space-y-6">
          {INTEGRATION_SNIPPETS.map((section) => {
            const id = section.title;
            return (
              <div key={id} className="bg-white border border-[#E2E8F0] rounded-xl p-5 space-y-3">
                <div className="flex items-start justify-between gap-4">
                  <div className="space-y-1">
                    <h3 className="text-base font-semibold text-[#0F172A]">{section.title}</h3>
                    <p className="text-sm text-[#475569] leading-relaxed">{section.summary}</p>
                  </div>
                  <button
                    type="button"
                    onClick={() => copyText(id, section.code)}
                    className="h-8 px-3 text-xs font-medium text-[#475569] border border-[#CBD5E1] hover:bg-[#F1F5F9] rounded-lg flex items-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0"
                  >
                    {copiedId === id ? <Check className="w-3.5 h-3.5 text-[#16A34A]" /> : <Copy className="w-3.5 h-3.5" />}
                    {copiedId === id ? 'Copied' : 'Copy Code'}
                  </button>
                </div>
                <pre className="text-xs font-mono bg-[#0F172A] text-slate-200 rounded-lg p-4 overflow-x-auto leading-relaxed">
                  {section.code}
                </pre>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );

  if (standalone) {
    return (
      <div className="min-h-screen bg-[#F8FAFC] flex flex-col">
        <header className="h-16 border-b border-[#E2E8F0] bg-white px-6 lg:px-10 flex items-center justify-between gap-8">
          <span className="text-lg font-bold tracking-tight text-[#0F172A] whitespace-nowrap shrink-0">
            RelayChat
          </span>
          <button
            type="button"
            onClick={onBackToAuth}
            className="px-4 py-2 text-xs font-medium text-white bg-[#2563EB] hover:bg-[#1D4ED8] rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            Sign In to Test Client
          </button>
        </header>
        <div className="flex-1 overflow-y-auto">{body}</div>
      </div>
    );
  }

  return <div className="h-full overflow-y-auto bg-[#F8FAFC]">{body}</div>;
}
