import html2canvas from "html2canvas";
import { jsPDF } from "jspdf";
import { formatClock } from "./audio/wav";
import { formatDateTime } from "./format";
import { renderMarkdown } from "./markdown";
import type { Note, SummaryDoc } from "./types";

function esc(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

const PDF_STYLES = `
.pdf-root { width: 794px; box-sizing: border-box; padding: 56px 60px 48px; background: #ffffff; color: #2a211b; font-family: -apple-system, BlinkMacSystemFont, "PingFang SC", "Microsoft YaHei", "Noto Sans SC", sans-serif; font-size: 15px; line-height: 1.8; }
.pdf-root * { box-sizing: border-box; }
.pdf-title { margin: 0 0 8px; padding: 0; border: none; font-family: "Songti SC", "Noto Serif SC", "SimSun", Georgia, serif; font-size: 28px; font-weight: 800; line-height: 1.35; color: #2a211b; }
.pdf-meta { font-size: 12.5px; color: #776a5f; margin-bottom: 22px; padding-bottom: 16px; border-bottom: 1px solid #eadfd2; }
.pdf-section { margin-bottom: 24px; }
.pdf-badge { display: inline-block; font-size: 12px; font-weight: 700; color: #9e4426; background: #f6e6dc; border-radius: 999px; padding: 2px 12px; margin-bottom: 10px; letter-spacing: 0.04em; }
.pdf-badge-muted { color: #5e5147; background: #f3ece1; }
.pdf-md h2 { font-family: "Songti SC", "Noto Serif SC", "SimSun", Georgia, serif; font-size: 17px; font-weight: 700; margin: 18px 0 8px; padding-left: 10px; border-left: 3px solid #9e4426; line-height: 1.45; color: #2a211b; }
.pdf-md h3 { font-size: 15.5px; font-weight: 700; margin: 14px 0 6px; }
.pdf-md p { margin: 0 0 9px; }
.pdf-md ul, .pdf-md ol { margin: 0 0 9px; padding-left: 1.35em; }
.pdf-md li { margin: 3px 0; }
.pdf-md li::marker { color: #9e4426; }
.pdf-md table { display: table; width: 100%; max-width: 100%; border-collapse: collapse; margin: 8px 0 12px; font-size: 12.5px; line-height: 1.6; }
.pdf-md th, .pdf-md td { border: 1px solid #d9cfc2; padding: 6px 8px; text-align: left; vertical-align: top; overflow-wrap: anywhere; }
.pdf-md th { background: #f5efe6; font-weight: 600; white-space: normal; }
.pdf-md blockquote { margin: 8px 0 12px; padding: 6px 12px; border-left: 3px solid #d9cfc2; background: #f8f2e8; color: #5e5147; }
.pdf-md strong { font-weight: 700; }
.pdf-md code { background: #f3ece1; padding: 1px 5px; border-radius: 4px; font-size: 0.92em; }
.pdf-md hr { border: none; border-top: 1px dashed #d9cfc2; margin: 14px 0; }
.pdf-seg { position: relative; padding-left: 48px; margin-bottom: 8px; }
.pdf-time { position: absolute; left: 0; top: 3px; font-size: 11.5px; color: #776a5f; }
.pdf-seg p { margin: 0; font-size: 14px; line-height: 1.75; }
.pdf-speaker { display: inline-block; font-size: 11px; padding: 1px 6px; border-radius: 6px; background: #f6e6dc; color: #85351b; margin-right: 6px; }
.pdf-plain { white-space: pre-wrap; font-size: 14px; line-height: 1.8; margin: 0; }
.pdf-foot { margin-top: 26px; padding-top: 10px; border-top: 1px dashed #eadfd2; text-align: center; font-size: 11px; color: #776a5f; }
`;

/** 生成用于渲染 PDF 的独立 HTML（纯函数，便于测试） */
export function buildNotePrintHtml(note: Note): string {
  const docs = note.summaryOrder
    .map((id) => note.summaries[id])
    .filter((doc): doc is SummaryDoc => Boolean(doc && doc.complete && doc.content.trim()));
  const meta = [
    formatDateTime(note.createdAt),
    note.durationSec > 0 ? `时长 ${formatClock(note.durationSec * 1000)}` : null,
    note.source === "record" ? "录音" : "上传音频",
  ]
    .filter(Boolean)
    .join(" ｜ ");

  const sections = docs
    .map(
      (doc) =>
        `<section class="pdf-section"><div class="pdf-badge">${esc(doc.templateName)}</div><div class="pdf-md">${renderMarkdown(
          doc.content,
        )}</div></section>`,
    )
    .join("");

  let transcript = "";
  if (note.transcript) {
    const body =
      note.transcript.segments.length > 0
        ? note.transcript.segments
            .map(
              (seg) =>
                `<div class="pdf-seg"><span class="pdf-time">${formatClock(seg.startMs)}</span><p>${
                  typeof seg.speaker === "number" ? `<span class="pdf-speaker">说话人${seg.speaker + 1}</span>` : ""
                }${esc(seg.text)}</p></div>`,
            )
            .join("")
        : `<p class="pdf-plain">${esc(note.transcript.text).replace(/\n/g, "<br/>")}</p>`;
    transcript = `<section class="pdf-section pdf-transcript"><div class="pdf-badge pdf-badge-muted">逐字稿</div>${body}</section>`;
  }

  return `<div class="pdf-root"><style>${PDF_STYLES}</style><h1 class="pdf-title">${esc(note.title)}</h1><div class="pdf-meta">${esc(
    meta,
  )}</div>${sections}${transcript}<div class="pdf-foot">由「家记」导出 · AI 整理仅供参考</div></div>`;
}

const PAGE_WIDTH_MM = 210;
const PAGE_HEIGHT_MM = 297;
const RENDER_WIDTH_PX = 794;
const MAX_PAGES = 100;

/**
 * 把一条纪要渲染成 A4 PDF（文字以高清位图形式绘制，保证中文不依赖字体嵌入；
 * 适合在手机主屏幕 PWA 里直接下载文件，不依赖系统打印）。
 */
export async function buildNotePdf(note: Note): Promise<Blob> {
  if (typeof document === "undefined") throw new Error("当前环境不支持生成 PDF。");

  const host = document.createElement("div");
  host.setAttribute("aria-hidden", "true");
  host.style.cssText = `position:fixed;left:-10000px;top:0;width:${RENDER_WIDTH_PX}px;pointer-events:none;z-index:-1;background:#ffffff;`;
  host.innerHTML = buildNotePrintHtml(note);
  document.body.appendChild(host);

  try {
    const element = host.querySelector(".pdf-root") as HTMLElement | null;
    if (!element) throw new Error("无法准备 PDF 内容。");

    // 等一帧让浏览器完成布局与字体渲染
    await new Promise<void>((resolve) => window.setTimeout(resolve, 60));

    const height = Math.max(element.scrollHeight, 240);
    const canvas = await html2canvas(element, {
      scale: 2,
      backgroundColor: "#ffffff",
      useCORS: true,
      logging: false,
      width: RENDER_WIDTH_PX,
      height,
      windowWidth: RENDER_WIDTH_PX,
      windowHeight: height + 60,
      scrollX: 0,
      scrollY: 0,
    });

    const pdf = new jsPDF({ unit: "mm", format: "a4", orientation: "portrait", compress: true });
    pdf.setProperties({ title: note.title, creator: "家记", subject: "会议纪要" });

    const pageHeightPx = Math.floor((canvas.width * PAGE_HEIGHT_MM) / PAGE_WIDTH_MM);
    let offset = 0;
    let pageIndex = 0;

    while (offset < canvas.height) {
      const sliceHeight = Math.min(pageHeightPx, canvas.height - offset);
      const pageCanvas = document.createElement("canvas");
      pageCanvas.width = canvas.width;
      pageCanvas.height = sliceHeight;
      const ctx = pageCanvas.getContext("2d");
      if (!ctx) throw new Error("浏览器无法创建画布来生成 PDF。");
      ctx.fillStyle = "#ffffff";
      ctx.fillRect(0, 0, pageCanvas.width, pageCanvas.height);
      ctx.drawImage(canvas, 0, offset, canvas.width, sliceHeight, 0, 0, canvas.width, sliceHeight);

      const imgData = pageCanvas.toDataURL("image/jpeg", 0.92);
      const imgHeightMm = (sliceHeight * PAGE_WIDTH_MM) / canvas.width;
      if (pageIndex > 0) pdf.addPage();
      pdf.addImage(imgData, "JPEG", 0, 0, PAGE_WIDTH_MM, imgHeightMm, undefined, "FAST");

      offset += sliceHeight;
      pageIndex += 1;
      if (pageIndex >= MAX_PAGES) break;
    }

    return pdf.output("blob");
  } finally {
    host.remove();
  }
}
