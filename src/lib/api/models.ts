import type { Settings } from "../types";
import {
  ApiError,
  apiErrorFromResponse,
  describeFetchError,
  resolveEndpoints,
  tokenPlanMissingProxyMessage,
  withTimeout,
} from "./provider";

export interface ModelCatalog {
  chat: string[];
  asr: string[];
}

/** 非对话模型（图像/视频/语音/向量/决策等）的 id 特征 */
const NON_CHAT_PATTERN =
  /(image|video|tts|realtime|asr|speech|audio|embed|rerank|ocr|decision|happywan|cosyvoice|paraformer|sensevoice)/i;

/** 推荐排序：常用的快模型排前面，其余按字母序排在后面 */
export const CHAT_MODEL_PRIORITY = [
  "deepseek-v4.1-flash-1214",
  "deepseek-v4.1-flash",
  "qwen3.8-max",
  "qwen3.8-flash",
  "deepseek-v4-pro",
  "qwen3.7-plus",
  "qwen3.7-max",
  "qwen3.6-flash",
  "glm-5.4",
  "glm-5.3",
  "glm-5.2",
  "deepseek-v4-flash-0731",
  "deepseek-v4-pro-0813",
  "deepseek-v4.1-flash-1017",
  "qwen4-max",
  "auto",
];

export function sortChatModels(ids: string[]): string[] {
  const unique = Array.from(new Set(ids));
  return unique.sort((a, b) => {
    const ia = CHAT_MODEL_PRIORITY.indexOf(a);
    const ib = CHAT_MODEL_PRIORITY.indexOf(b);
    const ra = ia === -1 ? Number.MAX_SAFE_INTEGER : ia;
    const rb = ib === -1 ? Number.MAX_SAFE_INTEGER : ib;
    if (ra !== rb) return ra - rb;
    return a.localeCompare(b);
  });
}

/** 把接口返回的模型 id 分成「可用于纪要/标题的对话模型」和「语音转写模型」 */
export function classifyModelIds(ids: string[]): ModelCatalog {
  const unique = Array.from(new Set(ids.map((id) => id.trim()).filter(Boolean)));
  const asr = unique
    .filter((id) => /asr/i.test(id) && !/realtime|tts/i.test(id))
    .sort((a, b) => a.localeCompare(b));
  const chat = sortChatModels(unique.filter((id) => !NON_CHAT_PATTERN.test(id)));
  return { chat, asr };
}

function modelsUrlFor(settings: Settings): string {
  const endpoints = resolveEndpoints(settings);
  if (!endpoints.chatUrl) return "";
  const url = endpoints.chatUrl.replace(/\/chat\/completions\/?$/i, "/models");
  return url === endpoints.chatUrl ? "" : url;
}

/**
 * 读取当前服务商 + API Key 套餐下可用的模型列表（OpenAI 兼容的 GET /models）。
 * 调用方在失败时应回退到静态推荐列表。
 */
export async function fetchProviderModels(settings: Settings, signal?: AbortSignal): Promise<ModelCatalog> {
  if (!settings.apiKey.trim()) {
    throw new ApiError("填写 API Key 后会自动读取当前套餐支持的模型。", { code: "NO_KEY" });
  }
  const endpoints = resolveEndpoints(settings);
  if (endpoints.missingProxy) {
    throw new ApiError(
      settings.provider === "token-plan" ? tokenPlanMissingProxyMessage() : "请先填写接口地址。",
      { code: "NO_PROXY" },
    );
  }
  const url = modelsUrlFor(settings);
  if (!url) {
    throw new ApiError("当前服务商不支持自动获取模型列表。", { code: "NO_MODELS" });
  }

  try {
    return await withTimeout(
      async (timeoutSignal) => {
        const res = await fetch(url, {
          method: "GET",
          headers: {
            Authorization: `Bearer ${settings.apiKey.trim()}`,
            Accept: "application/json",
          },
          signal: timeoutSignal,
        });
        if (!res.ok) throw await apiErrorFromResponse(res);
        const json: unknown = await res.json();
        const data = (json as { data?: unknown })?.data;
        const ids = Array.isArray(data)
          ? data
              .map((item) => (item && typeof item === "object" ? (item as { id?: unknown }).id : undefined))
              .filter((id): id is string => typeof id === "string" && id.trim().length > 0)
          : [];
        if (ids.length === 0) throw new ApiError("服务商返回的模型列表为空。", { code: "EMPTY_MODELS" });
        const catalog = classifyModelIds(ids);
        if (catalog.chat.length === 0) throw new ApiError("模型列表里没有可用的对话模型。", { code: "EMPTY_MODELS" });
        return catalog;
      },
      15_000,
      signal,
    );
  } catch (err) {
    throw describeFetchError(err, settings);
  }
}

/** 保证当前选中的值出现在下拉选项里，避免切换服务商后出现“空白选中” */
export function mergeModelOptions(options: string[], current: string): string[] {
  const list = [...options];
  const value = current.trim();
  if (value && !list.includes(value)) list.unshift(value);
  return list;
}
