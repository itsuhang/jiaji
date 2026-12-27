import type { Settings } from "../types";

export class ApiError extends Error {
  readonly code?: string;
  readonly status?: number;

  constructor(message: string, options: { code?: string; status?: number } = {}) {
    super(message);
    this.name = "ApiError";
    this.code = options.code;
    this.status = options.status;
  }
}

export interface Endpoints {
  chatUrl: string;
  asrUrl: string | null;
  /** 需要代理地址但用户还没填 */
  missingProxy: boolean;
}

const TOKEN_PLAN_BASE = "https://token-plan.cn-beijing.maas.aliyuncs.com";
const BAILIAN_BASE = "https://dashscope.aliyuncs.com";

function trimBase(url: string): string {
  return url.trim().replace(/\/+$/, "");
}

function isDev(): boolean {
  try {
    // 仅 Vite 开发服务器（npm run dev）下启用内置代理；测试与生产构建不启用
    return import.meta.env?.MODE === "development";
  } catch {
    return false;
  }
}

export function resolveEndpoints(s: Settings): Endpoints {
  if (s.provider === "token-plan") {
    let base = trimBase(s.proxyUrl);
    if (!base && isDev()) base = "/tp-proxy";
    if (!base) return { chatUrl: "", asrUrl: null, missingProxy: true };
    return {
      chatUrl: `${base}/compatible-mode/v1/chat/completions`,
      asrUrl: `${base}/api/v1/services/aigc/multimodal-generation/generation`,
      missingProxy: false,
    };
  }

  if (s.provider === "bailian") {
    const base = trimBase(s.proxyUrl) || BAILIAN_BASE;
    return {
      chatUrl: `${base}/compatible-mode/v1/chat/completions`,
      asrUrl: `${base}/api/v1/services/aigc/multimodal-generation/generation`,
      missingProxy: false,
    };
  }

  // custom：OpenAI 兼容接口
  const base = trimBase(s.proxyUrl) || trimBase(s.baseUrl);
  if (!base) return { chatUrl: "", asrUrl: null, missingProxy: true };
  const chatUrl = base.endsWith("/chat/completions") ? base : `${base}/chat/completions`;
  return { chatUrl, asrUrl: null, missingProxy: false };
}

/** 返回设置里阻碍使用的第一条问题（用于页面上的提醒横幅）；没有问题时返回 null */
export function getSetupIssue(s: Settings): string | null {
  if (!s.apiKey.trim()) return "还没有配置模型 API Key。录音会先保存在本机，配置后再生成纪要。";
  if (s.provider === "custom" && !s.baseUrl.trim() && !s.proxyUrl.trim()) {
    return "还没有填写接口地址（Base URL）。";
  }
  if (resolveEndpoints(s).missingProxy) {
    return s.provider === "token-plan"
      ? "Token Plan 接口需要先配置代理地址（详见设置页说明），否则无法生成纪要。"
      : "请先在设置里填写接口地址。";
  }
  return null;
}

export function tokenPlanMissingProxyMessage(): string {
  return "阿里云 Token Plan 接口不允许浏览器直接跨域访问。请先在「设置 → 接口代理地址」里填写代理地址（部署方法见 README 的“Token Plan 代理”一节），或改用百炼按量计费的 API Key（sk- 开头，可直接使用）。";
}

/** 调用模型前检查配置是否齐全，不齐全时抛出可读的 ApiError */
export function assertUsable(s: Settings, need: "chat" | "asr" = "chat"): Endpoints {
  if (!s.apiKey.trim()) {
    throw new ApiError("还没有配置模型 API Key，请先到「设置」里填写。", { code: "NO_KEY" });
  }
  if (need === "asr" && s.provider === "custom") {
    throw new ApiError("当前服务商（自定义接口）只支持生成纪要，不支持语音转写。请在设置里改用阿里云百炼。", {
      code: "NO_ASR",
    });
  }
  const endpoints = resolveEndpoints(s);
  if (endpoints.missingProxy) {
    throw new ApiError(
      s.provider === "token-plan" ? tokenPlanMissingProxyMessage() : "请先在「设置」里填写接口地址。",
      { code: "NO_PROXY" },
    );
  }
  return endpoints;
}

