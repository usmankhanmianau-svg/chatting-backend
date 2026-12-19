import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ChangeEvent,
  type FormEvent,
} from 'react';
import { io, type Socket } from 'socket.io-client';
import {
  BookOpen,
  Check,
  CheckCheck,
  Code2,
  CornerUpLeft,
  Hash,
  LogOut,
  MessageSquare,
  Mic,
  Pencil,
  Phone,
  PhoneCall,
  Plus,
  Search,
  Send,
  Square,
  Terminal,
  Trash2,
  Video,
  X,
} from 'lucide-react';
import { api, formatBytes, formatClock, formatDuration } from '../lib/api';
import type {
  CallMode,
  CallRecord,
  Message,
  MessageType,
  PublicUser,
  RoomSummary,
  SocketLogEntry,
} from '../types/chat';
import { CallOverlay } from './CallOverlay';
import { DocsAndIntegrationView } from './DocsAndIntegrationView';
import { VoiceMessagePlayer } from './VoiceMessagePlayer';

interface ChatWorkspaceProps {
  token: string;
  currentUser: PublicUser;
  onSignOut: () => void;
}

type NavTab = 'chats' | 'calls' | 'api' | 'integration';

const QUICK_REACTIONS = ['👍', '❤️', '🔥', '😂'];

const PRESENCE_LABEL: Record<PublicUser['presence'], string> = {
  online: 'Online',
  away: 'Away',
  'in-call': 'In call',
  offline: 'Offline',
};

const PRESENCE_TEXT_CLASS: Record<PublicUser['presence'], string> = {
  online: 'text-[#15803D]',
  away: 'text-[#B45309]',
  'in-call': 'text-[#2563EB]',
  offline: 'text-[#64748B]',
};

