import type { ResultSet } from "@libsql/client";
import type { BaseSQLiteDatabase } from "drizzle-orm/sqlite-core";
import type * as schema from "../schema";

/** The `db` or the `tx` inside `db.transaction()`. Repository functions accept either. */
export type Executor = BaseSQLiteDatabase<"async", ResultSet, typeof schema>;
