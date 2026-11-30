import { z } from "zod";
import { CATEGORY_KINDS, REGION_KINDS } from "../schema";
import categoriesJson from "./data/categories.json";
import disciplinesJson from "./data/disciplines.json";
import qualificationLevelsJson from "./data/qualification-levels.json";
import regionsJson from "./data/regions.json";

// Seeded keys are permanent. The per-file prefix also rules out `custom:` (ADR 0010), which is
// reserved for user-added rows.
const keyOf = (prefixes: string) => z.string().regex(new RegExp(`^(${prefixes}):[a-z0-9_]+$`));

const categories = z.array(
  z.strictObject({
    key: keyOf("cat|special"),
    label: z.string().min(1),
    kind: z.enum(CATEGORY_KINDS),
  }),
);
const regions = z.array(
  z.strictObject({ key: keyOf("reg"), name: z.string().min(1), kind: z.enum(REGION_KINDS) }),
);
const qualificationLevels = z.array(
  z.strictObject({
    key: keyOf("lvl"),
    rank: z.number().int().positive(),
    label: z.string().min(1),
  }),
);
const disciplines = z.array(
  z.strictObject({
    key: keyOf("disc"),
    name: z.string().min(1),
    parentKey: keyOf("disc").nullable(),
  }),
);

const seedDataSchema = z.strictObject({ categories, regions, qualificationLevels, disciplines });
export type SeedData = z.infer<typeof seedDataSchema>;

/** Cross-row rules that a per-row schema cannot see. Returns readable problems; empty means valid. */
export function checkSeedData(data: SeedData): string[] {
  const problems: string[] = [];
  const lists = {
    categories: data.categories,
    regions: data.regions,
    qualificationLevels: data.qualificationLevels,
    disciplines: data.disciplines,
  };
  for (const [name, rows] of Object.entries(lists)) {
    const seen = new Set<string>();
    for (const { key } of rows) {
      if (seen.has(key)) problems.push(`${name}: duplicate key ${key}`);
      seen.add(key);
    }
  }

  const ranks = new Set<number>();
  for (const { key, rank } of data.qualificationLevels) {
    if (ranks.has(rank)) problems.push(`qualificationLevels: ${key} repeats rank ${rank}`);
    ranks.add(rank);
  }

  const parentOf = new Map(data.disciplines.map((d) => [d.key, d.parentKey]));
  for (const [key, parent] of parentOf) {
    if (parent !== null && !parentOf.has(parent)) {
      problems.push(`disciplines: ${key} has unknown parent ${parent}`);
    }
  }
  for (const start of parentOf.keys()) {
    const path = new Set<string>();
    for (let k: string | null | undefined = start; k; k = parentOf.get(k)) {
      if (path.has(k)) {
        problems.push(`disciplines: ${start} is part of a parent cycle`);
        break;
      }
      path.add(k);
    }
  }
  return problems;
}

/** Validates raw seed data: shape first, then cross-row rules. Throws with every problem listed. */
export function parseSeedData(raw: unknown): SeedData {
  const data = seedDataSchema.parse(raw);
  const problems = checkSeedData(data);
  if (problems.length > 0) {
    throw new Error(`Invalid seed data:\n${problems.map((p) => `  - ${p}`).join("\n")}`);
  }
  return data;
}

/** The JSON shipped with the app. */
export const loadSeedData = (): SeedData =>
  parseSeedData({
    categories: categoriesJson,
    regions: regionsJson,
    qualificationLevels: qualificationLevelsJson,
    disciplines: disciplinesJson,
  });
