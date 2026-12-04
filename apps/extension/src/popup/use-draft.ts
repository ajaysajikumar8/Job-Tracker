import { useCallback, useEffect, useState } from "react";
import { type Draft, draftKey, isWebAddress, toForm } from "../draft";
import { readPage } from "../read-page";

type Tab = { id: number; url: string; title?: string };

/** The tab the user was on when the popup opened. */
async function currentTab(): Promise<Tab | null> {
  const window = await chrome.windows.getLastFocused({ windowTypes: ["normal"] });
  const [tab] = await chrome.tabs.query({ active: true, windowId: window.id });
  return tab?.id !== undefined && isWebAddress(tab.url)
    ? { id: tab.id, url: tab.url, title: tab.title }
    : null;
}

async function freshDraft(tab: Tab): Promise<Draft> {
  const { sourceUrl, candidate, readable } = await readPage(tab);
  return {
    id: crypto.randomUUID(),
    sourceUrl,
    readable,
    form: toForm(candidate),
    otherDates: candidate.other_dates,
  };
}

export type DraftState =
  | { status: "loading" }
  | { status: "failed" }
  /** A browser page or a local file. */
  | { status: "no_page" }
  | { status: "ready"; draft: Draft };

/**
 * The draft for the current tab. It is kept in `storage.session`, so closing the popup loses
 * nothing; the page is only read again when there is no draft, or when asked.
 */
export function useDraft() {
  const [state, setState] = useState<DraftState>({ status: "loading" });
  const [key, setKey] = useState("");

  const load = useCallback(async (reread: boolean) => {
    setState({ status: "loading" });
    try {
      const tab = await currentTab();
      if (!tab) return setState({ status: "no_page" });
      const name = draftKey(tab.id, tab.url);
      const saved = reread ? undefined : (await chrome.storage.session.get(name))[name];
      const draft = (saved as Draft | undefined) ?? (await freshDraft(tab));
      setKey(name);
      setState({ status: "ready", draft });
      await chrome.storage.session.set({ [name]: draft });
    } catch {
      setState({ status: "failed" });
    }
  }, []);

  useEffect(() => {
    load(false);
  }, [load]);

  return {
    state,
    reread: () => load(true),
    edit(draft: Draft) {
      setState({ status: "ready", draft });
      chrome.storage.session.set({ [key]: draft }).catch(() => {});
    },
    /** Once the outbox has the clip, the draft has done its job. */
    forget: () => chrome.storage.session.remove(key),
  };
}
