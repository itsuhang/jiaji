import DOMPurify from "dompurify";
import { marked } from "marked";
import { useMemo } from "react";

marked.setOptions({ gfm: true, breaks: true });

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
  return DOMPurify.sanitize(raw, { USE_PROFILES: { html: true } });
}

export function Markdown({ content, className }: { content: string; className?: string }) {
  const html = useMemo(() => renderMarkdown(content), [content]);
  return <div className={`markdown${className ? ` ${className}` : ""}`} dangerouslySetInnerHTML={{ __html: html }} />;
}
