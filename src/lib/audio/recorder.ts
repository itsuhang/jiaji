export type RecorderState = "idle" | "starting" | "recording" | "paused" | "stopping";

export interface RecorderSnapshot {
  state: RecorderState;
  elapsedMs: number;
  level: number;
  segments: number;
  error?: string;
}

export interface RecordingResult {
  parts: Blob[];
  mimeType: string;
  elapsedMs: number;
}

/** 每 4 分钟自动切成一段，保证每段都小于接口的 5 分钟限制 */
const ROTATE_AFTER_MS = 4 * 60 * 1000;
const TICK_MS = 100;

function pickMimeType(): string {
  if (typeof MediaRecorder === "undefined") return "";
  const candidates = [
    "audio/webm;codecs=opus",
    "audio/webm",
    "audio/mp4;codecs=mp4a.40.2",
    "audio/mp4",
    "audio/ogg;codecs=opus",
  ];
  if (typeof MediaRecorder.isTypeSupported !== "function") return "";
  for (const c of candidates) {
    if (MediaRecorder.isTypeSupported(c)) return c;
  }
  return "";
}

function friendlyRecorderError(err: unknown): string {
  const name = (err as { name?: string })?.name ?? "";
  switch (name) {
    case "NotAllowedError":
    case "SecurityError":
      return "没有麦克风权限。请在浏览器设置里允许使用麦克风后再试。";
    case "NotFoundError":
      return "没有找到可用的麦克风。";
    case "NotReadableError":
      return "麦克风被其他应用占用了，关掉后再试。";
    case "OverconstrainedError":
      return "当前麦克风不支持所需的录音参数。";
    default:
      return "无法开始录音，请检查麦克风后重试。";
  }
}

/**
 * 全局唯一的录音会话：页面切换时录音不中断。
 * 长时间录音会自动分段，停止后得到多个独立可解码的 Blob。
 */
class RecorderSession {
  private snap: RecorderSnapshot = { state: "idle", elapsedMs: 0, level: 0, segments: 0 };
  private listeners = new Set<() => void>();

  private stream: MediaStream | null = null;
  private recorder: MediaRecorder | null = null;
  private activeChunks: Blob[] = [];
  private parts: Blob[] = [];
  private mimeType = "audio/webm";

  private accumulatedMs = 0;
  private runningSince: number | null = null;
  private segAccumulatedMs = 0;
  private segRunningSince: number | null = null;

  private tickTimer: number | null = null;
  private rotating = false;
  private audioCtx: AudioContext | null = null;
  private analyser: AnalyserNode | null = null;
  private levelData: Float32Array | null = null;
  private sourceNode: MediaStreamAudioSourceNode | null = null;

  subscribe = (fn: () => void): (() => void) => {
    this.listeners.add(fn);
    return () => {
      this.listeners.delete(fn);
    };
  };

  getSnapshot = (): RecorderSnapshot => this.snap;

  get active(): boolean {
    return (
      this.snap.state === "recording" ||
      this.snap.state === "paused" ||
      this.snap.state === "starting"
    );
  }

  get elapsedMs(): number {
    return this.snap.elapsedMs;
  }

  private set(patch: Partial<RecorderSnapshot>) {
    this.snap = { ...this.snap, ...patch };
    this.listeners.forEach((fn) => fn());
  }

