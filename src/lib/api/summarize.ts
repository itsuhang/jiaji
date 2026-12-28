import type { Settings, Transcript, TranscriptSegment } from "../types";
import type { SummaryTemplate } from "../templates";
import { formatClock } from "../audio/wav";
import { streamChat, type ChatMessage } from "./chat";

/** 超过这个字符数就先分段提炼，再汇总，避免超长会议遗漏细节 */
export const LONG_TRANSCRIPT_THRESHOLD = 120_000;
const MAP_PART_CHARS = 36_000;

export const SUMMARY_SYSTEM_PROMPT = `你是一位细致、可靠的会议纪要助手。你的任务是根据会议逐字稿，整理出准确、全面、结构清晰的中文纪要。

请严格遵守以下原则：
1. 只依据逐字稿的内容整理，不编造、不臆测。没有提到的信息写“未提及”或“暂无”，不要虚构人名、数字、时间、地点。
2. 保留具体的数字、日期、时间、地点、人名和决定，不要用笼统的话把它们概括掉。
3. 清理口语中的语气词、重复和口吃，但不要改变原意；有歧义或听不清的地方标注“（待确认）”。
4. 逐字稿来自语音识别，可能有同音字错误。请结合上下文合理修正明显的错别字；无法确定的人名、地名、专有名词保留原样，不要强行改写。
5. 如果逐字稿中有多人对话，尽量分辨每句话是谁说的；无法分辨时用“有人提到”等中性表述，不要随意安插发言人。
6. 使用 Markdown 输出（标题、列表、表格、加粗）。直接给出纪要正文，不要寒暄，不要复述任务，不要在开头或结尾添加解释。
7. 内容较多时宁可分点写全，也不要为了简短而遗漏重要信息。`;

export const TITLE_SYSTEM_PROMPT = `你是一位会议纪要助手。请根据逐字稿内容起一个简洁、具体的中文标题：
- 不超过 16 个字，能让人一眼看出这次谈话的主题（例如“周末出游计划与分工”“关于孩子学琴的讨论”）。
- 只输出标题本身，不要引号、书名号、句号、序号或任何解释。`;

export function formatTimestamp(ms: number): string {
  return formatClock(Math.max(0, ms));
}

function segmentLine(seg: TranscriptSegment): string {
  const time = formatTimestamp(seg.startMs);
  const speaker = typeof seg.speaker === "number" ? ` 说话人${seg.speaker + 1}：` : " ";
  return `[${time}]${speaker}${seg.text}`;
}

/** 带时间戳的逐字稿文本，用于提示词与导出 */
export function buildTranscriptForPrompt(transcript: Transcript): string {
  if (transcript.segments.length > 0) {
    return transcript.segments.map(segmentLine).join("\n");
  }
  return transcript.text;
}

export function buildSummaryMessages(
  template: SummaryTemplate,
  transcriptText: string,
  suggestion?: string,
): ChatMessage[] {
  const extra = (suggestion ?? "").trim();
  const user: ChatMessage = {
    role: "user",
    content: `以下是一次会议的逐字稿（方括号内是时间戳，格式为 mm:ss）：

"""
${transcriptText}
"""

---
${template.instruction}${
      extra
        ? `

用户的额外调整建议（是本次整理的优先方向，请在不违背“只依据逐字稿、不编造”的前提下尽量满足）：
${extra}`
        : ""
    }`,
  };
  return [{ role: "system", content: SUMMARY_SYSTEM_PROMPT }, user];
}

export function buildTitleMessages(transcriptText: string): ChatMessage[] {
  const excerpt =
    transcriptText.length > 8000 ? `${transcriptText.slice(0, 6000)}\n……\n${transcriptText.slice(-2000)}` : transcriptText;
  return [
    { role: "system", content: TITLE_SYSTEM_PROMPT },
    { role: "user", content: `以下是会议逐字稿：\n\n${excerpt}` },
  ];
}

