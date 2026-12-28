import {
  AlignmentType,
  BorderStyle,
  Document,
  HeadingLevel,
  Packer,
  Paragraph,
  ShadingType,
  Table,
  TableCell,
  TableRow,
  TextRun,
  WidthType,
} from "docx";
import { marked, type Token, type Tokens } from "marked";
import { formatClock } from "./audio/wav";
import { formatDateTime } from "./format";
import type { Note, SummaryDoc } from "./types";

type DocChild = Paragraph | Table;

interface InlineStyle {
  bold?: boolean;
  italics?: boolean;
  strike?: boolean;
  color?: string;
  size?: number;
}

interface BlockContext {
  indentLeft?: number;
  color?: string;
}

const BODY_FONT = { ascii: "Calibri", hAnsi: "Calibri", eastAsia: "Microsoft YaHei", cs: "Microsoft YaHei" };
const HEADING_FONT = { ascii: "Calibri", hAnsi: "Calibri", eastAsia: "Microsoft YaHei", cs: "Microsoft YaHei" };
const TEXT_COLOR = "2A211B";
const MUTED_COLOR = "776A5F";
const ACCENT_COLOR = "9E4426";

function inlineRuns(tokens: Token[] | undefined, style: InlineStyle = {}): TextRun[] {
  const runs: TextRun[] = [];
  for (const token of tokens ?? []) {
    const t = token as Tokens.Generic;
    switch (t.type) {
      case "strong":
        runs.push(...inlineRuns(t.tokens, { ...style, bold: true }));
        break;
      case "em":
        runs.push(...inlineRuns(t.tokens, { ...style, italics: true }));
        break;
      case "del":
        runs.push(...inlineRuns(t.tokens, { ...style, strike: true }));
        break;
      case "codespan":
        runs.push(new TextRun({ text: t.text ?? "", font: "Consolas", color: "8A3A1E", size: 19, ...style }));
        break;
      case "link": {
        const inner = t.tokens?.length ? t.tokens : ([{ type: "text", text: t.href ?? "" }] as Token[]);
        runs.push(...inlineRuns(inner, { ...style, color: "1F5FBF" }));
        break;
      }
      case "br":
        runs.push(new TextRun({ text: "", break: 1, ...style }));
        break;
      case "text": {
        const value: string = typeof t.text === "string" ? t.text : "";
        const parts: string[] = value.split("\n");
        parts.forEach((part: string, index: number) => {
          if (index > 0) runs.push(new TextRun({ text: "", break: 1, ...style }));
          if (part) runs.push(new TextRun({ text: part, ...style }));
        });
        break;
      }
      case "image":
        break;
      default:
        if (t.tokens) runs.push(...inlineRuns(t.tokens, style));
        else if (t.text) runs.push(new TextRun({ text: t.text, ...style }));
    }
  }
  return runs.length > 0 ? runs : [new TextRun({ text: "", ...style })];
}

function renderList(token: Tokens.List, level: number, ctx: BlockContext): DocChild[] {
  const out: DocChild[] = [];
  const start = typeof token.start === "number" ? token.start : 1;

  token.items.forEach((item, index) => {
    const prefix = token.ordered ? `${start + index}. ` : "• ";
    let prefixPending = true;
    const indent = 360 + level * 360;

    const pushItemParagraph = (tokens: Token[] | undefined, fallbackText?: string) => {
      const runs: TextRun[] = [];
      if (prefixPending) {
        runs.push(new TextRun({ text: `${"    ".repeat(level)}${prefix}`, bold: true, color: ctx.color ?? ACCENT_COLOR }));
        prefixPending = false;
      }
      if (tokens && tokens.length > 0) runs.push(...inlineRuns(tokens, { color: ctx.color }));
      else if (fallbackText) runs.push(new TextRun({ text: fallbackText, color: ctx.color }));
      out.push(new Paragraph({ children: runs, spacing: { after: 50 }, indent: { left: indent } }));
    };

    const children = item.tokens ?? [];
    if (children.length === 0) {
      pushItemParagraph(undefined, item.text);
      return;
    }
    for (const child of children) {
      if (child.type === "text" || child.type === "paragraph") {
        const t = child as Tokens.Text | Tokens.Paragraph;
        pushItemParagraph(t.tokens ?? [{ type: "text", text: t.text ?? "" } as Token], t.text);
      } else if (child.type === "list") {
        out.push(...renderList(child as Tokens.List, level + 1, ctx));
      } else if (child.type === "blockquote") {
        out.push(...renderBlocks((child as Tokens.Blockquote).tokens, { ...ctx, indentLeft: indent + 360 }));
      } else if (child.type === "code") {
        const c = child as Tokens.Code;
        out.push(
          new Paragraph({
            children: [new TextRun({ text: c.text, font: "Consolas", size: 18, color: "5E5147" })],
            spacing: { after: 80 },
            indent: { left: indent },
          }),
        );
      }
    }
  });

  return out;
}

