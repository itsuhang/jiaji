import { useEffect, useRef, useState, type ChangeEvent } from "react";
import { Icon } from "../components/Icon";
import { TemplateChips } from "../components/TemplateChips";
import { toast } from "../components/Toast";
import { streamChat } from "../lib/api/chat";
import { fetchProviderModels, mergeModelOptions } from "../lib/api/models";
import { describeFetchError, getSetupIssue } from "../lib/api/provider";
import { dbClearAll, dbPutNote } from "../lib/db";
import { allNotesToMarkdown, buildBackup, downloadBlob, downloadText, parseBackup } from "../lib/export";
import { formatDateTime, uid } from "../lib/format";
import { useNotes, useSettings } from "../lib/hooks";
import {
  ASR_MODEL_SUGGESTIONS,
  CHAT_MODEL_SUGGESTIONS,
  LANGUAGE_OPTIONS,
  PROVIDERS,
  getSettings,
  guessProviderFromKey,
  switchProvider,
  updateSettings,
} from "../lib/settings";
import { getNotesSnapshot, replaceAllNotes } from "../lib/store";
import { listTemplates } from "../lib/templates";
import type { ProviderKind } from "../lib/types";

type TestState = { status: "idle" } | { status: "testing" } | { status: "ok"; message: string } | { status: "error"; message: string };

interface StorageInfo {
  usage?: number;
  quota?: number;
  persisted?: boolean;
}

function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 MB";
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
  return `${(bytes / 1024 / 1024 / 1024).toFixed(2)} GB`;
}

