import type { Note } from "./types";

const WEEKDAYS = ["周日", "周一", "周二", "周三", "周四", "周五", "周六"];

function pad(n: number): string {
  return String(n).padStart(2, "0");
}

export function uid(): string {
  try {
    if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
      return crypto.randomUUID();
    }
  } catch {
    // ignore
  }
  return `n_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
}

export function formatDateTime(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  return `${d.getFullYear()}年${d.getMonth() + 1}月${d.getDate()}日 ${WEEKDAYS[d.getDay()]} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export function formatDateParts(iso: string): { day: string; month: string; weekday: string; time: string; year: number } {
  const d = new Date(iso);
  return {
    day: pad(d.getDate()),
    month: `${d.getMonth() + 1}月`,
    weekday: WEEKDAYS[d.getDay()],
    time: `${pad(d.getHours())}:${pad(d.getMinutes())}`,
    year: d.getFullYear(),
  };
}

export function formatMonth(iso: string): string {
  const d = new Date(iso);
  return `${d.getFullYear()}年${d.getMonth() + 1}月`;
}

export function defaultRecordTitle(iso: string): string {
  const d = new Date(iso);
  return `录音 · ${d.getMonth() + 1}月${d.getDate()}日 ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export function titleFromFileName(name: string): string {
  const base = name.replace(/\.[^.]+$/, "").trim();
  return base || "上传的录音";
}

/** 去掉 Markdown 符号，得到适合列表展示的纯文本片段 */
export function stripMarkdown(md: string): string {
  return md
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/^\s{0,3}#{1,6}\s+/gm, "")
    .replace(/^\s{0,3}>\s?/gm, "")
    .replace(/^\s*[-*+]\s+/gm, "")
    .replace(/^\s*\d+[.)]\s+/gm, "")
    .replace(/\*\*([^*]+)\*\*/g, "$1")
    .replace(/\*([^*]+)\*/g, "$1")
    .replace(/`([^`]+)`/g, "$1")
    .replace(/\|/g, " ")
    .replace(/^[\s:|-]+$/gm, "")
    .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
    .replace(/\s+/g, " ")
    .trim();
}

export function noteSnippet(note: Note, maxLength = 72): string {
  const firstComplete = note.summaryOrder
    .map((id) => note.summaries[id])
    .find((doc) => doc && doc.complete && doc.content.trim());
  let source = "";
  if (firstComplete) {
    // 摘要里的标题（如“## 一句话摘要”）不进入列表片段，正文更干净
    const withoutHeadings = firstComplete.content.replace(/^\s{0,3}#{1,6}\s+.*$/gm, "");
    source = stripMarkdown(withoutHeadings);
  }
  else if (note.transcript) source = stripMarkdown(note.transcript.text);
  else if (note.status === "error") source = note.error ?? "处理失败，点击查看";
  else if (note.status === "transcribing") source = "正在把录音转成文字…";
  else if (note.status === "summarizing") source = "正在整理纪要…";
  else source = "等待处理…";
  return source.length > maxLength ? `${source.slice(0, maxLength)}…` : source;
}

export function isProcessing(note: Note): boolean {
  return (
    note.status === "saved" ||
    note.status === "transcribing" ||
    note.status === "transcribed" ||
    note.status === "summarizing"
  );
}
