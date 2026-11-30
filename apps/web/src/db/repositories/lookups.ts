import { asc } from "drizzle-orm";
import { refCategories, refDisciplines, refQualificationLevels, refRegions } from "../schema";
import type { Executor } from "./executor";

export type LookupOption = { key: string; label: string; deprecated: boolean };
export type Lookups = {
  /** `kind: "reservation"` rows are the category; `kind: "special"` rows are flags (ADR 0010). */
  categories: (LookupOption & { kind: "reservation" | "special" })[];
  regions: LookupOption[];
  levels: LookupOption[];
  disciplines: LookupOption[];
};

/** Everything the profile form offers. Deprecated rows are included so a stored key still resolves. */
export async function listLookups(db: Executor): Promise<Lookups> {
  const [categories, regions, levels, disciplines] = await Promise.all([
    db.select().from(refCategories).orderBy(asc(refCategories.label)),
    db.select().from(refRegions).orderBy(asc(refRegions.name)),
    db.select().from(refQualificationLevels).orderBy(asc(refQualificationLevels.rank)),
    db.select().from(refDisciplines).orderBy(asc(refDisciplines.name)),
  ]);
  return {
    categories: categories.map((r) => ({
      key: r.key,
      label: r.label,
      kind: r.kind,
      deprecated: r.deprecated,
    })),
    regions: regions.map((r) => ({ key: r.key, label: r.name, deprecated: r.deprecated })),
    levels: levels.map((r) => ({ key: r.key, label: r.label, deprecated: r.deprecated })),
    disciplines: disciplines.map((r) => ({ key: r.key, label: r.name, deprecated: r.deprecated })),
  };
}
