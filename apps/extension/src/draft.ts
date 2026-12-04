import { type BacklogCandidate, type ClipPayload, clipPayloadSchema } from "@jat/shared/clip";

// The popup's form: every field as text, turned back into a clip when the user confirms.

export const FIELDS = [
  "title",
  "organization",
  "sector_type",
  "work_model",
  "vacancies",
  "deadline_on",
  "deadline_time",
  "reference",
  "description_text",
] as const;

export type Field = (typeof FIELDS)[number];
export type Form = Record<Field, string>;
export type Errors = Partial<Record<Field | "form", string>>;

export type Draft = {
  /** Kept from the first read, so sending the same draft twice is one clip in the outbox. */
  id: string;
  sourceUrl: string;
  readable: boolean;
  form: Form;
  otherDates?: BacklogCandidate["other_dates"];
};

export const toForm = (candidate: BacklogCandidate): Form =>
  Object.fromEntries(FIELDS.map((field) => [field, String(candidate[field] ?? "")])) as Form;

/** Only web pages have an address the app can know a job by. */
export const isWebAddress = (url: string | undefined): url is string =>
  /^https?:\/\//i.test(url ?? "");

export const draftKey = (tabId: number, url: string) => `draft:${tabId}:${url}`;

const MESSAGES: Partial<Record<string, string>> = {
  deadline_on: "Use a real date.",
  deadline_time: "Use a time such as 17:00.",
  vacancies: "Use a whole number.",
  source_url: "This page's address is too long to clip.",
};

/** A waiting clip taken back into the form. Sending it again replaces the waiting one. */
export const fromPayload = ({ clip_id, source_url, candidate }: ClipPayload): Draft => ({
  id: clip_id,
  sourceUrl: source_url,
  readable: true,
  form: toForm(candidate),
  otherDates: candidate.other_dates,
});

/** A field left blank is left out. Checked with the same schema the app checks with. */
export function toPayload(
  draft: Draft,
): { ok: true; payload: ClipPayload } | { ok: false; errors: Errors } {
  const filled: Record<string, string | number> = {};
  for (const field of FIELDS) {
    const value = draft.form[field].trim();
    if (!value) continue;
    filled[field] = field === "vacancies" && /^\d+$/.test(value) ? Number(value) : value;
  }
  const parsed = clipPayloadSchema.safeParse({
    clip_id: draft.id,
    source_url: draft.sourceUrl,
    candidate: { ...filled, other_dates: draft.otherDates },
  });
  const errors: Errors = {};
  if (!filled.title && !filled.organization) errors.title = "Give a title or an organisation.";
  if (filled.deadline_time && !filled.deadline_on) errors.deadline_on = "A time needs a date.";
  for (const issue of parsed.error?.issues ?? []) {
    const field = String(issue.path.at(-1) ?? "form");
    const key = (FIELDS as readonly string[]).includes(field) ? (field as Field) : "form";
    errors[key] ??= MESSAGES[field] ?? "This value is not valid.";
  }
  return parsed.success && Object.keys(errors).length === 0
    ? { ok: true, payload: parsed.data }
    : { ok: false, errors };
}
