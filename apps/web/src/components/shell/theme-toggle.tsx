"use client";

import { useEffect, useState } from "react";
import { cn } from "../cn";

type Mode = "system" | "light" | "dark";
const MODES: Mode[] = ["system", "light", "dark"];
const KEY = "theme";

function apply(mode: Mode) {
  const dark =
    mode === "dark" || (mode === "system" && matchMedia("(prefers-color-scheme: dark)").matches);
  document.documentElement.classList.toggle("dark", dark);
}

/** Pair of the inline script in the root layout, which applies the stored mode before paint. */
export function ThemeToggle() {
  const [mode, setMode] = useState<Mode | null>(null);

  useEffect(() => {
    const stored = localStorage.getItem(KEY);
    setMode(stored === "light" || stored === "dark" ? stored : "system");
  }, []);

  useEffect(() => {
    if (mode !== "system") return;
    const query = matchMedia("(prefers-color-scheme: dark)");
    const sync = () => apply("system");
    query.addEventListener("change", sync);
    return () => query.removeEventListener("change", sync);
  }, [mode]);

  function pick(next: Mode) {
    setMode(next);
    if (next === "system") localStorage.removeItem(KEY);
    else localStorage.setItem(KEY, next);
    apply(next);
  }

  return (
    <fieldset className="m-0 flex min-w-0 rounded-sm border border-ink p-0">
      <legend className="sr-only">Theme</legend>
      {MODES.map((m) => (
        <button
          key={m}
          type="button"
          aria-pressed={mode === m}
          onClick={() => pick(m)}
          className={cn(
            "transition-ui min-h-9 flex-1 cursor-pointer border-r border-line px-2 font-mono text-label tracking-[0.06em] uppercase last:border-r-0",
            mode === m ? "bg-ink text-bg" : "bg-surface text-ink-2 hover:bg-surface-2",
          )}
        >
          {m}
        </button>
      ))}
    </fieldset>
  );
}
