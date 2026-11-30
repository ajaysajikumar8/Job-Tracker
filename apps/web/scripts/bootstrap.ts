import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { dataDir } from "../src/data-dir";
import { bootstrapDatabase, MigrationFailedError } from "../src/db/bootstrap";
import { DbKeyMismatchError, DbNotFoundError, openDatabase } from "../src/db/client";
import { seedLookups } from "../src/db/seed/seed";
import { EnvError } from "../src/env";
import { loadEnv } from "../src/load-env";

/** Errors whose message is written for the user and needs no stack trace. */
export const isUserFacingError = (error: unknown) =>
  error instanceof EnvError ||
  error instanceof DbKeyMismatchError ||
  error instanceof DbNotFoundError ||
  error instanceof MigrationFailedError;

/**
 * Runs before web and worker start (launcher, `pnpm bootstrap`, the Docker entrypoint): validate env,
 * apply a staged restore, migrate, seed. In DEMO_MODE there is no local database, so nothing is written.
 */
export async function bootstrap(): Promise<void> {
  const env = loadEnv();
  if (env.DEMO_MODE) return;

  const { notices } = await bootstrapDatabase({
    dataDir: dataDir(),
    key: env.RECOVERY_KEY,
    migrationsFolder: fileURLToPath(new URL("../drizzle", import.meta.url)),
  });
  for (const notice of notices) console.warn(`[bootstrap] WARNING: ${notice.message}`);
}

/** `pnpm seed`: refresh the lookup tables only. The database must already exist. */
async function seedOnly(): Promise<void> {
  const env = loadEnv();
  if (env.DEMO_MODE) return;

  const database = await openDatabase({
    path: join(dataDir(), "app.db"),
    key: env.RECOVERY_KEY,
    create: false,
  });
  try {
    const summary = await seedLookups(database);
    console.log(
      `[seed] inserted ${summary.inserted}, updated ${summary.updated}, deprecated ${summary.deprecated}`,
    );
  } finally {
    database.client.close();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  (process.argv[2] === "seed" ? seedOnly() : bootstrap()).catch((error: unknown) => {
    console.error(isUserFacingError(error) ? (error as Error).message : error);
    process.exit(1);
  });
}
