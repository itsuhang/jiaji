export const SAMPLE_RATE = 16000;
/** 每个转写分片的最大秒数（小于接口 5 分钟限制，留出余量） */
export const ASR_CHUNK_SECONDS = 180;

/** 把 PCM 切成固定时长的片段（最后一段可能更短） */
export function slicePcm(
  pcm: Float32Array,
  sampleRate: number = SAMPLE_RATE,
  chunkSeconds: number = ASR_CHUNK_SECONDS,
): Float32Array[] {
  const step = Math.max(1, Math.floor(sampleRate * chunkSeconds));
  const pieces: Float32Array[] = [];
  for (let start = 0; start < pcm.length; start += step) {
    pieces.push(pcm.subarray(start, Math.min(pcm.length, start + step)));
  }
  return pieces;
}

function writeAscii(view: DataView, offset: number, text: string) {
  for (let i = 0; i < text.length; i++) view.setUint8(offset + i, text.charCodeAt(i));
}

/** 把单声道 Float32 PCM 编码为 16-bit PCM WAV */
export function encodeWavPcm16(pcm: Float32Array, sampleRate: number = SAMPLE_RATE): Uint8Array {
  const dataLength = pcm.length * 2;
  const buffer = new ArrayBuffer(44 + dataLength);
  const view = new DataView(buffer);
  writeAscii(view, 0, "RIFF");
  view.setUint32(4, 36 + dataLength, true);
  writeAscii(view, 8, "WAVE");
  writeAscii(view, 12, "fmt ");
  view.setUint32(16, 16, true); // fmt chunk size
  view.setUint16(20, 1, true); // PCM
  view.setUint16(22, 1, true); // mono
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true); // byte rate
  view.setUint16(32, 2, true); // block align
  view.setUint16(34, 16, true); // bits per sample
  writeAscii(view, 36, "data");
  view.setUint32(40, dataLength, true);
  let offset = 44;
  for (let i = 0; i < pcm.length; i++, offset += 2) {
    const s = Math.max(-1, Math.min(1, pcm[i]));
    view.setInt16(offset, s < 0 ? s * 0x8000 : s * 0x7fff, true);
  }
  return new Uint8Array(buffer);
}

/** 大数组安全转 base64（避免 String.fromCharCode 展开爆栈） */
export function bytesToBase64(bytes: Uint8Array): string {
  const BLOCK = 0x8000;
  let binary = "";
  for (let i = 0; i < bytes.length; i += BLOCK) {
    const slice = bytes.subarray(i, i + BLOCK);
    binary += String.fromCharCode.apply(null, slice as unknown as number[]);
  }
  return btoa(binary);
}

/** 上传一个 16k 单声道 PCM 分片所需的 data URI */
export function pcmToWavDataUri(pcm: Float32Array, sampleRate: number = SAMPLE_RATE): string {
  return `data:audio/wav;base64,${bytesToBase64(encodeWavPcm16(pcm, sampleRate))}`;
}

export function formatDuration(totalSeconds: number): string {
  const sec = Math.max(0, Math.round(totalSeconds));
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  const s = sec % 60;
  const pad = (n: number) => String(n).padStart(2, "0");
  return h > 0 ? `${h}:${pad(m)}:${pad(s)}` : `${pad(m)}:${pad(s)}`;
}

export function formatClock(ms: number): string {
  return formatDuration(Math.floor(ms / 1000));
}
