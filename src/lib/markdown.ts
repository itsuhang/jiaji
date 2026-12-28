import DOMPurify from "dompurify";
import { marked } from "marked";

marked.setOptions({ gfm: true, breaks: true });

type Purifier = { sanitize: (dirty: string, options?: Record<string, unknown>) => string };

let cachedPurifier: Purifier | null = null;

/**
 * 某些环境（如测试用的 DOM 模拟）里 DOMPurify 的默认导出是工厂函数而不是实例；
 * 这里统一拿到可用的 sanitize 实例，避免漏掉消毒。
 */
function getPurifier(): Purifier {
  if (cachedPurifier) return cachedPurifier;
  const candidate = DOMPurify as unknown as Partial<Purifier> & ((window?: Window) => Purifier);
  if (typeof candidate === "function") {
    try {
      const instance = candidate(typeof window !== "undefined" ? window : undefined);
      if (instance && typeof instance.sanitize === "function") {
        cachedPurifier = instance;
        return cachedPurifier;
      }
    } catch {
      // 退回使用默认导出本身
    }
  }
  if (typeof candidate.sanitize === "function") {
    cachedPurifier = candidate as Purifier;
  } else {
    throw new Error("无法初始化 HTML 消毒器");
  }
  return cachedPurifier;
}

const SANITIZE_OPTIONS: Record<string, unknown> = {
  USE_PROFILES: { html: true },
  FORBID_TAGS: ["style", "script", "form", "iframe", "img", "video", "audio", "object", "embed", "input", "button"],
};

/**
 * CommonMark 的强调规则在“汉字 + ** + 标点”这种边界下不会识别加粗
 * （例如模型常写的 `决定由**“我”负责买票**。`）。这里先把成对的 **…**
 * 转成 <strong>…</strong>，让中文里的加粗稳定生效；内容仍会经过 DOMPurify 消毒。
 */
export function normalizeBold(md: string): string {
  return md.replace(/\*\*(?=\S)([^\n]*?\S)\*\*/g, "<strong>$1</strong>");
}

export function renderMarkdown(content: string): string {
  const normalized = normalizeBold(content ?? "");
  const raw = marked.parse(normalized, { async: false }) as string;
  return getPurifier().sanitize(raw, SANITIZE_OPTIONS);
}