function renderTable(token: Tokens.Table): Table {
  const border = { style: BorderStyle.SINGLE, size: 4, color: "D6CBC0" };
  const borders = {
    top: border,
    bottom: border,
    left: border,
    right: border,
    insideHorizontal: border,
    insideVertical: border,
  };
  const makeCell = (tokens: Token[], header: boolean) =>
    new TableCell({
      children: [
        new Paragraph({
          children: inlineRuns(tokens, header ? { bold: true, color: TEXT_COLOR } : {}),
          spacing: { after: 40 },
        }),
      ],
      shading: header ? { fill: "F5EFE6", type: ShadingType.CLEAR, color: "auto" } : undefined,
      margins: { top: 80, bottom: 80, left: 120, right: 120 },
    });

  const headerRow = new TableRow({
    tableHeader: true,
    children: token.header.map((cell) => makeCell(cell.tokens, true)),
  });
  const bodyRows = token.rows.map(
    (row) => new TableRow({ children: row.map((cell) => makeCell(cell.tokens, false)) }),
  );

  return new Table({
    width: { size: 100, type: WidthType.PERCENTAGE },
    borders,
    rows: [headerRow, ...bodyRows],
  });
}

function renderBlocks(tokens: Token[], ctx: BlockContext = {}): DocChild[] {
  const out: DocChild[] = [];
  const indent = ctx.indentLeft ? { left: ctx.indentLeft } : undefined;

  for (const token of tokens) {
    const t = token as Tokens.Generic;
    switch (t.type) {
      case "heading": {
        const h = token as Tokens.Heading;
        const heading =
          h.depth <= 1 ? HeadingLevel.HEADING_1 : h.depth === 2 ? HeadingLevel.HEADING_2 : HeadingLevel.HEADING_3;
        out.push(
          new Paragraph({
            heading,
            children: inlineRuns(h.tokens, { color: ctx.color ?? ACCENT_COLOR }),
            spacing: { before: h.depth <= 1 ? 280 : 220, after: 100 },
            indent,
          }),
        );
        break;
      }
      case "paragraph": {
        const p = token as Tokens.Paragraph;
        out.push(
          new Paragraph({
            children: inlineRuns(p.tokens, { color: ctx.color }),
            spacing: { after: 110 },
            indent,
          }),
        );
        break;
      }
      case "text": {
        const txt = token as Tokens.Text;
        out.push(
          new Paragraph({
            children: inlineRuns(txt.tokens ?? [{ type: "text", text: txt.text } as Token], { color: ctx.color }),
            spacing: { after: 100 },
            indent,
          }),
        );
        break;
      }
      case "list":
        out.push(...renderList(token as Tokens.List, 0, ctx));
        break;
      case "table":
        out.push(renderTable(token as Tokens.Table));
        break;
      case "blockquote": {
        const quote = token as Tokens.Blockquote;
        out.push(...renderBlocks(quote.tokens, { indentLeft: (ctx.indentLeft ?? 0) + 480, color: "5E5147" }));
        break;
      }
      case "code": {
        const code = token as Tokens.Code;
        out.push(
          new Paragraph({
            children: [new TextRun({ text: code.text, font: "Consolas", size: 18, color: "5E5147" })],
            spacing: { after: 120 },
            indent,
          }),
        );
        break;
      }
      case "hr":
        out.push(
          new Paragraph({
            text: "",
            border: { bottom: { style: BorderStyle.SINGLE, size: 6, color: "D9CFC2", space: 1 } },
            spacing: { before: 120, after: 160 },
          }),
        );
        break;
      case "space":
      case "html":
      case "def":
        break;
      default:
        if (t.tokens?.length) out.push(...renderBlocks(t.tokens, ctx));
        else if (typeof t.text === "string" && t.text.trim()) {
          out.push(
            new Paragraph({
              children: [new TextRun({ text: t.text, color: ctx.color ?? TEXT_COLOR })],
              spacing: { after: 100 },
              indent,
            }),
          );
        }
    }
  }
  return out;
}

export function markdownToDocxChildren(markdown: string): DocChild[] {
  const tokens = marked.lexer(markdown ?? "");
  return renderBlocks(tokens);
}

