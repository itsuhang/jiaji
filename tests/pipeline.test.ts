import "fake-indexeddb/auto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../src/lib/audio/decode", () => ({
  partsToPcmChunks: vi.fn(async () => ({
    chunks: [{ pcm: new Float32Array(16000), startMs: 0, endMs: 1000 }],
    durationSec: 1,
  })),
  decodeBlobToMono16k: vi.fn(),
  AudioDecodeError: class extends Error {},
}));

import { dbClearAll } from "../src/lib/db";
import { createNoteFromAudio } from "../src/lib/notes";
import {
  generateTemplates,
  regenerateTemplate,
  resumeUnfinishedNotes,
  retryNote,
  runPipeline,
} from "../src/lib/pipeline";
import { resetSettingsCacheForTests, updateSettings } from "../src/lib/settings";
import { getNote, initStore, patchNote, resetStoreForTests } from "../src/lib/store";

const MOCK_TRANSCRIPT = "今天商量周六去杭州玩。我负责买票，小明负责查轮椅。";
const MOCK_TITLE = "周末杭州游计划";

function sseResponse(text: string): Response {
  const encoder = new TextEncoder();
  const pieces = text.match(/[\s\S]{1,16}/g) ?? [];
  const body = new ReadableStream({
    start(controller) {
      for (const piece of pieces) {
        controller.enqueue(encoder.encode(`data: ${JSON.stringify({ choices: [{ delta: { content: piece } }] })}\n\n`));
      }
      controller.enqueue(encoder.encode("data: [DONE]\n\n"));
      controller.close();
    },
  });
  return new Response(body, { status: 200, headers: { "Content-Type": "text/event-stream" } });
}

interface MockOptions {
  asrFail?: () => Response | null;
  summaryFail?: (userContent: string) => Response | null;
  title?: string;
}

function installFetchMock(options: MockOptions = {}) {
  const calls: { kind: "asr" | "chat"; body: Record<string, unknown> }[] = [];
  const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
    const body = JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>;
    if (String(url).includes("/services/aigc/multimodal-generation/generation")) {
      calls.push({ kind: "asr", body });
      const failure = options.asrFail?.();
      if (failure) return failure;
      return new Response(JSON.stringify({ output: { text: MOCK_TRANSCRIPT } }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    }
    calls.push({ kind: "chat", body });
    const messages = (body.messages ?? []) as { role: string; content: string }[];
    const system = messages.find((m) => m.role === "system")?.content ?? "";
    const user = messages.find((m) => m.role === "user")?.content ?? "";
    if (system.includes("起一个简洁、具体的中文标题")) {
      return sseResponse(options.title ?? MOCK_TITLE);
    }
    const failure = options.summaryFail?.(user);
    if (failure) return failure;
    if (user.includes("行动项清单")) {
      return sseResponse("## 行动项清单\n| 序号 | 事项 | 负责人 | 截止时间 |\n| --- | --- | --- | --- |\n| 1 | 买票 | 我 | 未定 |");
    }
    return sseResponse("## 一句话摘要\n商量周六去杭州玩。\n\n## 待办事项\n- 买票");
  });
  vi.stubGlobal("fetch", fetchMock);
  return { fetchMock, calls };
}

