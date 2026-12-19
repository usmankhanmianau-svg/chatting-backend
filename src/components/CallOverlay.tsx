import { useEffect, useRef } from 'react';
import {
  Mic,
  MicOff,
  Monitor,
  MonitorOff,
  Phone,
  PhoneOff,
  Video,
  VideoOff,
} from 'lucide-react';
import { formatDuration } from '../lib/api';
import type { CallMode, CallRecord, PublicUser } from '../types/chat';

interface CallOverlayProps {
  incomingCall: { call: CallRecord; caller: PublicUser } | null;
  activeCall: CallRecord | null;
  peerUser: PublicUser | null;
  callStateLabel: string;
  callElapsedSec: number;
  localStream: MediaStream | null;
  remoteStream: MediaStream | null;
  audioEnabled: boolean;
  videoEnabled: boolean;
  screenSharing: boolean;
  peerMediaState: { audioEnabled: boolean; videoEnabled: boolean; screenSharing: boolean };
  onAcceptIncoming: () => void;
  onRejectIncoming: () => void;
  onHangup: () => void;
  onToggleAudio: () => void;
  onToggleVideo: () => void;
  onToggleScreenShare: () => void;
  onSwitchMode: (mode: CallMode) => void;
}

export function CallOverlay({
  incomingCall,
  activeCall,
  peerUser,
  callStateLabel,
  callElapsedSec,
  localStream,
  remoteStream,
  audioEnabled,
  videoEnabled,
  screenSharing,
  peerMediaState,
  onAcceptIncoming,
  onRejectIncoming,
  onHangup,
  onToggleAudio,
  onToggleVideo,
  onToggleScreenShare,
  onSwitchMode,
}: CallOverlayProps) {
  const localVideoRef = useRef<HTMLVideoElement | null>(null);
  const remoteVideoRef = useRef<HTMLVideoElement | null>(null);
  const remoteAudioRef = useRef<HTMLAudioElement | null>(null);

  useEffect(() => {
    if (localVideoRef.current) {
      localVideoRef.current.srcObject = localStream;
    }
  }, [localStream, activeCall?.mode]);

  useEffect(() => {
    if (remoteVideoRef.current) {
      remoteVideoRef.current.srcObject = remoteStream;
    }
    if (remoteAudioRef.current) {
      remoteAudioRef.current.srcObject = remoteStream;
    }
  }, [remoteStream, activeCall?.mode]);

  if (incomingCall && !activeCall) {
    const isVideo = incomingCall.call.mode === 'video';
    return (
      <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 backdrop-blur-[2px] p-4">
        <div className="w-full max-w-sm bg-white border border-[#E2E8F0] rounded-2xl p-6 text-center space-y-6">
          <div className="space-y-3">
            <div
              className="w-16 h-16 rounded-full mx-auto flex items-center justify-center text-white text-xl font-semibold"
              style={{ backgroundColor: incomingCall.caller.avatarColor }}
            >
              {incomingCall.caller.displayName.slice(0, 2).toUpperCase()}
            </div>
            <div>
              <h3 className="text-lg font-semibold text-[#0F172A]">
                {incomingCall.caller.displayName}
              </h3>
              <p className="text-sm text-[#64748B]">
                Incoming {isVideo ? 'video' : 'audio'} call
              </p>
            </div>
          </div>

          <div className="flex items-center justify-center gap-4">
            <button
              type="button"
              onClick={onRejectIncoming}
              className="px-5 py-2.5 text-sm font-medium text-white bg-[#DC2626] hover:bg-[#B91C1C] rounded-lg flex items-center gap-2 transition-colors cursor-pointer whitespace-nowrap"
            >
              <PhoneOff className="w-4 h-4" />
              Decline
            </button>
            <button
              type="button"
              onClick={onAcceptIncoming}
              className="px-5 py-2.5 text-sm font-medium text-white bg-[#16A34A] hover:bg-[#15803D] rounded-lg flex items-center gap-2 transition-colors cursor-pointer whitespace-nowrap"
            >
              {isVideo ? <Video className="w-4 h-4" /> : <Phone className="w-4 h-4" />}
              Accept
            </button>
          </div>
        </div>
      </div>
    );
  }

  if (!activeCall) return null;

  const isVideoCall = activeCall.mode === 'video';
  const peerInitials = (peerUser?.displayName ?? 'Peer').slice(0, 2).toUpperCase();

  return (
    <div className="fixed inset-0 z-50 bg-[#0F172A] text-white flex flex-col">
      <audio ref={remoteAudioRef} autoPlay playsInline />

      <div className="h-14 px-6 border-b border-white/10 flex items-center justify-between gap-4">
        <div className="flex items-center gap-3 min-w-0">
          <span className="text-sm font-semibold truncate">
            {peerUser?.displayName ?? 'Participant'}
          </span>
          <span className="text-slate-500" aria-hidden="true">·</span>
          <span className="text-xs text-slate-300 whitespace-nowrap">
            {isVideoCall ? 'Video call' : 'Audio call'}
          </span>
          <span className="text-slate-500" aria-hidden="true">·</span>
          <span className="text-xs font-mono tabular-nums text-slate-300 whitespace-nowrap">
            {callStateLabel} {activeCall.status === 'active' ? `(${formatDuration(callElapsedSec)})` : ''}
          </span>
        </div>

        {!peerMediaState.audioEnabled && activeCall.status === 'active' && (
          <span className="text-xs text-amber-300 flex items-center gap-1.5 whitespace-nowrap">
            <MicOff className="w-3.5 h-3.5" />
            Peer muted
          </span>
        )}
      </div>

      <div className="flex-1 relative flex items-center justify-center p-6 overflow-hidden">
        {isVideoCall ? (
          <>
            <div className="w-full h-full max-w-5xl rounded-2xl overflow-hidden bg-slate-900 border border-white/10 relative flex items-center justify-center">
              <video
                ref={remoteVideoRef}
                autoPlay
                playsInline
                className={`w-full h-full object-cover ${
                  remoteStream && peerMediaState.videoEnabled ? 'opacity-100' : 'opacity-0'
                }`}
              />
              {(!remoteStream || !peerMediaState.videoEnabled) && (
                <div className="absolute inset-0 flex flex-col items-center justify-center gap-3">
                  <div
                    className="w-24 h-24 rounded-full flex items-center justify-center text-3xl font-semibold text-white"
                    style={{ backgroundColor: peerUser?.avatarColor ?? '#2563EB' }}
                  >
                    {peerInitials}
                  </div>
                  <p className="text-sm text-slate-300">
                    {remoteStream ? 'Camera turned off' : callStateLabel}
                  </p>
                </div>
              )}

              <div className="absolute bottom-4 right-4 w-48 aspect-video rounded-xl overflow-hidden bg-slate-800 border border-white/20 shadow-lg">
                <video
                  ref={localVideoRef}
                  autoPlay
                  muted
                  playsInline
                  className={`w-full h-full object-cover ${videoEnabled || screenSharing ? 'opacity-100' : 'opacity-0'}`}
                />
                {!videoEnabled && !screenSharing && (
                  <div className="absolute inset-0 flex items-center justify-center text-xs text-slate-300">
                    Camera off
                  </div>
                )}
                <span className="absolute bottom-1.5 left-2 text-[11px] text-white/90 bg-black/50 px-1.5 py-0.5 rounded">
                  You {screenSharing ? '(Screen)' : ''}
                </span>
              </div>
            </div>
          </>
        ) : (
          <div className="flex flex-col items-center gap-5 text-center">
            <div
              className="w-28 h-28 rounded-full flex items-center justify-center text-3xl font-semibold text-white"
              style={{ backgroundColor: peerUser?.avatarColor ?? '#2563EB' }}
            >
              {peerInitials}
            </div>
            <div className="space-y-1">
              <h2 className="text-2xl font-semibold">{peerUser?.displayName ?? 'Participant'}</h2>
              <p className="text-sm font-mono tabular-nums text-slate-300">
                {activeCall.status === 'active'
                  ? formatDuration(callElapsedSec)
                  : callStateLabel}
              </p>
            </div>
            <button
              type="button"
              onClick={() => onSwitchMode('video')}
              className="px-4 py-2 text-xs font-medium text-white bg-white/10 hover:bg-white/20 border border-white/15 rounded-lg transition-colors cursor-pointer whitespace-nowrap"
            >
              Switch to Video Call
            </button>
          </div>
        )}
      </div>

      <div className="h-20 px-6 border-t border-white/10 flex items-center justify-center gap-3">
        <button
          type="button"
          onClick={onToggleAudio}
          className={`h-11 px-4 rounded-lg text-xs font-medium flex items-center gap-2 transition-colors cursor-pointer whitespace-nowrap ${
            audioEnabled
              ? 'bg-white/10 hover:bg-white/20 text-white'
              : 'bg-amber-600 hover:bg-amber-700 text-white'
          }`}
        >
          {audioEnabled ? <Mic className="w-4 h-4" /> : <MicOff className="w-4 h-4" />}
          {audioEnabled ? 'Mute' : 'Unmute'}
        </button>

        {isVideoCall && (
          <>
            <button
              type="button"
              onClick={onToggleVideo}
              className={`h-11 px-4 rounded-lg text-xs font-medium flex items-center gap-2 transition-colors cursor-pointer whitespace-nowrap ${
                videoEnabled
                  ? 'bg-white/10 hover:bg-white/20 text-white'
                  : 'bg-amber-600 hover:bg-amber-700 text-white'
              }`}
            >
              {videoEnabled ? <Video className="w-4 h-4" /> : <VideoOff className="w-4 h-4" />}
              {videoEnabled ? 'Stop Video' : 'Start Video'}
            </button>

            <button
              type="button"
              onClick={onToggleScreenShare}
              className={`h-11 px-4 rounded-lg text-xs font-medium flex items-center gap-2 transition-colors cursor-pointer whitespace-nowrap ${
                screenSharing
                  ? 'bg-[#2563EB] hover:bg-[#1D4ED8] text-white'
                  : 'bg-white/10 hover:bg-white/20 text-white'
              }`}
            >
              {screenSharing ? <MonitorOff className="w-4 h-4" /> : <Monitor className="w-4 h-4" />}
              {screenSharing ? 'Stop Share' : 'Share Screen'}
            </button>
          </>
        )}

        <button
          type="button"
          onClick={onHangup}
          className="h-11 px-5 rounded-lg text-xs font-medium bg-[#DC2626] hover:bg-[#B91C1C] text-white flex items-center gap-2 transition-colors cursor-pointer whitespace-nowrap"
        >
          <PhoneOff className="w-4 h-4" />
          End Call
        </button>
      </div>
    </div>
  );
}
