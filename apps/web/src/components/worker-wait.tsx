"use client";

import { useRouter } from "next/navigation";
import { useEffect } from "react";

// What a screen needs while the background worker does something for it.

/** Reloads the page's data every `ms` while `active`. */
export function useRefreshWhile(active: boolean, ms: number) {
  const router = useRouter();
  useEffect(() => {
    if (!active) return;
    const timer = setInterval(() => router.refresh(), ms);
    return () => clearInterval(timer);
  }, [active, ms, router]);
}

/** For a server-rendered page: put it on the page once. */
export function RefreshWhile({ active, ms }: { active: boolean; ms: number }) {
  useRefreshWhile(active, ms);
  return null;
}

/** For a task nobody has taken up; `purpose` finishes "so it can …". */
export function WorkerStalled({ purpose }: { purpose: string }) {
  return (
    <p role="status" className="text-small text-warn">
      Still waiting for the background worker. Start the app with <code>pnpm dev</code> or{" "}
      <code>pnpm start</code> so it can {purpose}.
    </p>
  );
}
