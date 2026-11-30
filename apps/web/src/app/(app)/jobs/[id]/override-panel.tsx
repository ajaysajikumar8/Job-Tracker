"use client";

import { useState } from "react";
import { Button } from "../../../../components/ui/button";
import { Field, Textarea } from "../../../../components/ui/field";
import { Select } from "../../../../components/ui/select";
import { useToast } from "../../../../components/ui/toast";
import { setOverrideAction } from "../actions";

type Props = {
  jobId: string;
  applicationId: string;
  override: "eligible" | "ineligible" | null;
  note: string | null;
};

const CHOICES = [
  { value: "eligible", label: "Eligible" },
  { value: "ineligible", label: "Ineligible" },
];

/** The user's own verdict, for notices the rule model cannot express. A recompute never changes it. */
export function OverridePanel({ jobId, applicationId, override, note }: Props) {
  const toast = useToast();
  const [choice, setChoice] = useState<string>(override ?? "eligible");
  const [text, setText] = useState(note ?? "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();

  async function submit(input: unknown, done: string) {
    setBusy(true);
    setError(undefined);
    const result = await setOverrideAction(jobId, applicationId, input);
    setBusy(false);
    if (!result.ok) return setError(result.error);
    toast({ title: done });
  }

  return (
    <div className="flex flex-col gap-3 border-t border-line pt-4">
      <h3 className="font-mono text-label tracking-widest text-ink-3 uppercase">
        Your own verdict
      </h3>
      {override && (
        <p className="text-body">
          Overridden to <strong>{override === "eligible" ? "Eligible" : "Ineligible"}</strong>
          {note ? `: ${note}` : ""}. The checks above still show what the rules said.
        </p>
      )}
      <div className="flex flex-wrap items-start gap-3">
        <Field label="Override to" className="w-44">
          <Select options={CHOICES} value={choice} onValueChange={setChoice} />
        </Field>
        <Field label="Why" error={error} className="min-w-64 flex-1">
          <Textarea
            value={text}
            maxLength={500}
            onChange={(event) => setText(event.target.value)}
          />
        </Field>
      </div>
      <div className="flex gap-3">
        <Button
          loading={busy}
          onClick={() => submit({ override: choice, note: text }, "Override saved")}
        >
          {override ? "Update override" : "Set override"}
        </Button>
        {override && (
          <Button
            disabled={busy}
            onClick={() => {
              setText("");
              void submit({ override: null }, "Override removed");
            }}
          >
            Remove override
          </Button>
        )}
      </div>
    </div>
  );
}
