import { describe, expect, it } from "vitest";
import {
  bytesToBase64,
  encodeWavPcm16,
  formatClock,
  formatDuration,
  pcmToWavDataUri,
  slicePcm,
} from "../src/lib/audio/wav";

describe("wav 编码与分片", () => {
  it("编码 16-bit PCM WAV 的文件头正确", () => {
    const pcm = new Float32Array([0, 0.5, -0.5, 1, -1]);
    const wav = encodeWavPcm16(pcm, 16000);
    const view = new DataView(wav.buffer, wav.byteOffset, wav.byteLength);
    const ascii = (offset: number, len: number) =>
      String.fromCharCode(...Array.from(wav.subarray(offset, offset + len)));

    expect(wav.byteLength).toBe(44 + pcm.length * 2);
    expect(ascii(0, 4)).toBe("RIFF");
    expect(ascii(8, 4)).toBe("WAVE");
    expect(ascii(12, 4)).toBe("fmt ");
    expect(view.getUint16(20, true)).toBe(1); // PCM
    expect(view.getUint16(22, true)).toBe(1); // mono
    expect(view.getUint32(24, true)).toBe(16000);
    expect(view.getUint32(28, true)).toBe(32000); // byte rate
    expect(view.getUint16(34, true)).toBe(16);
    expect(ascii(36, 4)).toBe("data");
    expect(view.getUint32(40, true)).toBe(pcm.length * 2);
    // 采样值：0.5 → 0x4000（16384 左右）
    expect(view.getInt16(44 + 2, true)).toBe(Math.trunc(0.5 * 0x7fff));
    expect(view.getInt16(44 + 0, true)).toBe(0);
  });

  it("bytesToBase64 与 Node Buffer 的结果一致（大数组也不爆栈）", () => {
    const bytes = new Uint8Array(100_000);
    for (let i = 0; i < bytes.length; i++) bytes[i] = (i * 31 + 7) % 256;
    expect(bytesToBase64(bytes)).toBe(Buffer.from(bytes).toString("base64"));

    const small = new Uint8Array([1, 2, 3, 250, 251]);
    expect(bytesToBase64(small)).toBe(Buffer.from(small).toString("base64"));
  });

  it("pcmToWavDataUri 生成 data URI", () => {
    const uri = pcmToWavDataUri(new Float32Array([0, 0.25]), 16000);
    expect(uri.startsWith("data:audio/wav;base64,UklGR")).toBe(true);
  });

  it("slicePcm 按固定秒数切分，最后一段保留余数", () => {
    const sampleRate = 10;
    const pcm = new Float32Array(25); // 2.5 秒
    const pieces = slicePcm(pcm, sampleRate, 1);
    expect(pieces.map((p) => p.length)).toEqual([10, 10, 5]);
  });

  it("时长与时间戳格式化", () => {
    expect(formatDuration(0)).toBe("00:00");
    expect(formatDuration(59.4)).toBe("00:59");
    expect(formatDuration(61)).toBe("01:01");
    expect(formatDuration(3600 + 62)).toBe("1:01:02");
    expect(formatClock(12_500)).toBe("00:12");
  });
});
