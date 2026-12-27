import { ASR_CHUNK_SECONDS, SAMPLE_RATE, slicePcm } from "./wav";

export class AudioDecodeError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "AudioDecodeError";
  }
}

export interface PcmChunk {
  pcm: Float32Array;
  startMs: number;
  endMs: number;
}

function audioContextCtor(): typeof AudioContext {
  const w = window as unknown as {
    AudioContext?: typeof AudioContext;
    webkitAudioContext?: typeof AudioContext;
  };
  const Ctor = w.AudioContext ?? w.webkitAudioContext;
  if (!Ctor) throw new AudioDecodeError("当前浏览器不支持音频解码。");
  return Ctor;
}

function downmixToMono(buffer: AudioBuffer): Float32Array {
  const channels = buffer.numberOfChannels;
  const length = buffer.length;
  if (channels === 1) return buffer.getChannelData(0);
  const out = new Float32Array(length);
  for (let c = 0; c < channels; c++) {
    const data = buffer.getChannelData(c);
    for (let i = 0; i < length; i++) out[i] += data[i] / channels;
  }
  return out;
}

/**
 * 解码任意浏览器可读的音频，重采样为 16kHz 单声道 Float32 PCM。
 * 同时兼容录音分段与用户上传的文件。
 */
export async function decodeBlobToMono16k(blob: Blob): Promise<{ pcm: Float32Array; durationSec: number }> {
  let arrayBuffer: ArrayBuffer;
  try {
    arrayBuffer = await blob.arrayBuffer();
  } catch {
    throw new AudioDecodeError("读取音频文件失败，请重试。");
  }
  const Ctor = audioContextCtor();
  const ctx = new Ctor();
  let decoded: AudioBuffer;
  try {
    decoded = await ctx.decodeAudioData(arrayBuffer);
  } catch {
    throw new AudioDecodeError(
      "无法解码这段音频。当前浏览器可能不支持该格式，请换成 MP3、M4A 或 WAV 后重试。",
    );
  } finally {
    void ctx.close?.();
  }

  const durationSec = decoded.duration;
  if (decoded.sampleRate === SAMPLE_RATE) {
    const mono = downmixToMono(decoded);
    return { pcm: mono.slice(), durationSec };
  }

  // 用 OfflineAudioContext 重采样到 16k 单声道
  const frames = Math.max(1, Math.ceil(durationSec * SAMPLE_RATE));
  const OfflineCtor =
    window.OfflineAudioContext ??
    (window as unknown as { webkitOfflineAudioContext?: typeof OfflineAudioContext })
      .webkitOfflineAudioContext;
  if (!OfflineCtor) {
    // 极老浏览器：直接降混，采样率不匹配时由服务端重采样（我们仍按 16k 上报会不准，故降级为手动线性插值）
    return { pcm: linearResample(downmixToMono(decoded), decoded.sampleRate, SAMPLE_RATE), durationSec };
  }
  const offline = new OfflineCtor(1, frames, SAMPLE_RATE);
  const source = offline.createBufferSource();
  source.buffer = decoded;
  source.connect(offline.destination);
  source.start();
  const rendered = await offline.startRendering();
  return { pcm: rendered.getChannelData(0).slice(), durationSec };
}

function linearResample(input: Float32Array, fromRate: number, toRate: number): Float32Array {
  const ratio = fromRate / toRate;
  const outLength = Math.max(1, Math.floor(input.length / ratio));
  const out = new Float32Array(outLength);
  for (let i = 0; i < outLength; i++) {
    const pos = i * ratio;
    const i0 = Math.floor(pos);
    const i1 = Math.min(input.length - 1, i0 + 1);
    const frac = pos - i0;
    out[i] = input[i0] * (1 - frac) + input[i1] * frac;
  }
  return out;
}

/**
 * 把音频分段（录音的多个分段，或上传的单个文件）解码成可直接提交给
 * 转写接口的 3 分钟 PCM 分片，startMs/endMs 为相对整段音频的偏移。
 */
export async function partsToPcmChunks(
  parts: Blob[],
  options: { chunkSeconds?: number; onProgress?: (decoded: number, total: number) => void } = {},
): Promise<{ chunks: PcmChunk[]; durationSec: number }> {
  const chunkSeconds = options.chunkSeconds ?? ASR_CHUNK_SECONDS;
  const chunks: PcmChunk[] = [];
  let offsetMs = 0;

  for (let p = 0; p < parts.length; p++) {
    options.onProgress?.(p, parts.length);
    const { pcm } = await decodeBlobToMono16k(parts[p]);
    if (pcm.length === 0) continue;
    const partDurationMs = (pcm.length / SAMPLE_RATE) * 1000;
    const pieces = slicePcm(pcm, SAMPLE_RATE, chunkSeconds);
    pieces.forEach((piece, i) => {
      if (piece.length === 0) return;
      const startMs = offsetMs + i * chunkSeconds * 1000;
      const endMs = Math.min(offsetMs + partDurationMs, startMs + (piece.length / SAMPLE_RATE) * 1000);
      chunks.push({ pcm: piece, startMs: Math.round(startMs), endMs: Math.round(endMs) });
    });
    offsetMs += partDurationMs;
  }

  return { chunks, durationSec: offsetMs / 1000 };
}
