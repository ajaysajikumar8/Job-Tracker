/**
 * The fit score (ADR 0005 amendments, 2026-11-29, 2026-11-30 and 2026-12-13): cosine similarity between the
 * profile vector and a job vector, stretched between what unrelated jobs score (the floor) and what
 * a strong match scores (the ceiling). Raw cosine is compressed (unrelated text still scores about
 * 0.6), so it is never shown as a percentage. The result is a ranking aid.
 */

/** Bump when the formula or a calibration changes: scores made with an older version show as stale. */
export const FIT_VERSION = "fit-2";

export type Calibration = { floor: number; ceiling: number };

/** Measured per model: another model spreads its scores differently. */
const CALIBRATIONS: Readonly<Record<string, Calibration>> = {
  "nomic-embed-text": { floor: 0.6, ceiling: 0.85 },
};

/** Used for a model that has not been measured. The screen says so. */
const FALLBACK: Calibration = { floor: 0.6, ceiling: 0.85 };

/** "nomic-embed-text:latest" and "nomic-embed-text" are the same model. */
const baseName = (model: string) => model.split(":")[0] ?? model;

export function calibrationFor(model: string): Calibration & { calibrated: boolean } {
  const known = CALIBRATIONS[baseName(model)];
  return { ...(known ?? FALLBACK), calibrated: known !== undefined };
}

/** True cosine, so a provider that does not return unit-length vectors scores the same. */
export function cosineSimilarity(a: readonly number[], b: readonly number[]): number {
  let dot = 0;
  let normA = 0;
  let normB = 0;
  for (let i = 0; i < a.length; i++) {
    const x = a[i] ?? 0;
    const y = b[i] ?? 0;
    dot += x * y;
    normA += x * x;
    normB += y * y;
  }
  return normA === 0 || normB === 0 ? 0 : dot / Math.sqrt(normA * normB);
}

/** 0 to 100, to one decimal. */
export function fitFromCosine(cosine: number, model: string): number {
  const { floor, ceiling } = calibrationFor(model);
  const scaled = ((cosine - floor) / (ceiling - floor)) * 100;
  return Math.round(Math.min(100, Math.max(0, scaled)) * 10) / 10;
}
