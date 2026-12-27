import { useEffect, useMemo, useRef, useState, type ChangeEvent, type DragEvent } from "react";
import { useLocation } from "wouter";
import { Icon } from "../components/Icon";
import { TemplateChips } from "../components/TemplateChips";
import { toast } from "../components/Toast";
import { getSetupIssue } from "../lib/api/provider";
import { recorderSession } from "../lib/audio/recorder";
import { formatDuration } from "../lib/audio/wav";
import { useRecorder, useSettings } from "../lib/hooks";
import { createNoteFromAudio, finishRecordingAndSave } from "../lib/notes";
import { runPipeline } from "../lib/pipeline";
import { consumeRecordIntent } from "../lib/record-intent";
import { getSettings } from "../lib/settings";
import { listTemplates } from "../lib/templates";

const AUDIO_EXT = /\.(mp3|m4a|wav|webm|ogg|opus|aac|flac|amr|mp4|mov|wma|3gp|aiff?)$/i;

function isAudioFile(file: File): boolean {
  return file.type.startsWith("audio/") || file.type === "video/mp4" || AUDIO_EXT.test(file.name);
}

function guessMime(fileName: string): string {
  const ext = fileName.toLowerCase().split(".").pop() ?? "";
  const map: Record<string, string> = {
    mp3: "audio/mpeg",
    m4a: "audio/mp4",
    mp4: "audio/mp4",
    wav: "audio/wav",
    webm: "audio/webm",
    ogg: "audio/ogg",
    opus: "audio/ogg",
    aac: "audio/aac",
    flac: "audio/flac",
    amr: "audio/amr",
  };
  return map[ext] ?? "application/octet-stream";
}

function useWakeLock(active: boolean) {
  useEffect(() => {
    if (!active) return;
    let cancelled = false;
    let sentinel: { release: () => Promise<void> } | null = null;
    const acquire = async () => {
      try {
        const nav = navigator as Navigator & {
          wakeLock?: { request: (type: "screen") => Promise<{ release: () => Promise<void> }> };
        };
        if (!nav.wakeLock || document.visibilityState !== "visible") return;
        sentinel = await nav.wakeLock.request("screen");
        if (cancelled) void sentinel?.release();
      } catch {
        // 屏幕常亮只是增强，失败不影响录音
      }
    };
    void acquire();
    const onVisibility = () => {
      if (document.visibilityState === "visible") void acquire();
    };
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      cancelled = true;
      document.removeEventListener("visibilitychange", onVisibility);
      void sentinel?.release();
    };
  }, [active]);
}

function WaveBars({ level, active }: { level: number; active: boolean }) {
  const shape = [0.5, 0.85, 1, 0.72, 0.42];
  return (
    <div className={`wave-bars${active ? " is-active" : ""}`} aria-hidden="true">
      {shape.map((s, i) => (
        <span key={i} style={{ transform: `scaleY(${active ? Math.max(0.16, Math.min(1, level * s * 1.9 + 0.14)) : 0.14})` }} />
      ))}
    </div>
  );
}

