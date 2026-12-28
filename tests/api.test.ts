import { afterEach, describe, expect, it, vi } from "vitest";
import {
  ApiError,
  apiErrorFromResponse,
  assertUsable,
  getSetupIssue,
  resolveEndpoints,
} from "../src/lib/api/provider";
import { createSseParser, streamChat } from "../src/lib/api/chat";
import { defaultSettings } from "../src/lib/settings";
import type { Settings } from "../src/lib/types";

function settings(patch: Partial<Settings> = {}): Settings {
  return { ...defaultSettings("bailian"), apiKey: "sk-test", ...patch };
}

describe("服务商地址解析", () => {
  it("Token Plan 没有代理地址时标记 missingProxy 并给出提示", () => {
    const s = settings({ provider: "token-plan", apiKey: "sk-sp-abc", proxyUrl: "" });
    const ep = resolveEndpoints(s);
    expect(ep.missingProxy).toBe(true);
    expect(ep.chatUrl).toBe("");
    expect(getSetupIssue(s)).toContain("代理");
    expect(() => assertUsable(s)).toThrowError(/代理/);
  });

  it("Token Plan 配置代理后拼接对应路径", () => {
    const s = settings({ provider: "token-plan", apiKey: "sk-sp-abc", proxyUrl: "https://p.example.com/" });
    const ep = resolveEndpoints(s);
    expect(ep.missingProxy).toBe(false);
    expect(ep.chatUrl).toBe("https://p.example.com/compatible-mode/v1/chat/completions");
    expect(ep.asrUrl).toBe("https://p.example.com/api/v1/services/aigc/multimodal-generation/generation");
  });

  it("百炼按量计费默认直连 dashscope，可被代理覆盖", () => {
    const direct = resolveEndpoints(settings());
    expect(direct.chatUrl).toBe("https://dashscope.aliyuncs.com/compatible-mode/v1/chat/completions");
    expect(direct.asrUrl).toBe("https://dashscope.aliyuncs.com/api/v1/services/aigc/multimodal-generation/generation");

    const proxied = resolveEndpoints(settings({ proxyUrl: "https://proxy.example.com" }));
    expect(proxied.chatUrl).toBe("https://proxy.example.com/compatible-mode/v1/chat/completions");
  });

  it("自定义服务商只支持纪要，拼接 /chat/completions", () => {
    const s = settings({ provider: "custom", apiKey: "sk-x", baseUrl: "https://api.openai.com/v1/" });
    const ep = resolveEndpoints(s);
    expect(ep.chatUrl).toBe("https://api.openai.com/v1/chat/completions");
    expect(ep.asrUrl).toBeNull();
    expect(() => assertUsable(s, "asr")).toThrowError(/不支持语音转写/);
  });

  it("未填写 API Key 时给出明确提示", () => {
    const s = settings({ apiKey: "  " });
    expect(getSetupIssue(s)).toContain("API Key");
    expect(() => assertUsable(s)).toThrowError(/API Key/);
  });
});

describe("接口错误转换", () => {
  it("401 提示 Key 与套餐不匹配", async () => {
    const res = new Response(JSON.stringify({ code: "InvalidApiKey", message: "Invalid API-key provided." }), {
      status: 401,
    });
    const err = await apiErrorFromResponse(res);
    expect(err).toBeInstanceOf(ApiError);
    expect(err.message).toContain("API Key 无效");
    expect(err.message).toContain("sk-sp-");
  });

  it("429 提示限流或额度用完，并保留原始信息", async () => {
    const res = new Response(JSON.stringify({ error: { message: "Your token-plan quota has been exhausted" } }), {
      status: 429,
    });
    const err = await apiErrorFromResponse(res);
    expect(err.message).toContain("额度");
    expect(err.message).toContain("exhausted");
  });

  it("400 带出服务端的 message", async () => {
    const res = new Response(JSON.stringify({ code: "InvalidParameter", message: "model not found" }), {
      status: 400,
    });
    const err = await apiErrorFromResponse(res);
    expect(err.message).toContain("400");
    expect(err.message).toContain("model not found");
    expect(err.code).toBe("InvalidParameter");
  });

  it("非 JSON 响应也能给出可读错误", async () => {
    const res = new Response("<html>Bad Gateway</html>", { status: 502 });
    const err = await apiErrorFromResponse(res);
    expect(err.message).toContain("502");
  });
});

describe("SSE 解析", () => {
  it("跨 chunk 的行、CRLF 与多行 data 都能解析", () => {
    const events: string[] = [];
    const parser = createSseParser((d) => events.push(d));
    parser.push('data: {"choices":[{"delta":{"content":"你');
    parser.push('好"}}]}\r\n\r\ndata: {"choices":[{"delta":{"content":"！"}}]}\n');
    parser.push("data: [DONE]\n\n");
    parser.flush();
    expect(events).toHaveLength(3);
    expect(events[2]).toBe("[DONE]");
  });
});

