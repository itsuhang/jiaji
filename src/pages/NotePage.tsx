import { useEffect, useRef, useState, type CSSProperties } from "react";
import { useLocation, useRoute } from "wouter";
import { AudioPlayer } from "../components/AudioPlayer";
import { Icon } from "../components/Icon";
import { Markdown } from "../components/Markdown";
import { Sheet } from "../components/Sheet";
import { toast } from "../components/Toast";
import { formatClock, formatDuration } from "../lib/audio/wav";
import { dbGetAudio } from "../lib/db";
import { copyToClipboard, downloadBlob, downloadText, noteToMarkdown, safeFileName } from "../lib/export";
import { formatDateTime, isProcessing } from "../lib/format";
import { useNote, useSettings } from "../lib/hooks";
import { generateTemplates, regenerateTemplate, retryNote, runPipeline } from "../lib/pipeline";
import { deleteNote, patchNote } from "../lib/store";
import { findTemplate, listTemplates, templateTone } from "../lib/templates";
import type { Note, SummaryDoc } from "../lib/types";

type SheetKind = null | "actions" | "templates" | "delete" | "retranscribe" | "regenerate";

function audioExt(mime?: string): string {
  if (!mime) return "webm";
  if (mime.includes("mp4")) return "m4a";
  if (mime.includes("webm")) return "webm";
  if (mime.includes("ogg")) return "ogg";
  if (mime.includes("wav")) return "wav";
  if (mime.includes("mpeg")) return "mp3";
  return "audio";
}

function formatUpdated(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getMonth() + 1}月${d.getDate()}日 ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

async function downloadNoteAudio(note: Note) {
  const rec = await dbGetAudio(note.id);
  if (!rec || rec.parts.length === 0) {
    toast("这条记录没有可导出的音频", "error");
    return;
  }
  const ext = audioExt(note.audioMime || rec.parts[0].type);
  const base = safeFileName(note.title);
  rec.parts.forEach((part, i) => {
    const name = rec.parts.length > 1 ? `${base}-${i + 1}.${ext}` : `${base}.${ext}`;
    downloadBlob(name, part);
  });
  toast(rec.parts.length > 1 ? `已导出 ${rec.parts.length} 段录音` : "已导出录音");
}

