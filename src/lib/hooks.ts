import { useSyncExternalStore } from "react";
import { recorderSession, type RecorderSnapshot } from "./audio/recorder";
import { getSettings, subscribeSettings } from "./settings";
import { getNote, getNotesSnapshot, subscribeNotes } from "./store";
import type { Note, Settings } from "./types";

export function useNotes(): Note[] {
  return useSyncExternalStore(subscribeNotes, getNotesSnapshot, getNotesSnapshot);
}

export function useNote(id: string): Note | undefined {
  return useSyncExternalStore(
    subscribeNotes,
    () => getNote(id),
    () => getNote(id),
  );
}

export function useSettings(): Settings {
  return useSyncExternalStore(subscribeSettings, getSettings, getSettings);
}

export function useRecorder(): RecorderSnapshot {
  return useSyncExternalStore(
    recorderSession.subscribe,
    recorderSession.getSnapshot,
    recorderSession.getSnapshot,
  );
}
