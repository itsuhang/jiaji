import { afterEach, describe, expect, it, vi } from "vitest";
import { classifyModelIds, fetchProviderModels, mergeModelOptions, sortChatModels } from "../src/lib/api/models";
import { defaultSettings } from "../src/lib/settings";
import type { Settings } from "../src/lib/types";

/** 实测 Token Plan `/compatible-mode/v1/models` 返回的 25 个模型 */
const TOKEN_PLAN_IDS = [
  "qwen3.7-max",
  "qwen3.7-plus",
  "qwen3.6-flash",
  "glm-5.2",
  "deepseek-v4-pro",
  "wan2.7-image",
  "wan2.7-image-pro",
  "qwen-audio-3.0-tts-plus",
  "deepseek-v4-flash-0731",
  "qwen3.8-max",
  "qwen-audio-3.0-realtime-plus",
  "deepseek-v4-pro-0813",
  "qwen3.8-flash",
  "deepseek-v4.1-flash",
  "glm-5.3",
  "auto",
  "wan3.0-video",
  "deepseek-v4.1-flash-1017",
  "qwen-image-3.0-pro",
  "qwen-audio-3.0-asr-flash",
  "qwen4-max",
  "decision-model",
  "glm-5.4",
  "happywan",
  "deepseek-v4.1-flash-1214",
];

function settings(patch: Partial<Settings> = {}): Settings {
  return {
    ...defaultSettings("token-plan"),
    apiKey: "sk-sp-test",
    proxyUrl: "https://www.itsuhang.cloud/tp-proxy",
    ...patch,
  };
}

describe("模型列表分类", () => {
  it("从 Token Plan 的 25 个模型中挑出 16 个对话模型和 1 个转写模型", () => {
    const { chat, asr } = classifyModelIds(TOKEN_PLAN_IDS);
    expect(asr).toEqual(["qwen-audio-3.0-asr-flash"]);
    expect(chat).toHaveLength(16);
    expect(chat[0]).toBe("deepseek-v4.1-flash-1214");
    expect(chat[1]).toBe("deepseek-v4.1-flash");
    expect(chat[2]).toBe("qwen3.8-max");

    const excluded = [
      "wan2.7-image",
      "wan2.7-image-pro",
      "qwen-audio-3.0-tts-plus",
      "qwen-audio-3.0-realtime-plus",
      "wan3.0-video",
      "qwen-image-3.0-pro",
      "decision-model",
      "happywan",
      "qwen-audio-3.0-asr-flash",
    ];
    for (const id of excluded) expect(chat).not.toContain(id);

    const included = [
      "deepseek-v4-pro",
      "qwen3.7-plus",
      "qwen3.7-max",
      "qwen3.6-flash",
      "glm-5.4",
      "glm-5.3",
      "glm-5.2",
      "deepseek-v4-flash-0731",
      "deepseek-v4-pro-0813",
      "deepseek-v4.1-flash-1214",
      "deepseek-v4.1-flash-1017",
      "qwen4-max",
      "auto",
      "qwen3.8-flash",
    ];
    for (const id of included) expect(chat).toContain(id);
  });

  it("未知模型按字母排序并去重", () => {
    expect(sortChatModels(["zeta", "alpha", "deepseek-v4.1-flash-1214", "alpha"])).toEqual([
      "deepseek-v4.1-flash-1214",
      "alpha",
      "zeta",
    ]);
  });

  it("mergeModelOptions 把当前值补到最前", () => {
    expect(mergeModelOptions(["a", "b"], "custom-x")).toEqual(["custom-x", "a", "b"]);
    expect(mergeModelOptions(["a", "b"], "a")).toEqual(["a", "b"]);
    expect(mergeModelOptions(["a"], "")).toEqual(["a"]);
  });
});

describe("fetchProviderModels", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("请求 /models 并带上 Authorization，解析并分类", async () => {
    const fetchMock = vi.fn(
      async () =>
        new Response(JSON.stringify({ data: TOKEN_PLAN_IDS.map((id) => ({ id })) }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        }),
    );
    vi.stubGlobal("fetch", fetchMock);

    const catalog = await fetchProviderModels(settings());
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("https://www.itsuhang.cloud/tp-proxy/compatible-mode/v1/models");
    expect((init.headers as Record<string, string>).Authorization).toBe("Bearer sk-sp-test");
    expect(catalog.chat).toHaveLength(16);
    expect(catalog.asr).toEqual(["qwen-audio-3.0-asr-flash"]);
  });

  it("没有 Key 或缺代理地址时直接报错提示，不发请求", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    await expect(fetchProviderModels(settings({ apiKey: "" }))).rejects.toThrowError(/API Key/);
    await expect(fetchProviderModels(settings({ proxyUrl: "" }))).rejects.toThrowError(/代理/);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("接口返回 401 时转成可读错误", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response(JSON.stringify({ error: { message: "nope" } }), { status: 401 })),
    );
    await expect(fetchProviderModels(settings())).rejects.toThrowError(/API Key 无效/);
  });

  it("模型列表为空时报错，便于界面回退到常用模型", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response(JSON.stringify({ data: [] }), { status: 200, headers: { "Content-Type": "application/json" } })),
    );
    await expect(fetchProviderModels(settings())).rejects.toThrowError(/为空/);
  });

  it("自定义服务商从 baseUrl 推导 /models 地址", async () => {
    const fetchMock = vi.fn(
      async () =>
        new Response(JSON.stringify({ data: [{ id: "gpt-4o-mini" }, { id: "text-embedding-3-small" }] }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        }),
    );
    vi.stubGlobal("fetch", fetchMock);
    const catalog = await fetchProviderModels(
      settings({ provider: "custom", apiKey: "sk-x", baseUrl: "https://api.openai.com/v1", proxyUrl: "" }),
    );
    expect(catalog.chat).toEqual(["gpt-4o-mini"]);
    expect(catalog.asr).toEqual([]);
    const [url] = fetchMock.mock.calls[0] as unknown as [string];
    expect(url).toBe("https://api.openai.com/v1/models");
  });
});