  async start(): Promise<void> {
    if (this.active) return;
    if (typeof navigator === "undefined" || !navigator.mediaDevices?.getUserMedia) {
      this.set({
        state: "idle",
        error: "当前页面无法使用麦克风：请通过 HTTPS（或 localhost）打开本应用。",
      });
      return;
    }
    if (typeof MediaRecorder === "undefined") {
      this.set({ state: "idle", error: "当前浏览器不支持录音，请换用 Safari 或 Chrome。" });
      return;
    }

    this.set({ state: "starting", elapsedMs: 0, level: 0, segments: 0, error: undefined });
    this.parts = [];
    this.accumulatedMs = 0;
    this.runningSince = null;
    this.segAccumulatedMs = 0;
    this.segRunningSince = null;

    try {
      this.stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
          channelCount: 1,
        },
      });
    } catch (err) {
      this.stream = null;
      this.set({ state: "idle", error: friendlyRecorderError(err) });
      return;
    }

    const preferred = pickMimeType();
    try {
      this.mimeType = preferred || "audio/webm";
      this.startMediaRecorder(preferred);
      this.mimeType = this.recorder?.mimeType || preferred || "audio/webm";
      this.setupAnalyser();
    } catch (err) {
      this.cleanupMedia();
      this.set({ state: "idle", error: friendlyRecorderError(err) });
      return;
    }

    const now = performance.now();
    this.runningSince = now;
    this.segRunningSince = now;
    this.set({ state: "recording", elapsedMs: 0, level: 0, segments: 0 });
    this.tickTimer = window.setInterval(() => this.tick(), TICK_MS);
  }

  pause(): void {
    if (this.snap.state !== "recording" || !this.recorder) return;
    const now = performance.now();
    if (this.runningSince !== null) {
      this.accumulatedMs += now - this.runningSince;
      this.runningSince = null;
    }
    if (this.segRunningSince !== null) {
      this.segAccumulatedMs += now - this.segRunningSince;
      this.segRunningSince = null;
    }
    try {
      this.recorder.pause();
    } catch {
      // 某些浏览器在非 running 状态会抛错，忽略
    }
    this.set({ state: "paused", elapsedMs: Math.round(this.accumulatedMs), level: 0 });
  }

  resume(): void {
    if (this.snap.state !== "paused" || !this.recorder) return;
    const now = performance.now();
    this.runningSince = now;
    this.segRunningSince = now;
    try {
      this.recorder.resume();
    } catch {
      // ignore
    }
    this.set({ state: "recording" });
  }

  async stop(): Promise<RecordingResult | null> {
    if (!this.active) return null;
    if (this.snap.state === "starting") return null;
    if (this.snap.state === "stopping") return null;

    const wasRecording = this.snap.state === "recording";
    if (wasRecording) {
      const now = performance.now();
      if (this.runningSince !== null) {
        this.accumulatedMs += now - this.runningSince;
        this.runningSince = null;
      }
    }
    this.set({ state: "stopping", level: 0 });

    if (this.tickTimer !== null) {
      window.clearInterval(this.tickTimer);
      this.tickTimer = null;
    }

    const last = await this.stopMediaRecorder();
    if (last) this.parts.push(last);

    const result: RecordingResult = {
      parts: this.parts.slice(),
      mimeType: this.mimeType,
      elapsedMs: Math.round(this.accumulatedMs),
    };
    const segmentCount = result.parts.length;
    this.cleanupMedia();
    this.parts = [];
    this.accumulatedMs = 0;
    this.segAccumulatedMs = 0;
    this.runningSince = null;
    this.segRunningSince = null;
    this.set({ state: "idle", elapsedMs: 0, level: 0, segments: segmentCount });
    return result.parts.length > 0 ? result : null;
  }

  async cancel(): Promise<void> {
    if (!this.active && this.snap.state !== "stopping") return;
    if (this.tickTimer !== null) {
      window.clearInterval(this.tickTimer);
      this.tickTimer = null;
    }
    try {
      await this.stopMediaRecorder();
    } catch {
      // ignore
    }
    this.parts = [];
    this.cleanupMedia();
    this.accumulatedMs = 0;
    this.segAccumulatedMs = 0;
    this.runningSince = null;
    this.segRunningSince = null;
    this.set({ state: "idle", elapsedMs: 0, level: 0, segments: 0 });
  }

  clearError(): void {
    if (this.snap.error) this.set({ error: undefined });
  }

  // ---- 内部实现 ----

  private startMediaRecorder(preferredMime?: string) {
    if (!this.stream) throw new Error("no stream");
    const options: MediaRecorderOptions = { audioBitsPerSecond: 32000 };
    if (preferredMime) options.mimeType = preferredMime;
    let rec: MediaRecorder;
    try {
      rec = new MediaRecorder(this.stream, options);
    } catch {
      rec = new MediaRecorder(this.stream);
    }
    this.activeChunks = [];
    rec.ondataavailable = (event) => {
      if (event.data && event.data.size > 0) this.activeChunks.push(event.data);
    };
    this.mimeType = rec.mimeType || preferredMime || "audio/webm";
    this.recorder = rec;
    rec.start(1000);
  }

  private stopMediaRecorder(): Promise<Blob | null> {
    const rec = this.recorder;
    this.recorder = null;
    if (!rec || rec.state === "inactive") {
      this.activeChunks = [];
      return Promise.resolve(null);
    }
    return new Promise((resolve) => {
      const finish = () => {
        const blob = new Blob(this.activeChunks, { type: rec.mimeType || this.mimeType });
        this.activeChunks = [];
        resolve(blob.size > 0 ? blob : null);
      };
      rec.onstop = finish;
      try {
        rec.stop();
      } catch {
        finish();
      }
    });
  }

  private setupAnalyser() {
    try {
      const Ctor =
        window.AudioContext ??
        (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!Ctor || !this.stream) return;
      this.audioCtx = new Ctor();
      void this.audioCtx.resume?.();
      this.analyser = this.audioCtx.createAnalyser();
      this.analyser.fftSize = 1024;
      this.analyser.smoothingTimeConstant = 0.7;
      this.sourceNode = this.audioCtx.createMediaStreamSource(this.stream);
      this.sourceNode.connect(this.analyser);
      this.levelData = new Float32Array(this.analyser.fftSize);
    } catch {
      // 电平显示只是装饰，失败不影响录音
      this.analyser = null;
    }
  }

  private readLevel(): number {
    if (!this.analyser || !this.levelData) return 0;
    this.analyser.getFloatTimeDomainData(this.levelData as Float32Array<ArrayBuffer>);
    let sum = 0;
    for (let i = 0; i < this.levelData.length; i++) sum += this.levelData[i] * this.levelData[i];
    const rms = Math.sqrt(sum / this.levelData.length);
    return Math.min(1, rms * 6);
  }

  private tick() {
    if (this.snap.state !== "recording") return;
    const now = performance.now();
    const elapsed = this.accumulatedMs + (this.runningSince !== null ? now - this.runningSince : 0);
    const segElapsed =
      this.segAccumulatedMs + (this.segRunningSince !== null ? now - this.segRunningSince : 0);
    const level = Math.round(this.readLevel() * 50) / 50;
    this.set({ elapsedMs: Math.round(elapsed), level });

    if (!this.rotating && segElapsed >= ROTATE_AFTER_MS) {
      void this.rotate();
    }
  }

  private async rotate() {
    if (this.rotating || this.snap.state !== "recording") return;
    this.rotating = true;
    try {
      // 固定旧分段的计时，停止并收集这一段的 Blob
      const now = performance.now();
      if (this.segRunningSince !== null) {
        this.segAccumulatedMs += now - this.segRunningSince;
        this.segRunningSince = null;
      }
      const blob = await this.stopMediaRecorder();
      if (blob) this.parts.push(blob);

      if (this.snap.state === "recording" && this.stream) {
        this.startMediaRecorder(this.mimeType.includes("webm") ? "audio/webm;codecs=opus" : pickMimeType());
        this.segAccumulatedMs = 0;
        this.segRunningSince = this.snap.state === "recording" ? performance.now() : null;
        this.set({ segments: this.parts.length });
      }
    } catch {
      // 分段失败时继续使用当前录音器；用户停止时仍能拿到已有音频
    } finally {
      this.rotating = false;
    }
  }

  private cleanupMedia() {
    this.recorder = null;
    this.activeChunks = [];
    try {
      this.sourceNode?.disconnect();
    } catch {
      // ignore
    }
    this.sourceNode = null;
    this.analyser = null;
    this.levelData = null;
    if (this.audioCtx) {
      void this.audioCtx.close?.();
      this.audioCtx = null;
    }
    if (this.stream) {
      this.stream.getTracks().forEach((t) => t.stop());
      this.stream = null;
    }
  }
}

export const recorderSession = new RecorderSession();
