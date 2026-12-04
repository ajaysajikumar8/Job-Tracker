import { useEffect, useState } from "react";
import type { Entry } from "../outbox";
import { loadOutbox, OUTBOX_KEY } from "../outbox-store";

/** The waiting clips, kept up to date while the popup is open. Read only: the worker writes. */
export function useOutbox() {
  const [entries, setEntries] = useState<Entry[]>([]);
  useEffect(() => {
    const refresh = () => loadOutbox().then(setEntries, () => {});
    const changed = (changes: Record<string, unknown>, area: string) => {
      if (area === "local" && OUTBOX_KEY in changes) refresh();
    };
    chrome.storage.onChanged.addListener(changed);
    refresh();
    return () => chrome.storage.onChanged.removeListener(changed);
  }, []);
  return entries;
}