export function NotePage() {
  const [, params] = useRoute<{ id: string }>("/note/:id");
  const id = params?.id ?? "";
  const note = useNote(id);
  const settings = useSettings();
  const [, navigate] = useLocation();

  const [tab, setTab] = useState<"summary" | "transcript">("summary");
  const [activeTemplateId, setActiveTemplateId] = useState<string | null>(null);
  const [sheet, setSheet] = useState<SheetKind>(null);
  const [titleDraft, setTitleDraft] = useState("");
  const [exporting, setExporting] = useState<null | "docx" | "pdf">(null);
  const [regenTemplateId, setRegenTemplateId] = useState<string | null>(null);
  const [regenSuggestion, setRegenSuggestion] = useState("");
  const titleFocusedRef = useRef(false);

  const noteTitle = note?.title ?? "";
  useEffect(() => {
    if (!titleFocusedRef.current) setTitleDraft(noteTitle);
  }, [noteTitle]);

  useEffect(() => {
    setActiveTemplateId(null);
    setTab("summary");
    setSheet(null);
  }, [id]);

  if (!note) {
    return (
      <div className="page note-page">
        <header className="note-topbar">
          <button type="button" className="icon-btn" onClick={() => navigate("/")} aria-label="返回纪要列表">
            <Icon name="chevron-left" size={24} />
          </button>
          <span className="topbar-label">纪要</span>
          <span className="icon-btn-spacer" />
        </header>
        <div className="empty-soft">
          <Icon name="file-text" size={24} />
          <h3>这条纪要不存在</h3>
          <p>它可能已经被删除，或者不属于这台设备。</p>
          <button type="button" className="btn btn-ghost btn-small" onClick={() => navigate("/")}>
            回到纪要列表
          </button>
        </div>
      </div>
    );
  }

  const templates = listTemplates(settings.customTemplates);
  const allDocs = note.summaryOrder
    .map((tid) => note.summaries[tid])
    .filter((doc): doc is SummaryDoc => Boolean(doc));
  const currentTemplateId =
    activeTemplateId && allDocs.some((d) => d.templateId === activeTemplateId)
      ? activeTemplateId
      : (allDocs.find((d) => d.templateId === "general")?.templateId ?? allDocs[0]?.templateId ?? null);
  const currentDoc = allDocs.find((d) => d.templateId === currentTemplateId) ?? null;
  const currentTemplate = currentTemplateId ? findTemplate(currentTemplateId, settings.customTemplates) : undefined;
  const cardTone = currentTemplate ? templateTone(currentTemplate.tone) : "var(--tone-sienna)";

  const processing = isProcessing(note);
  const transcribing = note.status === "transcribing" || (processing && !note.transcript);
  const progress = note.progress;

  const commitTitle = () => {
    titleFocusedRef.current = false;
    const trimmed = titleDraft.trim();
    if (!trimmed) {
      setTitleDraft(note.title);
      return;
    }
    if (trimmed !== note.title) {
      void patchNote(note.id, (n) => ({ ...n, title: trimmed, titleAuto: false, updatedAt: new Date().toISOString() }));
    }
  };

  const handleCopySummary = async (doc: SummaryDoc) => {
    const ok = await copyToClipboard(doc.content);
    toast(ok ? "已复制纪要" : "复制失败，请手动选择文字复制", ok ? "success" : "error");
  };

  const handleCopyTranscript = async () => {
    if (!note.transcript) return;
    const text = note.transcript.segments.length
      ? note.transcript.segments
          .map((s) => `[${formatClock(s.startMs)}] ${typeof s.speaker === "number" ? `说话人${s.speaker + 1}：` : ""}${s.text}`)
          .join("\n")
      : note.transcript.text;
    const ok = await copyToClipboard(text);
    toast(ok ? "已复制逐字稿" : "复制失败，请手动选择文字复制", ok ? "success" : "error");
  };

  const handleExportMarkdown = () => {
    if (exporting) return;
    downloadText(`${safeFileName(note.title)}.md`, noteToMarkdown(note), "text/markdown;charset=utf-8");
    setSheet(null);
    toast("已导出 Markdown 文件", "success");
  };

  const handleExportWord = async () => {
    if (exporting) return;
    setExporting("docx");
    try {
      const { buildNoteDocx } = await import("../lib/export-docx");
      const blob = await buildNoteDocx(note);
      downloadBlob(`${safeFileName(note.title)}.docx`, blob);
      setSheet(null);
      toast("已导出 Word 文档（.docx）", "success");
    } catch (err) {
      toast(err instanceof Error ? err.message : "导出 Word 失败，请重试", "error");
    } finally {
      setExporting(null);
    }
  };

  const handleExportPdf = async () => {
    if (exporting) return;
    setExporting("pdf");
    try {
      const { buildNotePdf } = await import("../lib/export-pdf");
      const blob = await buildNotePdf(note);
      downloadBlob(`${safeFileName(note.title)}.pdf`, blob);
      setSheet(null);
      toast("已导出 PDF 文档", "success");
    } catch (err) {
      toast(err instanceof Error ? err.message : "生成 PDF 失败，请重试或改用 Word 导出", "error");
    } finally {
      setExporting(null);
    }
  };

  const handleCopyAll = async () => {
    const ok = await copyToClipboard(noteToMarkdown(note));
    setSheet(null);
    toast(ok ? "已复制全文" : "复制失败", ok ? "success" : "error");
  };

  const openRegenerateSheet = (templateId: string) => {
    setRegenTemplateId(templateId);
    setRegenSuggestion("");
    setSheet("regenerate");
  };

  const handleRegenerateConfirm = () => {
    if (!regenTemplateId) return;
    const templateId = regenTemplateId;
    const suggestion = regenSuggestion.trim();
    setSheet(null);
    setTab("summary");
    setActiveTemplateId(templateId);
    void regenerateTemplate(note.id, templateId, suggestion || undefined);
  };

  const regenTemplateName = regenTemplateId
    ? (note.summaries[regenTemplateId]?.templateName ??
      findTemplate(regenTemplateId, settings.customTemplates)?.name ??
      "纪要")
    : "纪要";

  const handlePickTemplate = (templateId: string) => {
    setSheet(null);
    setTab("summary");
    setActiveTemplateId(templateId);
    if (note.summaries[templateId]?.complete) return;
    if (processing) {
      toast("当前任务还在进行中，请稍候再生成其他形式", "info");
      return;
    }
    void generateTemplates(note.id, [templateId]);
  };

  const handleRetranscribe = () => {
    setSheet(null);
    void patchNote(note.id, (n) => ({
      ...n,
      transcript: undefined,
      summaries: {},
      summaryOrder: [],
      progress: undefined,
      status: "saved",
      error: undefined,
      titleGenerated: true,
      updatedAt: new Date().toISOString(),
    }));
    setActiveTemplateId(null);
    setTab("summary");
    void runPipeline(note.id);
    toast("已开始重新转写");
  };

  const handleDelete = async () => {
    setSheet(null);
    await deleteNote(note.id);
    navigate("/");
    toast("已删除");
  };

  const progressPct =
    progress?.phase === "transcribe" && progress.total
      ? Math.round(((progress.current ?? 0) / progress.total) * 100)
      : progress?.phase === "summary" && progress.total
        ? Math.round(((progress.current ?? 0) / progress.total) * 100)
        : 0;

  return (
    <div className="page note-page">
      <header className="note-topbar">
        <button type="button" className="icon-btn" onClick={() => navigate("/")} aria-label="返回纪要列表">
          <Icon name="chevron-left" size={24} />
        </button>
        <span className="topbar-label">纪要</span>
        <button type="button" className="icon-btn" onClick={() => setSheet("actions")} aria-label="更多操作">
          <Icon name="more" size={22} />
        </button>
      </header>

      <section className="note-head">
        <input
          className="title-input"
          value={titleDraft}
          onChange={(e) => setTitleDraft(e.target.value)}
          onFocus={() => {
            titleFocusedRef.current = true;
          }}
          onBlur={commitTitle}
          onKeyDown={(e) => {
            if (e.key === "Enter") e.currentTarget.blur();
          }}
          aria-label="纪要标题"
          maxLength={60}
          placeholder="给这次记录起个标题"
        />
        <div className="note-head-meta">
          <span>{formatDateTime(note.createdAt)}</span>
          {note.durationSec > 0 && (
            <>
              <span className="dot-sep">·</span>
              <span className="tabular">{formatDuration(note.durationSec)}</span>
            </>
          )}
          <span className="dot-sep">·</span>
          <span>{note.source === "record" ? "录音" : "上传音频"}</span>
        </div>
        <AudioPlayer noteId={note.id} fallbackDurationSec={note.durationSec} />
      </section>

      {note.status === "error" && note.error && (
        <div className="notice notice-error" role="alert">
          <Icon name="alert" size={18} />
          <p className="notice-text">{note.error}</p>
          <div className="notice-actions">
            <button type="button" className="btn btn-small btn-ghost" onClick={() => navigate("/settings")}>
              去设置
            </button>
            <button
              type="button"
              className="btn btn-small btn-primary"
              onClick={() => void retryNote(note.id)}
              disabled={processing}
            >
              重试
            </button>
          </div>
        </div>
      )}

      <div className="seg-tabs" role="tablist" aria-label="内容视图">
        <button
          type="button"
          role="tab"
          aria-selected={tab === "summary"}
          className={tab === "summary" ? "is-active" : ""}
          onClick={() => setTab("summary")}
        >
          纪要
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={tab === "transcript"}
          className={tab === "transcript" ? "is-active" : ""}
          onClick={() => setTab("transcript")}
        >
          逐字稿
        </button>
      </div>

      {tab === "summary" ? (
        <div className="summary-view">
          {transcribing ? (
            <div className="progress-card" aria-live="polite">
              <div className="progress-head">
                <Icon name="loader" size={18} />
                <span>{progress?.detail ?? "正在处理音频…"}</span>
              </div>
              <div className={`progress-bar${progressPct > 0 ? "" : " progress-indeterminate"}`}>
                <span style={{ width: `${progressPct}%` }} />
              </div>
              <p className="progress-note">转写完成后会自动整理纪要。可以先返回列表，稍后再来看。</p>
            </div>
          ) : (
            <>
              {allDocs.length > 0 && (
                <div className="doc-tabs" role="tablist" aria-label="纪要形式">
                  {allDocs.map((doc) => {
                    const tpl = findTemplate(doc.templateId, settings.customTemplates);
                    const active = doc.templateId === currentTemplateId;
                    return (
                      <button
                        key={doc.templateId}
                        type="button"
                        role="tab"
                        aria-selected={active}
                        className={`doc-tab${active ? " is-active" : ""}`}
                        style={{ "--tab-tone": templateTone(tpl?.tone ?? "sienna") } as CSSProperties}
                        onClick={() => setActiveTemplateId(doc.templateId)}
                      >
                        <span className="doc-tab-dot" aria-hidden="true" />
                        {doc.templateName}
                        {!doc.complete && <Icon name="loader" size={12} />}
                      </button>
                    );
                  })}
                  <button type="button" className="doc-tab doc-tab-add" onClick={() => setSheet("templates")}>
                    <Icon name="plus" size={14} />
                    更多形式
                  </button>
                </div>
              )}

              {currentDoc ? (
                <article className="paper-card" style={{ "--card-tone": cardTone } as CSSProperties}>
                  <div className="paper-head">
                    <div>
                      <h2 className="paper-title">{currentDoc.templateName}</h2>
                      <p className="paper-sub">
                        {currentDoc.complete
                          ? `${currentDoc.model} · ${formatUpdated(currentDoc.updatedAt)}`
                          : (progress?.detail ?? "正在生成…")}
                      </p>
                    </div>
                    {currentDoc.complete && (
                      <button type="button" className="text-btn" onClick={() => void handleCopySummary(currentDoc)}>
                        <Icon name="copy" size={15} />
                        复制
                      </button>
                    )}
                  </div>

                  {currentDoc.content.trim() ? (
                    <Markdown content={currentDoc.content} />
                  ) : (
                    <div className="stream-placeholder" aria-live="polite">
                      <span className="typing-dots" aria-hidden="true">
                        <i />
                        <i />
                        <i />
                      </span>
                      <span>{progress?.detail ?? "正在思考…"}</span>
                    </div>
                  )}

                  {!currentDoc.complete && currentDoc.content.trim() && (
                    <div className="stream-status" aria-live="polite">
                      <Icon name="loader" size={14} />
                      <span>{progress?.detail ?? "正在生成…"}</span>
                    </div>
                  )}

                  {currentDoc.complete && (
                    <div className="paper-foot">
                      <span className="paper-foot-note">AI 整理，仅供参考</span>
                      <button
                        type="button"
                        className="text-btn"
                        onClick={() => openRegenerateSheet(currentDoc.templateId)}
                        disabled={processing}
                      >
                        <Icon name="refresh" size={15} />
                        重新生成
                      </button>
                    </div>
                  )}
                </article>
              ) : (
                <div className="empty-soft">
                  <Icon name="sparkle" size={24} />
                  <h3>还没有纪要</h3>
                  <p>
                    {note.transcript
                      ? "选一种形式，让 AI 把逐字稿整理成纪要。"
                      : note.status === "error"
                        ? "处理没有成功，点击上方的“重试”。"
                        : "等待处理…"}
                  </p>
                  {note.transcript && (
                    <button type="button" className="btn btn-primary btn-small" onClick={() => setSheet("templates")}>
                      <Icon name="plus" size={16} />
                      选择纪要形式
                    </button>
                  )}
                </div>
              )}
            </>
          )}
        </div>
      ) : (
        <section className="paper-card transcript-card">
          <div className="paper-head">
            <div>
              <h2 className="paper-title">逐字稿</h2>
              <p className="paper-sub">
                {note.transcript
                  ? `${note.transcript.segments.length} 段 · 语音识别生成，可能有错字`
                  : "转写完成后显示在这里"}
              </p>
            </div>
            {note.transcript && (
              <button type="button" className="text-btn" onClick={() => void handleCopyTranscript()}>
                <Icon name="copy" size={15} />
                复制
              </button>
            )}
          </div>
          {note.transcript ? (
            note.transcript.segments.length > 0 ? (
              <div className="transcript-list">
                {note.transcript.segments.map((seg, i) => (
                  <div key={i} className="transcript-item">
                    <span className="transcript-time tabular">{formatClock(seg.startMs)}</span>
                    <p className="transcript-text">
                      {typeof seg.speaker === "number" && <span className="speaker-tag">说话人{seg.speaker + 1}</span>}
                      {seg.text}
                    </p>
                  </div>
                ))}
              </div>
            ) : (
              <p className="transcript-plain">{note.transcript.text}</p>
            )
          ) : (
            <div className="stream-placeholder" aria-live="polite">
              <span className="typing-dots" aria-hidden="true">
                <i />
                <i />
                <i />
              </span>
              <span>{progress?.detail ?? "还没有逐字稿"}</span>
            </div>
          )}
        </section>
      )}

      {/* ---------- 操作面板 ---------- */}
      <Sheet open={sheet === "actions"} title="更多操作" onClose={() => setSheet(null)}>
        <div className="action-list">
          <button type="button" className="action-item" onClick={handleExportMarkdown} disabled={exporting !== null}>
            <span className="action-icon">
              <Icon name="download" size={19} />
            </span>
            <span className="action-text">
              <strong>导出 Markdown</strong>
              <small>包含全部纪要和逐字稿（.md）</small>
            </span>
          </button>
          <button type="button" className="action-item" onClick={() => void handleExportWord()} disabled={exporting !== null}>
            <span className="action-icon">
              <Icon name={exporting === "docx" ? "loader" : "file-text"} size={19} />
            </span>
            <span className="action-text">
              <strong>{exporting === "docx" ? "正在生成 Word…" : "导出 Word 文档"}</strong>
              <small>可用 Microsoft Word / WPS 打开编辑（.docx）</small>
            </span>
          </button>
          <button type="button" className="action-item" onClick={() => void handleExportPdf()} disabled={exporting !== null}>
            <span className="action-icon">
              <Icon name={exporting === "pdf" ? "loader" : "file-text"} size={19} />
            </span>
            <span className="action-text">
              <strong>{exporting === "pdf" ? "正在生成 PDF…" : "导出 PDF 文档"}</strong>
              <small>A4 版式，适合打印或转发（.pdf）</small>
            </span>
          </button>
          <button type="button" className="action-item" onClick={() => void handleCopyAll()} disabled={exporting !== null}>
            <span className="action-icon">
              <Icon name="copy" size={19} />
            </span>
            <span className="action-text">
              <strong>复制全文</strong>
              <small>纪要与逐字稿一起复制</small>
            </span>
          </button>
          <button
            type="button"
            className="action-item"
            onClick={() => {
              setSheet(null);
              void downloadNoteAudio(note);
            }}
          >
            <span className="action-icon">
              <Icon name="audio" size={19} />
            </span>
            <span className="action-text">
              <strong>导出录音</strong>
              <small>保存原始音频文件到本机</small>
            </span>
          </button>
          <button
            type="button"
            className="action-item"
            onClick={() => setSheet("templates")}
            disabled={processing}
          >
            <span className="action-icon">
              <Icon name="sparkle" size={19} />
            </span>
            <span className="action-text">
              <strong>生成其他形式的纪要</strong>
              <small>行动项、家庭会议、成长记录等</small>
            </span>
          </button>
          <button
            type="button"
            className="action-item"
            onClick={() => setSheet("retranscribe")}
            disabled={processing}
          >
            <span className="action-icon">
              <Icon name="retry" size={19} />
            </span>
            <span className="action-text">
              <strong>重新转写</strong>
              <small>清空逐字稿并重新生成纪要</small>
            </span>
          </button>
          <button type="button" className="action-item action-danger" onClick={() => setSheet("delete")}>
            <span className="action-icon">
              <Icon name="trash" size={19} />
            </span>
            <span className="action-text">
              <strong>删除记录</strong>
              <small>录音、逐字稿和纪要都会从本机移除</small>
            </span>
          </button>
        </div>
      </Sheet>

      {/* ---------- 选择纪要形式 ---------- */}
      <Sheet open={sheet === "templates"} title="选择纪要形式" onClose={() => setSheet(null)}>
        <div className="template-list">
          {templates.map((t) => {
            const doc = note.summaries[t.id];
            const done = Boolean(doc?.complete);
            const pending = Boolean(doc && !doc.complete);
            return (
              <button
                key={t.id}
                type="button"
                className="template-item"
                onClick={() => handlePickTemplate(t.id)}
                disabled={pending || (processing && !done)}
              >
                <span className="template-dot" style={{ background: templateTone(t.tone) }} aria-hidden="true" />
                <span className="template-text">
                  <strong>{t.name}</strong>
                  <small>{t.tagline}</small>
                </span>
                <span className="template-state">
                  {done ? "查看" : pending ? "生成中" : processing ? "请稍候" : "生成"}
                  {!done && <Icon name={pending ? "loader" : "chevron-right"} size={15} />}
                </span>
              </button>
            );
          })}
        </div>
        <p className="sheet-footnote">可以在「设置」里添加自己的纪要模板。</p>
      </Sheet>

      {/* ---------- 重新生成：可选的调整方向 ---------- */}
      <Sheet
        open={sheet === "regenerate"}
        title={`重新生成「${regenTemplateName}」`}
        onClose={() => setSheet(null)}
      >
        <div className="confirm-box">
          <label className="field">
            <span className="field-label">
              调整方向 <em>选填</em>
            </span>
            <textarea
              className="text-area"
              value={regenSuggestion}
              onChange={(e) => setRegenSuggestion(e.target.value)}
              placeholder="例如：更简洁一些，只保留结论和待办；或者：多保留具体细节和原话，突出和孩子的约定。"
              rows={3}
              maxLength={300}
              disabled={processing}
            />
            <span className="field-help">
              不填就直接按原模板重新生成；填写后会优先按你的方向调整内容（{regenSuggestion.length}/300）。
            </span>
          </label>
          <div className="confirm-actions regen-actions">
            <button type="button" className="btn btn-ghost" onClick={() => setSheet(null)}>
              取消
            </button>
            <button
              type="button"
              className="btn btn-primary"
              onClick={handleRegenerateConfirm}
              disabled={processing}
            >
              <Icon name="refresh" size={16} />
              开始重新生成
            </button>
          </div>
        </div>
      </Sheet>

      {/* ---------- 重新转写确认 ---------- */}
      <Sheet open={sheet === "retranscribe"} title="重新转写？" onClose={() => setSheet(null)}>
        <div className="confirm-box">
          <p>会清空现有的逐字稿，并重新生成之前选择过的纪要（已有纪要会被覆盖）。</p>
          <div className="confirm-actions">
            <button type="button" className="btn btn-ghost" onClick={() => setSheet(null)}>
              取消
            </button>
            <button type="button" className="btn btn-primary" onClick={handleRetranscribe}>
              重新转写
            </button>
          </div>
        </div>
      </Sheet>

      {/* ---------- 删除确认 ---------- */}
      <Sheet open={sheet === "delete"} title="删除这条记录？" onClose={() => setSheet(null)}>
        <div className="confirm-box">
          <p>
            删除后，这条记录的录音、逐字稿和纪要都会从这台设备上移除，<strong>无法恢复</strong>。
          </p>
          <div className="confirm-actions">
            <button type="button" className="btn btn-ghost" onClick={() => setSheet(null)}>
              取消
            </button>
            <button type="button" className="btn btn-danger" onClick={() => void handleDelete()}>
              确认删除
            </button>
          </div>
        </div>
      </Sheet>
    </div>
  );
}
