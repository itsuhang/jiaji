import type { Settings, TranscriptSegment } from "../types";
import { pcmToWavDataUri } from "../audio/wav";
import { ApiError, apiErrorFromResponse, assertUsable, describeFetchError, withTimeout } from "./provider";

const ASR_TIMEOUT_MS = 300_000;

export interface AsrChunkInput {
  pcm: Float32Array;
  startMs: number;
  endMs: number;
}

export interface AsrChunkResult {
  text: string;
  segments: TranscriptSegment[];
}

function supportsDiarization(model: string): boolean {
  return /qwen-audio-3\.1/i.test(model);
}

function isQwen3Asr(model: string): boolean {
  return /^qwen3-asr/i.test(model.trim());
}

function extractText(content: unknown): string {
  if (typeof content === "string") return content;
  if (Array.isArray(content)) {
    return content
      .map((part) => {
        if (typeof part === "string") return part;
        const text = (part as { text?: unknown })?.text;
        return typeof text === "string" ? text : "";
      })
      .join("");
  }
  return "";
}

interface DashScopeSentence {
  begin_time?: number;
  end_time?: number | null;
  text?: string;
  speaker_id?: number | null;
}

function parseDashScopeResponse(
  json: unknown,
  chunk: AsrChunkInput,
  diarizationEnabled: boolean,
): AsrChunkResult {
  const output = ((json as { output?: Record<string, unknown> })?.output ?? {}) as Record<string, unknown>;
  const fullText = typeof output.text === "string" ? output.text.trim() : "";
  const sentences = output.sentences;

  if (diarizationEnabled && Array.isArray(sentences) && sentences.length > 0) {
    const segments: TranscriptSegment[] = [];
    let cursor = chunk.startMs;
    for (const raw of sentences as DashScopeSentence[]) {
      const text = (raw.text ?? "").trim();
      if (!text) continue;
      const begin = typeof raw.begin_time === "number" ? chunk.startMs + raw.begin_time : cursor;
      const end =
        typeof raw.end_time === "number"
          ? chunk.startMs + raw.end_time
          : Math.min(chunk.endMs, begin + 3000);
      const speaker = typeof raw.speaker_id === "number" ? raw.speaker_id : undefined;
      segments.push({ startMs: Math.round(begin), endMs: Math.round(end), text, speaker });
      cursor = end;
    }
    if (segments.length > 0) {
      return {
        text: fullText || segments.map((s) => s.text).join(""),
        segments,
      };
    }
  }

  if (!fullText) return { text: "", segments: [] };
  return {
    text: fullText,
    segments: [{ startMs: chunk.startMs, endMs: chunk.endMs, text: fullText }],
  };
}

/**
 * 转写一个 PCM 分片（≤3 分钟）。默认走 DashScope 多模态协议
 * （qwen-audio-*-asr-flash）；若模型是 qwen3-asr-flash 则走 OpenAI 兼容协议。
 */
export async function transcribePcmChunk(
  s: Settings,
  chunk: AsrChunkInput,
  options: { signal?: AbortSignal } = {},
): Promise<AsrChunkResult> {
  const endpoints = assertUsable(s, "asr");
  const model = s.asrModel.trim();
  if (!model) {
    throw new ApiError("还没有填写转写模型，请到「设置」里填写或点击推荐值。", { code: "NO_ASR_MODEL" });
  }
  const dataUri = pcmToWavDataUri(chunk.pcm);
  const qwen3 = isQwen3Asr(model);
  const diarizationEnabled = s.diarization && !qwen3 && supportsDiarization(model);
  const url = qwen3 ? endpoints.chatUrl : endpoints.asrUrl;
  if (!url) throw new ApiError("当前配置没有可用的转写接口。", { code: "NO_ASR" });

  let body: Record<string, unknown>;
  if (qwen3) {
    const asrOptions: Record<string, unknown> = { enable_itn: true };
    if (s.languageHint) asrOptions.language = s.languageHint;
    body = {
      model,
      messages: [
        {
          role: "user",
          content: [{ type: "input_audio", input_audio: { data: dataUri } }],
        },
      ],
      stream: false,
      asr_options: asrOptions,
    };
  } else {
    const parameters: Record<string, unknown> = {
      format: "wav",
      sample_rate: "16000",
    };
    if (diarizationEnabled) parameters.speaker_diarization_enabled = true;
    if (s.languageHint && !diarizationEnabled) parameters.language_hints = [s.languageHint];
    body = {
      model,
      input: {
        messages: [
          {
            role: "user",
            content: [{ type: "input_audio", input_audio: { data: dataUri } }],
          },
        ],
      },
      parameters,
    };
  }

  try {
    return await withTimeout(
      async (signal) => {
        const res = await fetch(url, {
          method: "POST",
          headers: {
            Authorization: `Bearer ${s.apiKey.trim()}`,
            "Content-Type": "application/json",
          },
          body: JSON.stringify(body),
          signal,
        });
        if (!res.ok) throw await apiErrorFromResponse(res);
        const json: unknown = await res.json();
        if (qwen3) {
          const content = extractText(
            (json as { choices?: { message?: { content?: unknown } }[] })?.choices?.[0]?.message?.content,
          ).trim();
          if (!content) throw new ApiError("转写接口没有返回文字内容。", { code: "EMPTY_ASR" });
          return {
            text: content,
            segments: [{ startMs: chunk.startMs, endMs: chunk.endMs, text: content }],
          };
        }
        return parseDashScopeResponse(json, chunk, diarizationEnabled);
      },
      ASR_TIMEOUT_MS,
      options.signal,
    );
  } catch (err) {
    throw describeFetchError(err, s);
  }
}
