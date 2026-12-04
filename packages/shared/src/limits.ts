// The longest each clip field may be. Apart from `clip.ts` so the extension's injected script can
// import it without pulling in Zod.
export const CLIP_LIMITS = {
  sourceUrl: 2000,
  organization: 200,
  title: 300,
  description: 50_000,
  reference: 100,
  otherDates: 20,
  otherDateLabel: 100,
  vacancies: 10_000_000,
} as const;
