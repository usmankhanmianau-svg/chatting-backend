import { useState, type FormEvent } from 'react';
import { BookOpen, MessageSquare, Mic, PhoneCall, Video } from 'lucide-react';
import { api } from '../lib/api';
import type { PublicUser } from '../types/chat';

interface AuthScreenProps {
  onAuthenticated: (token: string, user: PublicUser) => void;
  onBrowseDocs: () => void;
}

export function AuthScreen({ onAuthenticated, onBrowseDocs }: AuthScreenProps) {
  const [mode, setMode] = useState<'register' | 'login'>('register');
  const [username, setUsername] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [email, setEmail] = useState('');
  const [identifier, setIdentifier] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      if (mode === 'register') {
        const res = await api.register({ username, displayName, email, password });
        onAuthenticated(res.token, res.user);
      } else {
        const res = await api.login({ identifier, password });
        onAuthenticated(res.token, res.user);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Authentication failed.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="min-h-screen bg-[#F8FAFC] flex flex-col">
      <header className="h-16 border-b border-[#E2E8F0] bg-white px-6 lg:px-10 flex items-center justify-between gap-8">
        <span className="text-lg font-bold tracking-tight text-[#0F172A] whitespace-nowrap shrink-0">
          RelayChat
        </span>
        <nav className="hidden sm:flex items-center gap-6 text-sm text-[#475569]">
          <button
            type="button"
            onClick={onBrowseDocs}
            className="hover:text-[#0F172A] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            API Reference
          </button>
          <button
            type="button"
            onClick={onBrowseDocs}
            className="hover:text-[#0F172A] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            Socket Events
          </button>
          <button
            type="button"
            onClick={onBrowseDocs}
            className="hover:text-[#0F172A] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            Integration Guide
          </button>
        </nav>
        <button
          type="button"
          onClick={onBrowseDocs}
          className="px-4 py-2 text-xs font-medium text-[#0F172A] border border-[#CBD5E1] rounded-lg hover:bg-[#F1F5F9] transition-colors whitespace-nowrap shrink-0 flex items-center gap-1.5 cursor-pointer"
        >
          <BookOpen className="w-3.5 h-3.5" />
          Open Docs
        </button>
      </header>

      <main className="flex-1 flex items-center justify-center px-6 py-12">
        <div className="w-full max-w-[1040px] grid grid-cols-1 lg:grid-cols-12 gap-12 items-center">
          <div className="lg:col-span-7 space-y-8">
            <div className="space-y-4">
              <p className="text-xs font-mono text-[#64748B] tracking-wide">
                Node.js · Express.js · Socket.IO · WebRTC
              </p>
              <h1 className="text-[clamp(2rem,3.6vw,3rem)] font-bold leading-[1.1] tracking-tight text-[#0F172A]">
                Real-time chat, voice, video, and live calling backend.
              </h1>
              <p className="text-[15px] leading-relaxed text-[#475569] max-w-[54ch]">
                Create an account to test the Express REST API and Socket.IO server live, or open the second tab with another account to place real peer-to-peer WebRTC audio and video calls.
              </p>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-8 gap-y-6 pt-4 border-t border-[#E2E8F0]">
              <div className="space-y-1.5">
                <div className="flex items-center gap-2 text-sm font-semibold text-[#0F172A]">
                  <MessageSquare className="w-4 h-4 text-[#2563EB]" />
                  <span>Text &amp; Group Chat</span>
                </div>
                <p className="text-sm text-[#64748B] leading-relaxed">
                  Idempotent messaging, rooms, DMs, typing indicators, reactions, replies, and read receipts.
                </p>
              </div>
              <div className="space-y-1.5">
                <div className="flex items-center gap-2 text-sm font-semibold text-[#0F172A]">
                  <Mic className="w-4 h-4 text-[#2563EB]" />
                  <span>Voice Messages</span>
                </div>
                <p className="text-sm text-[#64748B] leading-relaxed">
                  Validated audio uploads with waveform metadata and HTTP 206 byte-range scrubbing.
                </p>
              </div>
              <div className="space-y-1.5">
                <div className="flex items-center gap-2 text-sm font-semibold text-[#0F172A]">
                  <Video className="w-4 h-4 text-[#2563EB]" />
                  <span>Video Clips</span>
                </div>
                <p className="text-sm text-[#64748B] leading-relaxed">
                  Secure multipart uploads with MIME allowlists, path confinement, and inline playback.
                </p>
              </div>
              <div className="space-y-1.5">
                <div className="flex items-center gap-2 text-sm font-semibold text-[#0F172A]">
                  <PhoneCall className="w-4 h-4 text-[#2563EB]" />
                  <span>Audio &amp; Video Calls</span>
                </div>
                <p className="text-sm text-[#64748B] leading-relaxed">
                  Authorized WebRTC SDP/ICE signaling over Socket.IO, call history, and screen sharing.
                </p>
              </div>
            </div>
          </div>

          <div className="lg:col-span-5">
            <div className="bg-white border border-[#E2E8F0] rounded-xl p-6 sm:p-8">
              <div className="flex items-center gap-1 p-1 bg-[#F1F5F9] rounded-lg mb-6">
                <button
                  type="button"
                  onClick={() => {
                    setMode('register');
                    setError(null);
                  }}
                  className={`flex-1 py-2 text-sm font-medium rounded-md transition-colors cursor-pointer whitespace-nowrap ${
                    mode === 'register'
                      ? 'bg-white text-[#0F172A] shadow-xs'
                      : 'text-[#64748B] hover:text-[#0F172A]'
                  }`}
                >
                  Create Account
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setMode('login');
                    setError(null);
                  }}
                  className={`flex-1 py-2 text-sm font-medium rounded-md transition-colors cursor-pointer whitespace-nowrap ${
                    mode === 'login'
                      ? 'bg-white text-[#0F172A] shadow-xs'
                      : 'text-[#64748B] hover:text-[#0F172A]'
                  }`}
                >
                  Sign In
                </button>
              </div>

              <form onSubmit={handleSubmit} className="space-y-4">
                {mode === 'register' ? (
                  <>
                    <div className="space-y-1.5">
                      <label htmlFor="displayName" className="block text-xs font-medium text-[#334155]">
                        Display Name
                      </label>
                      <input
                        id="displayName"
                        type="text"
                        required
                        minLength={2}
                        value={displayName}
                        onChange={(e) => setDisplayName(e.target.value)}
                        placeholder="Alex Rivera"
                        className="w-full h-10 px-3 text-sm bg-white border border-[#CBD5E1] rounded-lg focus:outline-none focus:ring-2 focus:ring-[#2563EB]/25 focus:border-[#2563EB]"
                      />
                    </div>
                    <div className="space-y-1.5">
                      <label htmlFor="username" className="block text-xs font-medium text-[#334155]">
                        Username
                      </label>
                      <input
                        id="username"
                        type="text"
                        required
                        minLength={2}
                        value={username}
                        onChange={(e) => setUsername(e.target.value)}
                        placeholder="alex"
                        className="w-full h-10 px-3 text-sm bg-white border border-[#CBD5E1] rounded-lg focus:outline-none focus:ring-2 focus:ring-[#2563EB]/25 focus:border-[#2563EB]"
                      />
                    </div>
                    <div className="space-y-1.5">
                      <label htmlFor="email" className="block text-xs font-medium text-[#334155]">
                        Email
                      </label>
                      <input
                        id="email"
                        type="email"
                        required
                        value={email}
                        onChange={(e) => setEmail(e.target.value)}
                        placeholder="alex@example.com"
                        className="w-full h-10 px-3 text-sm bg-white border border-[#CBD5E1] rounded-lg focus:outline-none focus:ring-2 focus:ring-[#2563EB]/25 focus:border-[#2563EB]"
                      />
                    </div>
                  </>
                ) : (
                  <div className="space-y-1.5">
                    <label htmlFor="identifier" className="block text-xs font-medium text-[#334155]">
                      Username or Email
                    </label>
                    <input
                      id="identifier"
                      type="text"
                      required
                      value={identifier}
                      onChange={(e) => setIdentifier(e.target.value)}
                      placeholder="alex@example.com"
                      className="w-full h-10 px-3 text-sm bg-white border border-[#CBD5E1] rounded-lg focus:outline-none focus:ring-2 focus:ring-[#2563EB]/25 focus:border-[#2563EB]"
                    />
                  </div>
                )}

                <div className="space-y-1.5">
                  <label htmlFor="password" className="block text-xs font-medium text-[#334155]">
                    Password
                  </label>
                  <input
                    id="password"
                    type="password"
                    required
                    minLength={mode === 'register' ? 6 : 1}
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder={mode === 'register' ? 'At least 6 characters' : 'Your password'}
                    className="w-full h-10 px-3 text-sm bg-white border border-[#CBD5E1] rounded-lg focus:outline-none focus:ring-2 focus:ring-[#2563EB]/25 focus:border-[#2563EB]"
                  />
                </div>

                {error && (
                  <div
                    role="alert"
                    className="p-3 text-xs text-[#B91C1C] bg-[#FEF2F2] border border-[#FECACA] rounded-lg"
                  >
                    {error}
                  </div>
                )}

                <button
                  type="submit"
                  disabled={submitting}
                  className="w-full h-10 px-4 text-sm font-medium text-white bg-[#2563EB] hover:bg-[#1D4ED8] disabled:opacity-60 rounded-lg transition-colors cursor-pointer"
                >
                  {submitting
                    ? mode === 'register'
                      ? 'Creating account...'
                      : 'Signing in...'
                    : mode === 'register'
                      ? 'Create Account & Connect'
                      : 'Sign In & Connect'}
                </button>
              </form>
            </div>
          </div>
        </div>
      </main>
    </div>
  );
}
