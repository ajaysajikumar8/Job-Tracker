import { isHeartbeatFresh } from "../../worker/heartbeat";

/**
 * True when tasks are due but no worker is picking them up. A fresh heartbeat file answers the
 * common case with one `stat` and no database. With nothing due there is nothing to warn about,
 * which also keeps the banner away during the first seconds after start-up. The database code is
 * loaded only on the stalled path.
 */
export async function getWorkerStalled(): Promise<boolean> {
  if (await isHeartbeatFresh()) return false;
  const [{ getDb }, { hasDueTask }] = await Promise.all([import("../client"), import("./tasks")]);
  const { db } = await getDb();
  return hasDueTask(db);
}
