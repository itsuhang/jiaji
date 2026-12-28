import type { ProviderKind, Settings } from "./types";

export interface ProviderInfo {
  id: ProviderKind;
  name: string;
  shortName: string;
  keyHint: string;
  chatModel: string;
  asrModel: string;
  /** 浏览器能否直连（false 表示需要代理） */
  directFromBrowser: boolean;
  supportsAsr: boolean;
  consoleHint: string;
}

export const PROVIDERS: Record<ProviderKind, ProviderInfo> = {
  "token-plan": {
    id: "token-plan",
    name: "阿里云百炼 · Token Plan",
    shortName: "Token Plan",
    keyHint: "sk-sp- 开头",
    chatModel: "deepseek-v4.1-flash-1214",
    asrModel: "qwen-audio-3.0-asr-flash",
    directFromBrowser: false,
    supportsAsr: true,
    consoleHint: "bailian.console.aliyun.com → 我的订阅（个人版）→ 创建 API Key",
  },
  bailian: {
    id: "bailian",
    name: "阿里云百炼 · 按量计费",
    shortName: "百炼",
    keyHint: "sk- 开头",
    chatModel: "qwen3.8-max",
    asrModel: "qwen-audio-3.1-asr-flash",
    directFromBrowser: true,
    supportsAsr: true,
    consoleHint: "bailian.console.aliyun.com → 模型服务 → API Key",
  },
  custom: {
    id: "custom",
    name: "自定义 OpenAI 兼容接口",
    shortName: "自定义",
    keyHint: "服务商提供的 Key",
    chatModel: "gpt-4o-mini",
    asrModel: "",
    directFromBrowser: true,
    supportsAsr: false,
    consoleHint: "任何 OpenAI 兼容的 /chat/completions 接口（仅支持生成纪要，不含转写）",
  },
};

export const CHAT_MODEL_SUGGESTIONS: Record<ProviderKind, string[]> = {
  "token-plan": [
    "deepseek-v4.1-flash-1214",
    "deepseek-v4.1-flash",
    "qwen3.8-max",
    "qwen3.8-flash",
    "auto",
    "qwen4-max",
    "qwen3.7-plus",
    "qwen3.6-flash",
    "glm-5.4",
    "kimi-k2.6",
  ],
  bailian: [
    "qwen3.8-max",
    "qwen3.8-flash",
    "qwen3.7-plus",
    "qwen3.7-max",
    "qwen3.6-flash",
    "qwen-max",
    "qwen-plus",
    "qwen-turbo",
    "deepseek-v4.1-flash",
  ],
  custom: ["gpt-4o-mini", "gpt-4o", "deepseek-chat", "qwen-plus"],
};

export const ASR_MODEL_SUGGESTIONS: Record<ProviderKind, string[]> = {
  "token-plan": [
    "qwen-audio-3.0-asr-flash",
    "qwen-audio-3.1-asr-flash",
    "qwen3-asr-flash",
  ],
  bailian: [
    "qwen-audio-3.1-asr-flash",
    "qwen-audio-3.0-asr-flash",
    "qwen3-asr-flash",
    "fun-asr-flash-2026-06-15",
  ],
  custom: [],
};

export const LANGUAGE_OPTIONS: { value: string; label: string }[] = [
  { value: "", label: "自动识别" },
  { value: "zh", label: "中文" },
  { value: "en", label: "English" },
  { value: "ja", label: "日本語" },
  { value: "ko", label: "한국어" },
];

const STORAGE_KEY = "jiaji.settings.v1";

export function defaultSettings(provider: ProviderKind = "token-plan"): Settings {
  const info = PROVIDERS[provider];
  return {
    provider,
    apiKey: "",
    proxyUrl: "",
    baseUrl: "https://api.openai.com/v1",
    chatModel: info.chatModel,
    asrModel: info.asrModel,
    languageHint: "",
    diarization: false,
    defaultTemplates: ["general"],
    customTemplates: [],
  };
}

function readStorage(): string | null {
  try {
    return globalThis.localStorage?.getItem(STORAGE_KEY) ?? null;
  } catch {
    return null;
  }
}

export function loadSettings(): Settings {
  const raw = readStorage();
  if (!raw) return defaultSettings();
  try {
    const parsed = JSON.parse(raw) as Partial<Settings>;
    const provider: ProviderKind =
      parsed.provider && parsed.provider in PROVIDERS ? parsed.provider : "token-plan";
    const base = defaultSettings(provider);
    return {
      ...base,
      ...parsed,
      provider,
      defaultTemplates: Array.isArray(parsed.defaultTemplates) && parsed.defaultTemplates.length
        ? parsed.defaultTemplates
        : base.defaultTemplates,
      customTemplates: Array.isArray(parsed.customTemplates) ? parsed.customTemplates : [],
    };
  } catch {
    return defaultSettings();
  }
}

function persist(settings: Settings) {
  try {
    globalThis.localStorage?.setItem(STORAGE_KEY, JSON.stringify(settings));
  } catch {
    // 隐私模式等场景下 localStorage 不可写，忽略
  }
}

let current: Settings | null = null;
const listeners = new Set<() => void>();

export function getSettings(): Settings {
  if (!current) current = loadSettings();
  return current;
}

export function subscribeSettings(fn: () => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

export function updateSettings(patch: Partial<Settings>): Settings {
  const next = { ...getSettings(), ...patch };
  current = next;
  persist(next);
  listeners.forEach((fn) => fn());
  return next;
}

/** 切换服务商时，把仍为旧默认值的模型名替换为新服务商的默认值 */
export function switchProvider(next: ProviderKind): Settings {
  const s = getSettings();
  const prevInfo = PROVIDERS[s.provider];
  const nextInfo = PROVIDERS[next];
  return updateSettings({
    provider: next,
    chatModel:
      !s.chatModel || s.chatModel === prevInfo.chatModel ? nextInfo.chatModel : s.chatModel,
    asrModel:
      !s.asrModel || s.asrModel === prevInfo.asrModel ? nextInfo.asrModel : s.asrModel,
  });
}

export function resetSettingsCacheForTests() {
  current = null;
  listeners.clear();
}

/** 根据 key 前缀猜测服务商（仅用于设置页的友好提示） */
export function guessProviderFromKey(key: string): ProviderKind | null {
  const k = key.trim();
  if (k.startsWith("sk-sp-")) return "token-plan";
  if (k.startsWith("sk-")) return "bailian";
  return null;
}

export function hasUsableKey(s: Settings): boolean {
  return s.apiKey.trim().length > 0;
}
