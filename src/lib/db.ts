import { openDB, type IDBPDatabase } from "idb";
import type { AudioRecord, Note } from "./types";

interface JiajiDB {
  notes: { key: string; value: Note };
  audio: { key: string; value: AudioRecord };
}

let dbPromise: Promise<IDBPDatabase<JiajiDB>> | null = null;

export function getDb(): Promise<IDBPDatabase<JiajiDB>> {
  if (!dbPromise) {
    dbPromise = openDB<JiajiDB>("jiaji", 1, {
      upgrade(db) {
        if (!db.objectStoreNames.contains("notes")) {
          db.createObjectStore("notes", { keyPath: "id" });
        }
        if (!db.objectStoreNames.contains("audio")) {
          db.createObjectStore("audio", { keyPath: "noteId" });
        }
      },
    });
  }
  return dbPromise;
}

export async function dbGetAllNotes(): Promise<Note[]> {
  const db = await getDb();
  return db.getAll("notes");
}

export async function dbGetNote(id: string): Promise<Note | undefined> {
  const db = await getDb();
  return db.get("notes", id);
}

export async function dbPutNote(note: Note): Promise<void> {
  const db = await getDb();
  await db.put("notes", note);
}

export async function dbDeleteNote(id: string): Promise<void> {
  const db = await getDb();
  const tx = db.transaction(["notes", "audio"], "readwrite");
  await Promise.all([
    tx.objectStore("notes").delete(id),
    tx.objectStore("audio").delete(id),
    tx.done,
  ]);
}

export async function dbGetAudio(noteId: string): Promise<AudioRecord | undefined> {
  const db = await getDb();
  return db.get("audio", noteId);
}

export async function dbPutAudio(record: AudioRecord): Promise<void> {
  const db = await getDb();
  await db.put("audio", record);
}

export async function dbClearAll(): Promise<void> {
  const db = await getDb();
  const tx = db.transaction(["notes", "audio"], "readwrite");
  await Promise.all([
    tx.objectStore("notes").clear(),
    tx.objectStore("audio").clear(),
    tx.done,
  ]);
}
