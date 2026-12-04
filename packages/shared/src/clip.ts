import { z } from "zod";
import { CLIP_LIMITS } from "./limits";

// What the app and the browser extension agree on: the shape of a clip (ADR 0007). TypeScript
// source with no build step; each consumer compiles it.

export const SECTOR_TYPES = ["GOVERNMENT", "PRIVATE"] as const;
export const WORK_MODELS = ["onsite", "hybrid", "remote"] as const;

/** A calendar date, `YYYY-MM-DD` (ADR 0004 amendment, 2026-11-16). */
export const dateOnly = z.iso.date();
/** `HH:mm`, local time. */
export const timeOfDay = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/);

/**
 * `backlog_items.candidate`: what a scraper or the clipper found, in the job form's field names.
 * Every field is optional and loose, because a source can miss any of them; Accept checks the
 * strict job form rules. Unknown keys are dropped.
 */
export const backlogCandidateSchema = z.object({
  sector_type: z.enum(SECTOR_TYPES).optional(),
  organization: z.string().max(CLIP_LIMITS.organization).optional(),
  title: z.string().max(CLIP_LIMITS.title).optional(),
  work_model: z.enum(WORK_MODELS).optional(),
  vacancies: z.number().int().min(0).max(CLIP_LIMITS.vacancies).optional(),
  deadline_on: dateOnly.optional(),
  deadline_time: timeOfDay.optional(),
  description_text: z.string().max(CLIP_LIMITS.description).optional(),
  /** The notification's own number, for example "Advt. No. 12/2027". */
  reference: z.string().max(CLIP_LIMITS.reference).optional(),
  /** Other dates the notice names (exam, admit card), kept as the source gave them. */
  other_dates: z
    .array(
      z.strictObject({ label: z.string().min(1).max(CLIP_LIMITS.otherDateLabel), on: dateOnly }),
    )
    .max(CLIP_LIMITS.otherDates)
    .optional(),
});
export type BacklogCandidate = z.infer<typeof backlogCandidateSchema>;

/** The body of `POST /api/clips`. A field the page did not give is left out, never sent blank. */
export const clipPayloadSchema = z.object({
  /** The extension's outbox key. The app does not store it. */
  clip_id: z.uuid(),
  source_url: z.string().min(1).max(CLIP_LIMITS.sourceUrl),
  candidate: backlogCandidateSchema,
});
export type ClipPayload = z.infer<typeof clipPayloadSchema>;
