"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { seed } from "../../local/records";
import { type LocalState, UnreadableStateError } from "../../local/schema";
import { discardDamaged, keepReadable, updateState } from "../../local/store";

export type Update = (change: (state: LocalState) => LocalState) => Promise<LocalState>;

/** The stored state, seeded on first open and reread when another tab changes it. */
export function useLocalState() {
  const [state, setState] = useState<LocalState | null>(null);
  const [problem, setProblem] = useState<"unavailable" | "newer" | "damaged">();
  const channel = useRef<BroadcastChannel>(null);

  const load = useCallback(() => {
    setProblem(undefined);
    updateState((held) => seed(held, Date.now())).then(setState, (error) => {
      if (!(error instanceof UnreadableStateError)) return setProblem("unavailable");
      setProblem(error.newer ? "newer" : "damaged");
    });
  }, []);

  useEffect(() => {
    load();
    const others = new BroadcastChannel("job-tracker");
    others.onmessage = load;
    channel.current = others;
    // An installed app is resumed rather than reopened: reread, which also moves "today" on.
    const resume = () => document.visibilityState === "visible" && load();
    document.addEventListener("visibilitychange", resume);
    window.addEventListener("pageshow", resume);
    return () => {
      others.close();
      document.removeEventListener("visibilitychange", resume);
      window.removeEventListener("pageshow", resume);
    };
  }, [load]);

  const update = useCallback<Update>(async (change) => {
    const next = await updateState(change);
    setState(next);
    channel.current?.postMessage("changed");
    return next;
  }, []);

  /** A way out of damaged data: keep what can be read, or delete it all. */
  const repair = useCallback(
    async (keep: boolean) => {
      await (keep ? keepReadable() : discardDamaged());
      channel.current?.postMessage("changed");
      load();
    },
    [load],
  );

  return { state, problem, retry: load, repair, update };
}
