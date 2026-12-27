import { useEffect, useRef, useState, type CSSProperties } from "react";
import { formatDuration } from "../lib/audio/wav";
import { dbGetAudio } from "../lib/db";
import { Icon } from "./Icon";

function probeOne(url: string): Promise<number | null> {
  return new Promise((resolve) => {
    const audio = new Audio();
    let settled = false;
    let hackTimer = 0;
    const finish = (value: number | null) => {
      if (settled) return;
      settled = true;
      window.clearTimeout(metaTimer);
      window.clearTimeout(hackTimer);
      audio.onloadedmetadata = null;
      audio.ontimeupdate = null;
      audio.onerror = null;
      resolve(value);
    };
    const metaTimer = window.setTimeout(() => finish(null), 2500);
    audio.preload = "metadata";
    audio.onloadedmetadata = () => {
      if (Number.isFinite(audio.duration) && audio.duration > 0) {
        finish(audio.duration);
        return;
      }
      // 部分浏览器对 MediaRecorder 生成的 WebM 报告 duration = Infinity，用跳转末尾的方式逼它算出时长
      const onTimeUpdate = () => {
        if (Number.isFinite(audio.duration) && audio.duration > 0) {
          finish(audio.duration);
        }
      };
      audio.ontimeupdate = onTimeUpdate;
      hackTimer = window.setTimeout(() => finish(null), 1800);
      try {
        audio.currentTime = 1e7;
      } catch {
        finish(null);
      }
    };
    audio.onerror = () => finish(null);
    audio.src = url;
  });
}

async function probeDurations(urls: string[]): Promise<(number | null)[]> {
  return Promise.all(urls.map((u) => probeOne(u).catch(() => null)));
}

