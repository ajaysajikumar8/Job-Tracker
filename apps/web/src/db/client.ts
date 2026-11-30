import { existsSync, mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { type Client, createClient, LibsqlError } from "@libsql/client";
import { drizzle, type LibSQLDatabase } from "drizzle-orm/libsql";
import { dataDir } from "../data-dir";
import { parseEnv } from "../env";
import * as schema from "./schema";
import { serializeClient } from "./serialize";

export class DbKeyMismatchError extends Error {
  override name = "DbKeyMismatchError";
  constructor() {
    super("RECOVERY_KEY does not match this database\n(or the database file is corrupt)");
  }
}

export class DbNotFoundError extends Error {
  override name = "DbNotFoundError";
  constructor() {
    super("Database file not found. Run the bootstrap step first (pnpm bootstrap).");
  }
}

export type Database = { client: Client; db: LibSQLDatabase<typeof schema> };

const BUSY_TIMEOUT_MS = 5000;

type OpenOptions = {
  path: string;
  key: string;
  /** Only bootstrap creates the file. Everyone else must find it already there. */
  create: boolean;
};

/**
 * A wrong key and a corrupt file both fail with SQLITE_NOTADB, and libsql creates a missing file
 * when it connects, so existence is checked first: a wrong key can never create a database.
 * foreign_keys and busy_timeout hold on every pooled connection (libsql default and `timeout`),
 * which client.test.ts asserts; WAL is stored in the file.
 */
export async function openDatabase({ path, key, create }: OpenOptions): Promise<Database> {
  if (!existsSync(path)) {
    if (!create) throw new DbNotFoundError();
    mkdirSync(dirname(path), { recursive: true });
  }

  const client = serializeClient(
    createClient({ url: `file:${path}`, encryptionKey: key, timeout: BUSY_TIMEOUT_MS }),
    BUSY_TIMEOUT_MS,
  );
  try {
    // First real read: this is where a wrong key surfaces.
    await client.execute("PRAGMA journal_mode = WAL");
  } catch (error) {
    client.close();
    if (error instanceof LibsqlError && error.code === "SQLITE_NOTADB") {
      throw new DbKeyMismatchError();
    }
    throw error;
  }
  return { client, db: drizzle(client, { schema }) };
}

const defaultDbPath = () => join(dataDir(), "app.db");

const globalForDb = globalThis as typeof globalThis & { __appDb?: Promise<Database> };

/** One connection pool per process, kept on globalThis so Next.js dev HMR does not reopen it. */
export function getDb(path: string = defaultDbPath()): Promise<Database> {
  if (!globalForDb.__appDb) {
    const env = parseEnv(process.env);
    if (env.DEMO_MODE) throw new Error("The local database is not used in DEMO_MODE");
    const opening = openDatabase({ path, key: env.RECOVERY_KEY, create: false });
    opening.catch(() => {
      if (globalForDb.__appDb === opening) globalForDb.__appDb = undefined;
    });
    globalForDb.__appDb = opening;
  }
  return globalForDb.__appDb;
}
