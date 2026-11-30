"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { Button } from "../../../../components/ui/button";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogTrigger,
} from "../../../../components/ui/dialog";
import { useToast } from "../../../../components/ui/toast";
import { deleteJobAction } from "../actions";

type Props = {
  jobId: string;
  organization: string;
  title: string;
  stageChanges: number;
  postingChanges: number;
  backHref: string;
};

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

export function DeleteJob({
  jobId,
  organization,
  title,
  stageChanges,
  postingChanges,
  backHref,
}: Props) {
  const router = useRouter();
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();

  async function confirm() {
    setBusy(true);
    setError(undefined);
    const result = await deleteJobAction(jobId);
    if (!result.ok) {
      setError(result.error);
      setBusy(false);
      return;
    }
    toast({ title: "Job deleted" });
    router.push(backHref);
  }

  return (
    <Dialog>
      <DialogTrigger asChild>
        <Button variant="danger">Delete</Button>
      </DialogTrigger>
      <DialogContent
        title="Delete this job?"
        description={`${title} at ${organization} will be removed. This also deletes its application, ${plural(stageChanges, "history entry", "history entries")} and ${plural(postingChanges, "recorded edit", "recorded edits")}. It cannot be undone.`}
        footer={
          <>
            <DialogClose asChild>
              <Button disabled={busy}>Cancel</Button>
            </DialogClose>
            <Button variant="danger" loading={busy} onClick={confirm}>
              Delete job
            </Button>
          </>
        }
      >
        {error && (
          <p role="alert" className="text-body font-semibold text-bad">
            {error}
          </p>
        )}
      </DialogContent>
    </Dialog>
  );
}
