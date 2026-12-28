/**
 * 假的阿里云百炼接口，用于本地联调与自动化测试：
 *   node scripts/mock-ai.mjs            # 监听 http://127.0.0.1:8787
 * 在「设置」里选“百炼按量计费”，API Key 随便填，代理地址填 /mock-ai（Vite 开发服务器会转发到这里）。
 */
import http from "node:http";

const PORT = Number(process.env.MOCK_AI_PORT || 8787);

const MOCK_TRANSCRIPT =
  "今天周末，咱们商量一下下周带爷爷奶奶去杭州玩的事。我看了天气，周六多云，温度二十度左右，挺适合出门。爸说想坐高铁去，两个小时就到，比开车轻松。妈担心奶奶走不了太多路，所以西湖边的行程要安排得松一点，中间多休息。我们定一下：周六早上八点半的高铁，我负责买票，一共五张。到了以后先去酒店放行李，中午在湖边吃个饭，下午逛苏堤和断桥，晚上早点回酒店休息。周日早上去灵隐寺，下午三点左右的高铁回来。还需要准备一下奶奶的常用药和一双舒服的鞋。这次就让小明负责查一下西湖边有没有轮椅可以借，周五之前告诉我结果。";

const MOCK_SUMMARY = `## 一句话摘要
一家人商量了下周六、周日带爷爷奶奶去杭州玩的行程，定好了高铁时间、主要景点和各自的分工。

## 讨论要点
- **出行时间**：周六多云、气温约 20℃，适合出门；周日早上去灵隐寺，下午三点左右的高铁返程。
- **交通方式**：爸爸提议坐高铁，两小时可达，比开车轻松；确定周六早上 8:30 的高铁，共五张票。
- **行程节奏**：妈妈担心奶奶走不了太多路，西湖行程安排得松一些，多留休息时间。
- **住宿与餐饮**：到杭州后先去酒店放行李，中午在湖边吃饭，下午逛苏堤和断桥，晚上早点回酒店；周日上午去灵隐寺。
- **随身准备**：需要带上奶奶的常用药和一双舒服的鞋。

## 结论与决定
- 周六 8:30 坐高铁去杭州，周日 15:00 左右返程。
- 西湖行程放慢节奏，以奶奶的体力为先。
- 小明负责了解西湖边是否有轮椅可借。

## 待办事项
| 事项 | 负责人 | 截止时间 | 备注 |
| --- | --- | --- | --- |
| 买 5 张周六 8:30 的高铁票 | 我 | 本周内 | 共五张 |
| 查询西湖边轮椅租借情况 | 小明 | 周五 | 告诉家里人结果 |
| 准备奶奶的常用药和舒适的鞋 | 未提及 | 出发前 | 待确认由谁负责 |

## 值得记住的话
- "两个小时就到，比开车轻松。"（爸爸，约 00:20）
- "西湖边的行程要安排得松一点，中间多休息。"（妈妈，约 01:10）`;

const MOCK_TITLE = "周末杭州游计划与分工";

function cors(res) {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "authorization, content-type, accept, x-dashscope-sse");
}

function readBody(req) {
  return new Promise((resolve) => {
    const chunks = [];
    req.on("data", (c) => chunks.push(c));
    req.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
  });
}

function sendJson(res, status, obj) {
  cors(res);
  res.writeHead(status, { "Content-Type": "application/json" });
  res.end(JSON.stringify(obj));
}

