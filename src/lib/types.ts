export type NoteStatus =
  | "saved"
  | "transcribing"
  | "transcribed"
  | "summarizing"
  | "done"
  | "error";

export interface TranscriptSegment {
  /** 毫秒，相对整段音频开头 */
  startMs: number;
  endMs: number;
  text: string;
  /** 0 起的说话人编号（仅在模型支持并开启说话人分离时存在） */
  speaker?: number;
}

export interface Transcript {
  /** 纯文本（段落形式），用于展示与导出 */
  text: string;
  segments: TranscriptSegment[];
  createdAt: string;
}

export interface SummaryDoc {
  templateId: string;
  templateName: string;
  content: string;
  /** 流式生成结束且成功写入后才为 true */
  complete: boolean;
  createdAt: string;
  updatedAt: string;
  model: string;
}

export interface NoteProgress {
  phase: "decode" | "transcribe" | "title" | "summary";
  detail?: string;
  current?: number;
  total?: number;
}

export interface Note {
  id: string;
  title: string;
  /** 标题是否由系统生成（用户手动改名后为 false） */
  titleAuto: boolean;
  /** 是否已经尝试过自动起标题，避免重复生成 */
  titleGenerated?: boolean;
  createdAt: string;
  updatedAt: string;
  source: "record" | "upload";
  durationSec: number;
  audioParts: number;
  audioMime?: string;
  fileName?: string;
  status: NoteStatus;
  error?: string;
  transcript?: Transcript;
  summaries: Record<string, SummaryDoc>;
  summaryOrder: string[];
  /** 本次记录要求生成的模板（用户可在详情页追加） */
  requestedTemplates: string[];
  progress?: NoteProgress;
}

export interface AudioRecord {
  noteId: string;
  parts: Blob[];
}

export type ProviderKind = "token-plan" | "bailian" | "custom";

export interface CustomTemplate {
  id: string;
  name: string;
  instruction: string;
}

export interface Settings {
  provider: ProviderKind;
  apiKey: string;
  /** 可选：API 代理地址（Token Plan 必须；其他服务商可选） */
  proxyUrl: string;
  /** 自定义 OpenAI 兼容服务地址，如 https://api.openai.com/v1 */
  baseUrl: string;
  chatModel: string;
  asrModel: string;
  /** 转写语言提示：'' 自动 | zh | en | ja ... */
  languageHint: string;
  /** 开启说话人分离（仅部分模型支持，如 qwen-audio-3.1-asr-flash） */
  diarization: boolean;
  defaultTemplates: string[];
  customTemplates: CustomTemplate[];
}

export interface BackupFile {
  app: "jiaji";
  version: 1;
  exportedAt: string;
  notes: Note[];
}
