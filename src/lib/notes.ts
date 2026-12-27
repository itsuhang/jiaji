import { recorderSession } from "./audio/recorder";
import { dbPutAudio } from "./db";
import { defaultRecordTitle, uid } from "./format";
import { saveNote } from "./store";
import type { Note } from "./types";

export interface CreateNoteParams {
  parts: Blob[];
  mimeType?: string;
  source: "record" | "upload";
  /** 用户填写的标题；留空时使用默认标题并允许自动起标题 */
  title?: string;
  fileName?: string;
  elapsedMs?: number;
  durationSec?: number;
  templates: string[];
}

/** 先保存音频，再保存便签记录；随后由调用方触发 runPipeline */
export async function createNoteFromAudio(params: CreateNoteParams): Promise<Note> {
  const id = uid();
  const now = new Date().toISOString();
  const trimmed = (params.title ?? "").trim();
  const titleAuto = trimmed.length === 0;
  const title =
    trimmed || (params.source === "record" ? defaultRecordTitle(now) : params.fileName?.replace(/\.[^.]+$/, "") || "上传的录音");
  const templates = Array.from(new Set(params.templates));

  const note: Note = {
    id,
    title,
    titleAuto,
    titleGenerated: false,
    createdAt: now,
    updatedAt: now,
    source: params.source,
    durationSec: params.durationSec ?? Math.round((params.elapsedMs ?? 0) / 1000),
    audioParts: params.parts.length,
    audioMime: params.mimeType,
    fileName: params.fileName,
    status: "saved",
    summaries: {},
    summaryOrder: [],
    requestedTemplates: templates,
  };

  await dbPutAudio({ noteId: id, parts: params.parts });
  await saveNote(note);
  // 第一次保存录音后，顺手向浏览器申请持久化存储（失败也不影响使用）
  try {
    void globalThis.navigator?.storage?.persist?.().catch(() => undefined);
  } catch {
    // ignore
  }
  return note;
}

/** 停掉当前录音并保存为一条便签（供离开录音页时兜底） */
export async function finishRecordingAndSave(options: { title?: string; templates: string[] }): Promise<Note | null> {
  const result = await recorderSession.stop();
  if (!result) return null;
  return createNoteFromAudio({
    parts: result.parts,
    mimeType: result.mimeType,
    source: "record",
    title: options.title,
    elapsedMs: result.elapsedMs,
    templates: options.templates,
  });
}