function summaryForTemplate(system, user) {
  if (system.includes("起一个简洁、具体的中文标题")) return null;
  if (user.includes("行动项清单")) {
    return `## 行动项清单
| 事项 | 负责人 | 截止时间 | 备注 |
| --- | --- | --- | --- |
| 买 5 张周六 8:30 去杭州的高铁票 | 我 | 未定 | 共五张 |
| 查询西湖边是否有轮椅可借 | 小明 | 周五 | 告诉家里人 |
| 准备奶奶的常用药和舒服的鞋 | 未定 | 出发前 | 待确认由谁负责 |

## 已经决定的事
- 周六 8:30 高铁出发，周日 15:00 左右返程。

## 待确认
- 奶奶的常用药和鞋子由谁准备。

## 下一步
先把高铁票买好，并等小明周五前反馈轮椅租借情况。`;
  }
  if (user.includes("家庭会议")) {
    return `## 本次议题
带爷爷奶奶去杭州玩两天的行程安排。

## 大家的意见
- 爸爸：坐高铁轻松，两小时就到。
- 妈妈：奶奶走不了太多路，行程要松一点，多休息。
- 小明：负责查西湖边轮椅租借。

## 达成的共识
周六 8:30 高铁出发，周日 15:00 左右返程，西湖行程放慢节奏。

## 分工与时间
| 事项 | 谁来做 | 什么时候 | 备注 |
| --- | --- | --- | --- |
| 买 5 张高铁票 | 我 | 本周内 | - |
| 查轮椅租借 | 小明 | 周五前 | - |

## 下次再议
奶奶的常用药和舒适的鞋由谁准备。`;
  }
  return MOCK_SUMMARY;
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url || "/", `http://${req.headers.host || "localhost"}`);
  if (req.method === "OPTIONS") {
    cors(res);
    res.writeHead(204);
    res.end();
    return;
  }

  // 模型列表（OpenAI 兼容 GET /models）
  if (url.pathname.endsWith("/compatible-mode/v1/models") && req.method === "GET") {
    if (!req.headers.authorization) {
      sendJson(res, 401, { error: { message: "No API-key provided.", type: "invalid_request_error" } });
      return;
    }
    const ids = [
      "qwen3.7-max",
      "qwen3.7-plus",
      "qwen3.6-flash",
      "glm-5.2",
      "deepseek-v4-pro",
      "wan2.7-image",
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
    sendJson(res, 200, {
      object: "list",
      data: ids.map((id) => ({ id, object: "model", created: 0, owned_by: "system" })),
    });
    return;
  }

  // ASR（DashScope 多模态协议）
  if (url.pathname.endsWith("/services/aigc/multimodal-generation/generation")) {
    const raw = await readBody(req);
    let body = {};
    try {
      body = JSON.parse(raw);
    } catch {
      // ignore
    }
    if (!req.headers.authorization) {
      sendJson(res, 401, { code: "InvalidApiKey", message: "No API-key provided." });
      return;
    }
    if (!body.model || !raw.includes("input_audio")) {
      sendJson(res, 400, { code: "InvalidParameter", message: "缺少 model 或 input_audio" });
      return;
    }
    console.log(`[mock-ai] ASR model=${body.model} payload=${(raw.length / 1024 / 1024).toFixed(2)}MB`);
    sendJson(res, 200, {
      request_id: "mock-request",
      output: { text: MOCK_TRANSCRIPT },
      usage: { duration: 20, input_tokens: 100, output_tokens: 80, total_tokens: 180 },
    });
    return;
  }

  // 对话 / 纪要（OpenAI 兼容）
  if (url.pathname.endsWith("/chat/completions")) {
    const raw = await readBody(req);
    let body = {};
    try {
      body = JSON.parse(raw);
    } catch {
      // ignore
    }
    if (!req.headers.authorization) {
      sendJson(res, 401, { error: { message: "No API-key provided.", type: "invalid_request_error" } });
      return;
    }
    const messages = Array.isArray(body.messages) ? body.messages : [];
    const system = String(messages.find((m) => m.role === "system")?.content || "");
    const user = messages
      .filter((m) => m.role === "user")
      .map((m) => String(m.content || ""))
      .join("\n");

    if (body.messages?.[0]?.content?.[0]?.type === "input_audio") {
      // qwen3-asr-flash 的 OpenAI 兼容转写
      sendJson(res, 200, {
        choices: [{ message: { role: "assistant", content: MOCK_TRANSCRIPT }, finish_reason: "stop" }],
      });
      return;
    }

    const isTitle = system.includes("起一个简洁、具体的中文标题");
    const text = isTitle ? MOCK_TITLE : summaryForTemplate(system, user) || MOCK_SUMMARY;
    console.log(`[mock-ai] chat model=${body.model} stream=${body.stream} title=${isTitle}`);

    if (!body.stream) {
      sendJson(res, 200, {
        choices: [{ message: { role: "assistant", content: text }, finish_reason: "stop" }],
      });
      return;
    }

    cors(res);
    res.writeHead(200, { "Content-Type": "text/event-stream; charset=utf-8", "Cache-Control": "no-cache" });
    const pieces = text.match(/[\s\S]{1,24}/g) || [];
    let i = 0;
    const timer = setInterval(() => {
      if (i >= pieces.length) {
        clearInterval(timer);
        res.write("data: [DONE]\n\n");
        res.end();
        return;
      }
      const chunk = {
        choices: [{ index: 0, delta: { content: pieces[i++] }, finish_reason: null }],
      };
      res.write(`data: ${JSON.stringify(chunk)}\n\n`);
    }, 15);
    req.on("close", () => clearInterval(timer));
    return;
  }

  sendJson(res, 404, { error: { message: `mock-ai: 未知路径 ${url.pathname}` } });
});

server.listen(PORT, "127.0.0.1", () => {
  console.log(`[mock-ai] listening on http://127.0.0.1:${PORT}`);
});
