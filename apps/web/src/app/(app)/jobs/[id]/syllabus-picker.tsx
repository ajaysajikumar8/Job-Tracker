"use client";

import { useState, useTransition } from "react";
import { Field } from "../../../../components/ui/field";
import { Select } from "../../../../components/ui/select";
import { setJobSyllabusAction } from "../actions";

const NONE = "none";

type Props = {
  jobId: string;
  value: string | null;
  choices: { value: string; label: string }[];
};

export function SyllabusPicker({ jobId, value, choices }: Props) {
  const [busy, startTransition] = useTransition();
  const [error, setError] = useState<string>();

  function pick(next: string) {
    setError(undefined);
    startTransition(async () => {
      const result = await setJobSyllabusAction(jobId, next === NONE ? null : next);
      if (!result.ok) setError(result.error);
    });
  }

  return (
    <Field label="Syllabus" error={error} className="w-full max-w-sm">
      <Select
        options={[{ value: NONE, label: "None" }, ...choices]}
        value={value ?? NONE}
        onValueChange={pick}
        disabled={busy}
      />
    </Field>
  );
}