function LoadedPlayer({ urls, fallbackDurationSec }: { urls: string[]; fallbackDurationSec: number }) {
  const partsCount = urls.length;
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const [durations, setDurations] = useState<(number | null)[]>(() => urls.map(() => null));
  const [index, setIndex] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [wantPlay, setWantPlay] = useState(false);
  const [time, setTime] = useState(0);
  const pendingSeekRef = useRef<number | null>(null);

  useEffect(() => {
    let cancelled = false;
    setDurations(urls.map(() => null));
    probeDurations(urls).then((ds) => {
      if (!cancelled) setDurations(ds);
    });
    return () => {
      cancelled = true;
    };
  }, [urls]);

  const allKnown = durations.length === partsCount && durations.every((d) => d !== null && d > 0);
  const knownTotal = allKnown ? (durations as number[]).reduce((sum, d) => sum + d, 0) : null;
  const estimateTotal = fallbackDurationSec > 0 ? fallbackDurationSec : (knownTotal ?? 0);
  const partEstimate = !allKnown && estimateTotal > 0 ? estimateTotal / partsCount : 0;
  const partDuration = (i: number) => durations[i] ?? partEstimate;
  const totalDuration = knownTotal ?? estimateTotal;
  const before = (i: number) => {
    let sum = 0;
    for (let k = 0; k < i; k++) sum += partDuration(k);
    return sum;
  };
  const globalTime = Math.min(totalDuration || Number.POSITIVE_INFINITY, before(index) + time);
  const canSeek = durations[index] !== null && durations[index] !== undefined && totalDuration > 0;

  // 切换分段后：应用待定位的进度，并在需要时自动继续播放
  useEffect(() => {
    const audio = audioRef.current;
    if (!audio) return;
    const pending = pendingSeekRef.current;
    pendingSeekRef.current = null;
    if (pending !== null && pending > 0) {
      try {
        audio.currentTime = pending;
        setTime(pending);
      } catch {
        // ignore
      }
    }
    if (wantPlay) {
      void audio.play().catch(() => {
        setWantPlay(false);
        setPlaying(false);
      });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [index]);

  useEffect(() => {
    if (index >= partsCount) setIndex(0);
  }, [index, partsCount]);

  const togglePlay = () => {
    const audio = audioRef.current;
    if (!audio) return;
    if (playing) {
      audio.pause();
      setWantPlay(false);
    } else {
      setWantPlay(true);
      void audio.play().catch(() => {
        setWantPlay(false);
        setPlaying(false);
      });
    }
  };

  const handleEnded = () => {
    if (index < partsCount - 1) {
      pendingSeekRef.current = 0;
      setWantPlay(true);
      setTime(0);
      setIndex(index + 1);
    } else {
      setPlaying(false);
      setWantPlay(false);
      setTime(partDuration(index));
    }
  };

  const seekTo = (target: number) => {
    const clamped = Math.max(0, Math.min(totalDuration, target));
    let acc = 0;
    for (let i = 0; i < partsCount; i++) {
      const d = partDuration(i);
      if (clamped <= acc + d || i === partsCount - 1) {
        const offset = Math.max(0, Math.min(d, clamped - acc));
        if (i === index) {
          const audio = audioRef.current;
          if (audio) {
            try {
              audio.currentTime = offset;
            } catch {
              // ignore
            }
          }
          setTime(offset);
        } else {
          pendingSeekRef.current = offset;
          setIndex(i);
        }
        return;
      }
      acc += d;
    }
  };

  const safeIndex = Math.min(index, partsCount - 1);
  const pct = totalDuration > 0 ? Math.max(0, Math.min(100, (globalTime / totalDuration) * 100)) : 0;

  return (
    <div className="audio-player">
      <button
        type="button"
        className="audio-play"
        onClick={togglePlay}
        aria-label={playing ? "暂停播放" : "播放录音"}
      >
        <Icon name={playing ? "pause" : "play"} size={20} />
      </button>
      <div className="audio-main">
        <input
          className="audio-seek"
          type="range"
          min={0}
          max={Math.max(1, Math.floor(totalDuration))}
          step={1}
          value={Math.floor(globalTime)}
          onChange={(e) => seekTo(Number(e.target.value))}
          disabled={!canSeek}
          aria-label="播放进度"
          style={{ "--pct": `${pct}%` } as CSSProperties}
        />
        <div className="audio-meta">
          <span className="tabular">
            {formatDuration(globalTime)}
            {totalDuration > 0 ? ` / ${formatDuration(totalDuration)}` : ""}
          </span>
          {partsCount > 1 && (
            <span>
              第 {safeIndex + 1}/{partsCount} 段
            </span>
          )}
        </div>
      </div>
      <audio
        key={safeIndex}
        ref={audioRef}
        src={urls[safeIndex]}
        preload="metadata"
        onLoadedMetadata={() => {
          const audio = audioRef.current;
          if (!audio) return;
          setDurations((prev) => {
            if (Number.isFinite(audio.duration) && audio.duration > 0 && prev[safeIndex] !== audio.duration) {
              const next = prev.slice();
              next[safeIndex] = audio.duration;
              return next;
            }
            return prev;
          });
        }}
        onTimeUpdate={() => {
          const audio = audioRef.current;
          if (audio) setTime(audio.currentTime || 0);
        }}
        onPlay={() => setPlaying(true)}
        onPause={() => setPlaying(false)}
        onEnded={handleEnded}
        onError={() => {
          setPlaying(false);
          setWantPlay(false);
        }}
      />
    </div>
  );
}

/** 为音频分片创建 object URL，并在分片变化/组件卸载时释放（兼容 StrictMode 的 effect 二次执行） */
function PartsPlayer({ parts, fallbackDurationSec }: { parts: Blob[]; fallbackDurationSec: number }) {
  const [urls, setUrls] = useState<string[] | null>(null);
  useEffect(() => {
    const next = parts.map((p) => URL.createObjectURL(p));
    setUrls(next);
    return () => {
      next.forEach((u) => URL.revokeObjectURL(u));
    };
  }, [parts]);

  if (!urls || urls.length === 0) return null;
  return <LoadedPlayer urls={urls} fallbackDurationSec={fallbackDurationSec} />;
}

/** 从 IndexedDB 加载录音分片并播放；没有音频（如导入的备份）时不渲染 */
export function AudioPlayer({ noteId, fallbackDurationSec }: { noteId: string; fallbackDurationSec: number }) {
  const [parts, setParts] = useState<Blob[] | null>(null);

  useEffect(() => {
    let cancelled = false;
    setParts(null);
    dbGetAudio(noteId)
      .then((rec) => {
        if (!cancelled) setParts(rec?.parts ?? []);
      })
      .catch(() => {
        if (!cancelled) setParts([]);
      });
    return () => {
      cancelled = true;
    };
  }, [noteId]);

  if (!parts || parts.length === 0) return null;
  return <PartsPlayer key={noteId} parts={parts} fallbackDurationSec={fallbackDurationSec} />;
}
