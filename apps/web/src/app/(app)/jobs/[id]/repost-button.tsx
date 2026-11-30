"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { Button } from "../../../../components/ui/button";
import { useToast } from "../../../../components/ui/toast";
import { repostJobAction } from "../actions";

/** Starts a new attempt at a rejected posting, then opens it so the new deadline can be entered. */
export function RepostButton({ jobId }: { jobId: string }) {
  const router = useRouter();
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();

  async function repost() {
    setBusy(true);
    setError(undefined);
    const result = await repostJobAction(jobId);
    if (!result.ok) {
      setError(result.error);
      setBusy(false);
      return;
    }
    toast({ title: "New attempt created" });
    router.push(`/jobs/${result.id}/edit`);
  }

  return (
    <div className="flex flex-col items-start gap-2">
      <Button variant="accent" loading={busy} onClick={repost}>
        Apply again
      </Button>
      <p className="text-small text-ink-2">
        Starts a new posting from this one. Enter its new dates next.
      </p>
      {error && (
        <p role="alert" className="text-body font-semibold text-bad">
          {error}
        </p>
      )}
    </div>
  );
}
