import { afterEach, describe, expect, it, vi } from "vitest";
import {
  buildSummaryMessages,
  buildTitleMessages,
  buildTranscriptForPrompt,
  cleanMarkdownOutput,
  cleanTitle,
  generateSummary,
  generateTitle,
  LONG_TRANSCRIPT_THRESHOLD,
} from "../src/lib/api/summarize";
import { defaultSettings } from "../src/lib/settings";
import { BUILTIN_TEMPLATES, builtinTemplate } from "../src/lib/templates";
import type { Settings, Transcript } from "../src/lib/types";

const s: Settings = { ...defaultSettings("bailian"), apiKey: "sk-test" };

function sseResponse(text: string, chunkSize = 12): Response {
  const encoder = new TextEncoder();
  const pieces = text.match(new RegExp(`[\\s\\S]{1,${chunkSize}}`, "g")) ?? [];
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

function transcript(segments: { startMs: number; text: string; speaker?: number }[]): Transcript {
  return {
    text: segments.map((x) => x.text).join("\n\n"),
    segments: segments.map((x) => ({
      startMs: x.startMs,
      endMs: x.startMs + 60_000,
      text: x.text,
      ...(x.speaker !== undefined ? { speaker: x.speaker } : {}),
    })),
    createdAt: new Date().toISOString(),
  };
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("提示词构造", () => {
  it("逐字稿带时间戳与说话人", () => {
    const t = transcript([
      { startMs: 0, text: "大家好" },
      { startMs: 65_000, text: "周六去杭州", speaker: 1 },
    ]);
    const text = buildTranscriptForPrompt(t);
    expect(text).toBe("[00:00] 大家好\n[01:05] 说话人2：周六去杭州");
  });

  it("纪要消息包含系统原则、逐字稿与模板要求", () => {
    const tpl = builtinTemplate("family")!;
    const [system, user] = buildSummaryMessages(tpl, "[00:00] 测试内容");
    expect(system.role).toBe("system");
    expect(system.content).toContain("不编造");
    expect(user.content).toContain("[00:00] 测试内容");
    expect(user.content).toContain("本次议题");
  });

  it("重新生成时可以附带选填的调整方向；未填写时不出现该段", () => {
    const tpl = builtinTemplate("general")!;
    const withSuggestion = buildSummaryMessages(tpl, "[00:00] 内容", "更简洁一些，只保留结论和待办");
    expect(withSuggestion[1].content).toContain("用户的额外调整建议");
    expect(withSuggestion[1].content).toContain("更简洁一些，只保留结论和待办");
    expect(withSuggestion[1].content).toContain("不违背“只依据逐字稿、不编造”");

    const without = buildSummaryMessages(tpl, "[00:00] 内容", "   ");
    expect(without[1].content).not.toContain("用户的额外调整建议");
  });

  it("内置模板覆盖 6 种形式且 id 唯一", () => {
    expect(BUILTIN_TEMPLATES.length).toBe(6);
    expect(new Set(BUILTIN_TEMPLATES.map((t) => t.id)).size).toBe(6);
    for (const t of BUILTIN_TEMPLATES) {
      expect(t.instruction.length).toBeGreaterThan(40);
      expect(t.name.length).toBeGreaterThan(0);
    }
  });

  it("标题提示词只截取首尾，避免超长", () => {
    const long = "甲".repeat(20_000);
    const [, user] = buildTitleMessages(long);
    expect(user.content.length).toBeLessThan(8500);
  });
});

describe("输出清理", () => {
  it("cleanTitle 去掉引号、书名号、序号与多余行", () => {
    expect(cleanTitle("《周末杭州游计划》\n解释：这是标题")).toBe("周末杭州游计划");
    expect(cleanTitle('标题："家庭会议纪要"。')).toBe("家庭会议纪要");
    expect(cleanTitle("## 关于孩子学琴的讨论")).toBe("关于孩子学琴的讨论");
    expect(cleanTitle("")).toBe("");
    expect(cleanTitle("一".repeat(50)).length).toBe(24);
  });

  it("cleanMarkdownOutput 去掉整段代码围栏", () => {
    expect(cleanMarkdownOutput("```markdown\n## 摘要\n内容\n```")).toBe("## 摘要\n内容");
    expect(cleanMarkdownOutput("```\n## 摘要\n```\n")).toBe("## 摘要");
    expect(cleanMarkdownOutput("## 摘要\n正文")).toBe("## 摘要\n正文");
  });
});

describe("generateSummary", () => {
  it("普通长度逐字稿：单次调用，流式回调增量", async () => {
    const fetchMock = vi.fn(async () => sseResponse("## 一句话摘要\n测试摘要"));
    vi.stubGlobal("fetch", fetchMock);
    const deltas: string[] = [];
    const stages: string[] = [];
    const result = await generateSummary(s, builtinTemplate("general")!, transcript([{ startMs: 0, text: "今天讨论出游" }]), {
      onDelta: (d) => deltas.push(d),
      onStage: (st) => stages.push(`${st.kind}:${st.current}/${st.total}`),
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(result).toBe("## 一句话摘要\n测试摘要");
    expect(deltas.join("")).toBe(result);
    expect(stages).toEqual(["final:1/1"]);
  });

  it("generateSummary 把用户的调整方向传给模型", async () => {
    const fetchMock = vi.fn(async () => sseResponse("## 摘要\n更简洁的内容"));
    vi.stubGlobal("fetch", fetchMock);
    await generateSummary(s, builtinTemplate("general")!, transcript([{ startMs: 0, text: "今天讨论出游" }]), {
      suggestion: "更口语化一点，多留原话",
    });
    const body = JSON.parse(String((fetchMock.mock.calls[0] as unknown as [string, RequestInit])[1].body));
    expect(body.messages[1].content).toContain("用户的额外调整建议");
    expect(body.messages[1].content).toContain("更口语化一点，多留原话");
  });

  it("超长逐字稿：先分段提炼，再汇总生成最终纪要", async () => {
    let call = 0;
    const fetchMock = vi.fn(async (_url: string, init: RequestInit) => {
      call += 1;
      const body = JSON.parse(String(init.body));
      const system = body.messages[0].content as string;
      if (system.includes("其中一部分")) {
        return sseResponse(`- 第 ${call} 部分的详细要点`);
      }
      return sseResponse("```markdown\n## 最终纪要\n完整内容\n```");
    });
    vi.stubGlobal("fetch", fetchMock);

    const many = Array.from({ length: 8 }, (_, i) => ({
      startMs: i * 300_000,
      text: `第${i + 1}段：` + "这是一段很长的会议讨论内容，包含数字 123 和决定。".repeat(900),
    }));
    const t = transcript(many);
    expect(buildTranscriptForPrompt(t).length).toBeGreaterThan(LONG_TRANSCRIPT_THRESHOLD);

    const stages: { kind: string; current: number; total: number }[] = [];
    const deltas: string[] = [];
    const result = await generateSummary(s, builtinTemplate("actions")!, t, {
      onStage: (st) => stages.push(st),
      onDelta: (d) => deltas.push(d),
      suggestion: "按负责人分组整理",
    });

    const mapStages = stages.filter((x) => x.kind === "map");
    expect(mapStages.length).toBeGreaterThanOrEqual(2);
    expect(mapStages[0]).toEqual({ kind: "map", current: 1, total: mapStages.length });
    expect(stages[stages.length - 1]).toEqual({ kind: "final", current: 1, total: 1 });
    expect(fetchMock).toHaveBeenCalledTimes(mapStages.length + 1);
    // 最终输出去掉了代码围栏；流式回调只在最后的汇总阶段触发
    expect(result).toBe("## 最终纪要\n完整内容");
    expect(deltas.join("")).toContain("最终纪要");
    expect(deltas.join("")).not.toContain("部分的详细要点");
    // 调整建议出现在最后的汇总提示词里
    const finalCall = fetchMock.mock.calls[fetchMock.mock.calls.length - 1] as unknown as [string, RequestInit];
    const finalBody = JSON.parse(String(finalCall[1].body));
    expect(finalBody.messages[1].content).toContain("用户的额外调整建议");
    expect(finalBody.messages[1].content).toContain("按负责人分组整理");
  });
});

describe("generateTitle", () => {
  it("生成并清理标题", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => sseResponse("《周末杭州游计划》")));
    const title = await generateTitle(s, transcript([{ startMs: 0, text: "去杭州玩" }]));
    expect(title).toBe("周末杭州游计划");
  });

  it("空逐字稿不调用模型", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    const title = await generateTitle(s, { text: "", segments: [], createdAt: "" });
    expect(title).toBe("");
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