describe("streamChat", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("解析 SSE 流并拼接增量内容，忽略 reasoning_content", async () => {
    const encoder = new TextEncoder();
    const sse = [
      'data: {"choices":[{"delta":{"reasoning_content":"先想一想"}}]}\n\n',
      'data: {"choices":[{"delta":{"content":"## 摘要\\n"}}]}\n\n',
      'data: {"choices":[{"delta":{"content":"一切顺利。"}}]}\n\n',
      "data: [DONE]\n\n",
    ];
    const body = new ReadableStream({
      start(controller) {
        for (const part of sse) controller.enqueue(encoder.encode(part));
        controller.close();
      },
    });
    const fetchMock = vi.fn(async () =>
      new Response(body, { status: 200, headers: { "Content-Type": "text/event-stream" } }),
    );
    vi.stubGlobal("fetch", fetchMock);

    const deltas: string[] = [];
    const reasoning: string[] = [];
    const text = await streamChat(
      settings({ proxyUrl: "https://mock.example.com" }),
      [{ role: "user", content: "hi" }],
      { onDelta: (d) => deltas.push(d), onReasoningDelta: (r) => reasoning.push(r) },
    );

    expect(text).toBe("## 摘要\n一切顺利。");
    expect(deltas.join("")).toBe(text);
    expect(reasoning.join("")).toBe("先想一想");
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("https://mock.example.com/compatible-mode/v1/chat/completions");
    const sent = JSON.parse(String(init.body));
    expect(sent.stream).toBe(true);
    expect(sent.model).toBe("qwen3.8-max");
  });

  it("服务端直接返回 JSON（非流式）也能解析", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        new Response(JSON.stringify({ choices: [{ message: { content: "标题" } }] }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        }),
      ),
    );
    const text = await streamChat(settings(), [{ role: "user", content: "hi" }]);
    expect(text).toBe("标题");
  });

  it("HTTP 错误时抛出 ApiError", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response(JSON.stringify({ error: { message: "bad key" } }), { status: 401 })),
    );
    await expect(streamChat(settings(), [{ role: "user", content: "hi" }])).rejects.toThrowError(/API Key 无效/);
  });

  it("网络错误与 502 在输出正文前会自动重试，成功后返回内容", async () => {
    const encoder = new TextEncoder();
    let call = 0;
    const fetchMock = vi.fn(async () => {
      call += 1;
      if (call === 1) throw new TypeError("Failed to fetch");
      if (call === 2) {
        return new Response(JSON.stringify({ error: { message: "代理暂时无法连接阿里云（网络波动），请稍后重试。" } }), {
          status: 502,
        });
      }
      const body = new ReadableStream({
        start(controller) {
          controller.enqueue(encoder.encode('data: {"choices":[{"delta":{"content":"重试成功"}}]}\n\n'));
          controller.enqueue(encoder.encode("data: [DONE]\n\n"));
          controller.close();
        },
      });
      return new Response(body, { status: 200, headers: { "Content-Type": "text/event-stream" } });
    });
    vi.stubGlobal("fetch", fetchMock);

    const text = await streamChat(settings(), [{ role: "user", content: "hi" }], { retryDelayMs: 1 });
    expect(text).toBe("重试成功");
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });

  it("连续 502 时重试上限为 2 次并抛出可读错误", async () => {
    const fetchMock = vi.fn(
      async () => new Response(JSON.stringify({ error: { message: "代理暂时无法连接阿里云（网络波动），请稍后重试。" } }), { status: 502 }),
    );
    vi.stubGlobal("fetch", fetchMock);
    await expect(
      streamChat(settings(), [{ role: "user", content: "hi" }], { retryDelayMs: 1 }),
    ).rejects.toThrowError(/502.*代理暂时无法连接阿里云/);
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });

  it("401 等配置错误不重试；外部取消也不重试", async () => {
    const fetchMock = vi.fn(
      async () => new Response(JSON.stringify({ error: { message: "bad key" } }), { status: 401 }),
    );
    vi.stubGlobal("fetch", fetchMock);
    await expect(
      streamChat(settings(), [{ role: "user", content: "hi" }], { retryDelayMs: 1 }),
    ).rejects.toThrowError(/API Key 无效/);
    expect(fetchMock).toHaveBeenCalledTimes(1);

    const abortFetch = vi.fn(async () => {
      throw new TypeError("Failed to fetch");
    });
    vi.stubGlobal("fetch", abortFetch);
    const controller = new AbortController();
    controller.abort();
    await expect(
      streamChat(settings(), [{ role: "user", content: "hi" }], { retryDelayMs: 1, signal: controller.signal }),
    ).rejects.toThrow();
    expect(abortFetch).toHaveBeenCalledTimes(1);
  });

  it("已经输出部分正文后中断不会重试（避免内容重复）", async () => {
    let calls = 0;
    const encoder = new TextEncoder();
    const fetchMock = vi.fn(async () => {
      calls += 1;
      let firstPull = true;
      const body = new ReadableStream({
        async pull(controller) {
          if (firstPull) {
            firstPull = false;
            controller.enqueue(encoder.encode('data: {"choices":[{"delta":{"content":"前半段"}}]}\n\n'));
            return;
          }
          await new Promise((resolve) => setTimeout(resolve, 5));
          controller.error(new TypeError("network lost"));
        },
      });
      return new Response(body, { status: 200, headers: { "Content-Type": "text/event-stream" } });
    });
    vi.stubGlobal("fetch", fetchMock);

    const deltas: string[] = [];
    await expect(
      streamChat(settings(), [{ role: "user", content: "hi" }], {
        retryDelayMs: 1,
        onDelta: (d) => deltas.push(d),
      }),
    ).rejects.toThrow();
    expect(calls).toBe(1);
    expect(deltas.join("")).toBe("前半段");
  });
});
