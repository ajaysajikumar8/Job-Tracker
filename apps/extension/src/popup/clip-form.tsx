import type { SECTOR_TYPES, WORK_MODELS } from "@jat/shared/clip";
import { CLIP_LIMITS } from "@jat/shared/limits";
import type { FormEvent, ReactNode } from "react";
import type { Draft, Errors, Field } from "../draft";

const SECTORS: Record<(typeof SECTOR_TYPES)[number], string> = {
  GOVERNMENT: "Government",
  PRIVATE: "Private",
};
const MODELS: Record<(typeof WORK_MODELS)[number], string> = {
  onsite: "On site",
  hybrid: "Hybrid",
  remote: "Remote",
};

function Row({ label, error, children }: { label: string; error?: string; children: ReactNode }) {
  return (
    // biome-ignore lint/a11y/noLabelWithoutControl: the control is the child.
    <label>
      {label}
      {children}
      {error && (
        <span role="alert" className="error">
          {error}
        </span>
      )}
    </label>
  );
}

type Props = {
  draft: Draft;
  errors: Errors;
  busy: boolean;
  onChange(draft: Draft): void;
  onSubmit(): void;
};

export function ClipForm({ draft, errors, busy, onChange, onSubmit }: Props) {
  const bind = (field: Field) => ({
    value: draft.form[field],
    "aria-invalid": errors[field] ? true : undefined,
    onChange: (event: { target: { value: string } }) =>
      onChange({ ...draft, form: { ...draft.form, [field]: event.target.value } }),
  });
  const choices = (options: Record<string, string>) => (
    <>
      <option value="">Not set</option>
      {Object.entries(options).map(([value, label]) => (
        <option key={value} value={value}>
          {label}
        </option>
      ))}
    </>
  );

  function submit(event: FormEvent) {
    event.preventDefault();
    onSubmit();
  }

  return (
    <form onSubmit={submit} noValidate>
      <p className="source" title={draft.sourceUrl}>
        {draft.sourceUrl}
      </p>
      <Row label="Title" error={errors.title}>
        <input {...bind("title")} maxLength={CLIP_LIMITS.title} />
      </Row>
      <Row label="Organisation" error={errors.organization}>
        <input {...bind("organization")} maxLength={CLIP_LIMITS.organization} />
      </Row>
      <div className="pair">
        <Row label="Last date" error={errors.deadline_on}>
          <input type="date" {...bind("deadline_on")} />
        </Row>
        <Row label="Time" error={errors.deadline_time}>
          <input type="time" {...bind("deadline_time")} />
        </Row>
      </div>
      <div className="pair">
        <Row label="Sector" error={errors.sector_type}>
          <select {...bind("sector_type")}>{choices(SECTORS)}</select>
        </Row>
        <Row label="Work model" error={errors.work_model}>
          <select {...bind("work_model")}>{choices(MODELS)}</select>
        </Row>
      </div>
      <div className="pair">
        <Row label="Vacancies" error={errors.vacancies}>
          <input inputMode="numeric" {...bind("vacancies")} />
        </Row>
        <Row label="Reference" error={errors.reference}>
          <input {...bind("reference")} maxLength={CLIP_LIMITS.reference} />
        </Row>
      </div>
      <details open={Boolean(errors.description_text)}>
        <summary>
          Description ({draft.form.description_text.length.toLocaleString()} characters)
        </summary>
        <textarea
          aria-label="Description"
          rows={7}
          {...bind("description_text")}
          maxLength={CLIP_LIMITS.description}
        />
      </details>
      {errors.form && (
        <p role="alert" className="note bad">
          {errors.form}
        </p>
      )}
      <button type="submit" disabled={busy} aria-busy={busy}>
        {busy ? "Sending…" : "Send to Backlog"}
      </button>
    </form>
  );
}
