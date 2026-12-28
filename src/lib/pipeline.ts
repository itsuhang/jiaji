import { transcribePcmChunk } from "./api/asr";
import { ApiError, assertUsable, describeFetchError } from "./api/provider";
import { generateSummary, generateTitle } from "./api/summarize";
import { partsToPcmChunks } from "./audio/decode";
import { dbGetAudio } from "./db";
import { getSettings } from "./settings";
import { getNote, getNotesSnapshot, patchNote } from "./store";
import { findTemplate } from "./templates";
import type { Settings, SummaryDoc, Transcript, TranscriptSegment } from "./types";

export function buildTranscript(segments: TranscriptSegment[]): Transcript {
  const cleaned = segments.filter((s) => s.text.trim().length > 0);
  const text = cleaned
    .map((s) => (typeof s.speaker === "number" ? `说话人${s.speaker + 1}：${s.text}` : s.text))
    .join("\n\n");
  return { text, segments: cleaned, createdAt: nowIso() };
}

function nowIso(): string {
  return new Date().toISOString();
}

const active = new Set<string>();

export function isPipelineActive(noteId: string): boolean {
  return active.has(noteId);
}

function errorMessage(err: unknown): string {
  if (err instanceof ApiError) return err.message;
  if (err instanceof Error) return err.message;
  return "出现未知错误，请重试。";
}

async function markError(noteId: string, err: unknown): Promise<void> {
  if (!getNote(noteId)) return;
  const message = errorMessage(err);
  await patchNote(noteId, (n) => ({
    ...n,
    status: "error",
    error: message,
    progress: undefined,
    updatedAt: nowIso(),
  }));
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function transcribeWithRetry(settings: Settings, chunk: { pcm: Float32Array; startMs: number; endMs: number }) {
  let lastError: unknown;
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      return await transcribePcmChunk(settings, chunk);
    } catch (err) {
      lastError = err;
      const apiError = describeFetchError(err, settings);
      const retriable =
        apiError.code === "NETWORK" ||
        apiError.code === "TIMEOUT" ||
        (apiError.status !== undefined && apiError.status >= 500);
      if (!retriable || attempt === 2) throw apiError;
      await sleep(1500 * (attempt + 1));
    }
  }
  throw describeFetchError(lastError, settings);
}

export interface RunPipelineOptions {
  /** 追加要生成的纪要模板 */
  templates?: string[];
  /** 重新生成的模板（会覆盖旧内容） */
  regenerate?: string[];
  /** 用户对本次生成（主要是重新生成）的调整方向，选填 */
  suggestion?: string;
}

/** 允许同一时刻只跑一个任务；失败信息写入 note.error */
export async function runPipeline(noteId: string, options: RunPipelineOptions = {}): Promise<void> {
  if (active.has(noteId)) return;
  if (!getNote(noteId)) return;
  active.add(noteId);
  try {
    await runInner(noteId, options);
  } catch (err) {
    await markError(noteId, err);
  } finally {
    active.delete(noteId);
  }
}

