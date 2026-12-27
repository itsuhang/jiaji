import { describe, expect, it } from "vitest";
import { buildBackup, noteToMarkdown, parseBackup, safeFileName } from "../src/lib/export";
import type { Note } from "../src/lib/types";

function sampleNote(patch: Partial<Note> = {}): Note {
  return {
    id: "n1",
    title: "周末杭州游计划",
    titleAuto: false,
    titleGenerated: true,
    createdAt: "2026-12-27T12:00:00.000Z",
    updatedAt: "2026-12-27T12:05:00.000Z",
    source: "record",
    durationSec: 125,
    audioParts: 1,
    audioMime: "audio/webm",
    status: "done",
    transcript: {
      text: "今天商量去杭州玩。周六出发。",
      segments: [
        { startMs: 0, endMs: 60_000, text: "今天商量去杭州玩。" },
        { startMs: 65_000, endMs: 120_000, text: "周六出发。", speaker: 1 },
      ],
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
        model: "qwen3.8-max",
      },
      actions: {
        templateId: "actions",
        templateName: "行动项",
        content: "",
        complete: false,
        createdAt: "2026-12-27T12:04:00.000Z",
        updatedAt: "2026-12-27T12:04:00.000Z",
        model: "qwen3.8-max",
      },
    },
    summaryOrder: ["general", "actions"],
    requestedTemplates: ["general", "actions"],
    ...patch,
  };
}

describe("Markdown 导出", () => {
  it("包含标题、元信息、已完成纪要与逐字稿，不含未完成的纪要", () => {
    const md = noteToMarkdown(sampleNote());
    expect(md).toContain("# 周末杭州游计划");
    expect(md).toContain("时长 02:05");
    expect(md).toContain("## 通用纪要");
    expect(md).toContain("商量去杭州玩。");
    expect(md).not.toContain("## 行动项");
    expect(md).toContain("## 逐字稿");
    expect(md).toContain("**01:05** 说话人2：周六出发。");
  });

  it("safeFileName 清理非法字符", () => {
    expect(safeFileName("a/b:c*? 标题")).toBe("a_b_c_标题");
    expect(safeFileName("   ")).toBe("纪要");
  });
});

describe("备份与恢复", () => {
  it("备份不包含 API Key，且未完成任务会被标记为中断", () => {
    const backup = buildBackup([sampleNote({ status: "summarizing" })]);
    const json = JSON.stringify(backup);
    expect(backup.app).toBe("jiaji");
    expect(json).not.toContain("apiKey");
    expect(json).not.toContain("sk-");
    expect(backup.notes[0].status).toBe("error");
    expect(backup.notes[0].error).toContain("未完成");
    expect(backup.notes[0].progress).toBeUndefined();
  });

  it("导出再导入保持一致（不含未完成纪要占位）", () => {
    const backup = buildBackup([sampleNote()]);
    const imported = parseBackup(JSON.stringify(backup));
    expect(imported).toHaveLength(1);
    const note = imported[0];
    expect(note.id).toBe("n1");
    expect(note.title).toBe("周末杭州游计划");
    expect(note.summaryOrder).toEqual(["general"]);
    expect(note.summaries.general.complete).toBe(true);
    expect(note.summaries.actions).toBeUndefined();
    expect(note.transcript?.segments).toHaveLength(2);
    expect(note.transcript?.segments[1].speaker).toBe(1);
    expect(note.audioParts).toBe(0);
    expect(note.status).toBe("done");
  });

  it("损坏或非本应用的文件抛出可读错误", () => {
    expect(() => parseBackup("not json")).toThrowError(/JSON/);
    expect(() => parseBackup(JSON.stringify({ app: "other", notes: [] }))).toThrowError(/不是家记/);
  });

  it("忽略没有 id 的脏数据", () => {
    const imported = parseBackup(
      JSON.stringify({ app: "jiaji", version: 1, notes: [{ title: "没有 id" }, { id: "ok", title: "正常" }] }),
    );
    expect(imported.map((n) => n.id)).toEqual(["ok"]);
    expect(imported[0].status).toBe("done");
  });
});
