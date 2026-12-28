import { strFromU8, strToU8, unzipSync, zipSync } from "fflate";
import { dbGetAudio, dbPutAudio } from "./db";
import { buildBackup, parseBackup } from "./export";
import { getNotesSnapshot, saveNote } from "./store";
import type { Note } from "./types";

const BACKUP_JSON = "jiaji-backup.json";
const AUDIO_PREFIX = "audio";

/** 根据 MIME 推测音频文件扩展名（用于 ZIP 内的分片文件名） */
export function audioExtForMime(mime?: string, fallback = "webm"): string {
  const m = (mime ?? "").toLowerCase();
  if (m.includes("webm")) return "webm";
  if (m.includes("mp4") || m.includes("m4a")) return "m4a";
  if (m.includes("ogg") || m.includes("opus")) return "ogg";
  if (m.includes("wav")) return "wav";
  if (m.includes("mpeg") || m.includes("mp3")) return "mp3";
  if (m.includes("aac")) return "aac";
  if (m.includes("flac")) return "flac";
  return fallback;
}

export function mimeForExt(ext: string, fallback?: string): string {
  switch (ext.toLowerCase()) {
    case "webm":
      return "audio/webm";
    case "m4a":
    case "mp4":
      return "audio/mp4";
    case "ogg":
    case "opus":
      return "audio/ogg";
    case "wav":
      return "audio/wav";
    case "mp3":
      return "audio/mpeg";
    case "aac":
      return "audio/aac";
    case "flac":
      return "audio/flac";
    default:
      return fallback || "application/octet-stream";
  }
}

export interface FullBackupResult {
  blob: Blob;
  noteCount: number;
  audioParts: number;
  totalBytes: number;
}

/**
 * 完整备份：ZIP 内含 jiaji-backup.json（标题/逐字稿/纪要）+ audio/<noteId>/00.webm…（原始录音分片）。
 * 音频本身已是压缩格式，直接存储（level 0），打包速度快且几乎不占额外内存。
 */
export async function buildFullBackupZip(notes: Note[]): Promise<FullBackupResult> {
  const backup = buildBackup(notes);
  const files: Record<string, Uint8Array> = {
    [BACKUP_JSON]: strToU8(JSON.stringify(backup, null, 2)),
  };

  let audioParts = 0;
  for (const note of notes) {
    const record = await dbGetAudio(note.id);
    if (!record || record.parts.length === 0) continue;
    for (let index = 0; index < record.parts.length; index++) {
      const part = record.parts[index];
      const ext = audioExtForMime(part.type || note.audioMime);
      const bytes = new Uint8Array(await part.arrayBuffer());
      files[`${AUDIO_PREFIX}/${note.id}/${String(index).padStart(2, "0")}.${ext}`] = bytes;
      audioParts += 1;
    }
  }

  const zipped = zipSync(files, { level: 0 });
  const blob = new Blob([zipped as unknown as BlobPart], { type: "application/zip" });
  return { blob, noteCount: notes.length, audioParts, totalBytes: zipped.byteLength };
}

export interface RestoreResult {
  addedNotes: number;
  addedAudioParts: number;
  skipped: number;
}

/**
 * 恢复完整备份：把 ZIP 里的记录与录音导入本机。
 * 相同 ID 的记录已存在时跳过，不覆盖本机现有数据；返回导入统计。
 */
export async function restoreFullBackupZip(data: Uint8Array): Promise<RestoreResult> {
  let files: Record<string, Uint8Array>;
  try {
    files = unzipSync(data);
  } catch {
    throw new Error("无法读取这个压缩包，请确认选择的是家记导出的「完整备份 ZIP」。");
  }

  const jsonKey = Object.keys(files).find(
    (key) => key === BACKUP_JSON || key.endsWith(`/${BACKUP_JSON}`),
  );
  if (!jsonKey) {
    throw new Error("压缩包里没有找到家记备份信息（jiaji-backup.json）。");
  }

  const prefix = jsonKey.includes("/") ? jsonKey.slice(0, jsonKey.lastIndexOf("/") + 1) : "";
  const notes = parseBackup(strFromU8(files[jsonKey]));
  const existing = new Set(getNotesSnapshot().map((note) => note.id));
  const audioKeys = Object.keys(files).filter((key) => key.startsWith(`${prefix}${AUDIO_PREFIX}/`));

  let addedNotes = 0;
  let addedAudioParts = 0;
  let skipped = 0;

  for (const note of notes) {
    if (existing.has(note.id)) {
      skipped += 1;
      continue;
    }

    const noteAudioPrefix = `${prefix}${AUDIO_PREFIX}/${note.id}/`;
    const partKeys = audioKeys
      .filter((key) => key.startsWith(noteAudioPrefix))
      .sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));

    const parts: Blob[] = [];
    for (const key of partKeys) {
      const bytes = files[key];
      if (!bytes || bytes.length === 0) continue;
      const ext = key.split(".").pop() ?? "";
      parts.push(new Blob([bytes as unknown as BlobPart], { type: mimeForExt(ext, note.audioMime) }));
    }

    if (parts.length > 0) {
      await dbPutAudio({ noteId: note.id, parts });
      note.audioParts = parts.length;
      note.audioMime = note.audioMime || parts[0].type;
      addedAudioParts += parts.length;
    } else {
      note.audioParts = 0;
    }

    await saveNote(note);
    existing.add(note.id);
    addedNotes += 1;
  }

  return { addedNotes, addedAudioParts, skipped };
}