async function runInner(noteId: string, options: RunPipelineOptions): Promise<void> {
  const settings = getSettings();
  let note = getNote(noteId);
  if (!note) return;

  // ---------- 1. 转写（逐字稿） ----------
  if (!note.transcript) {
    const audio = await dbGetAudio(noteId);
    if (!audio || audio.parts.length === 0) {
      throw new ApiError("找不到这条记录的音频文件，无法转写。", { code: "NO_AUDIO" });
    }
    assertUsable(settings, "asr");

    await patchNote(noteId, (n) => ({
      ...n,
      status: "transcribing",
      error: undefined,
      progress: { phase: "decode", detail: "正在读取音频…" },
      updatedAt: nowIso(),
    }));

    const { chunks, durationSec } = await partsToPcmChunks(audio.parts, {
      onProgress: (decoded, total) => {
        void patchNote(
          noteId,
          (n) => ({ ...n, progress: { phase: "decode", detail: `正在读取音频（${decoded + 1}/${total}）…` } }),
          { persist: false },
        );
      },
    });
    if (chunks.length === 0) {
      throw new ApiError("这段音频里没有可识别的内容。", { code: "EMPTY_AUDIO" });
    }

    await patchNote(noteId, (n) => ({
      ...n,
      durationSec: Math.round(durationSec),
      progress: { phase: "transcribe", current: 0, total: chunks.length, detail: `正在转写 0/${chunks.length} 段…` },
    }));

    const results: TranscriptSegment[][] = new Array(chunks.length);
    let nextIndex = 0;
    let completed = 0;
    let failure: unknown = null;

    const worker = async () => {
      while (failure === null) {
        const i = nextIndex++;
        if (i >= chunks.length) return;
        if (!getNote(noteId)) {
          failure = new ApiError("记录已被删除。", { code: "DELETED" });
          return;
        }
        try {
          const result = await transcribeWithRetry(settings, chunks[i]);
          results[i] = result.segments;
          completed += 1;
          const detail = `正在转写 ${completed}/${chunks.length} 段…`;
          await patchNote(
            noteId,
            (n) => ({ ...n, progress: { phase: "transcribe", current: completed, total: chunks.length, detail } }),
            { persist: false },
          );
        } catch (err) {
          failure = err;
          return;
        }
      }
    };

    await Promise.all([worker(), worker()]);
    if (failure) throw failure;

    const transcript = buildTranscript(results.flat());
    if (!transcript.text.trim()) {
      throw new ApiError("没有识别到任何说话内容，请确认音频里有声音后重试。", { code: "EMPTY_TRANSCRIPT" });
    }

    note = await patchNote(noteId, (n) => ({
      ...n,
      transcript,
      durationSec: Math.round(durationSec),
      status: "transcribed",
      progress: undefined,
      error: undefined,
      updatedAt: nowIso(),
    }));
    if (!note) return;
  }

  // ---------- 2. 合并本次要处理的模板 ----------
  let requestList = note.requestedTemplates.slice();
  for (const id of options.templates ?? []) {
    if (findTemplate(id, settings.customTemplates) && !requestList.includes(id)) requestList.push(id);
  }
  for (const id of options.regenerate ?? []) {
    if (!requestList.includes(id)) requestList.push(id);
  }
  // 被删除的自定义模板直接忽略
  requestList = requestList.filter((id) => Boolean(findTemplate(id, settings.customTemplates)));

  // 重新生成：先移除旧的纪要内容（保留它在标签栏中的位置）
  if (options.regenerate?.length) {
    await patchNote(noteId, (n) => {
      const summaries = { ...n.summaries };
      for (const id of options.regenerate ?? []) delete summaries[id];
      return {
        ...n,
        summaries,
        requestedTemplates: requestList,
        updatedAt: nowIso(),
      };
    });
  } else {
    await patchNote(noteId, (n) => ({ ...n, requestedTemplates: requestList }));
  }

  note = getNote(noteId);
  if (!note || !note.transcript) return;
  const transcript = note.transcript;

  // ---------- 3. 自动起标题（失败不阻塞纪要生成） ----------
  if (!note.titleGenerated) {
    try {
      const generated = await generateTitle(settings, transcript);
      await patchNote(noteId, (n) => ({
        ...n,
        title: generated && n.titleAuto ? generated : n.title,
        titleGenerated: true,
        updatedAt: nowIso(),
      }));
    } catch {
      // 标题只是锦上添花；真正的配置/额度错误会在生成纪要时抛出并提示
    }
  }

  note = getNote(noteId);
  if (!note) return;

  const pending = requestList.filter((id) => {
    const doc = note!.summaries[id];
    return !doc || !doc.complete;
  });

  if (pending.length === 0) {
    await patchNote(noteId, (n) => ({
      ...n,
      status: "done",
      error: undefined,
      progress: undefined,
      updatedAt: nowIso(),
    }));
    return;
  }

  // ---------- 4. 逐个模板生成纪要 ----------
  assertUsable(settings, "chat");

  for (const templateId of pending) {
    if (!getNote(noteId)) return;
    const template = findTemplate(templateId, settings.customTemplates);
    if (!template) continue;

    const existing = getNote(noteId)?.summaries[templateId];
    const createdAt = existing?.createdAt ?? nowIso();

    await patchNote(noteId, (n) => {
      const doc: SummaryDoc = {
        templateId,
        templateName: template.name,
        content: "",
        complete: false,
        createdAt,
        updatedAt: nowIso(),
        model: settings.chatModel,
      };
      return {
        ...n,
        status: "summarizing",
        error: undefined,
        progress: { phase: "summary", detail: `正在生成：${template.name}`, current: 0, total: 1 },
        summaries: { ...n.summaries, [templateId]: doc },
        summaryOrder: n.summaryOrder.includes(templateId) ? n.summaryOrder : [...n.summaryOrder, templateId],
        requestedTemplates: n.requestedTemplates.includes(templateId)
          ? n.requestedTemplates
          : [...n.requestedTemplates, templateId],
        updatedAt: nowIso(),
      };
    });

    let content = "";
    let lastPersist = 0;
    let reasoningChars = 0;

    try {
      const finalText = await generateSummary(settings, template, transcript, {
        suggestion: options.suggestion,
        onStage: (stage) => {
          const detail =
            stage.kind === "map"
              ? `正在分段提炼（${stage.current}/${stage.total}）：${template.name}`
              : `正在生成：${template.name}`;
          void patchNote(
            noteId,
            (n) => ({ ...n, progress: { phase: "summary", detail, current: stage.current, total: stage.total } }),
            { persist: false },
          );
        },
        onReasoningDelta: (text) => {
          const before = reasoningChars;
          reasoningChars += text.length;
          if (Math.floor(reasoningChars / 200) > Math.floor(before / 200)) {
            void patchNote(
              noteId,
              (n) => ({ ...n, progress: { phase: "summary", detail: `正在思考：${template.name}` } }),
              { persist: false },
            );
          }
        },
        onDelta: (delta) => {
          content += delta;
          const now = Date.now();
          const persist = now - lastPersist > 900;
          if (persist) lastPersist = now;
          const snapshot = content;
          void patchNote(
            noteId,
            (n) => {
              const doc = n.summaries[templateId];
              if (!doc) return null;
              return {
                ...n,
                summaries: { ...n.summaries, [templateId]: { ...doc, content: snapshot, updatedAt: nowIso() } },
              };
            },
            { persist },
          );
        },
      });

      await patchNote(noteId, (n) => {
        const base: SummaryDoc = n.summaries[templateId] ?? {
          templateId,
          templateName: template.name,
          content: "",
          complete: false,
          createdAt,
          updatedAt: nowIso(),
          model: settings.chatModel,
        };
        return {
          ...n,
          summaries: {
            ...n.summaries,
            [templateId]: { ...base, content: finalText, complete: true, updatedAt: nowIso() },
          },
          updatedAt: nowIso(),
        };
      });
    } catch (err) {
      // 失败：移除未完成的占位（保留 requestedTemplates 里的 id，方便“重试”时继续生成）
      await patchNote(noteId, (n) => {
        const summaries = { ...n.summaries };
        if (summaries[templateId] && !summaries[templateId].complete) delete summaries[templateId];
        return {
          ...n,
          summaries,
          summaryOrder: n.summaryOrder.filter((x) => x !== templateId),
        };
      });
      throw err;
    }
  }

  // ---------- 5. 全部完成 ----------
  await patchNote(noteId, (n) => ({
    ...n,
    status: "done",
    error: undefined,
    progress: undefined,
    updatedAt: nowIso(),
  }));
}

/** 追加/生成指定模板 */
export function generateTemplates(noteId: string, templateIds: string[]): Promise<void> {
  return runPipeline(noteId, { templates: templateIds });
}

/** 重新生成某个模板；suggestion 为用户可选的调整方向 */
export function regenerateTemplate(noteId: string, templateId: string, suggestion?: string): Promise<void> {
  const extra = (suggestion ?? "").trim();
  return runPipeline(noteId, { regenerate: [templateId], ...(extra ? { suggestion: extra } : {}) });
}

/** 重试失败/中断的任务 */
export function retryNote(noteId: string): Promise<void> {
  return runPipeline(noteId);
}

/** 应用启动后，继续处理上次被中断的任务 */
export function resumeUnfinishedNotes(): void {
  for (const note of getNotesSnapshot()) {
    if (
      note.status === "saved" ||
      note.status === "transcribing" ||
      note.status === "transcribed" ||
      note.status === "summarizing"
    ) {
      void runPipeline(note.id);
    }
  }
}