function dateStamp(): string {
  const d = new Date();
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}`;
}

const LAST_BACKUP_KEY = "jiaji.lastFullBackupAt";
const BACKUP_REMIND_DAYS = 30;

function readLastBackupAt(): string | null {
  try {
    return globalThis.localStorage?.getItem(LAST_BACKUP_KEY) ?? null;
  } catch {
    return null;
  }
}

type CatalogState =
  | { status: "idle" }
  | { status: "loading" }
  | { status: "ok"; chat: string[]; asr: string[] }
  | { status: "error"; message: string };

export function SettingsPage() {
  const settings = useSettings();
  const notes = useNotes();
  const [showKey, setShowKey] = useState(false);
  const [testState, setTestState] = useState<TestState>({ status: "idle" });
  const [tplName, setTplName] = useState("");
  const [tplInstruction, setTplInstruction] = useState("");
  const [storage, setStorage] = useState<StorageInfo>({});
  const [confirmClear, setConfirmClear] = useState(false);
  const importInputRef = useRef<HTMLInputElement | null>(null);
  const restoreZipInputRef = useRef<HTMLInputElement | null>(null);
  const [catalog, setCatalog] = useState<CatalogState>({ status: "idle" });
  const [catalogRefresh, setCatalogRefresh] = useState(0);
  const [customChatModel, setCustomChatModel] = useState(false);
  const [customAsrModel, setCustomAsrModel] = useState(false);
  const [exportingAll, setExportingAll] = useState<"docx" | null>(null);
  const [backupBusy, setBackupBusy] = useState<null | "export" | "restore">(null);
  const [lastBackupAt, setLastBackupAt] = useState<string | null>(() => readLastBackupAt());

  const templates = listTemplates(settings.customTemplates);
  const providerInfo = PROVIDERS[settings.provider];
  const guessed = guessProviderFromKey(settings.apiKey);

  const refreshStorage = async () => {
    try {
      const nav = navigator as Navigator & {
        storage?: {
          estimate?: () => Promise<{ usage?: number; quota?: number }>;
          persisted?: () => Promise<boolean>;
        };
      };
      const est = (await nav.storage?.estimate?.()) ?? {};
      const persisted = (await nav.storage?.persisted?.()) ?? false;
      setStorage({ usage: est.usage, quota: est.quota, persisted });
    } catch {
      // 某些浏览器不支持 storage.estimate，忽略
    }
  };

  useEffect(() => {
    void refreshStorage();
  }, [notes.length]);

  // 切换服务商后，模型选择回到下拉列表模式
  useEffect(() => {
    setCustomChatModel(false);
    setCustomAsrModel(false);
  }, [settings.provider]);

  // 自动读取当前服务商 + API Key 套餐下支持的全部模型（带防抖与竞态取消）
  useEffect(() => {
    const current = getSettings();
    if (!current.apiKey.trim() || getSetupIssue(current) !== null) {
      setCatalog({ status: "idle" });
      return;
    }
    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      setCatalog({ status: "loading" });
      fetchProviderModels(current, controller.signal)
        .then((result) => {
          if (!controller.signal.aborted) setCatalog({ status: "ok", chat: result.chat, asr: result.asr });
        })
        .catch((err) => {
          if (!controller.signal.aborted) {
            setCatalog({ status: "error", message: describeFetchError(err, current).message });
          }
        });
    }, 450);
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [settings.provider, settings.apiKey, settings.proxyUrl, settings.baseUrl, catalogRefresh]);

  const handleTest = async () => {
    setTestState({ status: "testing" });
    const current = getSettings();
    try {
      let reply = "";
      await streamChat(
        current,
        [{ role: "user", content: "请只回复四个字：连接成功" }],
        {
          timeoutMs: 45_000,
          onDelta: (d) => {
            reply += d;
          },
        },
      );
      const trimmed = reply.trim().slice(0, 40);
      setTestState({ status: "ok", message: trimmed || "模型已响应" });
    } catch (err) {
      setTestState({ status: "error", message: describeFetchError(err, current).message });
    }
  };

  const toggleDefault = (id: string) => {
    const prev = settings.defaultTemplates;
    const next = prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id];
    updateSettings({ defaultTemplates: next });
  };

  const addCustomTemplate = () => {
    const name = tplName.trim();
    const instruction = tplInstruction.trim();
    if (!name) {
      toast("请填写模板名称", "error");
      return;
    }
    if (instruction.length < 10) {
      toast("请把整理要求写得更具体一些（至少 10 个字）", "error");
      return;
    }
    updateSettings({
      customTemplates: [...settings.customTemplates, { id: uid().slice(0, 8), name: name.slice(0, 16), instruction }],
    });
    setTplName("");
    setTplInstruction("");
    toast("已添加自定义模板", "success");
  };

  const removeCustomTemplate = (id: string) => {
    updateSettings({
      customTemplates: settings.customTemplates.filter((c) => c.id !== id),
      defaultTemplates: settings.defaultTemplates.filter((x) => x !== `custom:${id}`),
    });
    toast("已删除模板");
  };

  const handleExportAll = () => {
    if (notes.length === 0 || exportingAll) {
      if (notes.length === 0) toast("还没有纪要可以导出", "info");
      return;
    }
    downloadText(`家记-全部纪要-${dateStamp()}.md`, allNotesToMarkdown(notes), "text/markdown;charset=utf-8");
    toast(`已导出 ${notes.length} 篇纪要（Markdown）`, "success");
  };

  const handleExportAllWord = async () => {
    if (notes.length === 0 || exportingAll) {
      if (notes.length === 0) toast("还没有纪要可以导出", "info");
      return;
    }
    setExportingAll("docx");
    try {
      const { buildNotesDocx } = await import("../lib/export-docx");
      const blob = await buildNotesDocx(getNotesSnapshot());
      downloadBlob(`家记-全部纪要-${dateStamp()}.docx`, blob);
      toast(`已导出 ${notes.length} 篇纪要（Word）`, "success");
    } catch (err) {
      toast(err instanceof Error ? err.message : "导出 Word 失败，请重试", "error");
    } finally {
      setExportingAll(null);
    }
  };

  const handleExportFullBackup = async () => {
    if (backupBusy) return;
    if (notes.length === 0) {
      toast("还没有纪要可以备份", "info");
      return;
    }
    setBackupBusy("export");
    try {
      const { buildFullBackupZip } = await import("../lib/backup-zip");
      const result = await buildFullBackupZip(getNotesSnapshot());
      downloadBlob(`家记-完整备份-${dateStamp()}.zip`, result.blob);
      const stamp = new Date().toISOString();
      try {
        globalThis.localStorage?.setItem(LAST_BACKUP_KEY, stamp);
      } catch {
        // 隐私模式下 localStorage 写入失败不影响导出
      }
      setLastBackupAt(stamp);
      toast(
        `已导出完整备份：${result.noteCount} 篇纪要、${result.audioParts} 段录音（${formatBytes(result.totalBytes)}）`,
        "success",
      );
    } catch (err) {
      toast(err instanceof Error ? err.message : "导出完整备份失败，请重试", "error");
    } finally {
      setBackupBusy(null);
    }
  };

  const handleRestoreFullBackup = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file || backupBusy) return;
    setBackupBusy("restore");
    try {
      const { restoreFullBackupZip } = await import("../lib/backup-zip");
      const data = new Uint8Array(await file.arrayBuffer());
      const result = await restoreFullBackupZip(data);
      toast(
        `已从完整备份恢复 ${result.addedNotes} 篇纪要、${result.addedAudioParts} 段录音${
          result.skipped ? `，跳过 ${result.skipped} 篇已存在的` : ""
        }`,
        "success",
      );
      void refreshStorage();
    } catch (err) {
      toast(err instanceof Error ? err.message : "恢复完整备份失败，请确认文件是否正确", "error");
    } finally {
      setBackupBusy(null);
    }
  };

  const handleExportBackup = () => {
    if (notes.length === 0) {
      toast("还没有纪要可以备份", "info");
      return;
    }
    downloadText(
      `家记-文字备份-${dateStamp()}.json`,
      JSON.stringify(buildBackup(notes), null, 2),
      "application/json;charset=utf-8",
    );
    toast("已导出文字备份（不含音频与 API Key）", "success");
  };

  const handleImportBackup = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    try {
      const text = await file.text();
      const imported = parseBackup(text);
      const existing = new Map(getNotesSnapshot().map((n) => [n.id, n]));
      const addedNotes = [];
      let skipped = 0;
      for (const note of imported) {
        if (existing.has(note.id)) {
          skipped += 1;
          continue;
        }
        existing.set(note.id, note);
        addedNotes.push(note);
      }
      for (const note of addedNotes) await dbPutNote(note);
      replaceAllNotes(Array.from(existing.values()));
      toast(
        `已导入 ${addedNotes.length} 篇纪要${skipped ? `，跳过 ${skipped} 篇已存在的` : ""}（备份不含音频）`,
        "success",
      );
    } catch (err) {
      toast(err instanceof Error ? err.message : "导入失败", "error");
    }
  };

  const handleClearAll = async () => {
    await dbClearAll();
    replaceAllNotes([]);
    setConfirmClear(false);
    toast("已清空全部本地数据");
  };

  const fallbackChat = CHAT_MODEL_SUGGESTIONS[settings.provider];
  const fallbackAsr = ASR_MODEL_SUGGESTIONS[settings.provider];
  const chatOptions = mergeModelOptions(
    catalog.status === "ok" && catalog.chat.length > 0 ? catalog.chat : fallbackChat,
    settings.chatModel,
  );
  const asrOptions = mergeModelOptions(
    catalog.status === "ok" && catalog.asr.length > 0 ? catalog.asr : fallbackAsr,
    settings.asrModel,
  );
  const chatSelectValue = customChatModel ? "__custom__" : settings.chatModel || chatOptions[0] || "";
  const asrSelectValue = customAsrModel ? "__custom__" : settings.asrModel || asrOptions[0] || "";
  const diarizationSupported = /3\.1/.test(settings.asrModel);
  const backupOverdue = (() => {
    if (!lastBackupAt) return true;
    const time = new Date(lastBackupAt).getTime();
    return !Number.isFinite(time) || Date.now() - time > BACKUP_REMIND_DAYS * 24 * 3600 * 1000;
  })();

  const handleChatModelSelect = (value: string) => {
    if (value === "__custom__") {
      setCustomChatModel(true);
      return;
    }
    setCustomChatModel(false);
    if (value !== settings.chatModel) {
      updateSettings({ chatModel: value });
      setTestState({ status: "idle" });
    }
  };

  const handleAsrModelSelect = (value: string) => {
    if (value === "__custom__") {
      setCustomAsrModel(true);
      return;
    }
    setCustomAsrModel(false);
    if (value !== settings.asrModel) {
      updateSettings({ asrModel: value });
      setTestState({ status: "idle" });
    }
  };

  return (
    <div className="page settings-page">
      <header className="page-head">
        <h1 className="page-title">设置</h1>
        <p className="page-sub">模型、模板与本地数据</p>
      </header>

      {/* ---------- 模型服务 ---------- */}
      <section className="settings-card">
        <header className="card-head">
          <span className="card-icon">
            <Icon name="key" size={18} />
          </span>
          <div>
            <h2>模型服务</h2>
            <p>把录音转成文字，再把逐字稿整理成纪要</p>
          </div>
        </header>

        <div className="provider-list" role="radiogroup" aria-label="模型服务">
          {(Object.keys(PROVIDERS) as ProviderKind[]).map((key) => {
            const p = PROVIDERS[key];
            const active = settings.provider === key;
            return (
              <button
                key={key}
                type="button"
                role="radio"
                aria-checked={active}
                className={`provider-option${active ? " is-active" : ""}`}
                onClick={() => {
                  if (key !== settings.provider) {
                    switchProvider(key);
                    setTestState({ status: "idle" });
                  }
                }}
              >
                <span className="radio-dot" aria-hidden="true" />
                <span className="provider-text">
                  <strong>{p.name}</strong>
                  <small>
                    {key === "token-plan"
                      ? "已购买 Token Plan 套餐选这个（需要填写代理地址）"
                      : key === "bailian"
                        ? "按量计费，浏览器可直接访问"
                        : "其他 OpenAI 兼容接口（仅生成纪要，不含转写）"}
                  </small>
                </span>
              </button>
            );
          })}
        </div>

        <label className="field">
          <span className="field-label">
            API Key <em>{providerInfo.keyHint}</em>
          </span>
          <div className="input-with-btn">
            <input
              type={showKey ? "text" : "password"}
              className="text-input"
              value={settings.apiKey}
              onChange={(e) => updateSettings({ apiKey: e.target.value.trim() })}
              placeholder="粘贴 API Key"
              autoComplete="off"
              autoCapitalize="off"
              spellCheck={false}
            />
            <button
              type="button"
              className="icon-btn"
              onClick={() => setShowKey((v) => !v)}
              aria-label={showKey ? "隐藏 API Key" : "显示 API Key"}
            >
              <Icon name={showKey ? "eye-off" : "eye"} size={18} />
            </button>
          </div>
          <span className="field-help">{providerInfo.consoleHint}。Key 只保存在这台设备上。</span>
        </label>

        {guessed && guessed !== settings.provider && settings.apiKey.trim() && (
          <div className="notice notice-warn notice-inline">
            <Icon name="info" size={17} />
            <p className="notice-text">
              这个 Key 看起来像「{PROVIDERS[guessed].name}」的。
            </p>
            <button
              type="button"
              className="btn btn-small btn-ghost"
              onClick={() => {
                switchProvider(guessed);
                setTestState({ status: "idle" });
              }}
            >
              切换过去
            </button>
          </div>
        )}

        {settings.provider === "custom" && (
          <label className="field">
            <span className="field-label">接口地址 Base URL</span>
            <input
              type="text"
              inputMode="url"
              className="text-input"
              value={settings.baseUrl}
              onChange={(e) => updateSettings({ baseUrl: e.target.value.trim() })}
              placeholder="https://api.openai.com/v1"
              autoCapitalize="none"
              autoCorrect="off"
              spellCheck={false}
            />
            <span className="field-help">
              会自动拼接 /chat/completions。该模式不包含语音转写，只用于把已有逐字稿整理成纪要。
            </span>
          </label>
        )}

        {settings.provider === "token-plan" && (
          <label className="field">
            <span className="field-label">
              接口代理地址 <em>Token Plan 必填</em>
            </span>
            <input
              type="text"
              inputMode="url"
              className="text-input"
              value={settings.proxyUrl}
              onChange={(e) => updateSettings({ proxyUrl: e.target.value.trim() })}
              placeholder="https://www.itsuhang.cloud/tp-proxy"
              autoCapitalize="none"
              autoCorrect="off"
              spellCheck={false}
            />
            <span className="field-help">
              阿里云 Token Plan 接口不允许浏览器直接跨域访问，需要填一个转发代理。本站已内置同域代理：填{" "}
              <code>https://www.itsuhang.cloud/tp-proxy</code> 即可；也可以用 Cloudflare Worker 或自己的代理（见
              README）。用 <code>npm run dev</code> 本地开发时会自动代理，这里可留空。
            </span>
          </label>
        )}

        {settings.provider === "bailian" && (
          <label className="field">
            <span className="field-label">
              接口代理地址 <em>可选</em>
            </span>
            <input
              type="text"
              inputMode="url"
              className="text-input"
              value={settings.proxyUrl}
              onChange={(e) => updateSettings({ proxyUrl: e.target.value.trim() })}
              placeholder="留空则直连 dashscope.aliyuncs.com"
              autoCapitalize="none"
              autoCorrect="off"
              spellCheck={false}
            />
          </label>
        )}

        <div className="field-row">
          <div className="field">
            <label className="field-label" htmlFor="chat-model-select">
              纪要模型
              {catalog.status === "ok" && <em>已读取套餐全部 {catalog.chat.length} 个</em>}
            </label>
            {customChatModel ? (
              <>
                <input
                  id="chat-model-input"
                  type="text"
                  className="text-input"
                  value={settings.chatModel}
                  onChange={(e) => updateSettings({ chatModel: e.target.value.trim() })}
                  placeholder={providerInfo.chatModel}
                  autoCapitalize="none"
                  autoCorrect="off"
                  spellCheck={false}
                />
                <button type="button" className="text-btn" onClick={() => setCustomChatModel(false)}>
                  返回列表选择
                </button>
              </>
            ) : (
              <select
                id="chat-model-select"
                className="text-input"
                value={chatSelectValue}
                onChange={(e) => handleChatModelSelect(e.target.value)}
              >
                {chatOptions.map((m) => (
                  <option key={m} value={m}>
                    {m}
                    {m === "deepseek-v4.1-flash-1214"
                      ? "（推荐 · 最新 · 快）"
                      : m === "deepseek-v4.1-flash"
                        ? "（快）"
                        : m === "qwen3.8-max"
                          ? "（深度思考 · 慢）"
                          : ""}
                  </option>
                ))}
                <option value="__custom__">自定义模型…</option>
              </select>
            )}
          </div>
          {settings.provider !== "custom" && (
            <div className="field">
              <label className="field-label" htmlFor="asr-model-select">
                转写模型
              </label>
              {customAsrModel ? (
                <>
                  <input
                    id="asr-model-input"
                    type="text"
                    className="text-input"
                    value={settings.asrModel}
                    onChange={(e) => updateSettings({ asrModel: e.target.value.trim() })}
                    placeholder={providerInfo.asrModel}
                    autoCapitalize="none"
                    autoCorrect="off"
                    spellCheck={false}
                  />
                  <button type="button" className="text-btn" onClick={() => setCustomAsrModel(false)}>
                    返回列表选择
                  </button>
                </>
              ) : (
                <select
                  id="asr-model-select"
                  className="text-input"
                  value={asrSelectValue}
                  onChange={(e) => handleAsrModelSelect(e.target.value)}
                >
                  {asrOptions.map((m) => (
                    <option key={m} value={m}>
                      {m}
                    </option>
                  ))}
                  <option value="__custom__">自定义模型…</option>
                </select>
              )}
            </div>
          )}
        </div>

        <div className="model-catalog" aria-live="polite">
          {catalog.status === "loading" && (
            <span className="field-help">
              <Icon name="loader" size={13} />
              正在读取当前套餐支持的全部模型…
            </span>
          )}
          {catalog.status === "ok" && (
            <span className="field-help ok-text">
              <Icon name="check" size={13} />
              已读取套餐支持的 {catalog.chat.length} 个对话模型
              {catalog.asr.length > 0 ? `、${catalog.asr.length} 个转写模型` : ""}
            </span>
          )}
          {catalog.status === "error" && (
            <>
              <span className="field-help error-text">
                <Icon name="alert" size={13} />
                未能读取套餐模型列表：{catalog.message}（当前显示常用模型）
              </span>
              <button type="button" className="text-btn" onClick={() => setCatalogRefresh((n) => n + 1)}>
                <Icon name="refresh" size={14} />
                重试
              </button>
            </>
          )}
          {catalog.status === "idle" && (
            <span className="field-help">
              {settings.apiKey.trim()
                ? "填写代理地址 / 接口地址后会自动读取套餐支持的全部模型；当前显示常用模型。"
                : "填写 API Key 后会自动读取当前套餐支持的全部模型（当前先显示常用模型）。"}
            </span>
          )}
        </div>

        {settings.provider !== "custom" && (
          <div className="field-row">
            <label className="field">
              <span className="field-label">转写语言提示</span>
              <select
                className="text-input"
                value={settings.languageHint}
                onChange={(e) => updateSettings({ languageHint: e.target.value })}
              >
                {LANGUAGE_OPTIONS.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </select>
            </label>
            <label className={`check-field${diarizationSupported ? "" : " is-disabled"}`}>
              <input
                type="checkbox"
                checked={settings.diarization && diarizationSupported}
                onChange={(e) => updateSettings({ diarization: e.target.checked })}
                disabled={!diarizationSupported}
              />
              <span>
                <strong>区分说话人</strong>
                <small>
                  {diarizationSupported
                    ? "标注“说话人 1/2…”，每 3 分钟分段重新编号"
                    : "当前转写模型不支持（需 qwen-audio-3.1-asr-flash）"}
                </small>
              </span>
            </label>
          </div>
        )}

        <div className="test-row">
          <button
            type="button"
            className="btn btn-ghost btn-small"
            onClick={() => void handleTest()}
            disabled={testState.status === "testing"}
          >
            <Icon name={testState.status === "testing" ? "loader" : "sparkle"} size={16} />
            {testState.status === "testing" ? "正在测试…" : "测试连接"}
          </button>
          {testState.status === "ok" && (
            <span className="test-result ok">
              <Icon name="check" size={15} />
              连接成功：{testState.message}
            </span>
          )}
          {testState.status === "error" && (
            <span className="test-result error">
              <Icon name="alert" size={15} />
              {testState.message}
            </span>
          )}
        </div>
      </section>

      {/* ---------- 默认纪要模板 ---------- */}
      <section className="settings-card">
        <header className="card-head">
          <span className="card-icon">
            <Icon name="sparkle" size={18} />
          </span>
          <div>
            <h2>默认纪要形式</h2>
            <p>新录音默认会生成勾选的这些纪要，之后也可以按次增减</p>
          </div>
        </header>
        <TemplateChips templates={templates} selected={settings.defaultTemplates} onToggle={toggleDefault} />
        {settings.defaultTemplates.length === 0 && (
          <p className="field-help">没有选择时，新录音默认生成「通用纪要」。</p>
        )}
      </section>

      {/* ---------- 自定义模板 ---------- */}
      <section className="settings-card">
        <header className="card-head">
          <span className="card-icon">
            <Icon name="pencil" size={18} />
          </span>
          <div>
            <h2>自定义纪要模板</h2>
            <p>用一段要求告诉 AI 你想怎么整理</p>
          </div>
        </header>

        {settings.customTemplates.length > 0 && (
          <ul className="custom-list">
            {settings.customTemplates.map((c) => (
              <li key={c.id} className="custom-item">
                <div className="custom-item-text">
                  <strong>{c.name}</strong>
                  <small>{c.instruction.slice(0, 60)}{c.instruction.length > 60 ? "…" : ""}</small>
                </div>
                <button
                  type="button"
                  className="icon-btn icon-btn-danger"
                  onClick={() => removeCustomTemplate(c.id)}
                  aria-label={`删除模板 ${c.name}`}
                >
                  <Icon name="trash" size={17} />
                </button>
              </li>
            ))}
          </ul>
        )}

        <div className="custom-form">
          <label className="field">
            <span className="field-label">模板名称</span>
            <input
              type="text"
              className="text-input"
              value={tplName}
              onChange={(e) => setTplName(e.target.value)}
              placeholder="例如：装修进度"
              maxLength={16}
            />
          </label>
          <label className="field">
            <span className="field-label">整理要求</span>
            <textarea
              className="text-area"
              value={tplInstruction}
              onChange={(e) => setTplInstruction(e.target.value)}
              placeholder="例如：按“已完成的工序 / 花费 / 遇到的问题 / 下一步安排”四部分整理，保留所有金额和日期。"
              rows={4}
              maxLength={2000}
            />
          </label>
          <button type="button" className="btn btn-ghost btn-small" onClick={addCustomTemplate}>
            <Icon name="plus" size={16} />
            添加模板
          </button>
        </div>
      </section>

      {/* ---------- 数据与隐私 ---------- */}
      <section className="settings-card">
        <header className="card-head">
          <span className="card-icon">
            <Icon name="database" size={18} />
          </span>
          <div>
            <h2>数据与隐私</h2>
            <p>所有记录只保存在这台设备的浏览器里</p>
          </div>
        </header>

        <div className="storage-row">
          <span>当前占用</span>
          <strong className="tabular">
            {formatBytes(storage.usage ?? 0)}
            {storage.quota ? ` / 可用约 ${formatBytes(storage.quota)}` : ""}
          </strong>
        </div>
        {storage.persisted === false && (
          <div className="notice notice-warn notice-inline">
            <Icon name="shield" size={17} />
            <p className="notice-text">浏览器在存储空间紧张时可能清理本地数据，建议开启持久化存储并定期导出备份。</p>
            <button
              type="button"
              className="btn btn-small btn-ghost"
              onClick={async () => {
                try {
                  const ok = await navigator.storage?.persist?.();
                  toast(ok ? "已开启持久化存储" : "浏览器暂未同意持久化存储", ok ? "success" : "info");
                } catch {
                  toast("当前浏览器不支持持久化存储", "info");
                }
                void refreshStorage();
              }}
            >
              开启
            </button>
          </div>
        )}
        {storage.persisted === true && (
          <p className="field-help ok-text">
            <Icon name="check" size={14} /> 已开启持久化存储，浏览器不会自动清理数据（仍建议定期导出备份）。
          </p>
        )}

        <div className="backup-box">
          <div className="backup-head">
            <strong>完整备份（含录音）</strong>
            <p className="field-help">
              把全部纪要、逐字稿和原始录音打成一个 ZIP，适合长期保存或换手机迁移；恢复时不会覆盖本机已有的同一条记录。
            </p>
          </div>
          <div className="data-actions">
            <button
              type="button"
              className="btn btn-primary btn-small"
              onClick={() => void handleExportFullBackup()}
              disabled={notes.length === 0 || backupBusy !== null}
            >
              <Icon name={backupBusy === "export" ? "loader" : "download"} size={16} />
              {backupBusy === "export" ? "正在打包…" : "导出完整备份（ZIP）"}
            </button>
            <button
              type="button"
              className="btn btn-ghost btn-small"
              onClick={() => restoreZipInputRef.current?.click()}
              disabled={backupBusy !== null}
            >
              <Icon name={backupBusy === "restore" ? "loader" : "upload"} size={16} />
              {backupBusy === "restore" ? "正在恢复…" : "从完整备份恢复"}
            </button>
            <input
              ref={restoreZipInputRef}
              type="file"
              accept="application/zip,.zip"
              className="visually-hidden"
              onChange={(e) => void handleRestoreFullBackup(e)}
              aria-label="选择完整备份 ZIP 文件"
            />
          </div>
          <p className={`field-help${backupOverdue ? " warn-text" : " ok-text"}`}>
            {lastBackupAt
              ? `上次完整备份：${formatDateTime(lastBackupAt)}${
                  backupOverdue ? `（已超过 ${BACKUP_REMIND_DAYS} 天，建议再备份一次）` : ""
                }`
              : "还没有做过完整备份，建议现在导出一份保存到电脑、iCloud 或网盘。"}
          </p>
        </div>

        <div className="data-group">
          <span className="data-group-title">导出纪要文档</span>
          <div className="data-actions">
            <button
              type="button"
              className="btn btn-ghost btn-small"
              onClick={handleExportAll}
              disabled={notes.length === 0 || exportingAll !== null}
            >
              <Icon name="download" size={16} />
              全部纪要（Markdown）
            </button>
            <button
              type="button"
              className="btn btn-ghost btn-small"
              onClick={() => void handleExportAllWord()}
              disabled={notes.length === 0 || exportingAll !== null}
            >
              <Icon name={exportingAll === "docx" ? "loader" : "download"} size={16} />
              {exportingAll === "docx" ? "正在生成 Word…" : "全部纪要（Word）"}
            </button>
          </div>
          <p className="field-help">单条纪要导出 Word / PDF：打开该纪要 → 右上角「更多操作」。</p>
        </div>

        <div className="data-group">
          <span className="data-group-title">仅文字备份（JSON）</span>
          <div className="data-actions">
            <button
              type="button"
              className="btn btn-ghost btn-small"
              onClick={handleExportBackup}
              disabled={notes.length === 0}
            >
              <Icon name="download" size={16} />
              导出文字备份
            </button>
            <button
              type="button"
              className="btn btn-ghost btn-small"
              onClick={() => importInputRef.current?.click()}
            >
              <Icon name="upload" size={16} />
              导入文字备份
            </button>
            <input
              ref={importInputRef}
              type="file"
              accept="application/json,.json"
              className="visually-hidden"
              onChange={(e) => void handleImportBackup(e)}
              aria-label="选择文字备份文件"
            />
          </div>
          <p className="field-help">只含标题、逐字稿和纪要（不含录音与 API Key），文件小，适合经常导出。</p>
        </div>

        {!confirmClear ? (
          <button type="button" className="text-btn danger-text" onClick={() => setConfirmClear(true)}>
            <Icon name="trash" size={15} />
            清空全部本地数据
          </button>
        ) : (
          <div className="confirm-inline">
            <p>会删除这台设备上的全部纪要、逐字稿和录音，无法恢复。</p>
            <div className="confirm-actions">
              <button type="button" className="btn btn-ghost btn-small" onClick={() => setConfirmClear(false)}>
                取消
              </button>
              <button type="button" className="btn btn-danger btn-small" onClick={() => void handleClearAll()}>
                确认清空
              </button>
            </div>
          </div>
        )}
      </section>

      {/* ---------- 使用说明 ---------- */}
      <section className="settings-card">
        <header className="card-head">
          <span className="card-icon">
            <Icon name="info" size={18} />
          </span>
          <div>
            <h2>使用说明</h2>
            <p>像 App 一样装到手机主屏幕</p>
          </div>
        </header>
        <ul className="guide-list">
          <li>
            <strong>iPhone / iPad</strong>
            <span>用 Safari 打开本页面 → 点底部「分享」→「添加到主屏幕」。</span>
          </li>
          <li>
            <strong>Android</strong>
            <span>用 Chrome 打开本页面 → 右上角菜单 →「安装应用」或「添加到主屏幕」。</span>
          </li>
          <li>
            <strong>录音与上传</strong>
            <span>面对面谈话直接点「录音」；已有的音频文件用「上传音频」。单个文件不限时长，会自动切成 3 分钟片段依次转写。</span>
          </li>
          <li>
            <strong>长期保存与迁移</strong>
            <span>
              记录只存在这台设备的浏览器里。建议每 1–3 个月在「数据与隐私」导出一次「完整备份（ZIP）」保存到电脑、iCloud
              或网盘；换手机后在新设备上用「从完整备份恢复」即可把录音、逐字稿和纪要全部带回来。单条纪要也可以在「更多操作」里导出
              Markdown / Word / PDF。
            </span>
          </li>
          <li>
            <strong>数据与费用</strong>
            <span>录音、逐字稿、纪要全部存在本机浏览器；只有送到阿里云转写和生成纪要的内容会离开这台设备，费用按你的百炼套餐/用量结算。</span>
          </li>
          <li>
            <strong>多人使用</strong>
            <span>家里每个人用自己的手机打开同一个网址即可，记录各自独立保存，互不影响。</span>
          </li>
        </ul>
      </section>

      <p className="settings-footer">家记 · 本地优先的家庭会议纪要</p>
    </div>
  );
}
