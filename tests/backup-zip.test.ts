import "fake-indexeddb/auto";
import { strFromU8, strToU8, unzipSync, zipSync } from "fflate";
import { beforeEach, describe, expect, it } from "vitest";
import {
  audioExtForMime,
  buildFullBackupZip,
  mimeForExt,
  restoreFullBackupZip,
} from "../src/lib/backup-zip";
import { dbClearAll, dbGetAudio, dbPutAudio } from "../src/lib/db";
import { getNote, initStore, resetStoreForTests } from "../src/lib/store";
import type { Note } from "../src/lib/types";

function note(id: string, patch: Partial<Note> = {}): Note {
  return {
    id,
    title: `纪要 ${id}`,
    titleAuto: false,
    titleGenerated: true,
    createdAt: "2026-12-27T12:00:00.000Z",
    updatedAt: "2026-12-27T12:05:00.000Z",
    source: "record",
    durationSec: 30,
    audioParts: 1,
    audioMime: "audio/webm",
    status: "done",
    transcript: {
      text: "今天商量去杭州玩。",
      segments: [{ startMs: 0, endMs: 30_000, text: "今天商量去杭州玩。" }],
      createdAt: "2026-12-27T12:02:00.000Z",
    },
    summaries: {
      general: {
        templateId: "general",
        templateName: "通用纪要",
        content: "## 一句话摘要\n商量去杭州玩。",
        complete: true,
        createdAt: "2026-12-27T12:03:00.000Z",
        updatedAt: "2026-12-27T12:03:00.000Z",
        model: "deepseek-v4.1-flash",
      },
    },
    summaryOrder: ["general"],
    requestedTemplates: ["general"],
    ...patch,
  };
}

beforeEach(async () => {
  await dbClearAll();
  resetStoreForTests();
  await initStore();
});

describe("完整备份 ZIP（含录音）", () => {
  it("备份包里有 backup.json 和按分片存放的音频文件", async () => {
    const n1 = note("n1");
    const n2 = note("n2", { audioParts: 0 });
    await dbPutAudio({
      noteId: "n1",
      parts: [
        new Blob(["AAA"], { type: "audio/webm" }),
        new Blob(["BBBB"], { type: "audio/webm" }),
      ],
    });

    const result = await buildFullBackupZip([n1, n2]);
    expect(result.noteCount).toBe(2);
    expect(result.audioParts).toBe(2);
    expect(result.totalBytes).toBeGreaterThan(60);

    const files = unzipSync(new Uint8Array(await result.blob.arrayBuffer()));
    expect(Object.keys(files).sort()).toEqual(["audio/n1/00.webm", "audio/n1/01.webm", "jiaji-backup.json"]);

    const json = JSON.parse(strFromU8(files["jiaji-backup.json"]));
    expect(json.app).toBe("jiaji");
    expect(json.notes).toHaveLength(2);
    expect(json.notes.find((n: Note) => n.id === "n1").transcript.text).toContain("杭州");
  });

  it("恢复完整备份：新设备导入纪要 + 录音；重复导入自动跳过", async () => {
    await dbPutAudio({
      noteId: "n1",
      parts: [
        new Blob(["AAA"], { type: "audio/webm" }),
        new Blob(["BBBB"], { type: "audio/webm" }),
      ],
    });
    const backup = await buildFullBackupZip([note("n1"), note("n2", { audioParts: 0 })]);
    const bytes = new Uint8Array(await backup.blob.arrayBuffer());

    // 模拟换到新设备：清空数据库与内存状态
    await dbClearAll();
    resetStoreForTests();
    await initStore();

    const restored = await restoreFullBackupZip(bytes);
    expect(restored).toEqual({ addedNotes: 2, addedAudioParts: 2, skipped: 0 });

    const n1 = getNote("n1");
    expect(n1?.audioParts).toBe(2);
    expect(n1?.summaryOrder).toEqual(["general"]);
    expect(n1?.transcript?.segments).toHaveLength(1);
    expect(getNote("n2")?.audioParts).toBe(0);

    const audio = await dbGetAudio("n1");
    expect(audio?.parts).toHaveLength(2);
    expect(await audio!.parts[0].text()).toBe("AAA");
    expect(await audio!.parts[1].text()).toBe("BBBB");
    expect(audio?.parts[0].type).toBe("audio/webm");
    expect(await dbGetAudio("n2")).toBeUndefined();

    // 再次恢复：全部跳过，不重复写入
    const again = await restoreFullBackupZip(bytes);
    expect(again).toEqual({ addedNotes: 0, addedAudioParts: 0, skipped: 2 });
  });

  it("ZIP 里带一层目录前缀也能恢复，且根据扩展名还原 MIME", async () => {
    const backup = { app: "jiaji", version: 1, exportedAt: "2026-12-28T00:00:00.000Z", notes: [note("n9", { audioMime: undefined })] };
    const zipped = zipSync({
      "jiaji-backup-20261228/jiaji-backup.json": strToU8(JSON.stringify(backup)),
      "jiaji-backup-20261228/audio/n9/00.m4a": strToU8("M4A-DATA"),
    });
    const restored = await restoreFullBackupZip(zipped);
    expect(restored).toEqual({ addedNotes: 1, addedAudioParts: 1, skipped: 0 });
    const audio = await dbGetAudio("n9");
    expect(audio?.parts[0].type).toBe("audio/mp4");
    expect(await audio?.parts[0].text()).toBe("M4A-DATA");
    expect(getNote("n9")?.audioParts).toBe(1);
  });

  it("非法文件给出可读错误", async () => {
    await expect(restoreFullBackupZip(strToU8("not a zip"))).rejects.toThrowError(/压缩包/);
    const zipped = zipSync({ "hello.txt": strToU8("hi") });
    await expect(restoreFullBackupZip(zipped)).rejects.toThrowError(/jiaji-backup/);
  });

  it("扩展名与 MIME 互相映射", () => {
    expect(audioExtForMime("audio/webm;codecs=opus")).toBe("webm");
    expect(audioExtForMime("audio/mp4")).toBe("m4a");
    expect(audioExtForMime("audio/ogg")).toBe("ogg");
    expect(audioExtForMime("")).toBe("webm");
    expect(mimeForExt("m4a")).toBe("audio/mp4");
    expect(mimeForExt("mp3")).toBe("audio/mpeg");
    expect(mimeForExt("unknown")).toBe("application/octet-stream");
  });
});
