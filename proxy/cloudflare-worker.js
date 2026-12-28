/**
 * 家记 · Token Plan 代理（Cloudflare Worker）
 *
 * 阿里云 Token Plan 的接口不返回 CORS 头，浏览器无法直接请求。
 * 把本文件部署为 Cloudflare Worker（免费套餐足够），然后在「家记 → 设置 → 接口代理地址」
 * 里填入 Worker 地址（例如 https://jiaji-proxy.你的名字.workers.dev），即可正常使用。
 *
 * 部署步骤见项目 README 的「Token Plan 代理」一节。
 * 本代理不保存任何数据，只是原样转发请求并补上 CORS 响应头。
 */

const UPSTREAM = "https://token-plan.cn-beijing.maas.aliyuncs.com";
const ALLOWED_REQUEST_HEADERS = "authorization, content-type, accept, x-dashscope-sse";

function corsHeaders(request) {
  const origin = request.headers.get("Origin") || "*";
  return {
    "Access-Control-Allow-Origin": origin,
    "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
    "Access-Control-Allow-Headers": ALLOWED_REQUEST_HEADERS,
    "Access-Control-Max-Age": "86400",
    Vary: "Origin",
  };
}

export default {
  async fetch(request) {
    const cors = corsHeaders(request);
    if (request.method === "OPTIONS") {
      return new Response(null, { status: 204, headers: cors });
    }
    if (request.method !== "POST" && request.method !== "GET") {
      return new Response("Method Not Allowed", { status: 405, headers: cors });
    }

    const url = new URL(request.url);
    const target = new URL(url.pathname + url.search, UPSTREAM);

    const headers = new Headers();
    headers.set("Authorization", request.headers.get("Authorization") || "");
    headers.set("Content-Type", request.headers.get("Content-Type") || "application/json");
    if (request.headers.has("Accept")) headers.set("Accept", request.headers.get("Accept"));
    if (request.headers.has("X-DashScope-SSE")) {
      headers.set("X-DashScope-SSE", request.headers.get("X-DashScope-SSE"));
    }

    const init = { method: request.method, headers };
    if (request.method === "POST") init.body = await request.arrayBuffer();

    let upstream = null;
    let lastError = null;
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        upstream = await fetch(target.toString(), init);
        break;
      } catch (err) {
        lastError = err;
        if (attempt < 2) await new Promise((resolve) => setTimeout(resolve, 300 * (attempt + 1)));
      }
    }
    if (!upstream) {
      return new Response(
        JSON.stringify({ error: { message: `代理暂时无法连接阿里云（网络波动），请稍后重试。${lastError?.message ? `（${lastError.message}）` : ""}` } }),
        {
          status: 502,
          headers: { "Content-Type": "application/json", ...cors },
        },
      );
    }

    const responseHeaders = new Headers();
    const contentType = upstream.headers.get("Content-Type");
    if (contentType) responseHeaders.set("Content-Type", contentType);
    if (contentType && contentType.includes("text/event-stream")) {
      responseHeaders.set("Cache-Control", "no-cache");
    }
    for (const [k, v] of Object.entries(cors)) responseHeaders.set(k, v);

    return new Response(upstream.body, { status: upstream.status, headers: responseHeaders });
  },
};
