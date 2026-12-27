import { formatClock } from "./audio/wav";
import { formatDateTime } from "./format";
import type { BackupFile, CustomTemplate, Note, SummaryDoc, Transcript } from "./types";

function summarySection(doc: SummaryDoc): string {
  return `## ${doc.templateName}\n\n${doc.content.trim()}`;
}

function transcriptSection(transcript: Transcript): string {
  const lines: string[] = ["## 逐字稿", ""];
  if (transcript.segments.length > 0) {
    for (const seg of transcript.segments) {
      const time = formatClock(seg.startMs);
      const speaker = typeof seg.speaker === "number" ? ` 说话人${seg.speaker + 1}：` : " ";
      lines.push(`**${time}**${speaker}${seg.text}`);
      lines.push("");
    }
  } else {
    lines.push(transcript.text);
  }
  return lines.join("\n").trim();
}

export function noteToMarkdown(note: Note): string {
  const lines: string[] = [`# ${note.title}`, ""];
  const meta = [
    formatDateTime(note.createdAt),
    note.durationSec > 0 ? `时长 ${formatClock(note.durationSec * 1000)}` : null,
    note.source === "record" ? "录音" : "上传音频",
  ].filter(Boolean);
  lines.push(`> ${meta.join(" ｜ ")}`, "");

  const docs = note.summaryOrder
    .map((id) => note.summaries[id])
    .filter((doc): doc is SummaryDoc => Boolean(doc && doc.complete && doc.content.trim()));
  if (docs.length > 0) {
    lines.push(docs.map(summarySection).join("\n\n"));
    lines.push("");
  }
  if (note.transcript) {
    lines.push("---", "", transcriptSection(note.transcript));
    lines.push("");
  }
  return lines.join("\n").trimEnd() + "\n";
}

export function allNotesToMarkdown(notes: Note[]): string {
  return notes
    .map((note) => noteToMarkdown(note))
    .join("\n\n---\n\n")
    .concat("\n");
}

/** 备份不含音频和 API Key，只包含文字记录 */
export function buildBackup(notes: Note[]): BackupFile {
  const safeNotes: Note[] = notes.map((note) => {
    const finished = note.status === "done" || note.status === "transcribed";
    const failed = note.status === "error";
    return {
      ...note,
      status: finished ? note.status : "error",
      error: failed ? note.error : finished ? undefined : "备份时任务未完成",
      progress: undefined,
    };
  });
  return {
    app: "jiaji",
    version: 1,
    exportedAt: new Date().toISOString(),
    notes: safeNotes,
  };
}

function asString(value: unknown, fallback = ""): string {
  return typeof value === "string" ? value : fallback;
}

function sanitizeSummary(raw: unknown, templateId: string): SummaryDoc | null {
  if (!raw || typeof raw !== "object") return null;
  const d = raw as Record<string, unknown>;
  const content = asString(d.content);
  if (!content) return null;
  return {
    templateId,
    templateName: asString(d.templateName, templateId),
    content,
    complete: true,
    createdAt: asString(d.createdAt, new Date().toISOString()),
    updatedAt: asString(d.updatedAt, new Date().toISOString()),
    model: asString(d.model),
  };
}

/** 解析并校验备份 JSON；格式不对时抛出可读错误 */
export function parseBackup(text: string): Note[] {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new Error("备份文件不是有效的 JSON。");
  }
  const file = parsed as Partial<BackupFile> | null;
  if (!file || file.app !== "jiaji" || !Array.isArray(file.notes)) {
    throw new Error("这不是家记的备份文件。");
  }
  const result: Note[] = [];
  for (const raw of file.notes) {
    if (!raw || typeof raw !== "object") continue;
    const r = raw as unknown as Record<string, unknown>;
    const id = asString(r.id);
    if (!id) continue;
    const summaries: Record<string, SummaryDoc> = {};
    const summaryOrder: string[] = [];
    const rawSummaries = (r.summaries ?? {}) as Record<string, unknown>;
    const rawOrder = Array.isArray(r.summaryOrder) ? (r.summaryOrder as unknown[]) : Object.keys(rawSummaries);
    for (const key of rawOrder) {
      const tid = asString(key);
      if (!tid || summaries[tid]) continue;
      const doc = sanitizeSummary(rawSummaries[tid], tid);
      if (doc) {
        summaries[tid] = doc;
        summaryOrder.push(tid);
      }
    }

    let transcript: Transcript | undefined;
    const rawTranscript = r.transcript as Record<string, unknown> | undefined;
    if (rawTranscript && typeof rawTranscript === "object" && typeof rawTranscript.text === "string") {
      const segments = Array.isArray(rawTranscript.segments)
        ? (rawTranscript.segments as Record<string, unknown>[])
            .filter((s) => s && typeof s.text === "string")
            .map((s) => ({
              startMs: typeof s.startMs === "number" ? s.startMs : 0,
              endMs: typeof s.endMs === "number" ? s.endMs : 0,
              text: String(s.text),
              ...(typeof s.speaker === "number" ? { speaker: s.speaker } : {}),
            }))
        : [];
      transcript = {
        text: rawTranscript.text,
        segments,
        createdAt: asString(rawTranscript.createdAt, asString(r.createdAt, new Date().toISOString())),
      };
    }

    const createdAt = asString(r.createdAt, new Date().toISOString());
    result.push({
      id,
      title: asString(r.title, "未命名纪要"),
      titleAuto: Boolean(r.titleAuto),
      titleGenerated: Boolean(r.titleGenerated),
      createdAt,
      updatedAt: asString(r.updatedAt, createdAt),
      source: r.source === "upload" ? "upload" : "record",
      durationSec: typeof r.durationSec === "number" ? r.durationSec : 0,
      audioParts: 0,
      fileName: typeof r.fileName === "string" ? r.fileName : undefined,
      status: r.status === "error" ? "error" : "done",
      error: r.status === "error" && typeof r.error === "string" ? r.error : undefined,
      transcript,
      summaries,
      summaryOrder,
      requestedTemplates: Array.isArray(r.requestedTemplates)
        ? (r.requestedTemplates as unknown[]).map((x) => String(x))
        : summaryOrder,
      progress: undefined,
    });
  }
  return result;
}

export function downloadText(filename: string, content: string, mime = "text/plain;charset=utf-8"): void {
  downloadBlob(filename, new Blob([content], { type: mime }));
}

export function downloadBlob(filename: string, blob: Blob): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

export function safeFileName(name: string): string {
  const cleaned = name.trim().replace(/[\\/:*?"<>|\s]+/g, "_").replace(/^_+|_+$/g, "").slice(0, 60);
  return cleaned || "纪要";
}

export async function copyToClipboard(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // fall through
  }
  try {
    const ta = document.createElement("textarea");
    ta.value = text;
    ta.style.position = "fixed";
    ta.style.opacity = "0";
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand("copy");
    ta.remove();
    return ok;
  } catch {
    return false;
  }
}

export function hasCustomTemplate(customTemplates: CustomTemplate[], id: string): boolean {
  return customTemplates.some((c) => `custom:${c.id}` === id);
}