export function describeFetchError(err: unknown, s?: Settings): ApiError {
  if (err instanceof ApiError) return err;
  const name = (err as { name?: string })?.name ?? "";
  if (name === "AbortError" || name === "TimeoutError") {
    return new ApiError("请求超时了，请检查网络后重试。", { code: "TIMEOUT" });
  }
  if (err instanceof TypeError) {
    const extra = s?.provider === "token-plan" ? "Token Plan 还需要在设置里填写代理地址。" : "";
    return new ApiError(`网络请求失败，请检查网络连接，或确认接口允许浏览器跨域访问。${extra}`, {
      code: "NETWORK",
    });
  }
  if (err instanceof Error) return new ApiError(err.message);
  return new ApiError("发生未知错误，请重试。");
}

function pickMessageFromBody(body: unknown): { code?: string; message?: string } {
  if (!body || typeof body !== "object") return {};
  const b = body as Record<string, unknown>;
  const error = b.error as Record<string, unknown> | string | undefined;
  if (error && typeof error === "object") {
    const code = typeof error.code === "string" ? error.code : typeof error.type === "string" ? error.type : undefined;
    const message = typeof error.message === "string" ? error.message : undefined;
    return { code, message };
  }
  if (typeof error === "string") return { message: error };
  const output = b.output as Record<string, unknown> | undefined;
  const code =
    (typeof b.code === "string" ? b.code : undefined) ??
    (output && typeof output.code === "string" ? output.code : undefined);
  const message =
    (typeof b.message === "string" ? b.message : undefined) ??
    (output && typeof output.message === "string" ? output.message : undefined);
  return { code, message };
}

/** 把非 2xx 响应转换为对家庭用户友好的错误 */
export async function apiErrorFromResponse(res: Response): Promise<ApiError> {
  let text = "";
  try {
    text = await res.text();
  } catch {
    // ignore
  }
  let parsed: unknown = null;
  try {
    parsed = text ? JSON.parse(text) : null;
  } catch {
    parsed = null;
  }
  const { code, message } = pickMessageFromBody(parsed);
  const raw = (message || text || "").slice(0, 300);
  const lower = `${code ?? ""} ${raw}`.toLowerCase();
  const status = res.status;

  if (
    status === 401 ||
    status === 403 ||
    lower.includes("invalidapikey") ||
    lower.includes("invalid_api_key") ||
    lower.includes("no api-key")
  ) {
    return new ApiError(
      "API Key 无效，或与所选套餐不匹配。请确认 Key 和套餐一致：Token Plan 的 Key 以 sk-sp- 开头，百炼按量计费以 sk- 开头。",
      { code: code ?? "INVALID_KEY", status },
    );
  }
  if (status === 429) {
    return new ApiError(
      `请求太频繁或套餐额度已用完，请稍后再试。${raw ? `（${raw}）` : ""}`,
      { code: code ?? "RATE_LIMIT", status },
    );
  }
  if (status === 404) {
    return new ApiError(
      `接口或模型不存在（404）。请检查「设置」里的模型名称和接口地址是否正确。${raw ? `（${raw}）` : ""}`,
      { code: code ?? "NOT_FOUND", status },
    );
  }
  if (status === 400) {
    return new ApiError(`请求被拒绝（400）：${raw || "参数有误"}`, { code: code ?? "BAD_REQUEST", status });
  }
  return new ApiError(`接口出错（${status}）：${raw || "未知错误"}`, { code: code ?? "HTTP_ERROR", status });
}

export function withTimeout<T>(
  fn: (signal: AbortSignal) => Promise<T>,
  timeoutMs: number,
  external?: AbortSignal,
): Promise<T> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(new DOMException("timeout", "TimeoutError")), timeoutMs);
  const onExternalAbort = () => controller.abort(external?.reason);
  if (external) {
    if (external.aborted) controller.abort(external.reason);
    else external.addEventListener("abort", onExternalAbort, { once: true });
  }
  return fn(controller.signal).finally(() => {
    clearTimeout(timer);
    external?.removeEventListener("abort", onExternalAbort);
  });
}

export { TOKEN_PLAN_BASE, BAILIAN_BASE };
