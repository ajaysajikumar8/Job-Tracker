"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { Button } from "../../../../components/ui/button";
import { Field, Textarea } from "../../../../components/ui/field";
import { Select } from "../../../../components/ui/select";
import { useToast } from "../../../../components/ui/toast";
import {
  availableTransitions,
  REJECTION_LABELS,
  STAGE_LABELS,
  type Stage,
} from "../../../../jobs/lifecycle";
import { changeStageAction } from "../actions";

type Props = { jobId: string; applicationId: string; stage: string };

const REASONS = Object.entries(REJECTION_LABELS).map(([value, label]) => ({ value, label }));

/** Moves the application to its next stage, closes it, or reopens a closed one. */
export function StagePanel({ jobId, applicationId, stage }: Props) {
  const router = useRouter();
  const toast = useToast();
  const targets = availableTransitions(stage);
  const reopening = stage === "REJECTED";
  const [to, setTo] = useState<string>(targets[0] ?? "");
  const [reason, setReason] = useState<string>();
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [errors, setErrors] = useState<Record<string, string>>({});

  if (targets.length === 0) return null;

  async function submit() {
    setBusy(true);
    setErrors({});
    const result = await changeStageAction(jobId, applicationId, {
      to,
      ...(to === "REJECTED" && reason ? { rejection_reason: reason } : {}),
      note,
    });
    setBusy(false);
    if (!result.ok) return setErrors(result.errors);
    toast({ title: reopening ? "Reopened" : "Stage updated" });
    setNote("");
    setReason(undefined);
    setTo(availableTransitions(to)[0] ?? "");
    router.refresh();
  }

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-start gap-4">
        <Field label={reopening ? "Reopen as" : "Move to"} className="w-52">
          <Select
            options={targets.map((value) => ({ value, label: STAGE_LABELS[value as Stage] }))}
            value={to}
            onValueChange={setTo}
          />
        </Field>
        {to === "REJECTED" && (
          <Field label="Why it was closed" error={errors.rejection_reason} className="w-60">
            <Select
              options={REASONS}
              value={reason}
              onValueChange={setReason}
              placeholder="Choose a reason"
            />
          </Field>
        )}
      </div>
      <Field
        label="Note"
        hint={
          to === "REJECTED"
            ? "Optional. What happened? It is kept even if you reopen this later."
            : "Optional."
        }
        error={errors.note}
        className="max-w-xl"
      >
        <Textarea value={note} maxLength={1000} onChange={(event) => setNote(event.target.value)} />
      </Field>
      {errors.root && (
        <p role="alert" className="text-body font-semibold text-bad">
          {errors.root}
        </p>
      )}
      <div>
        <Button loading={busy} onClick={submit} variant={to === "REJECTED" ? "danger" : "default"}>
          {reopening ? "Reopen" : to === "REJECTED" ? "Close application" : "Move"}
        </Button>
      </div>
    </div>
  );
}