export function RecordPage() {
  const [, navigate] = useLocation();
  const settings = useSettings();
  const rec = useRecorder();

  const [mode, setMode] = useState<"record" | "upload">(() => consumeRecordIntent() ?? "record");

  const templates = useMemo(() => listTemplates(settings.customTemplates), [settings.customTemplates]);
  const validIds = useMemo(() => new Set(templates.map((t) => t.id)), [templates]);
  const [selected, setSelected] = useState<string[]>(() => {
    const initial = settings.defaultTemplates.filter((id) => templates.some((t) => t.id === id));
    return initial.length > 0 ? initial : ["general"];
  });
  // 自定义模板被删除后，清理失效的选择
  useEffect(() => {
    setSelected((prev) => {
      const next = prev.filter((id) => validIds.has(id));
      return next.length > 0 ? next : ["general"];
    });
  }, [validIds]);

  const [title, setTitle] = useState("");
  const [busy, setBusy] = useState(false);
  const [dragOver, setDragOver] = useState(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const recordingActive = rec.state === "recording" || rec.state === "paused";
  const starting = rec.state === "starting" || rec.state === "stopping";
  const setupIssue = getSetupIssue(settings);

  useWakeLock(rec.state === "recording");

  // 如果用浏览器返回键等方式离开记录页时仍在录音：自动停止并保存，避免录音在后台“失控”
  useEffect(() => {
    return () => {
      if (!recorderSession.active) return;
      void (async () => {
        try {
          const note = await finishRecordingAndSave({ templates: getSettings().defaultTemplates });
          if (note) void runPipeline(note.id);
        } catch {
          await recorderSession.cancel();
        }
      })();
    };
  }, []);

  const toggleTemplate = (id: string) => {
    setSelected((prev) => {
      if (prev.includes(id)) {
        if (prev.length === 1) {
          toast("至少保留一种纪要形式", "info");
          return prev;
        }
        return prev.filter((x) => x !== id);
      }
      return [...prev, id];
    });
  };

  const handleStart = async () => {
    if (busy || starting) return;
    setBusy(true);
    recorderSession.clearError();
    try {
      await recorderSession.start();
    } finally {
      setBusy(false);
    }
  };

  const handleStop = async () => {
    if (busy) return;
    setBusy(true);
    try {
      const result = await recorderSession.stop();
      if (!result || result.parts.length === 0) {
        toast("没有录到声音，请检查麦克风后重试", "error");
        return;
      }
      const note = await createNoteFromAudio({
        parts: result.parts,
        mimeType: result.mimeType,
        source: "record",
        title,
        elapsedMs: result.elapsedMs,
        templates: selected,
      });
      setTitle("");
      navigate(`/note/${note.id}`);
      void runPipeline(note.id);
    } catch {
      toast("保存录音失败，请检查浏览器存储空间是否充足", "error");
    } finally {
      setBusy(false);
    }
  };

  const handleCancel = async () => {
    if (!window.confirm("确定放弃这段录音吗？")) return;
    setBusy(true);
    try {
      await recorderSession.cancel();
    } finally {
      setBusy(false);
    }
  };

  const startUpload = async (file: File) => {
    if (busy) return;
    if (!isAudioFile(file)) {
      toast("请选择音频文件（MP3、M4A、WAV 等）", "error");
      return;
    }
    if (file.size === 0) {
      toast("这个文件是空的", "error");
      return;
    }
    if (file.size > 500 * 1024 * 1024) {
      toast("文件超过 500MB，浏览器处理不了，请剪短一些再试", "error");
      return;
    }
    if (file.size > 150 * 1024 * 1024) {
      toast("文件较大，处理时间会比较长，请保持页面在前台", "info");
    }
    setBusy(true);
    try {
      const note = await createNoteFromAudio({
        parts: [file],
        mimeType: file.type || guessMime(file.name),
        source: "upload",
        title,
        fileName: file.name,
        templates: selected,
      });
      setTitle("");
      navigate(`/note/${note.id}`);
      void runPipeline(note.id);
    } catch {
      toast("保存音频失败，请检查浏览器存储空间是否充足", "error");
    } finally {
      setBusy(false);
    }
  };

  const onFileChange = (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (file) void startUpload(file);
  };

  const onDrop = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setDragOver(false);
    const file = e.dataTransfer.files?.[0];
    if (file) void startUpload(file);
  };

  return (
    <div className="page record-page">
      <header className="page-head">
        <h1 className="page-title">记录</h1>
        <p className="page-sub">录一段谈话，或者上传已有的录音</p>
      </header>

      {setupIssue && (
        <div className="notice notice-warn">
          <Icon name="info" size={18} />
          <p className="notice-text">{setupIssue}</p>
          <button type="button" className="btn btn-small btn-ghost" onClick={() => navigate("/settings")}>
            去设置
          </button>
        </div>
      )}

      <div className="segmented" role="tablist" aria-label="记录方式">
        <button
          type="button"
          role="tab"
          aria-selected={mode === "record"}
          className={mode === "record" ? "is-active" : ""}
          onClick={() => setMode("record")}
          disabled={recordingActive || starting}
        >
          <Icon name="mic" size={16} />
          录音
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={mode === "upload"}
          className={mode === "upload" ? "is-active" : ""}
          onClick={() => setMode("upload")}
          disabled={recordingActive || starting}
        >
          <Icon name="upload" size={16} />
          上传音频
        </button>
      </div>

      {mode === "record" ? (
        <section className="record-stage" aria-live="polite">
          {recordingActive ? (
            <>
              <div className="rec-timer tabular">{formatDuration(rec.elapsedMs / 1000)}</div>
              <WaveBars level={rec.level} active={rec.state === "recording"} />
              <p className="rec-status">
                {rec.state === "paused"
                  ? "已暂停，点中间的按钮继续"
                  : rec.segments > 0
                    ? `正在录音 · 已自动分段 ${rec.segments + 1}`
                    : "正在录音…"}
              </p>
              <div className="rec-controls">
                <button
                  type="button"
                  className="rec-btn rec-btn-secondary"
                  onClick={() => (rec.state === "recording" ? recorderSession.pause() : recorderSession.resume())}
                  aria-label={rec.state === "recording" ? "暂停录音" : "继续录音"}
                >
                  <Icon name={rec.state === "recording" ? "pause" : "play"} size={24} />
                </button>
                <button
                  type="button"
                  className="rec-btn rec-btn-stop"
                  onClick={() => void handleStop()}
                  disabled={busy}
                  aria-label="停止并生成纪要"
                >
                  <Icon name={rec.state === "stopping" ? "loader" : "stop"} size={28} />
                </button>
                <button
                  type="button"
                  className="rec-btn rec-btn-ghost"
                  onClick={() => void handleCancel()}
                  disabled={busy}
                  aria-label="放弃录音"
                >
                  <Icon name="trash" size={22} />
                </button>
              </div>
              <p className="rec-tip">录音时请保持屏幕常亮；切到其他应用可能会中断录音。</p>
            </>
          ) : (
            <>
              <button
                type="button"
                className={`rec-main${starting ? " is-busy" : ""}`}
                onClick={() => void handleStart()}
                disabled={busy || starting}
                aria-label="开始录音"
              >
                <Icon name={starting ? "loader" : "mic"} size={42} />
              </button>
              <p className="rec-hint-title">{starting ? "正在准备麦克风…" : "点击开始录音"}</p>
              <p className="rec-hint">
                把手机放在桌上，家人围坐就好。
                <br />
                录音只保存在这台设备上。
              </p>
            </>
          )}
          {rec.error && (
            <div className="notice notice-error" role="alert">
              <Icon name="alert" size={18} />
              <p className="notice-text">{rec.error}</p>
            </div>
          )}
        </section>
      ) : (
        <section className="upload-stage">
          <input
            ref={fileInputRef}
            type="file"
            accept="audio/*,.m4a,.mp3,.wav,.webm,.ogg,.opus,.aac,.flac,.amr,.mp4"
            className="visually-hidden"
            onChange={onFileChange}
            aria-label="选择音频文件"
          />
          <div
            className={`dropzone${dragOver ? " is-over" : ""}${busy ? " is-busy" : ""}`}
            onDragOver={(e) => {
              e.preventDefault();
              setDragOver(true);
            }}
            onDragLeave={() => setDragOver(false)}
            onDrop={onDrop}
          >
            <span className="dropzone-icon">
              <Icon name={busy ? "loader" : "upload"} size={28} />
            </span>
            <h2>{busy ? "正在保存音频…" : "选择或拖入一段录音"}</h2>
            <p>支持 MP3、M4A、WAV、WebM、OGG 等常见格式，单次建议不超过 150MB。</p>
            <button
              type="button"
              className="btn btn-primary"
              onClick={() => fileInputRef.current?.click()}
              disabled={busy}
            >
              <Icon name="upload" size={18} />
              选择音频文件
            </button>
          </div>
        </section>
      )}

      <section className="form-card">
        <label className="field">
          <span className="field-label">标题（可选）</span>
          <input
            type="text"
            className="text-input"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder="不填就按内容自动起标题"
            maxLength={60}
            disabled={recordingActive || starting}
          />
        </label>
        <div className="field">
          <span className="field-label">
            生成哪些纪要 <em>可多选</em>
          </span>
          <TemplateChips templates={templates} selected={selected} onToggle={toggleTemplate} disabled={recordingActive || starting} />
        </div>
      </section>
    </div>
  );
}
