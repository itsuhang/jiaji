import type { Settings } from "../types";
import { ApiError, apiErrorFromResponse, assertUsable, describeFetchError } from "./provider";

export interface ChatMessage {
  role: "system" | "user" | "assistant";
  content: string;
}

export interface StreamChatOptions {
  signal?: AbortSignal;
  onDelta?: (text: string) => void;
  /** 推理模型输出的思考内容（只用于展示“正在思考”状态） */
  onReasoningDelta?: (text: string) => void;
  timeoutMs?: number;
  /** 首个内容到达前的失败重试次数（网络错误 / 502 / 503 / 504），默认 2 */
  retries?: number;
  /** 重试间隔基数（毫秒），默认 600（测试时可调小） */
  retryDelayMs?: number;
}

const DEFAULT_CHAT_TIMEOUT_MS = 600_000;

/** 解析 OpenAI 兼容的 SSE 流，逐条回调 data 字段内容（不含 [DONE]） */
export function createSseParser(onData: (data: string) => void) {
  let buffer = "";
  const handleLine = (rawLine: string) => {
    const line = rawLine.replace(/\r$/, "");
    if (!line.startsWith("data:")) return;
    const data = line.slice(5).trim();
    if (!data) return;
    onData(data);
  };
  return {
    push(chunk: string) {
      buffer += chunk;
      let idx: number;
      while ((idx = buffer.indexOf("\n")) >= 0) {
        handleLine(buffer.slice(0, idx));
        buffer = buffer.slice(idx + 1);
      }
    },
    flush() {
      if (buffer.trim()) handleLine(buffer);
      buffer = "";
    },
  };
}

function extractContent(content: unknown): string {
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

/** 只有“还没开始输出任何正文”时的网络类/网关类错误才值得自动重试 */
function isRetriableBeforeContent(err: unknown): boolean {
  const e = err as { code?: string; status?: number } | null;
  if (!e) return false;
  if (e.code === "NETWORK") return true;
  return e.status === 502 || e.status === 503 || e.status === 504;
}

async function streamChatAttempt(
  s: Settings,
  messages: ChatMessage[],
  options: StreamChatOptions,
  markContentEmitted: () => void,
): Promise<string> {
  const endpoints = assertUsable(s, "chat");
  const model = s.chatModel.trim();
  if (!model) throw new ApiError("还没有填写纪要模型，请到「设置」里填写。", { code: "NO_CHAT_MODEL" });

  const controller = new AbortController();
  const timeoutMs = options.timeoutMs ?? DEFAULT_CHAT_TIMEOUT_MS;
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, timeoutMs);
  const onExternalAbort = () => controller.abort();
  if (options.signal) {
    if (options.signal.aborted) controller.abort();
    else options.signal.addEventListener("abort", onExternalAbort, { once: true });
  }

  try {
    const res = await fetch(endpoints.chatUrl, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${s.apiKey.trim()}`,
        "Content-Type": "application/json",
        Accept: "text/event-stream, application/json",
      },
      body: JSON.stringify({ model, messages, stream: true }),
      signal: controller.signal,
    });

    if (!res.ok) throw await apiErrorFromResponse(res);

    const contentType = res.headers.get("content-type") ?? "";
    if (!contentType.includes("text/event-stream") || !res.body) {
      const json: unknown = await res.json();
      const payload = json as {
        choices?: { message?: { content?: unknown }; delta?: { content?: unknown } }[];
        error?: unknown;
      };
      const content = extractContent(payload?.choices?.[0]?.message?.content ?? payload?.choices?.[0]?.delta?.content);
      if (!content) {
        throw new ApiError("模型没有返回内容，请检查模型名称或稍后重试。", { code: "EMPTY_CHAT" });
      }
      markContentEmitted();
      options.onDelta?.(content);
      return content;
    }

    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let full = "";
    let done = false;
    const sse = createSseParser((data) => {
      if (done) return;
      if (data === "[DONE]") {
        done = true;
        return;
      }
      let payload: {
        choices?: { delta?: { content?: unknown; reasoning_content?: unknown }; message?: { content?: unknown } }[];
        error?: { message?: string; code?: string };
      };
      try {
        payload = JSON.parse(data);
      } catch {
        return;
      }
      if (payload.error) {
        throw new ApiError(`模型返回错误：${payload.error.message ?? "未知错误"}`, {
          code: payload.error.code,
        });
      }
      const delta = payload.choices?.[0]?.delta;
      const reasoning = delta?.reasoning_content;
      if (typeof reasoning === "string" && reasoning) options.onReasoningDelta?.(reasoning);
      const content = extractContent(delta?.content ?? payload.choices?.[0]?.message?.content);
      if (content) {
        full += content;
        markContentEmitted();
        options.onDelta?.(content);
      }
    });

    while (!done) {
      const { value, done: streamDone } = await reader.read();
      if (streamDone) break;
      sse.push(decoder.decode(value, { stream: true }));
    }
    sse.push(decoder.decode());
    sse.flush();
    try {
      await reader.cancel();
    } catch {
      // ignore
    }

    if (!full.trim()) {
      throw new ApiError("模型没有返回任何内容，请检查模型名称或稍后重试。", { code: "EMPTY_CHAT" });
    }
    return full;
  } catch (err) {
    if (timedOut) throw new ApiError("模型响应超时了，请稍后重试（或换一个更快的模型）。", { code: "TIMEOUT" });
    throw describeFetchError(err, s);
  } finally {
    clearTimeout(timer);
    options.signal?.removeEventListener("abort", onExternalAbort);
  }
}

/**
 * 调用 OpenAI 兼容的 /chat/completions 接口，流式返回最终文本。
 * 如果服务端不支持流式（返回 JSON），也能正确解析。
 * 在网络波动（如代理函数偶发 502）且还没输出任何正文时，会自动重试。
 */
export async function streamChat(
  s: Settings,
  messages: ChatMessage[],
  options: StreamChatOptions = {},
): Promise<string> {
  const retries = Math.max(0, options.retries ?? 2);
  const baseDelay = options.retryDelayMs ?? 600;
  let lastError: unknown;

  for (let attempt = 0; attempt <= retries; attempt++) {
    let contentEmitted = false;
    try {
      return await streamChatAttempt(s, messages, options, () => {
        contentEmitted = true;
      });
    } catch (err) {
      lastError = err;
      const canRetry =
        !contentEmitted &&
        !options.signal?.aborted &&
        attempt < retries &&
        isRetriableBeforeContent(err);
      if (!canRetry) throw err;
      await new Promise((resolve) => setTimeout(resolve, baseDelay * (attempt + 1)));
    }
  }
  throw lastError;
}
