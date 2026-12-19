import { useEffect, useRef, useState } from 'react';
import { Pause, Play } from 'lucide-react';
import { formatDuration } from '../lib/api';

interface VoiceMessagePlayerProps {
  src: string;
  durationSec: number;
  waveform?: number[];
  isOwn: boolean;
}

const DEFAULT_BARS = [
  0.22, 0.35, 0.58, 0.42, 0.76, 0.9, 0.62, 0.4, 0.65, 0.88, 0.55, 0.32,
  0.48, 0.72, 0.84, 0.5, 0.38, 0.66, 0.78, 0.45, 0.3, 0.54, 0.68, 0.36,
];

export function VoiceMessagePlayer({
  src,
  durationSec,
  waveform,
  isOwn,
}: VoiceMessagePlayerProps) {
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const [isPlaying, setIsPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(durationSec || 0);
  const [speed, setSpeed] = useState<1 | 1.5 | 2>(1);

  const bars = waveform && waveform.length >= 8 ? waveform.slice(0, 32) : DEFAULT_BARS;

  useEffect(() => {
    const audio = audioRef.current;
    if (!audio) return;
    audio.playbackRate = speed;
  }, [speed]);

  const togglePlay = async () => {
    const audio = audioRef.current;
    if (!audio) return;
    if (isPlaying) {
      audio.pause();
    } else {
      try {
        await audio.play();
      } catch {
        setIsPlaying(false);
      }
    }
  };

  const handleSeek = (index: number) => {
    const audio = audioRef.current;
    if (!audio || !duration) return;
    const ratio = (index + 0.5) / bars.length;
    audio.currentTime = ratio * duration;
    setCurrentTime(audio.currentTime);
  };

  const cycleSpeed = () => {
    setSpeed((prev) => (prev === 1 ? 1.5 : prev === 1.5 ? 2 : 1));
  };

  const progress = duration > 0 ? Math.min(1, currentTime / duration) : 0;

  return (
    <div className="flex items-center gap-3 min-w-[230px] max-w-[320px]">
      <audio
        ref={audioRef}
        src={src}
        preload="metadata"
        onPlay={() => setIsPlaying(true)}
        onPause={() => setIsPlaying(false)}
        onEnded={() => {
          setIsPlaying(false);
          setCurrentTime(0);
        }}
        onTimeUpdate={(e) => setCurrentTime(e.currentTarget.currentTime)}
        onLoadedMetadata={(e) => {
          const metaDur = e.currentTarget.duration;
          if (Number.isFinite(metaDur) && metaDur > 0) {
            setDuration(metaDur);
          }
        }}
      />

      <button
        type="button"
        onClick={togglePlay}
        aria-label={isPlaying ? 'Pause voice message' : 'Play voice message'}
        className={`w-9 h-9 rounded-full flex items-center justify-center shrink-0 transition-colors cursor-pointer ${
          isOwn
            ? 'bg-white text-[#2563EB] hover:bg-blue-50'
            : 'bg-[#2563EB] text-white hover:bg-[#1D4ED8]'
        }`}
      >
        {isPlaying ? <Pause className="w-4 h-4" /> : <Play className="w-4 h-4 ml-0.5" />}
      </button>

      <div className="flex-1 flex flex-col gap-1">
        <div className="flex items-end gap-[2px] h-7">
          {bars.map((amp, i) => {
            const active = i / bars.length <= progress;
            const heightPct = Math.max(20, Math.round(amp * 100));
            return (
              <button
                key={i}
                type="button"
                onClick={() => handleSeek(i)}
                aria-label={`Seek to ${Math.round((i / bars.length) * 100)}%`}
                style={{ height: `${heightPct}%` }}
                className={`flex-1 min-w-[3px] rounded-full transition-colors cursor-pointer ${
                  isOwn
                    ? active
                      ? 'bg-white'
                      : 'bg-white/40 hover:bg-white/70'
                    : active
                      ? 'bg-[#2563EB]'
                      : 'bg-[#CBD5E1] hover:bg-[#94A3B8]'
                }`}
              />
            );
          })}
        </div>

        <div
          className={`flex items-center justify-between text-[11px] font-mono tabular-nums ${
            isOwn ? 'text-blue-100' : 'text-[#64748B]'
          }`}
        >
          <span>{formatDuration(isPlaying ? currentTime : duration)}</span>
          <button
            type="button"
            onClick={cycleSpeed}
            className={`px-1 rounded cursor-pointer transition-colors ${
              isOwn ? 'hover:bg-white/15' : 'hover:bg-[#E2E8F0]'
            }`}
          >
            {speed}x
          </button>
        </div>
      </div>
    </div>
  );
}
