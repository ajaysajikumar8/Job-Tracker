import { sql } from "drizzle-orm";
import type { LibSQLDatabase } from "drizzle-orm/libsql";
import { readMigrationFiles } from "drizzle-orm/migrator";
import type * as schema from "./schema";

const MIGRATIONS_TABLE = "__drizzle_migrations";

/** The parts of Drizzle's libsql session the official migrator also uses; they are not in its public types. */
type Session = {
  run: (query: unknown) => Promise<unknown>;
  migrate: (statements: unknown[]) => Promise<unknown>;
};
const sessionOf = (db: LibSQLDatabase<typeof schema>) =>
  (db as unknown as { session: Session }).session;

/**
 * Applies only the first `count` migrations to a database that has none, using the same journal
 * table as Drizzle's own migrator. Restore uses it to rebuild the schema an older backup was made
 * with; the normal `migrate()` then carries it forward (ADR 0004 amendment, 2026-11-21). The
 * `db.session.migrate` batch is Drizzle internals, so `migrate-to.test.ts` guards it, and
 * `drizzle-orm` is pinned.
 */
export async function migrateTo(
  db: LibSQLDatabase<typeof schema>,
  migrationsFolder: string,
  count: number,
): Promise<void> {
  const migrations = readMigrationFiles({ migrationsFolder });
  if (count > migrations.length) {
    throw new RangeError(`Asked for ${count} migrations but only ${migrations.length} exist.`);
  }
  await sessionOf(db).run(sql`
    CREATE TABLE IF NOT EXISTS ${sql.identifier(MIGRATIONS_TABLE)} (
      id SERIAL PRIMARY KEY,
      hash text NOT NULL,
      created_at numeric
    )
  `);
  const statements = migrations
    .slice(0, count)
    .flatMap((migration) => [
      ...migration.sql.map((statement) => db.run(sql.raw(statement))),
      db.run(
        sql`INSERT INTO ${sql.identifier(MIGRATIONS_TABLE)} ("hash", "created_at") VALUES(${migration.hash}, ${migration.folderMillis})`,
      ),
    ]);
  await sessionOf(db).migrate(statements);
}
