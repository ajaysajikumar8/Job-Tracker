import { DEFAULT_APP_URL } from "./api";

/** Kept in `storage.local`, never `sync`: the pairing code stays on this computer. */
export type Settings = { appUrl: string; code: string };

export async function loadSettings(): Promise<Settings> {
  const { settings } = await chrome.storage.local.get<{ settings?: Partial<Settings> }>("settings");
  return { appUrl: settings?.appUrl ?? DEFAULT_APP_URL, code: settings?.code ?? "" };
}

export const saveSettings = (settings: Settings) => chrome.storage.local.set({ settings });
