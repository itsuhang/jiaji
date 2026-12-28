/**
 * 家记 · 同域 Token Plan 代理（EdgeOne Makers Node Function）
 *
 * 路由：/tp-proxy/*   例如 /tp-proxy/compatible-mode/v1/chat/completions
 * 作用：把请求原样转发到阿里云百炼 Token Plan 专属域名，并补上 CORS 响应头
 *      （站点与接口同域时不需要 CORS；补上是为了 GitHub Pages 版本也能借用这个代理）。
 * 不保存任何数据，不记录请求内容。
 */

const UPSTREAM = "https://token-plan.cn-beijing.maas.aliyuncs.com";

function corsHeaders(request) {
  return {
    "Access-Control-Allow-Origin": request.headers.get("Origin") || "*",
    "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
    "Access-Control-Allow-Headers": "authorization, content-type, accept, x-dashscope-sse",
    "Access-Control-Max-Age": "86400",
    Vary: "Origin",
  };
}

function jsonResponse(status, payload, cors) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { "Content-Type": "application/json; charset=utf-8", ...cors },
  });
}

export default async function onRequest(context) {
  const request = context.request;
  const cors = corsHeaders(request);

  if (request.method === "OPTIONS") {
    return new Response(null, { status: 204, headers: cors });
  }
  if (request.method !== "POST" && request.method !== "GET") {
    return jsonResponse(405, { error: { message: "Method Not Allowed" } }, cors);
  }

  const url = new URL(request.url);
  let path = url.pathname.replace(/^\/tp-proxy/, "");
  if (!path.startsWith("/")) path = `/${path}`;
  const target = `${UPSTREAM}${path}${url.search}`;

  const headers = new Headers();
  const auth = request.headers.get("Authorization");
  if (auth) headers.set("Authorization", auth);
  headers.set("Content-Type", request.headers.get("Content-Type") || "application/json");
  const accept = request.headers.get("Accept");
  if (accept) headers.set("Accept", accept);
  const sse = request.headers.get("X-DashScope-SSE");
  if (sse) headers.set("X-DashScope-SSE", sse);

  const init = { method: request.method, headers };
  if (request.method === "POST") {
    init.body = await request.arrayBuffer();
  }

  // EdgeOne 函数冷启动后的第一次外连偶尔会 fetch failed，这里对网络错误自动重试一次
  let upstream = null;
  let lastError = null;
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      upstream = await fetch(target, init);
      break;
    } catch (err) {
      lastError = err;
      if (attempt === 0) await new Promise((resolve) => setTimeout(resolve, 400));
    }
  }
  if (!upstream) {
    return jsonResponse(502, { error: { message: `代理转发失败：${lastError?.message || lastError}` } }, cors);
  }

  const responseHeaders = new Headers();
  const contentType = upstream.headers.get("Content-Type") || "application/json";
  responseHeaders.set("Content-Type", contentType);
  if (contentType.includes("text/event-stream")) {
    responseHeaders.set("Cache-Control", "no-cache, no-transform");
    responseHeaders.set("X-Accel-Buffering", "no");
  }
  for (const [key, value] of Object.entries(cors)) responseHeaders.set(key, value);

  return new Response(upstream.body, { status: upstream.status, headers: responseHeaders });
}
