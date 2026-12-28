/**
 * 家记 · 同域 Token Plan 代理（EdgeOne Makers Node Function）
 *
 * 路由：/tp-proxy/*   例如 /tp-proxy/compatible-mode/v1/chat/completions
 * 作用：把请求原样转发到阿里云百炼 Token Plan 专属域名，并补上 CORS 响应头
 *      （站点与接口同域时不需要 CORS；补上是为了 GitHub Pages 版本也能借用这个代理）。
 * 可靠性：
 *   1. 每次请求最多重试 5 次（指数退避 300/600/1200/2400ms，等响应头最多 15s）；
 *   2. EdgeOne 海外节点直连阿里云失败时，自动改走备用上游（Cloudflare Worker 转发）。
 * 不保存任何数据，不记录请求内容。
 */

const UPSTREAM = "https://token-plan.cn-beijing.maas.aliyuncs.com";
const FALLBACK_ORIGIN = "https://jiaji-proxy.itsuhang-jiaji.workers.dev";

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

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * fetch 上游并只对“网络类错误”重试（拿到任何 HTTP 响应就算成功，不重试 4xx/5xx）。
 * 超时只覆盖“等到响应头”这一段；拿到响应后清掉定时器，流式正文可以继续传输。
 */
async function fetchWithRetries(url, init, attempts, baseDelayMs) {
  let lastError = null;
  for (let attempt = 0; attempt < attempts; attempt++) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 15_000);
    try {
      const res = await fetch(url, { ...init, signal: controller.signal });
      clearTimeout(timer);
      return res;
    } catch (err) {
      clearTimeout(timer);
      lastError = err;
      if (attempt < attempts - 1) {
        await sleep(baseDelayMs * Math.pow(2, attempt));
      }
    }
  }
  throw lastError;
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
  const search = url.search;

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

  let upstream = null;
  let directError = null;
  try {
    upstream = await fetchWithRetries(`${UPSTREAM}${path}${search}`, init, 3, 300);
  } catch (err) {
    directError = err;
    console.error("[tp-proxy] direct upstream failed:", err?.message || err, err?.cause?.code || err?.cause?.message || "");
  }

  if (!upstream) {
    // 备用上游：Cloudflare Worker（海外节点互通更稳定），它再转发到阿里云
    try {
      upstream = await fetchWithRetries(`${FALLBACK_ORIGIN}${path}${search}`, init, 2, 500);
    } catch (err) {
      console.error("[tp-proxy] fallback upstream failed:", err?.message || err);
    }
  }

  if (!upstream) {
    return jsonResponse(
      502,
      {
        error: {
          message: `代理暂时无法连接阿里云（网络波动），请稍后重试。${directError?.message ? `（${directError.message}）` : ""}`,
        },
      },
      cors,
    );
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