/** 清理模型返回的标题：去掉引号、井号、标点，取第一行并截断 */
export function cleanTitle(raw: string): string {
  const firstLine = raw
    .replace(/\r/g, "")
    .split("\n")
    .map((line) => line.trim())
    .find((line) => line.length > 0) ?? "";
  let cleaned = firstLine
    .replace(/^#{1,6}\s*/, "")
    .replace(/^(标题|题目|title)\s*[:：]\s*/i, "")
    .trim();
  // 反复剥掉首尾的引号/书名号与句末标点（例如：标题："家庭会议纪要"。）
  for (let i = 0; i < 4; i++) {
    const before = cleaned;
    cleaned = cleaned
      .replace(/^[《「『“"'`\[【\s]+/, "")
      .replace(/[》」』”"'`\]】\s]+$/, "")
      .replace(/[。．.!！?？:：;；]+$/g, "")
      .trim();
    if (cleaned === before) break;
  }
  return cleaned.slice(0, 24);
}

/** 去掉模型包在整段内容外层的 ```markdown 代码围栏 */
export function cleanMarkdownOutput(raw: string): string {
  let text = raw.trim();
  const fence = /^```(?:markdown|md)?\s*\n([\s\S]*?)\n```$/i;
  const match = fence.exec(text);
  if (match) text = match[1].trim();
  return text;
}

function splitSegmentsForMap(segments: TranscriptSegment[]): string[] {
  const parts: string[] = [];
  let current: string[] = [];
  let currentChars = 0;
  for (const seg of segments) {
    const line = segmentLine(seg);
    if (currentChars + line.length > MAP_PART_CHARS && current.length > 0) {
      parts.push(current.join("\n"));
      current = [];
      currentChars = 0;
    }
    current.push(line);
    currentChars += line.length + 1;
  }
  if (current.length > 0) parts.push(current.join("\n"));
  return parts;
}

export interface GenerateSummaryOptions {
  signal?: AbortSignal;
  onDelta?: (text: string) => void;
  onStage?: (stage: { kind: "map" | "final"; current: number; total: number }) => void;
  onReasoningDelta?: (text: string) => void;
  /** 用户对本次（重新）生成的调整方向，选填 */
  suggestion?: string;
}

const MAP_SYSTEM_PROMPT = `你是一位细致的会议纪要助手。你拿到的是长会议逐字稿的其中一部分。请提取这一部分的详细要点：
- 按时间顺序分点列出讨论内容，保留人名、数字、时间、地点、决定和待办。
- 不要遗漏细节，不要编造，不要添加“本部分总结”之类的开场白。
- 使用简洁的 Markdown 列表输出。`;

/**
 * 生成某个模板的纪要。超长逐字稿会先分段提炼（map），再合并生成最终纪要（reduce）。
 */
export async function generateSummary(
  s: Settings,
  template: SummaryTemplate,
  transcript: Transcript,
  options: GenerateSummaryOptions = {},
): Promise<string> {
  const transcriptText = buildTranscriptForPrompt(transcript);
  const needsMap = transcriptText.length > LONG_TRANSCRIPT_THRESHOLD;

  const extra = (options.suggestion ?? "").trim();

  if (!needsMap) {
    options.onStage?.({ kind: "final", current: 1, total: 1 });
    const messages = buildSummaryMessages(template, transcriptText, extra);
    const raw = await streamChat(s, messages, {
      signal: options.signal,
      onDelta: options.onDelta,
      onReasoningDelta: options.onReasoningDelta,
    });
    return cleanMarkdownOutput(raw);
  }

  const parts = splitSegmentsForMap(transcript.segments);
  const notes: string[] = [];
  for (let i = 0; i < parts.length; i++) {
    options.onStage?.({ kind: "map", current: i + 1, total: parts.length });
    const messages: ChatMessage[] = [
      { role: "system", content: MAP_SYSTEM_PROMPT },
      {
        role: "user",
        content: `以下是长会议逐字稿的第 ${i + 1}/${parts.length} 部分：\n\n"""\n${parts[i]}\n"""\n\n请提取这一部分的详细要点。`,
      },
    ];
    const raw = await streamChat(s, messages, {
      signal: options.signal,
      onReasoningDelta: options.onReasoningDelta,
    });
    notes.push(`### 第 ${i + 1} 部分要点\n${cleanMarkdownOutput(raw)}`);
  }

  options.onStage?.({ kind: "final", current: 1, total: 1 });
  const finalMessages: ChatMessage[] = [
    { role: "system", content: SUMMARY_SYSTEM_PROMPT },
    {
      role: "user",
      content: `以下是一次长会议逐字稿的“分段详细要点”（按时间顺序，共 ${parts.length} 部分）：

"""
${notes.join("\n\n")}
"""

---
${template.instruction}${
        extra
          ? `

用户的额外调整建议（是本次整理的优先方向，请在不违背“只依据逐字稿、不编造”的前提下尽量满足）：
${extra}`
          : ""
      }

注意：请综合以上所有部分的要点来整理完整纪要，确保不遗漏任何一部分里的重要信息、数字、决定和待办；不要提及“分段要点”这种整理过程。`,
    },
  ];
  const raw = await streamChat(s, finalMessages, {
    signal: options.signal,
    onDelta: options.onDelta,
    onReasoningDelta: options.onReasoningDelta,
  });
  return cleanMarkdownOutput(raw);
}

/** 根据逐字稿自动起标题；失败时返回空字符串由调用方兜底 */
export async function generateTitle(
  s: Settings,
  transcript: Transcript,
  options: { signal?: AbortSignal } = {},
): Promise<string> {
  const text = buildTranscriptForPrompt(transcript);
  if (!text.trim()) return "";
  const raw = await streamChat(s, buildTitleMessages(text), {
    signal: options.signal,
    timeoutMs: 120_000,
  });
  return cleanTitle(raw);
}