function summaryToChildren(doc: SummaryDoc): DocChild[] {
  const out: DocChild[] = [
    new Paragraph({
      heading: HeadingLevel.HEADING_2,
      children: [new TextRun({ text: doc.templateName, bold: true, color: ACCENT_COLOR, size: 30 })],
      spacing: { before: 260, after: 100 },
      border: { bottom: { style: BorderStyle.SINGLE, size: 4, color: "E8DCCB", space: 4 } },
    }),
  ];
  out.push(...markdownToDocxChildren(doc.content));
  return out;
}

function noteToChildren(note: Note, options: { pageBreakBefore?: boolean } = {}): DocChild[] {
  const out: DocChild[] = [];
  out.push(
    new Paragraph({
      heading: HeadingLevel.HEADING_1,
      children: [new TextRun({ text: note.title, bold: true, color: TEXT_COLOR, size: 40 })],
      spacing: { after: 80 },
      pageBreakBefore: options.pageBreakBefore || undefined,
    }),
  );
  const meta = [
    formatDateTime(note.createdAt),
    note.durationSec > 0 ? `时长 ${formatClock(note.durationSec * 1000)}` : null,
    note.source === "record" ? "录音" : "上传音频",
  ]
    .filter(Boolean)
    .join(" ｜ ");
  out.push(
    new Paragraph({
      children: [new TextRun({ text: meta, color: MUTED_COLOR, size: 18 })],
      spacing: { after: 180 },
    }),
  );

  const docs = note.summaryOrder
    .map((id) => note.summaries[id])
    .filter((doc): doc is SummaryDoc => Boolean(doc && doc.complete && doc.content.trim()));
  for (const doc of docs) out.push(...summaryToChildren(doc));

  if (note.transcript) {
    out.push(
      new Paragraph({
        heading: HeadingLevel.HEADING_2,
        children: [new TextRun({ text: "逐字稿", bold: true, color: ACCENT_COLOR, size: 30 })],
        spacing: { before: 280, after: 100 },
        border: { bottom: { style: BorderStyle.SINGLE, size: 4, color: "E8DCCB", space: 4 } },
      }),
    );
    if (note.transcript.segments.length > 0) {
      for (const seg of note.transcript.segments) {
        const runs: TextRun[] = [
          new TextRun({ text: `[${formatClock(seg.startMs)}] `, color: MUTED_COLOR, size: 18 }),
        ];
        if (typeof seg.speaker === "number") {
          runs.push(new TextRun({ text: `说话人${seg.speaker + 1}：`, bold: true, color: ACCENT_COLOR, size: 19 }));
        }
        runs.push(new TextRun({ text: seg.text, color: TEXT_COLOR, size: 21 }));
        out.push(new Paragraph({ children: runs, spacing: { after: 90 } }));
      }
    } else {
      for (const line of note.transcript.text.split(/\n+/)) {
        if (line.trim()) {
          out.push(new Paragraph({ children: [new TextRun({ text: line, color: TEXT_COLOR, size: 21 })], spacing: { after: 90 } }));
        }
      }
    }
  }
  return out;
}

/** 把若干条纪要生成为 Word (.docx) 文件；每条纪要之间分页 */
export async function buildNotesDocx(notes: Note[]): Promise<Blob> {
  const children: DocChild[] = [];
  notes.forEach((note, index) => {
    children.push(...noteToChildren(note, { pageBreakBefore: index > 0 }));
  });
  if (children.length === 0) {
    children.push(new Paragraph({ children: [new TextRun({ text: "（没有可导出的内容）", color: MUTED_COLOR })] }));
  }

  const doc = new Document({
    creator: "家记",
    title: notes.length === 1 ? notes[0].title : "家记 · 全部纪要",
    description: "由家记导出的会议纪要",
    styles: {
      default: {
        document: {
          run: { font: BODY_FONT, size: 21, color: TEXT_COLOR },
          paragraph: { spacing: { line: 320, after: 120 }, alignment: AlignmentType.LEFT },
        },
        heading1: {
          run: { font: HEADING_FONT, size: 40, bold: true, color: TEXT_COLOR },
          paragraph: { spacing: { before: 240, after: 100 } },
        },
        heading2: {
          run: { font: HEADING_FONT, size: 30, bold: true, color: ACCENT_COLOR },
          paragraph: { spacing: { before: 220, after: 100 } },
        },
        heading3: {
          run: { font: HEADING_FONT, size: 24, bold: true, color: TEXT_COLOR },
          paragraph: { spacing: { before: 160, after: 80 } },
        },
      },
    },
    sections: [{ properties: {}, children }],
  });

  return Packer.toBlob(doc);
}

export function buildNoteDocx(note: Note): Promise<Blob> {
  return buildNotesDocx([note]);
}
