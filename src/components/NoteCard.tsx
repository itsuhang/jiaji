import { formatDuration } from "../lib/audio/wav";
import { formatDateParts, isProcessing, noteSnippet } from "../lib/format";
import type { Note } from "../lib/types";
import { Icon } from "./Icon";

export function NoteCard({ note, onOpen }: { note: Note; onOpen: () => void }) {
  const parts = formatDateParts(note.createdAt);
  const processing = isProcessing(note);
  const tags = note.summaryOrder
    .map((id) => note.summaries[id])
    .filter((doc) => doc && doc.complete)
    .slice(0, 3);

  return (
    <button type="button" className="note-card" onClick={onOpen}>
      <div className="note-date" aria-hidden="true">
        <span className="note-date-day">{parts.day}</span>
        <span className="note-date-sub">
          {parts.month} · {parts.weekday}
        </span>
      </div>
      <div className="note-body">
        <div className="note-title-row">
          <h3 className="note-title">{note.title}</h3>
          {processing && (
            <span className="status-pill status-processing">
              <Icon name="loader" size={12} />
              整理中
            </span>
          )}
          {note.status === "error" && (
            <span className="status-pill status-error">
              <Icon name="alert" size={12} />
              待重试
            </span>
          )}
        </div>
        <p className="note-snippet">{noteSnippet(note)}</p>
        <div className="note-meta">
          <span>{parts.time}</span>
          {note.durationSec > 0 && (
            <>
              <span className="dot-sep">·</span>
              <span className="tabular">{formatDuration(note.durationSec)}</span>
            </>
          )}
          <span className="dot-sep">·</span>
          <span>{note.source === "record" ? "录音" : "上传"}</span>
          {tags.length > 0 && (
            <span className="note-tags">
              {tags.map((doc) => (
                <span key={doc.templateId} className="mini-tag">
                  {doc.templateName}
                </span>
              ))}
            </span>
          )}
        </div>
      </div>
    </button>
  );
}
