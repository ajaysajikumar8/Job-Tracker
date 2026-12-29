"use client";

import { useEffect, useRef } from "react";

const MARK = "trackerForm";
let undo: ReturnType<typeof setTimeout> | undefined;

/**
 * Guards an open form against leaving the page. A history entry makes Back (and a phone's back
 * gesture) close the form rather than leave, and reload or closing the tab warns about typed text.
 */
export function useGuard(onBack: () => void, typed: () => boolean) {
  const latest = useRef({ onBack, typed });
  latest.current = { onBack, typed };

  useEffect(() => {
    const push = () => history.pushState({ ...history.state, [MARK]: true }, "");
    clearTimeout(undo);
    if (!history.state?.[MARK]) push();
    const back = () => {
      push();
      latest.current.onBack();
    };
    const leave = (event: BeforeUnloadEvent) => {
      if (latest.current.typed()) event.preventDefault();
    };
    window.addEventListener("popstate", back);
    window.addEventListener("beforeunload", leave);
    return () => {
      window.removeEventListener("popstate", back);
      window.removeEventListener("beforeunload", leave);
      // Later, so a remount straight away keeps the entry.
      undo = setTimeout(() => history.state?.[MARK] && history.back());
    };
  }, []);
}
