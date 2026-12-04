import type { Entry } from "./outbox";

export const OUTBOX_KEY = "outbox";

export async function loadOutbox(): Promise<Entry[]> {
  const stored = await chrome.storage.local.get<{ outbox?: Entry[] }>(OUTBOX_KEY);
  return stored.outbox ?? [];
}

export const saveOutbox = (entries: Entry[]) => chrome.storage.local.set({ [OUTBOX_KEY]: entries });