export function ChatWorkspace({ token, currentUser, onSignOut }: ChatWorkspaceProps) {
  const [navTab, setNavTab] = useState<NavTab>('chats');
  const [me, setMe] = useState<PublicUser>(currentUser);
  const [users, setUsers] = useState<PublicUser[]>([]);
  const [rooms, setRooms] = useState<RoomSummary[]>([]);
  const [activeRoomId, setActiveRoomId] = useState<string>('room-general');
  const [messagesByRoom, setMessagesByRoom] = useState<Record<string, Message[]>>({});
  const [typingByRoom, setTypingByRoom] = useState<Record<string, string[]>>({});
  const [callHistory, setCallHistory] = useState<CallRecord[]>([]);
  const [socketConnected, setSocketConnected] = useState(false);

  // Composer state
  const [composerText, setComposerText] = useState('');
  const [replyTo, setReplyTo] = useState<Message | null>(null);
  const [editingMsg, setEditingMsg] = useState<Message | null>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [typeFilter, setTypeFilter] = useState<'all' | MessageType>('all');
  const [uploadingMedia, setUploadingMedia] = useState(false);
  const [toastError, setToastError] = useState<string | null>(null);

  // Voice recording state
  const [isRecordingVoice, setIsRecordingVoice] = useState(false);
  const [recordingSec, setRecordingSec] = useState(0);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const recordChunksRef = useRef<BlobPart[]>([]);
  const recordTimerRef = useRef<number | null>(null);
  const recordStartRef = useRef<number>(0);
  const recordStreamRef = useRef<MediaStream | null>(null);
  const audioContextRef = useRef<AudioContext | null>(null);
  const waveformSamplesRef = useRef<number[]>([]);
  const videoInputRef = useRef<HTMLInputElement | null>(null);

  // Room creation dialog
  const [showNewRoomModal, setShowNewRoomModal] = useState(false);
  const [newRoomName, setNewRoomName] = useState('');
  const [newRoomDesc, setNewRoomDesc] = useState('');

  // Socket event inspector drawer (collapsed by default)
  const [showInspector, setShowInspector] = useState(false);
  const [socketLogs, setSocketLogs] = useState<SocketLogEntry[]>([]);

  // WebRTC call state
  const [incomingCall, setIncomingCall] = useState<{ call: CallRecord; caller: PublicUser } | null>(null);
  const [activeCall, setActiveCall] = useState<CallRecord | null>(null);
  const [callPeerId, setCallPeerId] = useState<string | null>(null);
  const [callStateLabel, setCallStateLabel] = useState<string>('Connecting...');
  const [callElapsedSec, setCallElapsedSec] = useState(0);
  const [localStream, setLocalStream] = useState<MediaStream | null>(null);
  const [remoteStream, setRemoteStream] = useState<MediaStream | null>(null);
  const [audioEnabled, setAudioEnabled] = useState(true);
  const [videoEnabled, setVideoEnabled] = useState(true);
  const [screenSharing, setScreenSharing] = useState(false);
  const [peerMediaState, setPeerMediaState] = useState({
    audioEnabled: true,
    videoEnabled: true,
    screenSharing: false,
  });

  const socketRef = useRef<Socket | null>(null);
  const pcRef = useRef<RTCPeerConnection | null>(null);
  const localStreamRef = useRef<MediaStream | null>(null);
  const screenTrackRef = useRef<MediaStreamTrack | null>(null);
  const activeCallRef = useRef<CallRecord | null>(null);
  const callPeerIdRef = useRef<string | null>(null);
  const pendingCandidatesRef = useRef<RTCIceCandidateInit[]>([]);
  const typingTimeoutRef = useRef<number | null>(null);
  const activeRoomIdRef = useRef(activeRoomId);
  const messagesEndRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    activeRoomIdRef.current = activeRoomId;
  }, [activeRoomId]);

  useEffect(() => {
    activeCallRef.current = activeCall;
  }, [activeCall]);

  useEffect(() => {
    callPeerIdRef.current = callPeerId;
  }, [callPeerId]);

  const showError = useCallback((msg: string) => {
    setToastError(msg);
    window.setTimeout(() => {
      setToastError((curr) => (curr === msg ? null : curr));
    }, 4500);
  }, []);

  const appendLog = useCallback((direction: 'in' | 'out', event: string, payload: unknown) => {
    setSocketLogs((prev) => [
      {
        id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        direction,
        event,
        payload,
        at: new Date().toISOString(),
      },
      ...prev.slice(0, 79),
    ]);
  }, []);

  const userMap = useMemo(() => {
    const map = new Map<string, PublicUser>();
    map.set(me.id, me);
    for (const u of users) map.set(u.id, u);
    return map;
  }, [users, me]);

  const activeRoom = useMemo(
    () => rooms.find((r) => r.id === activeRoomId) ?? null,
    [rooms, activeRoomId],
  );

  const activeMessages = useMemo(() => {
    const raw = messagesByRoom[activeRoomId] ?? [];
    return raw.filter((m) => {
      if (typeFilter !== 'all' && m.type !== typeFilter) return false;
      if (searchQuery.trim()) {
        const q = searchQuery.trim().toLowerCase();
        const matchesText = !m.deletedAt && m.content.toLowerCase().includes(q);
        const matchesFile = m.media?.originalName.toLowerCase().includes(q);
        return matchesText || matchesFile;
      }
      return true;
    });
  }, [messagesByRoom, activeRoomId, typeFilter, searchQuery]);

  // Call duration clock
  useEffect(() => {
    if (!activeCall || activeCall.status !== 'active') {
      setCallElapsedSec(0);
      return;
    }
    const base = activeCall.answeredAt ? new Date(activeCall.answeredAt).getTime() : Date.now();
    const tick = () => setCallElapsedSec(Math.max(0, Math.floor((Date.now() - base) / 1000)));
    tick();
    const id = window.setInterval(tick, 1000);
    return () => window.clearInterval(id);
  }, [activeCall]);

  // Auto-scroll when new messages land in active room
  useEffect(() => {
    if (navTab === 'chats') {
      messagesEndRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
    }
  }, [activeMessages.length, activeRoomId, navTab]);

  // WebRTC cleanup helper
  const cleanupCallResources = useCallback(() => {
    if (pcRef.current) {
      pcRef.current.onicecandidate = null;
      pcRef.current.ontrack = null;
      pcRef.current.onconnectionstatechange = null;
      pcRef.current.close();
      pcRef.current = null;
    }
    if (screenTrackRef.current) {
      screenTrackRef.current.stop();
      screenTrackRef.current = null;
    }
    if (localStreamRef.current) {
      localStreamRef.current.getTracks().forEach((t) => t.stop());
      localStreamRef.current = null;
    }
    pendingCandidatesRef.current = [];
    setLocalStream(null);
    setRemoteStream(null);
    setScreenSharing(false);
    setAudioEnabled(true);
    setVideoEnabled(true);
    setPeerMediaState({ audioEnabled: true, videoEnabled: true, screenSharing: false });
    setActiveCall(null);
    setCallPeerId(null);
    setIncomingCall(null);
  }, []);

  const refreshCallHistory = useCallback(async () => {
    try {
      const res = await api.callHistory(token);
      setCallHistory(res.calls);
    } catch {
      // Ignore transient refresh failure
    }
  }, [token]);

  const loadRoomMessages = useCallback(
    async (roomId: string) => {
      try {
        const res = await api.listMessages(token, roomId, { limit: 100 });
        setMessagesByRoom((prev) => ({
          ...prev,
          [roomId]: res.messages,
        }));
        const lastMsg = res.messages[res.messages.length - 1];
        if (lastMsg && socketRef.current?.connected) {
          socketRef.current.emit('message:read', { roomId, upToMessageId: lastMsg.id });
        }
      } catch (err) {
        showError(err instanceof Error ? err.message : 'Could not load messages.');
      }
    },
    [token, showError],
  );

  // Create RTCPeerConnection configured from backend ICE endpoint
  const ensurePeerConnection = useCallback(
    async (callId: string, peerId: string, mode: CallMode): Promise<RTCPeerConnection> => {
      if (pcRef.current) return pcRef.current;

      const rtcConfig = await api.rtcConfig(token);
      const pc = new RTCPeerConnection(rtcConfig);
      pcRef.current = pc;

      const remote = new MediaStream();
      setRemoteStream(remote);

      pc.ontrack = (event) => {
        event.streams[0]?.getTracks().forEach((track) => {
          remote.addTrack(track);
        });
        setRemoteStream(new MediaStream(remote.getTracks()));
      };

      pc.onicecandidate = (event) => {
        if (event.candidate && socketRef.current) {
          const payload = {
            callId,
            targetUserId: peerId,
            candidate: event.candidate.toJSON(),
          };
          socketRef.current.emit('webrtc:ice-candidate', payload);
          appendLog('out', 'webrtc:ice-candidate', { callId, targetUserId: peerId });
        }
      };

      pc.onconnectionstatechange = () => {
        const state = pc.connectionState;
        if (state === 'connected') setCallStateLabel('Connected');
        else if (state === 'connecting') setCallStateLabel('Connecting...');
        else if (state === 'disconnected' || state === 'failed') setCallStateLabel('Reconnecting...');
      };

      try {
        const stream = await navigator.mediaDevices.getUserMedia({
          audio: true,
          video: mode === 'video',
        });
        localStreamRef.current = stream;
        setLocalStream(stream);
        setAudioEnabled(true);
        setVideoEnabled(mode === 'video');
        stream.getTracks().forEach((track) => pc.addTrack(track, stream));
      } catch {
        showError('Microphone or camera access was denied. Joining with receive-only media.');
        setAudioEnabled(false);
        setVideoEnabled(false);
      }

      return pc;
    },
    [token, appendLog, showError],
  );

  // Initial REST hydration
  useEffect(() => {
    let active = true;
    Promise.all([api.listUsers(token), api.listRooms(token), api.callHistory(token)])
      .then(([usersRes, roomsRes, callsRes]) => {
        if (!active) return;
        setUsers(usersRes.users);
        setRooms(roomsRes.rooms);
        setCallHistory(callsRes.calls);
        const initialRoom =
          roomsRes.rooms.find((r) => r.id === 'room-general') ?? roomsRes.rooms[0];
        if (initialRoom) {
          setActiveRoomId(initialRoom.id);
          void loadRoomMessages(initialRoom.id);
        }
      })
      .catch((err) => {
        if (active) showError(err instanceof Error ? err.message : 'Failed to load workspace.');
      });

    return () => {
      active = false;
    };
  }, [token, loadRoomMessages, showError]);

  // Connect Socket.IO with Bearer handshake auth
  useEffect(() => {
    const socket = io(window.location.origin, {
      auth: { token },
      transports: ['websocket', 'polling'],
      reconnection: true,
    });
    socketRef.current = socket;

    socket.on('connect', () => {
      setSocketConnected(true);
      appendLog('in', 'connect', { socketId: socket.id });
    });

    socket.on('disconnect', (reason) => {
      setSocketConnected(false);
      appendLog('in', 'disconnect', { reason });
    });

    socket.on('presence:list', (payload: { users: PublicUser[] }) => {
      setUsers(payload.users);
      appendLog('in', 'presence:list', { count: payload.users.length });
    });

    socket.on(
      'presence:update',
      (payload: { userId: string; presence: PublicUser['presence']; lastSeenAt: string }) => {
        setUsers((prev) =>
          prev.map((u) =>
            u.id === payload.userId
              ? { ...u, presence: payload.presence, lastSeenAt: payload.lastSeenAt }
              : u,
          ),
        );
        if (payload.userId === currentUser.id) {
          setMe((prev) => ({ ...prev, presence: payload.presence }));
        }
        appendLog('in', 'presence:update', payload);
      },
    );

    socket.on('user:registered', ({ user }: { user: PublicUser }) => {
      setUsers((prev) => (prev.some((u) => u.id === user.id) ? prev : [...prev, user]));
      appendLog('in', 'user:registered', { username: user.username });
    });

    socket.on('user:updated', ({ user }: { user: PublicUser }) => {
      setUsers((prev) => prev.map((u) => (u.id === user.id ? user : u)));
      if (user.id === currentUser.id) setMe(user);
    });

    socket.on('room:created', ({ room }: { room: RoomSummary }) => {
      setRooms((prev) => {
        if (prev.some((r) => r.id === room.id)) return prev;
        return [room, ...prev];
      });
      socket.emit('room:join', { roomId: room.id });
      appendLog('in', 'room:created', { id: room.id, name: room.name });
    });

    socket.on('room:member-joined', (payload: { roomId: string; memberIds: string[] }) => {
      setRooms((prev) =>
        prev.map((r) => (r.id === payload.roomId ? { ...r, memberIds: payload.memberIds } : r)),
      );
    });

    socket.on('room:member-left', (payload: { roomId: string; memberIds: string[] }) => {
      setRooms((prev) =>
        prev.map((r) => (r.id === payload.roomId ? { ...r, memberIds: payload.memberIds } : r)),
      );
    });

    socket.on('message:new', ({ message }: { message: Message }) => {
      setMessagesByRoom((prev) => {
        const list = prev[message.roomId] ?? [];
        if (list.some((m) => m.id === message.id)) return prev; // Idempotent guard
        return { ...prev, [message.roomId]: [...list, message] };
      });
      setRooms((prev) =>
        prev
          .map((r) =>
            r.id === message.roomId
              ? {
                  ...r,
                  lastMessage: message,
                  updatedAt: message.createdAt,
                  unreadCount:
                    message.roomId === activeRoomIdRef.current || message.senderId === currentUser.id
                      ? 0
                      : r.unreadCount + 1,
                }
              : r,
          )
          .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)),
      );
      if (message.roomId === activeRoomIdRef.current && message.senderId !== currentUser.id) {
        socket.emit('message:read', { roomId: message.roomId, upToMessageId: message.id });
      }
      appendLog('in', 'message:new', { id: message.id, type: message.type, roomId: message.roomId });
    });

    socket.on('message:updated', ({ message }: { message: Message }) => {
      setMessagesByRoom((prev) => ({
        ...prev,
        [message.roomId]: (prev[message.roomId] ?? []).map((m) =>
          m.id === message.id ? message : m,
        ),
      }));
      appendLog('in', 'message:updated', { id: message.id });
    });

    socket.on(
      'message:deleted',
      (payload: { messageId: string; roomId: string; deletedAt: string }) => {
        setMessagesByRoom((prev) => ({
          ...prev,
          [payload.roomId]: (prev[payload.roomId] ?? []).map((m) =>
            m.id === payload.messageId
              ? { ...m, content: '', media: undefined, deletedAt: payload.deletedAt }
              : m,
          ),
        }));
        appendLog('in', 'message:deleted', payload);
      },
    );

    socket.on(
      'message:reacted',
      (payload: { messageId: string; roomId: string; reactions: Message['reactions'] }) => {
        setMessagesByRoom((prev) => ({
          ...prev,
          [payload.roomId]: (prev[payload.roomId] ?? []).map((m) =>
            m.id === payload.messageId ? { ...m, reactions: payload.reactions } : m,
          ),
        }));
      },
    );

    socket.on(
      'message:read-receipt',
      (payload: { roomId: string; userId: string; messageIds: string[] }) => {
        const idSet = new Set(payload.messageIds);
        setMessagesByRoom((prev) => ({
          ...prev,
          [payload.roomId]: (prev[payload.roomId] ?? []).map((m) =>
            idSet.has(m.id) && !m.readBy.includes(payload.userId)
              ? { ...m, readBy: [...m.readBy, payload.userId] }
              : m,
          ),
        }));
      },
    );

    socket.on('typing:start', ({ roomId, userId }: { roomId: string; userId: string }) => {
      if (userId === currentUser.id) return;
      setTypingByRoom((prev) => {
        const curr = prev[roomId] ?? [];
        if (curr.includes(userId)) return prev;
        return { ...prev, [roomId]: [...curr, userId] };
      });
    });

    socket.on('typing:stop', ({ roomId, userId }: { roomId: string; userId: string }) => {
      setTypingByRoom((prev) => ({
        ...prev,
        [roomId]: (prev[roomId] ?? []).filter((id) => id !== userId),
      }));
    });

    // ---- WebRTC Signaling Handlers ----

    socket.on('call:incoming', (payload: { call: CallRecord; caller: PublicUser }) => {
      appendLog('in', 'call:incoming', { callId: payload.call.id, mode: payload.call.mode });
      setIncomingCall(payload);
    });

    socket.on('call:accepted', async (payload: { call: CallRecord; acceptedBy: string }) => {
      appendLog('in', 'call:accepted', { callId: payload.call.id });
      setActiveCall(payload.call);
      setCallStateLabel('Connecting media...');

      // Caller creates the SDP offer once callee accepts
      if (payload.call.callerId === currentUser.id && payload.acceptedBy) {
        try {
          const pc = await ensurePeerConnection(
            payload.call.id,
            payload.acceptedBy,
            payload.call.mode,
          );
          const offer = await pc.createOffer();
          await pc.setLocalDescription(offer);
          socket.emit('webrtc:offer', {
            callId: payload.call.id,
            targetUserId: payload.acceptedBy,
            sdp: offer,
          });
          appendLog('out', 'webrtc:offer', { callId: payload.call.id });
        } catch (err) {
          showError(err instanceof Error ? err.message : 'Failed to negotiate call offer.');
        }
      }
    });

    socket.on('call:rejected', (payload: { call: CallRecord; reason?: string }) => {
      appendLog('in', 'call:rejected', { callId: payload.call.id, reason: payload.reason });
      showError('Call declined.');
      cleanupCallResources();
      void refreshCallHistory();
    });

    socket.on('call:ended', (payload: { call: CallRecord; reason?: string }) => {
      appendLog('in', 'call:ended', { callId: payload.call.id, reason: payload.reason });
      cleanupCallResources();
      void refreshCallHistory();
    });

    socket.on(
      'webrtc:offer',
      async (payload: {
        callId: string;
        fromUserId: string;
        sdp: RTCSessionDescriptionInit;
      }) => {
        appendLog('in', 'webrtc:offer', { callId: payload.callId });
        const call = activeCallRef.current;
        const mode: CallMode = call?.mode ?? 'video';
        try {
          const pc = await ensurePeerConnection(payload.callId, payload.fromUserId, mode);
          await pc.setRemoteDescription(new RTCSessionDescription(payload.sdp));
          for (const queued of pendingCandidatesRef.current) {
            await pc.addIceCandidate(new RTCIceCandidate(queued)).catch(() => undefined);
          }
          pendingCandidatesRef.current = [];
          const answer = await pc.createAnswer();
          await pc.setLocalDescription(answer);
          socket.emit('webrtc:answer', {
            callId: payload.callId,
            targetUserId: payload.fromUserId,
            sdp: answer,
          });
          appendLog('out', 'webrtc:answer', { callId: payload.callId });
        } catch (err) {
          showError(err instanceof Error ? err.message : 'Failed to answer call.');
        }
      },
    );

    socket.on(
      'webrtc:answer',
      async (payload: { callId: string; fromUserId: string; sdp: RTCSessionDescriptionInit }) => {
        appendLog('in', 'webrtc:answer', { callId: payload.callId });
        const pc = pcRef.current;
        if (!pc) return;
        try {
          await pc.setRemoteDescription(new RTCSessionDescription(payload.sdp));
          for (const queued of pendingCandidatesRef.current) {
            await pc.addIceCandidate(new RTCIceCandidate(queued)).catch(() => undefined);
          }
          pendingCandidatesRef.current = [];
        } catch {
          // Ignore stale SDP answer
        }
      },
    );

    socket.on(
      'webrtc:ice-candidate',
      async (payload: { callId: string; fromUserId: string; candidate: RTCIceCandidateInit }) => {
        const pc = pcRef.current;
        if (pc && pc.remoteDescription) {
          await pc.addIceCandidate(new RTCIceCandidate(payload.candidate)).catch(() => undefined);
        } else {
          pendingCandidatesRef.current.push(payload.candidate);
        }
      },
    );

    socket.on(
      'call:media-state',
      (payload: { audioEnabled: boolean; videoEnabled: boolean; screenSharing: boolean }) => {
        setPeerMediaState(payload);
      },
    );

    socket.on('call:switch-mode', async (payload: { callId: string; mode: CallMode }) => {
      setActiveCall((prev) => (prev && prev.id === payload.callId ? { ...prev, mode: payload.mode } : prev));
      if (payload.mode === 'video' && pcRef.current && localStreamRef.current) {
        const hasVideo = localStreamRef.current.getVideoTracks().length > 0;
        if (!hasVideo) {
          try {
            const camStream = await navigator.mediaDevices.getUserMedia({ video: true });
            const camTrack = camStream.getVideoTracks()[0];
            if (camTrack) {
              localStreamRef.current.addTrack(camTrack);
              pcRef.current.addTrack(camTrack, localStreamRef.current);
              setLocalStream(new MediaStream(localStreamRef.current.getTracks()));
              setVideoEnabled(true);
            }
          } catch {
            // Camera denied
          }
        }
      }
    });

    return () => {
      cleanupCallResources();
      socket.disconnect();
      socketRef.current = null;
    };
  }, [
    token,
    currentUser.id,
    appendLog,
    cleanupCallResources,
    ensurePeerConnection,
    refreshCallHistory,
    showError,
  ]);

  // Select room handler
  const handleSelectRoom = async (room: RoomSummary) => {
    setActiveRoomId(room.id);
    setNavTab('chats');
    setReplyTo(null);
    setEditingMsg(null);
    setRooms((prev) => prev.map((r) => (r.id === room.id ? { ...r, unreadCount: 0 } : r)));

    if (!room.memberIds.includes(me.id)) {
      try {
        await api.joinRoom(token, room.id);
        setRooms((prev) =>
          prev.map((r) =>
            r.id === room.id ? { ...r, memberIds: [...r.memberIds, me.id] } : r,
          ),
        );
      } catch (err) {
        showError(err instanceof Error ? err.message : 'Unable to join room.');
      }
    }

    socketRef.current?.emit('room:join', { roomId: room.id });
    if (!messagesByRoom[room.id]) {
      await loadRoomMessages(room.id);
    }
  };

  // Start/open a direct 1:1 conversation
  const handleStartDM = async (target: PublicUser) => {
    try {
      const { room } = await api.createRoom(token, {
        name: target.displayName,
        description: `Direct conversation with @${target.username}`,
        type: 'direct',
        memberIds: [target.id],
      });
      setRooms((prev) => (prev.some((r) => r.id === room.id) ? prev : [room, ...prev]));
      await handleSelectRoom(room);
    } catch (err) {
      showError(err instanceof Error ? err.message : 'Could not open direct message.');
    }
  };

  // Create group room
  const handleCreateRoom = async (e: FormEvent) => {
    e.preventDefault();
    if (!newRoomName.trim()) return;
    try {
      const { room } = await api.createRoom(token, {
        name: newRoomName.trim().toLowerCase().replace(/\s+/g, '-'),
        description: newRoomDesc.trim(),
        type: 'group',
      });
      setRooms((prev) => (prev.some((r) => r.id === room.id) ? prev : [room, ...prev]));
      setNewRoomName('');
      setNewRoomDesc('');
      setShowNewRoomModal(false);
      await handleSelectRoom(room);
    } catch (err) {
      showError(err instanceof Error ? err.message : 'Failed to create room.');
    }
  };

  // Send or edit text message
  const handleSendText = (e: FormEvent) => {
    e.preventDefault();
    const content = composerText.trim();
    if (!content || !socketRef.current) return;

    if (editingMsg) {
      socketRef.current.emit(
        'message:edit',
        { messageId: editingMsg.id, content },
        (ack: { ok: boolean; error?: string }) => {
          if (!ack.ok) showError(ack.error ?? 'Could not edit message.');
        },
      );
      setEditingMsg(null);
      setComposerText('');
      return;
    }

    const payload = {
      roomId: activeRoomId,
      type: 'text' as const,
      content,
      clientMessageId: crypto.randomUUID(),
      replyToId: replyTo?.id,
    };

    socketRef.current.emit('message:send', payload, (ack: { ok: boolean; error?: string }) => {
      if (!ack.ok) showError(ack.error ?? 'Failed to send message.');
    });
    appendLog('out', 'message:send', { roomId: payload.roomId, type: 'text' });
    socketRef.current.emit('typing:stop', { roomId: activeRoomId });
    setComposerText('');
    setReplyTo(null);
  };

  const handleTypingChange = (value: string) => {
    setComposerText(value);
    if (!socketRef.current) return;
    socketRef.current.emit('typing:start', { roomId: activeRoomId });
    if (typingTimeoutRef.current) window.clearTimeout(typingTimeoutRef.current);
    typingTimeoutRef.current = window.setTimeout(() => {
      socketRef.current?.emit('typing:stop', { roomId: activeRoomId });
    }, 1500);
  };

  // Voice recording with real waveform capture
  const stopVoiceRecording = useCallback((cancel = false) => {
    if (recordTimerRef.current) {
      window.clearInterval(recordTimerRef.current);
      recordTimerRef.current = null;
    }
    const recorder = mediaRecorderRef.current;
    if (recorder && recorder.state !== 'inactive') {
      if (cancel) {
        recorder.ondataavailable = null;
        recorder.onstop = null;
        recorder.stop();
        recordStreamRef.current?.getTracks().forEach((t) => t.stop());
      } else {
        recorder.stop();
      }
    }
    if (audioContextRef.current) {
      audioContextRef.current.close().catch(() => undefined);
      audioContextRef.current = null;
    }
    setIsRecordingVoice(false);
    setRecordingSec(0);
  }, []);

  const startVoiceRecording = async () => {
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      recordStreamRef.current = stream;
      recordChunksRef.current = [];
      waveformSamplesRef.current = [];
      recordStartRef.current = Date.now();

      const mimeType = MediaRecorder.isTypeSupported('audio/webm;codecs=opus')
        ? 'audio/webm;codecs=opus'
        : MediaRecorder.isTypeSupported('audio/webm')
          ? 'audio/webm'
          : '';
      const recorder = mimeType
        ? new MediaRecorder(stream, { mimeType })
        : new MediaRecorder(stream);
      mediaRecorderRef.current = recorder;

      // Capture real amplitude samples for waveform display
      try {
        const ctx = new AudioContext();
        audioContextRef.current = ctx;
        const src = ctx.createMediaStreamSource(stream);
        const analyser = ctx.createAnalyser();
        analyser.fftSize = 64;
        src.connect(analyser);
        const buf = new Uint8Array(analyser.frequencyBinCount);
        recordTimerRef.current = window.setInterval(() => {
          analyser.getByteFrequencyData(buf);
          const avg = buf.reduce((a, b) => a + b, 0) / Math.max(1, buf.length);
          waveformSamplesRef.current.push(Math.min(1, Math.max(0.12, avg / 160)));
          setRecordingSec(Math.floor((Date.now() - recordStartRef.current) / 1000));
        }, 180);
      } catch {
        recordTimerRef.current = window.setInterval(() => {
          setRecordingSec(Math.floor((Date.now() - recordStartRef.current) / 1000));
        }, 500);
      }

      recorder.ondataavailable = (e) => {
        if (e.data.size > 0) recordChunksRef.current.push(e.data);
      };

      recorder.onstop = async () => {
        stream.getTracks().forEach((t) => t.stop());
        const durationSec = Math.max(0.5, (Date.now() - recordStartRef.current) / 1000);
        const blob = new Blob(recordChunksRef.current, { type: recorder.mimeType || 'audio/webm' });
        if (blob.size < 200) return;

        // Downsample waveform to 28 bars
        const raw = waveformSamplesRef.current;
        const bars: number[] = [];
        const target = 28;
        if (raw.length > 0) {
          for (let i = 0; i < target; i += 1) {
            const idx = Math.min(raw.length - 1, Math.floor((i / target) * raw.length));
            bars.push(Number(raw[idx].toFixed(2)));
          }
        }

        setUploadingMedia(true);
        try {
          const { media } = await api.uploadVoice(token, blob, durationSec, bars, 'voice-message.webm');
          socketRef.current?.emit('message:send', {
            roomId: activeRoomIdRef.current,
            type: 'voice',
            content: 'Voice message',
            clientMessageId: crypto.randomUUID(),
            replyToId: replyTo?.id,
            media,
          });
          appendLog('out', 'message:send', { type: 'voice', sizeBytes: media.sizeBytes });
          setReplyTo(null);
        } catch (err) {
          showError(err instanceof Error ? err.message : 'Failed to upload voice message.');
        } finally {
          setUploadingMedia(false);
        }
      };

      recorder.start();
      setIsRecordingVoice(true);
    } catch {
      showError('Microphone permission is required to record voice messages.');
    }
  };

  // Video file upload
  const handleVideoFileSelect = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    setUploadingMedia(true);
    try {
      const { media } = await api.uploadVideo(token, file, file.name);
      socketRef.current?.emit('message:send', {
        roomId: activeRoomIdRef.current,
        type: 'video',
        content: file.name,
        clientMessageId: crypto.randomUUID(),
        replyToId: replyTo?.id,
        media,
      });
      appendLog('out', 'message:send', { type: 'video', sizeBytes: media.sizeBytes });
      setReplyTo(null);
    } catch (err) {
      showError(err instanceof Error ? err.message : 'Failed to upload video message.');
    } finally {
      setUploadingMedia(false);
    }
  };

  // WebRTC Call Initiation
  const initiateCall = (targetUser: PublicUser, mode: CallMode, roomId?: string) => {
    if (!socketRef.current) return;
    if (targetUser.id === me.id) return;
    const callRoomId = roomId ?? activeRoomId;

    socketRef.current.emit(
      'call:initiate',
      { roomId: callRoomId, calleeId: targetUser.id, mode },
      (ack: { ok: boolean; call?: CallRecord; error?: string }) => {
        if (!ack.ok || !ack.call) {
          showError(ack.error ?? 'Could not initiate call.');
          return;
        }
        setActiveCall(ack.call);
        setCallPeerId(targetUser.id);
        setCallStateLabel('Ringing...');
        appendLog('out', 'call:initiate', { calleeId: targetUser.id, mode });
      },
    );
  };

  const callActiveRoomPeer = (mode: CallMode) => {
    if (!activeRoom) return;
    const peerId = activeRoom.memberIds.find((id) => id !== me.id);
    if (!peerId) {
      showError('Invite or sign in with another user in a second tab to place a call.');
      return;
    }
    const peer = userMap.get(peerId);
    if (!peer) {
      showError('No other participant found in this room.');
      return;
    }
    initiateCall(peer, mode, activeRoom.id);
  };

  const handleAcceptIncoming = () => {
    if (!incomingCall || !socketRef.current) return;
    const { call, caller } = incomingCall;
    setActiveCall(call);
    setCallPeerId(caller.id);
    setCallStateLabel('Answering...');
    setIncomingCall(null);
    socketRef.current.emit('call:accept', { callId: call.id }, (ack: { ok: boolean; error?: string }) => {
      if (!ack.ok) {
        showError(ack.error ?? 'Could not accept call.');
        cleanupCallResources();
      }
    });
    appendLog('out', 'call:accept', { callId: call.id });
  };

  const handleRejectIncoming = () => {
    if (!incomingCall || !socketRef.current) return;
    socketRef.current.emit('call:reject', { callId: incomingCall.call.id, reason: 'declined' });
    setIncomingCall(null);
  };

  const handleHangup = () => {
    if (!activeCall || !socketRef.current) {
      cleanupCallResources();
      return;
    }
    const event = activeCall.status === 'ringing' && activeCall.callerId === me.id
      ? 'call:cancel'
      : 'call:end';
    socketRef.current.emit(event, { callId: activeCall.id, reason: 'hangup' });
    cleanupCallResources();
    void refreshCallHistory();
  };

  const handleToggleAudio = () => {
    const next = !audioEnabled;
    localStreamRef.current?.getAudioTracks().forEach((t) => {
      t.enabled = next;
    });
    setAudioEnabled(next);
    if (activeCall) {
      socketRef.current?.emit('call:media-state', {
        callId: activeCall.id,
        audioEnabled: next,
        videoEnabled,
        screenSharing,
      });
    }
  };

  const handleToggleVideo = () => {
    const next = !videoEnabled;
    localStreamRef.current?.getVideoTracks().forEach((t) => {
      t.enabled = next;
    });
    setVideoEnabled(next);
    if (activeCall) {
      socketRef.current?.emit('call:media-state', {
        callId: activeCall.id,
        audioEnabled,
        videoEnabled: next,
        screenSharing,
      });
    }
  };

  const handleToggleScreenShare = async () => {
    const pc = pcRef.current;
    if (!pc || !activeCall) return;

    if (screenSharing) {
      screenTrackRef.current?.stop();
      screenTrackRef.current = null;
      const camTrack = localStreamRef.current?.getVideoTracks()[0];
      const sender = pc.getSenders().find((s) => s.track?.kind === 'video');
      if (sender && camTrack) await sender.replaceTrack(camTrack);
      setScreenSharing(false);
      setLocalStream(localStreamRef.current ? new MediaStream(localStreamRef.current.getTracks()) : null);
      socketRef.current?.emit('call:media-state', {
        callId: activeCall.id,
        audioEnabled,
        videoEnabled,
        screenSharing: false,
      });
      return;
    }

    try {
      const display = await navigator.mediaDevices.getDisplayMedia({ video: true });
      const track = display.getVideoTracks()[0];
      if (!track) return;
      screenTrackRef.current = track;
      const sender = pc.getSenders().find((s) => s.track?.kind === 'video');
      if (sender) {
        await sender.replaceTrack(track);
      } else {
        pc.addTrack(track, display);
      }
      track.onended = () => {
        void handleToggleScreenShare();
      };
      setScreenSharing(true);
      setLocalStream(display);
      socketRef.current?.emit('call:media-state', {
        callId: activeCall.id,
        audioEnabled,
        videoEnabled,
        screenSharing: true,
      });
    } catch {
      // User cancelled screen share picker
    }
  };

  const handleSwitchCallMode = async (mode: CallMode) => {
    if (!activeCall || !socketRef.current) return;
    socketRef.current.emit('call:switch-mode', { callId: activeCall.id, mode });
    setActiveCall({ ...activeCall, mode });
  };

  const handleStatusToggle = async () => {
    const next = me.presence === 'away' ? 'online' : 'away';
    try {
      const res = await api.updateProfile(token, { status: next });
      setMe(res.user);
    } catch {
      // Ignore
    }
  };

  const handleSignOutClick = async () => {
    cleanupCallResources();
    socketRef.current?.disconnect();
    await api.logout(token).catch(() => undefined);
    onSignOut();
  };

  const typingUsers = (typingByRoom[activeRoomId] ?? [])
    .map((id) => userMap.get(id)?.displayName)
    .filter((name): name is string => Boolean(name));

  const peerUser = callPeerId ? userMap.get(callPeerId) ?? null : null;
  const otherUsers = users.filter((u) => u.id !== me.id);

  return (
    <div className="h-screen w-screen overflow-hidden flex bg-[#F8FAFC] text-[#0F172A]">
      {/* Left Sidebar */}
      <aside className="w-[264px] shrink-0 bg-white border-r border-[#E2E8F0] flex flex-col">
        <div className="h-14 px-4 border-b border-[#E2E8F0] flex items-center justify-between gap-2">
          <span className="text-base font-bold tracking-tight text-[#0F172A] whitespace-nowrap">
            RelayChat
          </span>
          <span
            className={`text-[11px] font-medium whitespace-nowrap ${
              socketConnected ? 'text-[#15803D]' : 'text-[#B45309]'
            }`}
          >
            {socketConnected ? 'Connected' : 'Reconnecting'}
          </span>
        </div>

        {/* Navigation Tabs */}
        <nav className="p-2 border-b border-[#E2E8F0] space-y-0.5">
          {[
            { id: 'chats' as const, label: 'Chats', icon: MessageSquare },
            { id: 'calls' as const, label: 'Call History', icon: PhoneCall },
            { id: 'api' as const, label: 'API Docs', icon: BookOpen },
            { id: 'integration' as const, label: 'Integration Guide', icon: Code2 },
          ].map((item) => {
            const Icon = item.icon;
            const active = navTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => {
                  setNavTab(item.id);
                  if (item.id === 'calls') void refreshCallHistory();
                }}
                className={`w-full h-9 px-3 rounded-lg text-xs font-medium flex items-center gap-2.5 transition-colors cursor-pointer whitespace-nowrap ${
                  active
                    ? 'bg-[#EFF6FF] text-[#2563EB]'
                    : 'text-[#475569] hover:bg-[#F8FAFC] hover:text-[#0F172A]'
                }`}
              >
                <Icon className="w-4 h-4 shrink-0" />
                {item.label}
              </button>
            );
          })}
        </nav>

        {/* Channels & People Lists */}
        <div className="flex-1 overflow-y-auto px-3 py-3 space-y-5">
          <div className="space-y-1.5">
            <div className="px-2 flex items-center justify-between">
              <span className="text-xs font-semibold text-[#64748B]">Rooms</span>
              <button
                type="button"
                onClick={() => setShowNewRoomModal(true)}
                aria-label="Create room"
                className="p-1 text-[#64748B] hover:text-[#0F172A] hover:bg-[#F1F5F9] rounded cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" />
              </button>
            </div>
            <div className="space-y-0.5">
              {rooms.map((room) => {
                const selected = navTab === 'chats' && room.id === activeRoomId;
                const displayName =
                  room.type === 'direct'
                    ? room.members.find((m) => m.id !== me.id)?.displayName ?? room.name
                    : room.name;
                return (
                  <button
                    key={room.id}
                    type="button"
                    onClick={() => void handleSelectRoom(room)}
                    className={`w-full h-9 px-2.5 rounded-lg text-left flex items-center justify-between gap-2 text-sm transition-colors cursor-pointer ${
                      selected
                        ? 'bg-[#F1F5F9] text-[#0F172A] font-medium'
                        : 'text-[#475569] hover:bg-[#F8FAFC] hover:text-[#0F172A]'
                    }`}
                  >
                    <span className="flex items-center gap-2 min-w-0">
                      {room.type === 'group' ? (
                        <Hash className="w-3.5 h-3.5 text-[#64748B] shrink-0" />
                      ) : (
                        <MessageSquare className="w-3.5 h-3.5 text-[#64748B] shrink-0" />
                      )}
                      <span className="truncate">{displayName}</span>
                    </span>
                    {room.unreadCount > 0 && (
                      <span className="text-[11px] font-mono tabular-nums font-semibold text-[#2563EB] shrink-0">
                        {room.unreadCount}
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
          </div>

          <div className="space-y-1.5">
            <div className="px-2 flex items-center justify-between">
              <span className="text-xs font-semibold text-[#64748B]">
                People ({otherUsers.length})
              </span>
            </div>
            {otherUsers.length === 0 ? (
              <p className="px-2 text-xs text-[#64748B] leading-relaxed">
                Open a second browser tab and register another account to test live chat and WebRTC calls.
              </p>
            ) : (
              <div className="space-y-1">
                {otherUsers.map((person) => (
                  <div
                    key={person.id}
                    className="group px-2 py-1.5 rounded-lg hover:bg-[#F8FAFC] flex items-center justify-between gap-2"
                  >
                    <button
                      type="button"
                      onClick={() => void handleStartDM(person)}
                      className="flex items-center gap-2.5 min-w-0 flex-1 text-left cursor-pointer"
                    >
                      <div
                        className="w-7 h-7 rounded-full flex items-center justify-center text-[11px] font-semibold text-white shrink-0"
                        style={{ backgroundColor: person.avatarColor }}
                      >
                        {person.displayName.slice(0, 2).toUpperCase()}
                      </div>
                      <div className="min-w-0">
                        <p className="text-xs font-medium text-[#0F172A] truncate">
                          {person.displayName}
                        </p>
                        <p className={`text-[11px] ${PRESENCE_TEXT_CLASS[person.presence]}`}>
                          {PRESENCE_LABEL[person.presence]}
                        </p>
                      </div>
                    </button>
                    <div className="flex items-center gap-0.5 shrink-0">
                      <button
                        type="button"
                        onClick={() => initiateCall(person, 'audio')}
                        aria-label={`Audio call ${person.displayName}`}
                        title="Audio call"
                        className="p-1.5 text-[#64748B] hover:text-[#2563EB] hover:bg-[#EFF6FF] rounded cursor-pointer"
                      >
                        <Phone className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => initiateCall(person, 'video')}
                        aria-label={`Video call ${person.displayName}`}
                        title="Video call"
                        className="p-1.5 text-[#64748B] hover:text-[#2563EB] hover:bg-[#EFF6FF] rounded cursor-pointer"
                      >
                        <Video className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>

        {/* User Footer */}
        <div className="p-3 border-t border-[#E2E8F0] space-y-2">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2.5 min-w-0">
              <div
                className="w-8 h-8 rounded-full flex items-center justify-center text-xs font-semibold text-white shrink-0"
                style={{ backgroundColor: me.avatarColor }}
              >
                {me.displayName.slice(0, 2).toUpperCase()}
              </div>
              <div className="min-w-0">
                <p className="text-xs font-semibold text-[#0F172A] truncate">{me.displayName}</p>
                <button
                  type="button"
                  onClick={() => void handleStatusToggle()}
                  className={`text-[11px] hover:underline cursor-pointer ${PRESENCE_TEXT_CLASS[me.presence]}`}
                >
                  {PRESENCE_LABEL[me.presence]}
                </button>
              </div>
            </div>
            <button
              type="button"
              onClick={() => void handleSignOutClick()}
              aria-label="Sign out"
              title="Sign out"
              className="p-2 text-[#64748B] hover:text-[#B91C1C] hover:bg-[#FEF2F2] rounded-lg transition-colors cursor-pointer"
            >
              <LogOut className="w-4 h-4" />
            </button>
          </div>
        </div>
      </aside>

      {/* Main Content */}
      <div className="flex-1 flex flex-col min-w-0">
        {toastError && (
          <div
            role="alert"
            className="px-4 py-2.5 bg-[#FEF2F2] border-b border-[#FECACA] text-xs text-[#B91C1C] flex items-center justify-between gap-3"
          >
            <span>{toastError}</span>
            <button
              type="button"
              onClick={() => setToastError(null)}
              className="p-0.5 hover:bg-red-100 rounded cursor-pointer"
              aria-label="Dismiss error"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        )}

        {navTab === 'chats' && (
          <>
            {/* Room Header */}
            <header className="h-14 px-6 bg-white border-b border-[#E2E8F0] flex items-center justify-between gap-4 shrink-0">
              <div className="flex items-center gap-2 min-w-0">
                {activeRoom?.type === 'direct' ? (
                  <MessageSquare className="w-4 h-4 text-[#64748B] shrink-0" />
                ) : (
                  <Hash className="w-4 h-4 text-[#64748B] shrink-0" />
                )}
                <h1 className="text-sm font-semibold text-[#0F172A] truncate">
                  {activeRoom?.type === 'direct'
                    ? activeRoom.members.find((m) => m.id !== me.id)?.displayName ?? activeRoom.name
                    : activeRoom?.name ?? 'general'}
                </h1>
                {activeRoom && (
                  <span className="text-xs text-[#64748B] whitespace-nowrap shrink-0 hidden sm:inline">
                    · {activeRoom.memberIds.length} member{activeRoom.memberIds.length === 1 ? '' : 's'}
                  </span>
                )}
              </div>

              <div className="flex items-center gap-2 shrink-0">
                <div className="relative hidden md:block">
                  <Search className="w-3.5 h-3.5 text-[#94A3B8] absolute left-2.5 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder="Search messages"
                    className="h-8 pl-8 pr-3 w-44 text-xs bg-[#F8FAFC] border border-[#E2E8F0] rounded-lg focus:outline-none focus:border-[#2563EB]"
                  />
                </div>

                <div className="hidden lg:flex items-center gap-0.5 p-0.5 bg-[#F1F5F9] rounded-lg">
                  {(['all', 'text', 'voice', 'video'] as const).map((t) => (
                    <button
                      key={t}
                      type="button"
                      onClick={() => setTypeFilter(t)}
                      className={`px-2 py-1 text-[11px] font-medium rounded-md capitalize transition-colors cursor-pointer whitespace-nowrap ${
                        typeFilter === t ? 'bg-white text-[#0F172A] shadow-xs' : 'text-[#64748B]'
                      }`}
                    >
                      {t}
                    </button>
                  ))}
                </div>

                <button
                  type="button"
                  onClick={() => callActiveRoomPeer('audio')}
                  className="h-8 px-3 text-xs font-medium text-[#0F172A] bg-white border border-[#CBD5E1] hover:bg-[#F1F5F9] rounded-lg flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap"
                >
                  <Phone className="w-3.5 h-3.5" />
                  Audio
                </button>
                <button
                  type="button"
                  onClick={() => callActiveRoomPeer('video')}
                  className="h-8 px-3 text-xs font-medium text-white bg-[#2563EB] hover:bg-[#1D4ED8] rounded-lg flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap"
                >
                  <Video className="w-3.5 h-3.5" />
                  Video
                </button>
                <button
                  type="button"
                  onClick={() => setShowInspector((prev) => !prev)}
                  title="Toggle Socket.IO event inspector"
                  aria-label="Toggle Socket.IO event inspector"
                  className={`h-8 w-8 rounded-lg border flex items-center justify-center transition-colors cursor-pointer ${
                    showInspector
                      ? 'bg-[#0F172A] text-white border-[#0F172A]'
                      : 'bg-white text-[#475569] border-[#CBD5E1] hover:bg-[#F1F5F9]'
                  }`}
                >
                  <Terminal className="w-3.5 h-3.5" />
                </button>
              </div>
            </header>

            {/* Message Timeline */}
            <div className="flex-1 overflow-y-auto px-6 py-6 space-y-4">
              {activeMessages.length === 0 ? (
                <div className="h-full flex flex-col items-center justify-center text-center max-w-md mx-auto gap-3">
                  <div className="w-12 h-12 rounded-xl bg-white border border-[#E2E8F0] flex items-center justify-center text-[#64748B]">
                    <MessageSquare className="w-5 h-5" />
                  </div>
                  <div className="space-y-1">
                    <h2 className="text-base font-semibold text-[#0F172A]">
                      No messages in #{activeRoom?.name ?? 'general'} yet
                    </h2>
                    <p className="text-sm text-[#64748B]">
                      Send a text message, hold the mic to record a voice note, or attach a video clip to stream through the backend.
                    </p>
                  </div>
                </div>
              ) : (
                activeMessages.map((msg) => {
                  const isOwn = msg.senderId === me.id;
                  const sender = userMap.get(msg.senderId);
                  const replied = msg.replyToId
                    ? (messagesByRoom[activeRoomId] ?? []).find((m) => m.id === msg.replyToId)
                    : undefined;
                  const readByOthers = msg.readBy.some((id) => id !== msg.senderId);

                  return (
                    <div
                      key={msg.id}
                      className={`group flex items-start gap-3 ${isOwn ? 'flex-row-reverse' : ''}`}
                    >
                      {!isOwn && (
                        <div
                          className="w-8 h-8 rounded-full flex items-center justify-center text-[11px] font-semibold text-white shrink-0 mt-0.5"
                          style={{ backgroundColor: sender?.avatarColor ?? '#475569' }}
                        >
                          {(sender?.displayName ?? 'U').slice(0, 2).toUpperCase()}
                        </div>
                      )}

                      <div className={`max-w-[72%] space-y-1 ${isOwn ? 'items-end flex flex-col' : ''}`}>
                        <div className="flex items-center gap-2 text-[11px] text-[#64748B]">
                          {!isOwn && (
                            <span className="font-semibold text-[#334155]">
                              {sender?.displayName ?? 'Unknown'}
                            </span>
                          )}
                          <span className="font-mono tabular-nums">{formatClock(msg.createdAt)}</span>
                          {msg.editedAt && !msg.deletedAt && <span>· Edited</span>}
                          {isOwn && !msg.deletedAt && (
                            <span className="inline-flex items-center text-[#2563EB]" aria-label={readByOthers ? 'Read' : 'Sent'}>
                              {readByOthers ? (
                                <CheckCheck className="w-3.5 h-3.5" />
                              ) : (
                                <Check className="w-3.5 h-3.5 text-[#94A3B8]" />
                              )}
                            </span>
                          )}
                        </div>

                        <div
                          className={`rounded-2xl px-4 py-2.5 text-sm leading-relaxed ${
                            msg.deletedAt
                              ? 'bg-[#F1F5F9] text-[#64748B] italic border border-[#E2E8F0]'
                              : isOwn
                                ? 'bg-[#2563EB] text-white'
                                : 'bg-white text-[#0F172A] border border-[#E2E8F0]'
                          }`}
                        >
                          {replied && !msg.deletedAt && (
                            <div
                              className={`mb-2 pb-1.5 border-b text-xs truncate max-w-[300px] ${
                                isOwn ? 'border-white/25 text-blue-100' : 'border-[#E2E8F0] text-[#64748B]'
                              }`}
                            >
                              Replying to: {replied.deletedAt ? 'Deleted message' : replied.content || `${replied.type} message`}
                            </div>
                          )}

                          {msg.deletedAt ? (
                            <span>Message deleted</span>
                          ) : msg.type === 'voice' && msg.media ? (
                            <VoiceMessagePlayer
                              src={msg.media.url}
                              durationSec={msg.media.durationSec}
                              waveform={msg.media.waveform}
                              isOwn={isOwn}
                            />
                          ) : msg.type === 'video' && msg.media ? (
                            <div className="space-y-2 max-w-[380px]">
                              <video
                                src={msg.media.url}
                                controls
                                playsInline
                                preload="metadata"
                                className="w-full rounded-lg bg-black max-h-[280px]"
                              />
                              <p
                                className={`text-[11px] font-mono tabular-nums ${
                                  isOwn ? 'text-blue-100' : 'text-[#64748B]'
                                }`}
                              >
                                {msg.media.originalName} · {formatBytes(msg.media.sizeBytes)}
                              </p>
                            </div>
                          ) : (
                            <p className="whitespace-pre-wrap break-words">{msg.content}</p>
                          )}
                        </div>

                        {!msg.deletedAt && (
                          <div className={`flex items-center gap-2 ${isOwn ? 'flex-row-reverse' : ''}`}>
                            {msg.reactions.length > 0 && (
                              <div className="flex items-center gap-1">
                                {msg.reactions.map((group) => (
                                  <button
                                    key={group.emoji}
                                    type="button"
                                    onClick={() =>
                                      socketRef.current?.emit('message:react', {
                                        messageId: msg.id,
                                        emoji: group.emoji,
                                      })
                                    }
                                    className={`px-2 py-0.5 text-xs rounded-full border cursor-pointer transition-colors ${
                                      group.userIds.includes(me.id)
                                        ? 'bg-[#EFF6FF] border-[#BFDBFE] text-[#2563EB]'
                                        : 'bg-white border-[#E2E8F0] text-[#475569] hover:bg-[#F8FAFC]'
                                    }`}
                                  >
                                    {group.emoji}{' '}
                                    <span className="font-mono tabular-nums text-[11px]">
                                      {group.userIds.length}
                                    </span>
                                  </button>
                                ))}
                              </div>
                            )}

                            <div className="opacity-0 group-hover:opacity-100 focus-within:opacity-100 flex items-center gap-1 transition-opacity">
                              {QUICK_REACTIONS.map((emoji) => (
                                <button
                                  key={emoji}
                                  type="button"
                                  onClick={() =>
                                    socketRef.current?.emit('message:react', {
                                      messageId: msg.id,
                                      emoji,
                                    })
                                  }
                                  className="px-1 text-xs hover:scale-110 transition-transform cursor-pointer"
                                  aria-label={`React with ${emoji}`}
                                >
                                  {emoji}
                                </button>
                              ))}
                              <button
                                type="button"
                                onClick={() => setReplyTo(msg)}
                                aria-label="Reply"
                                className="p-1 text-[#64748B] hover:text-[#0F172A] cursor-pointer"
                              >
                                <CornerUpLeft className="w-3.5 h-3.5" />
                              </button>
                              {isOwn && msg.type === 'text' && (
                                <button
                                  type="button"
                                  onClick={() => {
                                    setEditingMsg(msg);
                                    setComposerText(msg.content);
                                  }}
                                  aria-label="Edit message"
                                  className="p-1 text-[#64748B] hover:text-[#0F172A] cursor-pointer"
                                >
                                  <Pencil className="w-3.5 h-3.5" />
                                </button>
                              )}
                              {isOwn && (
                                <button
                                  type="button"
                                  onClick={() =>
                                    socketRef.current?.emit('message:delete', { messageId: msg.id })
                                  }
                                  aria-label="Delete message"
                                  className="p-1 text-[#64748B] hover:text-[#B91C1C] cursor-pointer"
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                </button>
                              )}
                            </div>
                          </div>
                        )}
                      </div>
                    </div>
                  );
                })
              )}
              <div ref={messagesEndRef} />
            </div>

            {/* Typing Indicator */}
            {typingUsers.length > 0 && (
              <div className="px-6 pb-1 text-xs text-[#64748B]">
                {typingUsers.join(', ')} {typingUsers.length === 1 ? 'is' : 'are'} typing...
              </div>
            )}

            {/* Composer */}
            <div className="px-6 py-4 bg-white border-t border-[#E2E8F0] shrink-0 space-y-2">
              {(replyTo || editingMsg) && (
                <div className="flex items-center justify-between gap-2 text-xs text-[#475569] bg-[#F8FAFC] border border-[#E2E8F0] rounded-lg px-3 py-1.5">
                  <span className="truncate">
                    {editingMsg
                      ? `Editing: ${editingMsg.content}`
                      : `Replying to ${userMap.get(replyTo!.senderId)?.displayName ?? 'message'}: ${replyTo!.content || replyTo!.type}`}
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      setReplyTo(null);
                      setEditingMsg(null);
                      if (editingMsg) setComposerText('');
                    }}
                    className="p-0.5 hover:bg-[#E2E8F0] rounded cursor-pointer"
                    aria-label="Cancel reply or edit"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>
              )}

              {isRecordingVoice ? (
                <div className="flex items-center justify-between gap-4 h-11 px-4 rounded-xl bg-[#FEF2F2] border border-[#FECACA]">
                  <span className="text-xs font-medium text-[#B91C1C] font-mono tabular-nums">
                    Recording voice message · {formatDuration(recordingSec)}
                  </span>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => stopVoiceRecording(true)}
                      className="h-8 px-3 text-xs font-medium text-[#475569] bg-white border border-[#CBD5E1] rounded-lg hover:bg-[#F8FAFC] cursor-pointer"
                    >
                      Cancel
                    </button>
                    <button
                      type="button"
                      onClick={() => stopVoiceRecording(false)}
                      className="h-8 px-3 text-xs font-medium text-white bg-[#2563EB] hover:bg-[#1D4ED8] rounded-lg flex items-center gap-1.5 cursor-pointer"
                    >
                      <Square className="w-3 h-3" />
                      Stop &amp; Send
                    </button>
                  </div>
                </div>
              ) : (
                <form onSubmit={handleSendText} className="flex items-center gap-2">
                  <input
                    ref={videoInputRef}
                    type="file"
                    accept="video/mp4,video/webm,video/quicktime,video/ogg"
                    onChange={(e) => void handleVideoFileSelect(e)}
                    className="hidden"
                  />

                  <button
                    type="button"
                    onClick={() => void startVoiceRecording()}
                    disabled={uploadingMedia}
                    title="Record voice message"
                    aria-label="Record voice message"
                    className="h-10 w-10 rounded-lg border border-[#CBD5E1] bg-white hover:bg-[#F1F5F9] text-[#475569] flex items-center justify-center shrink-0 transition-colors cursor-pointer disabled:opacity-50"
                  >
                    <Mic className="w-4 h-4" />
                  </button>

                  <button
                    type="button"
                    onClick={() => videoInputRef.current?.click()}
                    disabled={uploadingMedia}
                    title="Attach video message"
                    aria-label="Attach video message"
                    className="h-10 w-10 rounded-lg border border-[#CBD5E1] bg-white hover:bg-[#F1F5F9] text-[#475569] flex items-center justify-center shrink-0 transition-colors cursor-pointer disabled:opacity-50"
                  >
                    <Video className="w-4 h-4" />
                  </button>

                  <input
                    type="text"
                    value={composerText}
                    onChange={(e) => handleTypingChange(e.target.value)}
                    placeholder={
                      uploadingMedia
                        ? 'Uploading media...'
                        : `Message #${activeRoom?.name ?? 'general'}`
                    }
                    disabled={uploadingMedia}
                    className="flex-1 h-10 px-3.5 text-sm bg-[#F8FAFC] border border-[#CBD5E1] rounded-lg focus:outline-none focus:ring-2 focus:ring-[#2563EB]/20 focus:border-[#2563EB]"
                  />

                  <button
                    type="submit"
                    disabled={!composerText.trim() || uploadingMedia}
                    className="h-10 px-4 rounded-lg bg-[#2563EB] hover:bg-[#1D4ED8] disabled:opacity-50 text-white text-xs font-medium flex items-center gap-1.5 shrink-0 transition-colors cursor-pointer whitespace-nowrap"
                  >
                    <Send className="w-3.5 h-3.5" />
                    {editingMsg ? 'Save' : 'Send'}
                  </button>
                </form>
              )}
            </div>
          </>
        )}

        {navTab === 'calls' && (
          <div className="flex-1 overflow-y-auto px-6 py-8">
            <div className="max-w-4xl mx-auto space-y-6">
              <div className="border-b border-[#E2E8F0] pb-4">
                <h2 className="text-xl font-bold text-[#0F172A]">Call History</h2>
                <p className="text-sm text-[#64748B] mt-1">
                  Audio and video WebRTC sessions logged by the server.
                </p>
              </div>

              {callHistory.length === 0 ? (
                <div className="bg-white border border-[#E2E8F0] rounded-xl p-10 text-center space-y-2">
                  <p className="text-sm font-medium text-[#0F172A]">No calls recorded yet</p>
                  <p className="text-sm text-[#64748B]">
                    Place an audio or video call from a chat header or user row to log it here.
                  </p>
                </div>
              ) : (
                <div className="bg-white border border-[#E2E8F0] rounded-xl overflow-x-auto">
                  <table className="w-full text-left border-collapse">
                    <thead>
                      <tr className="border-b border-[#E2E8F0] text-xs font-medium text-[#64748B]">
                        <th className="py-3 px-4">Peer</th>
                        <th className="py-3 px-4">Mode</th>
                        <th className="py-3 px-4">Status</th>
                        <th className="py-3 px-4">Started</th>
                        <th className="py-3 px-4 text-right">Duration</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#E2E8F0] text-sm">
                      {callHistory.map((call) => {
                        const isCaller = call.callerId === me.id;
                        const peerId = isCaller ? call.calleeIds[0] : call.callerId;
                        const peer = peerId ? userMap.get(peerId) : undefined;
                        return (
                          <tr key={call.id} className="hover:bg-[#F8FAFC]">
                            <td className="py-3 px-4 font-medium text-[#0F172A]">
                              {peer?.displayName ?? 'Unknown user'}
                              <span className="text-xs font-normal text-[#64748B] ml-2">
                                · {isCaller ? 'Outgoing' : 'Incoming'}
                              </span>
                            </td>
                            <td className="py-3 px-4 text-xs text-[#475569] capitalize">
                              {call.mode}
                            </td>
                            <td className="py-3 px-4 text-xs text-[#475569] capitalize">
                              {call.status}
                            </td>
                            <td className="py-3 px-4 text-xs font-mono tabular-nums text-[#64748B]">
                              {new Date(call.startedAt).toLocaleString()}
                            </td>
                            <td className="py-3 px-4 text-xs font-mono tabular-nums text-right text-[#0F172A]">
                              {formatDuration(call.durationSec)}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          </div>
        )}

        {navTab === 'api' && <DocsAndIntegrationView mode="api" />}
        {navTab === 'integration' && <DocsAndIntegrationView mode="integration" />}

        {/* Optional Collapsible Socket.IO Event Inspector */}
        {showInspector && navTab === 'chats' && (
          <div className="h-48 bg-[#0F172A] text-slate-200 border-t border-slate-800 flex flex-col shrink-0">
            <div className="h-9 px-4 border-b border-white/10 flex items-center justify-between text-xs">
              <span className="font-mono font-medium">Socket.IO Event Inspector ({socketLogs.length})</span>
              <button
                type="button"
                onClick={() => setSocketLogs([])}
                className="text-slate-400 hover:text-white cursor-pointer"
              >
                Clear
              </button>
            </div>
            <div className="flex-1 overflow-y-auto px-4 py-2 font-mono text-[11px] space-y-1">
              {socketLogs.length === 0 ? (
                <p className="text-slate-400">Waiting for real-time events...</p>
              ) : (
                socketLogs.map((entry) => (
                  <div key={entry.id} className="flex items-start gap-3">
                    <span className="text-slate-500 tabular-nums shrink-0">
                      {formatClock(entry.at)}
                    </span>
                    <span
                      className={`w-7 shrink-0 ${
                        entry.direction === 'out' ? 'text-sky-400' : 'text-emerald-400'
                      }`}
                    >
                      {entry.direction === 'out' ? 'OUT' : 'IN'}
                    </span>
                    <span className="text-white shrink-0">{entry.event}</span>
                    <span className="text-slate-400 truncate">
                      {JSON.stringify(entry.payload)}
                    </span>
                  </div>
                ))
              )}
            </div>
          </div>
        )}
      </div>

      {/* Create Room Modal */}
      {showNewRoomModal && (
        <div className="fixed inset-0 z-40 bg-slate-900/40 flex items-center justify-center p-4">
          <form
            onSubmit={handleCreateRoom}
            className="w-full max-w-md bg-white border border-[#E2E8F0] rounded-xl p-6 space-y-4"
          >
            <div className="flex items-center justify-between">
              <h2 className="text-base font-semibold text-[#0F172A]">Create Room</h2>
              <button
                type="button"
                onClick={() => setShowNewRoomModal(false)}
                className="p-1 text-[#64748B] hover:text-[#0F172A] cursor-pointer"
                aria-label="Close modal"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="space-y-1.5">
              <label htmlFor="roomName" className="block text-xs font-medium text-[#334155]">
                Room name
              </label>
              <input
                id="roomName"
                type="text"
                required
                value={newRoomName}
                onChange={(e) => setNewRoomName(e.target.value)}
                placeholder="design-review"
                className="w-full h-10 px-3 text-sm border border-[#CBD5E1] rounded-lg focus:outline-none focus:border-[#2563EB]"
              />
            </div>
            <div className="space-y-1.5">
              <label htmlFor="roomDesc" className="block text-xs font-medium text-[#334155]">
                Description (optional)
              </label>
              <input
                id="roomDesc"
                type="text"
                value={newRoomDesc}
                onChange={(e) => setNewRoomDesc(e.target.value)}
                placeholder="Channel topic or purpose"
                className="w-full h-10 px-3 text-sm border border-[#CBD5E1] rounded-lg focus:outline-none focus:border-[#2563EB]"
              />
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setShowNewRoomModal(false)}
                className="h-9 px-4 text-xs font-medium text-[#475569] border border-[#CBD5E1] rounded-lg hover:bg-[#F1F5F9] cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="h-9 px-4 text-xs font-medium text-white bg-[#2563EB] hover:bg-[#1D4ED8] rounded-lg cursor-pointer"
              >
                Create Room
              </button>
            </div>
          </form>
        </div>
      )}

      {/* WebRTC Incoming & Active Call Overlay */}
      <CallOverlay
        incomingCall={incomingCall}
        activeCall={activeCall}
        peerUser={peerUser}
        callStateLabel={callStateLabel}
        callElapsedSec={callElapsedSec}
        localStream={localStream}
        remoteStream={remoteStream}
        audioEnabled={audioEnabled}
        videoEnabled={videoEnabled}
        screenSharing={screenSharing}
        peerMediaState={peerMediaState}
        onAcceptIncoming={handleAcceptIncoming}
        onRejectIncoming={handleRejectIncoming}
        onHangup={handleHangup}
        onToggleAudio={handleToggleAudio}
        onToggleVideo={handleToggleVideo}
        onToggleScreenShare={() => void handleToggleScreenShare()}
        onSwitchMode={(mode) => void handleSwitchCallMode(mode)}
      />
    </div>
  );
}