async function waitFor(check: () => boolean, timeoutMs = 3000): Promise<void> {
  const start = Date.now();
  while (!check()) {
    if (Date.now() - start > timeoutMs) throw new Error("waitFor timeout");
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
}

async function setup() {
  await dbClearAll();
  resetStoreForTests();
  resetSettingsCacheForTests();
  await initStore();
  updateSettings({
    provider: "bailian",
    apiKey: "sk-test",
    proxyUrl: "https://mock.example.com",
    baseUrl: "",
    chatModel: "qwen3.8-max",
    asrModel: "qwen-audio-3.1-asr-flash",
    languageHint: "",
    diarization: false,
    defaultTemplates: ["general"],
    customTemplates: [],
  });
}

async function newNote(templates: string[], title = "") {
  return createNoteFromAudio({
    parts: [new Blob(["fake-audio"], { type: "audio/webm" })],
    mimeType: "audio/webm",
    source: "record",
    title,
    elapsedMs: 1000,
    templates,
  });
}

beforeEach(async () => {
  await setup();
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("处理流水线", () => {
  it("完整流程：转写 → 自动标题 → 生成多个模板的纪要", async () => {
    const { fetchMock, calls } = installFetchMock();
    const note = await newNote(["general", "actions"]);
    expect(note.status).toBe("saved");
    expect(note.titleAuto).toBe(true);

    await runPipeline(note.id);

    const done = getNote(note.id)!;
    expect(done.status).toBe("done");
    expect(done.error).toBeUndefined();
    expect(done.progress).toBeUndefined();
    expect(done.title).toBe(MOCK_TITLE);
    expect(done.titleAuto).toBe(true);
    expect(done.titleGenerated).toBe(true);
    expect(done.durationSec).toBe(1);
    expect(done.transcript?.text).toBe(MOCK_TRANSCRIPT);
    expect(done.transcript?.segments).toHaveLength(1);
    expect(done.summaryOrder).toEqual(["general", "actions"]);
    expect(done.summaries.general.complete).toBe(true);
    expect(done.summaries.general.content).toContain("一句话摘要");
    expect(done.summaries.actions.complete).toBe(true);
    expect(done.summaries.actions.content).toContain("行动项清单");

    expect(fetchMock).toHaveBeenCalledTimes(4); // ASR 1 + 标题 1 + 纪要 2
    expect(calls.filter((c) => c.kind === "asr")).toHaveLength(1);
    const asrBody = calls.find((c) => c.kind === "asr")!.body as {
      model: string;
      parameters: Record<string, unknown>;
      input: { messages: { content: { input_audio: { data: string } }[] }[] };
    };
    expect(asrBody.model).toBe("qwen-audio-3.1-asr-flash");
    expect(asrBody.parameters).toMatchObject({ format: "wav", sample_rate: "16000" });
    expect(asrBody.input.messages[0].content[0].input_audio.data.startsWith("data:audio/wav;base64,")).toBe(true);
  });

  it("用户手动填写标题时不会被自动标题覆盖", async () => {
    installFetchMock({ title: "自动起的标题" });
    const note = await newNote(["general"], "我自己的标题");
    await runPipeline(note.id);
    const done = getNote(note.id)!;
    expect(done.title).toBe("我自己的标题");
    expect(done.titleGenerated).toBe(true);
  });

  it("转写失败时进入 error 状态并保留可读原因，重试后成功", async () => {
    let failAsr = true;
    installFetchMock({
      asrFail: () =>
        failAsr
          ? new Response(JSON.stringify({ code: "InvalidApiKey", message: "Invalid API-key provided." }), { status: 401 })
          : null,
    });
    const note = await newNote(["general"]);
    await runPipeline(note.id);

    const failed = getNote(note.id)!;
    expect(failed.status).toBe("error");
    expect(failed.error).toContain("API Key 无效");
    expect(failed.transcript).toBeUndefined();

    failAsr = false;
    await retryNote(note.id);
    const done = getNote(note.id)!;
    expect(done.status).toBe("done");
    expect(done.error).toBeUndefined();
    expect(done.summaries.general.complete).toBe(true);
  });

  it("某个纪要模板生成失败时：已完成的保留，重试只补做失败的模板", async () => {
    let failActions = true;
    const { calls } = installFetchMock({
      summaryFail: (user) =>
        failActions && user.includes("行动项清单")
          ? new Response(JSON.stringify({ error: { message: "server exploded" } }), { status: 500 })
          : null,
    });
    const note = await newNote(["general", "actions"]);
    await runPipeline(note.id);

    const failed = getNote(note.id)!;
    expect(failed.status).toBe("error");
    expect(failed.error).toContain("500");
    expect(failed.summaries.general?.complete).toBe(true);
    expect(failed.summaries.actions).toBeUndefined();
    expect(failed.summaryOrder).toEqual(["general"]);
    expect(failed.requestedTemplates).toEqual(["general", "actions"]);
    expect(failed.transcript).toBeDefined();

    failActions = false;
    const chatCallsBefore = calls.filter((c) => c.kind === "chat").length;
    await retryNote(note.id);

    const done = getNote(note.id)!;
    expect(done.status).toBe("done");
    expect(done.summaries.actions?.complete).toBe(true);
    expect(done.summaryOrder).toEqual(["general", "actions"]);
    const newChatCalls = calls.filter((c) => c.kind === "chat").length - chatCallsBefore;
    expect(newChatCalls).toBe(1); // 只补做失败的行动项，不重复生成通用纪要和标题
  });

  it("可以追加其他形式的纪要，也可以重新生成指定模板", async () => {
    installFetchMock();
    const note = await newNote(["general"]);
    await runPipeline(note.id);
    expect(getNote(note.id)!.summaryOrder).toEqual(["general"]);

    await generateTemplates(note.id, ["actions"]);
    let current = getNote(note.id)!;
    expect(current.summaryOrder).toEqual(["general", "actions"]);
    expect(current.summaries.actions.complete).toBe(true);
    expect(current.status).toBe("done");

    // 重新生成 general，旧内容被替换并重新写入
    const before = current.summaries.general.updatedAt;
    await new Promise((r) => setTimeout(r, 5));
    await regenerateTemplate(note.id, "general");
    current = getNote(note.id)!;
    expect(current.status).toBe("done");
    expect(current.summaries.general.complete).toBe(true);
    expect(current.summaries.general.updatedAt >= before).toBe(true);
    expect(current.summaryOrder).toEqual(["general", "actions"]);
  });

  it("重新生成时可以带上用户的调整方向（选填）；不带建议时不注入该段", async () => {
    const { calls } = installFetchMock();
    const note = await newNote(["general"]);
    await runPipeline(note.id);
    const chatBefore = calls.filter((c) => c.kind === "chat").length;

    await regenerateTemplate(note.id, "general", "  更简洁一些，只保留结论和待办  ");
    expect(getNote(note.id)!.status).toBe("done");
    const newCalls = calls.filter((c) => c.kind === "chat").slice(chatBefore);
    expect(newCalls).toHaveLength(1);
    const messages = newCalls[0].body.messages as { role: string; content: string }[];
    const user = messages.find((m) => m.role === "user")!.content;
    expect(user).toContain("用户的额外调整建议");
    expect(user).toContain("更简洁一些，只保留结论和待办");

    await regenerateTemplate(note.id, "general");
    const lastCall = calls.filter((c) => c.kind === "chat").slice(-1)[0];
    const lastUser = (lastCall.body.messages as { role: string; content: string }[]).find((m) => m.role === "user")!.content;
    expect(lastUser).not.toContain("用户的额外调整建议");
  });

  it("resumeUnfinishedNotes 会继续上次中断的任务", async () => {
    installFetchMock();
    const note = await newNote(["general"]);
    await patchNote(note.id, (n) => ({ ...n, status: "transcribing", progress: { phase: "decode" } }));
    resumeUnfinishedNotes();
    await waitFor(() => getNote(note.id)?.status === "done");
    expect(getNote(note.id)!.summaries.general.complete).toBe(true);
  });

  it("没有 API Key 时不发请求，直接给出设置提示", async () => {
    const { fetchMock } = installFetchMock();
    updateSettings({ apiKey: "" });
    const note = await newNote(["general"]);
    await runPipeline(note.id);
    const failed = getNote(note.id)!;
    expect(failed.status).toBe("error");
    expect(failed.error).toContain("API Key");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("Token Plan 缺少代理地址时给出明确的设置提示", async () => {
    const { fetchMock } = installFetchMock();
    updateSettings({ provider: "token-plan", apiKey: "sk-sp-abc", proxyUrl: "", asrModel: "qwen-audio-3.0-asr-flash" });
    const note = await newNote(["general"]);
    await runPipeline(note.id);
    const failed = getNote(note.id)!;
    expect(failed.status).toBe("error");
    expect(failed.error).toContain("代理");
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
