import { eq } from "drizzle-orm";
import type { SQLiteColumn, SQLiteTable } from "drizzle-orm/sqlite-core";
import type { Database } from "../client";
import { requestRecompute } from "../repositories/eligibility";
import { refCategories, refDisciplines, refQualificationLevels, refRegions } from "../schema";
import { loadSeedData, type SeedData } from "./data";

type LookupTable = SQLiteTable & { key: SQLiteColumn; isCustom: SQLiteColumn };
type Tx = Parameters<Parameters<Database["db"]["transaction"]>[0]>[0];
type Row = Record<string, unknown> & { key: string; deprecated: boolean };

export type SeedSummary = { inserted: number; updated: number; deprecated: number };

/**
 * Brings the four lookup tables in line with the seed data (ADR 0010): insert missing rows, update
 * changed rows in place, deprecate rows no longer seeded, un-deprecate rows that reappear. Custom rows
 * are never read or written. Everything runs in one write transaction, so concurrent runs queue up
 * on busy_timeout and the second one finds nothing left to do. If anything changed, one
 * `recompute_eligibility` task is queued in the same transaction.
 */
export async function seedLookups(
  { db }: Pick<Database, "db">,
  data: SeedData = loadSeedData(),
): Promise<SeedSummary> {
  const specs: { table: LookupTable; fields: string[]; rows: Record<string, unknown>[] }[] = [
    { table: refCategories, fields: ["label", "kind"], rows: data.categories },
    { table: refRegions, fields: ["name", "kind"], rows: data.regions },
    { table: refQualificationLevels, fields: ["rank", "label"], rows: data.qualificationLevels },
    { table: refDisciplines, fields: ["name", "parentKey"], rows: data.disciplines },
  ];

  return db.transaction(async (tx) => {
    const summary: SeedSummary = { inserted: 0, updated: 0, deprecated: 0 };
    for (const spec of specs) await syncTable(tx, spec, summary);

    if (summary.inserted + summary.updated + summary.deprecated > 0) {
      await requestRecompute(tx, { report: true });
    }
    return summary;
  });
}

async function syncTable(
  tx: Tx,
  {
    table,
    fields,
    rows,
  }: { table: LookupTable; fields: string[]; rows: Record<string, unknown>[] },
  summary: SeedSummary,
) {
  const existing = (await tx.select().from(table).where(eq(table.isCustom, false))) as Row[];
  const byKey = new Map(existing.map((row) => [row.key, row]));
  const seeded = new Set<string>();

  for (const seed of rows) {
    const key = seed.key as string;
    seeded.add(key);
    const current = byKey.get(key);
    const values = Object.fromEntries(fields.map((f) => [f, seed[f]]));
    if (!current) {
      await tx
        .insert(table)
        .values({ key, ...values, deprecated: false, isCustom: false } as never);
      summary.inserted++;
    } else if (current.deprecated || fields.some((f) => current[f] !== seed[f])) {
      await tx
        .update(table)
        .set({ ...values, deprecated: false } as never)
        .where(eq(table.key, key));
      summary.updated++;
    }
  }

  for (const [key, current] of byKey) {
    if (seeded.has(key) || current.deprecated) continue;
    await tx
      .update(table)
      .set({ deprecated: true } as never)
      .where(eq(table.key, key));
    summary.deprecated++;
  }
}
