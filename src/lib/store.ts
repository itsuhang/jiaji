import { dbDeleteNote, dbGetAllNotes, dbPutNote } from "./db";
import type { Note } from "./types";

let notes: Note[] = [];
let loaded = false;
const listeners = new Set<() => void>();

function byCreatedDesc(a: Note, b: Note): number {
  const diff = b.createdAt.localeCompare(a.createdAt);
  return diff !== 0 ? diff : b.id.localeCompare(a.id);
}

function emit() {
  listeners.forEach((fn) => fn());
}

export function subscribeNotes(fn: () => void): () => void {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
}

export function getNotesSnapshot(): Note[] {
  return notes;
}

export function getNote(id: string): Note | undefined {
  return notes.find((n) => n.id === id);
}

export function isStoreLoaded(): boolean {
  return loaded;
}

export async function initStore(): Promise<void> {
  if (loaded) return;
  const all = await dbGetAllNotes();
  notes = all.sort(byCreatedDesc);
  loaded = true;
  emit();
}

export async function saveNote(note: Note, options: { persist?: boolean } = {}): Promise<void> {
  const next = notes.slice();
  const index = next.findIndex((n) => n.id === note.id);
  if (index >= 0) next[index] = note;
  else next.push(note);
  notes = next.sort(byCreatedDesc);
  emit();
  if (options.persist !== false) await dbPutNote(note);
}

/**
 * 以“基于当前状态生成下一状态”的方式更新便签，避免并发更新互相覆盖。
 * producer 同步执行；返回 null 表示取消更新。
 */
export async function patchNote(
  id: string,
  producer: (note: Note) => Note | null,
  options: { persist?: boolean } = {},
): Promise<Note | undefined> {
  const currentNote = getNote(id);
  if (!currentNote) return undefined;
  const next = producer(currentNote);
  if (!next) return undefined;
  await saveNote(next, options);
  return next;
}

export async function deleteNote(id: string): Promise<void> {
  notes = notes.filter((n) => n.id !== id);
  emit();
  await dbDeleteNote(id);
}

/** 导入备份后整体替换内存列表（调用方负责写入 IndexedDB） */
export function replaceAllNotes(next: Note[]): void {
  notes = [...next].sort(byCreatedDesc);
  emit();
}

export function resetStoreForTests(): void {
  notes = [];
  loaded = false;
  listeners.clear();
}
