import { useMemo, useState } from "react";
import { useLocation } from "wouter";
import { Icon } from "../components/Icon";
import { NoteCard } from "../components/NoteCard";
import { formatMonth } from "../lib/format";
import { useNotes } from "../lib/hooks";
import { setRecordIntent } from "../lib/record-intent";
import { isLocalDevOrigin, PUBLIC_APP_URL } from "../lib/runtime-env";
import type { Note } from "../lib/types";

const LOCAL_HINT_KEY = "jiaji.hideLocalOriginHint";

export function HomePage() {
  const notes = useNotes();
  const [, navigate] = useLocation();
  const [query, setQuery] = useState("");
  const [hideLocalHint, setHideLocalHint] = useState(() => {
    try {
      return globalThis.localStorage?.getItem(LOCAL_HINT_KEY) === "1";
    } catch {
      return false;
    }
  });
  const localOrigin = isLocalDevOrigin();

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return notes;
    return notes.filter((n) => {
      const haystack = [
        n.title,
        n.transcript?.text ?? "",
        n.error ?? "",
        ...Object.values(n.summaries).map((s) => s.content),
      ]
        .join("\n")
        .toLowerCase();
      return haystack.includes(q);
    });
  }, [notes, query]);

  const groups = useMemo(() => {
    const map = new Map<string, Note[]>();
    for (const n of filtered) {
      const key = formatMonth(n.createdAt);
      const arr = map.get(key) ?? [];
      arr.push(n);
      map.set(key, arr);
    }
    return Array.from(map.entries());
  }, [filtered]);

  const totalMinutes = useMemo(() => Math.round(notes.reduce((sum, n) => sum + n.durationSec, 0) / 60), [notes]);

  return (
    <div className="page home-page">
      {localOrigin && !hideLocalHint && (
        <div className="notice notice-warn" role="note">
          <Icon name="info" size={18} />
          <p className="notice-text">
            你正在本机或局域网地址上使用家记：记录只保存在这个地址的浏览器里，
            <strong>电脑关机或断开网络后无法访问</strong>。正式使用请打开{" "}
            <a href={PUBLIC_APP_URL}>{PUBLIC_APP_URL.replace("https://", "")}</a>
            ；迁移记录请在「设置」里导出完整备份（ZIP），再到正式地址恢复。
          </p>
          <button
            type="button"
            className="icon-btn"
            aria-label="不再提示本机地址警告"
            onClick={() => {
              setHideLocalHint(true);
              try {
                globalThis.localStorage?.setItem(LOCAL_HINT_KEY, "1");
              } catch {
                // ignore
              }
            }}
          >
            <Icon name="close" size={16} />
          </button>
        </div>
      )}
      <header className="home-hero">
        <div className="brand">
          <img className="brand-mark" src="./icons/icon-192.png" alt="" width={44} height={44} />
          <div className="brand-text">
            <h1 className="brand-name">家记</h1>
            <p className="brand-tagline">把家里的话，认真记下来</p>
          </div>
        </div>
        {notes.length > 0 && (
          <p className="hero-stats">
            共 {notes.length} 篇纪要{totalMinutes > 0 ? ` · ${totalMinutes} 分钟录音` : ""}
          </p>
        )}
      </header>

      {notes.length === 0 ? (
        <section className="empty-state">
          <div className="empty-art" aria-hidden="true">
            <svg viewBox="0 0 220 160" width="220" height="160" fill="none">
              <ellipse cx="110" cy="142" rx="70" ry="9" fill="#E9DDCC" />
              <rect x="56" y="22" width="108" height="112" rx="16" fill="#FFFDF8" stroke="#E3D5C2" strokeWidth="2" />
              <path d="M78 50h44M78 66h64M78 82h30" stroke="#D8C7B2" strokeWidth="5" strokeLinecap="round" />
              <g transform="translate(118 88)">
                <rect x="0" y="0" width="54" height="38" rx="12" fill="#A4472A" />
                <path d="M12 38l4 10 10-10z" fill="#A4472A" />
                <path d="M15 19v4M22 14v14M29 10v22M36 15v12M43 19v4" stroke="#FBF3E6" strokeWidth="3.2" strokeLinecap="round" />
              </g>
              <circle cx="46" cy="40" r="4" fill="#D9A45B" />
              <circle cx="176" cy="30" r="3" fill="#8FA98B" />
              <circle cx="184" cy="122" r="4" fill="#D9A45B" />
            </svg>
          </div>
          <h2>还没有纪要</h2>
          <p className="empty-desc">
            把手机放在桌上，录下家人的谈话；
            <br />
            或者上传一段已有的录音，剩下的交给家记。
          </p>
          <div className="empty-actions">
            <button type="button" className="btn btn-primary" onClick={() => navigate("/record")}>
              <Icon name="mic" size={18} />
              开始录音
            </button>
            <button
              type="button"
              className="btn btn-ghost"
              onClick={() => {
                setRecordIntent("upload");
                navigate("/record");
              }}
            >
              <Icon name="upload" size={18} />
              上传录音
            </button>
          </div>
          <p className="empty-foot">不用登录 · 记录只保存在这台设备上</p>
        </section>
      ) : (
        <>
          <div className="search-bar">
            <Icon name="search" size={18} />
            <input
              type="search"
              className="search-input"
              placeholder="搜索标题、纪要或逐字稿"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              aria-label="搜索纪要"
            />
            {query && (
              <button type="button" className="search-clear" onClick={() => setQuery("")} aria-label="清空搜索">
                <Icon name="close" size={16} />
              </button>
            )}
          </div>

          {filtered.length === 0 ? (
            <div className="empty-soft">
              <Icon name="search" size={22} />
              <h3>没有找到匹配的纪要</h3>
              <p>换个关键词试试，或者清空搜索。</p>
              <button type="button" className="btn btn-ghost btn-small" onClick={() => setQuery("")}>
                清空搜索
              </button>
            </div>
          ) : (
            <div className="note-groups">
              {groups.map(([month, items]) => (
                <section key={month} className="note-group">
                  <h2 className="group-title">
                    {month}
                    <span className="group-count">{items.length} 篇</span>
                  </h2>
                  <div className="note-list">
                    {items.map((note) => (
                      <NoteCard key={note.id} note={note} onOpen={() => navigate(`/note/${note.id}`)} />
                    ))}
                  </div>
                </section>
              ))}
            </div>
          )}
        </>
      )}
    </div>
  );
}
