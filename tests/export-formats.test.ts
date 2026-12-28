// @vitest-environment happy-dom
import { strFromU8, unzipSync } from "fflate";
import { describe, expect, it } from "vitest";
import { buildNoteDocx, buildNotesDocx, markdownToDocxChildren } from "../src/lib/export-docx";
import { buildNotePrintHtml } from "../src/lib/export-pdf";
import type { Note, SummaryDoc } from "../src/lib/types";

const GENERAL_SUMMARY = `## 一句话摘要
商量**“周六去杭州玩”**的安排。

## 讨论要点
- 出行时间：周六早上 8:30
- 分工：
  - 我负责买票
  - 小明负责查轮椅

## 待办事项
| 事项 | 负责人 | 截止时间 |
| --- | --- | --- |
| 买票 | 我 | 未提及 |
| 查轮椅 | 小明 | 周五前 |

> 提醒：带上常用药。

\`code\` 与 [链接](https://example.com)

---

\`\`\`js
console.log(1)
\`\`\``;

function generalDoc(): SummaryDoc {
  return {
    templateId: "general",
    templateName: "通用纪要",
    content: GENERAL_SUMMARY,
    complete: true,
    createdAt: "2026-12-27T12:03:00.000Z",
    updatedAt: "2026-12-27T12:03:00.000Z",
    model: "deepseek-v4.1-flash",
  };
}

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
    status: "done",
    transcript: {
      text: "今天商量去杭州玩。周六出发。",
      segments: [
        { startMs: 0, endMs: 60_000, text: "今天商量去杭州玩。" },
        { startMs: 65_000, endMs: 120_000, text: "周六出发。", speaker: 1 },
      ],
      createdAt: "2026-12-27T12:02:00.000Z",
    },
    summaries: { general: generalDoc() },
    summaryOrder: ["general"],
    requestedTemplates: ["general"],
    ...patch,
  };
}

describe("Word 导出（.docx）", () => {
  it("生成有效的 docx（ZIP），document.xml 含标题、纪要各节、表格与逐字稿", async () => {
    const blob = await buildNoteDocx(sampleNote());
    expect(blob.size).toBeGreaterThan(2000);
    const zip = unzipSync(new Uint8Array(await blob.arrayBuffer()));
    expect(Object.keys(zip)).toContain("word/document.xml");
    expect(Object.keys(zip)).toContain("[Content_Types].xml");

    const xml = strFromU8(zip["word/document.xml"]);
    expect(xml).toContain("周末杭州游计划");
    expect(xml).toContain("通用纪要");
    expect(xml).toContain("一句话摘要");
    expect(xml).toContain("商量");
    expect(xml).toContain("出行时间");
    expect(xml).toContain("<w:tbl>");
    expect(xml).toContain("逐字稿");
    expect(xml).toContain("周六出发");
    expect(xml).toContain("说话人2");
  });

  it("多条纪要之间分页，且包含每一篇", async () => {
    const blob = await buildNotesDocx([sampleNote(), sampleNote({ id: "n2", title: "第二篇纪要" })]);
    const zip = unzipSync(new Uint8Array(await blob.arrayBuffer()));
    const xml = strFromU8(zip["word/document.xml"]);
    expect(xml).toContain("第二篇纪要");
    expect(xml).toMatch(/pageBreakBefore/);
  });

  it("没有纪要内容时也生成合法文档（不抛错）", async () => {
    const note = sampleNote({ summaries: { general: { ...generalDoc(), complete: false, content: "" } }, transcript: undefined });
    const blob = await buildNoteDocx(note);
    expect(blob.size).toBeGreaterThan(1000);
  });

  it("markdown 各种块级/行内语法都能转换（列表、引用、代码、链接、分隔线、表格）", () => {
    const children = markdownToDocxChildren(GENERAL_SUMMARY);
    expect(children.length).toBeGreaterThan(8);
    expect(markdownToDocxChildren("")).toEqual([]);
    // 纯引用、嵌套有序列表、标题 3 级
    const more = markdownToDocxChildren("### 小标题\n\n> 引用一段\n\n1. 一\n2. 二\n   - 子项\n\n[链接](https://example.com) ![图](x.png)");
    expect(more.length).toBeGreaterThanOrEqual(4);
  });
});

describe("PDF 打印 HTML", () => {
  it("包含标题、元信息、渲染后的 Markdown、表格与逐字稿", () => {
    const html = buildNotePrintHtml(sampleNote());
    expect(html).toContain("pdf-root");
    expect(html).toContain("周末杭州游计划");
    expect(html).toContain("2026年12月27日");
    expect(html).toContain("时长 02:05");
    expect(html).toContain("<strong>");
    expect(html).toContain("<table>");
    expect(html).toContain("逐字稿");
    expect(html).toContain("周六出发");
    expect(html).toContain("说话人2");
  });

  it("转义标题中的 HTML 标签", () => {
    // 说明：Markdown 正文的消毒依赖 DOMPurify，在 happy-dom 环境里其行为与真实浏览器不一致，
    // 因此真实浏览器中的脚本/事件属性过滤放在端到端脚本（scripts/e2e.mjs）里验证。
    const html = buildNotePrintHtml(
      sampleNote({
        title: "<script>alert(1)</script>标题",
        summaries: {
          general: { ...generalDoc(), content: "## 测试\n正文" },
        },
      }),
    );
    expect(html).not.toContain("<script>alert(1)</script>");
    expect(html).toContain("&lt;script&gt;");
  });

  it("没有逐字稿时不渲染逐字稿区域", () => {
    const html = buildNotePrintHtml(sampleNote({ transcript: undefined }));
    expect(html).not.toContain("逐字稿");
    expect(html).toContain("pdf-root");
  });
});
