// The posting fields whose edits are recorded as corrigenda (PHASE-1-PLAN M7). Deliberately a
// short list in code: the embedding, AI-extracted skills and `updated_at` are not tracked.

export type TrackedField =
  | "organization"
  | "title"
  | "work_model"
  | "vacancies"
  | "vacancy_breakdown"
  | "deadline_on"
  | "deadline_time"
  | "source_url"
  | "description_text"
  | "criteria_note"
  | "eligibility_criteria";

/** `long` fields are recorded in full but described without their values. */
export const TRACKED_FIELDS: Record<TrackedField, { label: string; long?: true }> = {
  organization: { label: "Organisation" },
  title: { label: "Job title" },
  work_model: { label: "Work model" },
  vacancies: { label: "Vacancies" },
  vacancy_breakdown: { label: "Vacancies by category", long: true },
  deadline_on: { label: "Last date to apply" },
  deadline_time: { label: "Deadline time" },
  source_url: { label: "Link to the notification" },
  description_text: { label: "Description", long: true },
  criteria_note: { label: "Notes on the criteria", long: true },
  eligibility_criteria: { label: "Eligibility criteria", long: true },
};

/** Stable text for comparing and storing a value: object keys are sorted, so key order never counts. */
export function canonical(value: unknown): string {
  if (value === null || value === undefined) return "null";
  if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
  if (typeof value === "object") {
    const entries = Object.entries(value as Record<string, unknown>)
      .sort(([a], [b]) => (a < b ? -1 : 1))
      .map(([key, inner]) => `${JSON.stringify(key)}:${canonical(inner)}`);
    return `{${entries.join(",")}}`;
  }
  return JSON.stringify(value);
}

const show = (raw: string | null) => {
  const value: unknown = raw === null ? null : JSON.parse(raw);
  return String(value);
};

/** One line for the job page, for example "Last date to apply changed from 2026-03-15 to 2026-04-15". */
export function describeChange(field: string, oldValue: string | null, newValue: string | null) {
  const tracked = TRACKED_FIELDS[field as TrackedField];
  const label = tracked?.label ?? field;
  if (tracked?.long) return `${label} changed`;
  if (oldValue === null) return `${label} set to ${show(newValue)}`;
  if (newValue === null) return `${label} removed (was ${show(oldValue)})`;
  return `${label} changed from ${show(oldValue)} to ${show(newValue)}`;
}
