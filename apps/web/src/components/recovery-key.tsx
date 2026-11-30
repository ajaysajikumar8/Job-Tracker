"use client";

import { useEffect, useState } from "react";
import { Button } from "./ui/button";

type State =
  | { kind: "hidden" }
  | { kind: "loading" }
  | { kind: "shown"; key: string }
  | { kind: "error"; message: string };

/** Fetches the key only on click, over POST, so it is never in a page payload or a cached response. */
export function RecoveryKey() {
  const [state, setState] = useState<State>({ kind: "hidden" });
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (!copied) return;
    const timer = setTimeout(() => setCopied(false), 2000);
    return () => clearTimeout(timer);
  }, [copied]);

  async function reveal() {
    setState({ kind: "loading" });
    try {
      const response = await fetch("/api/recovery-key", { method: "POST" });
      const body: { key?: string; error?: string } = await response.json();
      if (!response.ok || !body.key) {
        setState({ kind: "error", message: body.error ?? "Could not read the recovery key." });
        return;
      }
      setState({ kind: "shown", key: body.key });
    } catch {
      setState({ kind: "error", message: "Could not reach the app. Is it still running?" });
    }
  }

  if (state.kind === "shown") {
    return (
      <div className="flex flex-col items-start gap-3">
        <code className="max-w-full rounded-sm border border-ink bg-surface-2 px-3 py-2.5 font-mono text-table break-all">
          {state.key}
        </code>
        <div className="flex flex-wrap gap-2">
          <Button
            onClick={async () => {
              await navigator.clipboard.writeText(state.key);
              setCopied(true);
            }}
          >
            {copied ? "Copied" : "Copy"}
          </Button>
          <Button onClick={() => setState({ kind: "hidden" })}>Hide</Button>
        </div>
      </div>
    );
  }

  return (
    <div className="flex flex-col items-start gap-3">
      <Button loading={state.kind === "loading"} onClick={reveal}>
        Reveal recovery key
      </Button>
      {state.kind === "error" && (
        <p role="alert" className="text-small font-semibold text-bad">
          {state.message}
        </p>
      )}
    </div>
  );
}
