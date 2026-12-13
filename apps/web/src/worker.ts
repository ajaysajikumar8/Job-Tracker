import { backupFolder } from "./data-dir";
import { DbKeyMismatchError, DbNotFoundError, getDb } from "./db/client";
import { cleanBacklog } from "./db/repositories/backlog";
import { requestScheduledBackup } from "./db/repositories/backups";
import { requestRecomputeIfEngineChanged } from "./db/repositories/eligibility";
import { dropOutdatedVectors, reconcileEmbeddings } from "./db/repositories/embeddings";
import { requestScrape } from "./db/repositories/scraper";
import { loadEnvOrExit } from "./load-env";
import { handlers } from "./worker/handlers";
import { otherWorker, touchHeartbeat } from "./worker/heartbeat";
import { scheduleMaintenance } from "./worker/maintenance";
import { createRunner } from "./worker/runner";

const log = (message: string) => console.log(`[worker] ${message}`);

/** The launcher restarts both processes when either exits with this code. */
const RESTART_EXIT_CODE = 75;

async function main() {
  const env = loadEnvOrExit();
  if (env.DEMO_MODE) {
    log("DEMO_MODE: there is no local database, idling");
    const keepAlive = setInterval(() => {}, 2 ** 30);
    for (const signal of ["SIGINT", "SIGTERM"] as const) {
      process.on(signal, () => {
        clearInterval(keepAlive);
        process.exit(0);
      });
    }
    return;
  }

  const other = await otherWorker();
  if (other !== null) {
    console.error(
      `[worker] Another worker (process ${other}) is already running on this data folder, and two would take each other's tasks. Stop it with: kill ${other}`,
    );
    process.exit(1);
  }

  const { db, client } = await getDb();
  if (await requestRecomputeIfEngineChanged(db)) log("eligibility rules changed: recompute queued");
  if (await dropOutdatedVectors(db))
    log("embedding text changed: old vectors and fit scores cleared");
  const queuedEmbeddings = await reconcileEmbeddings(db);
  if (queuedEmbeddings > 0) log(`${queuedEmbeddings} embeddings queued`);
  const maintenance = scheduleMaintenance(log);
  // A staged restore is swapped in by bootstrap, so the worker asks the launcher to run it again
  // by exiting with code 75, once the restore task has been marked done.
  const runner = createRunner({
    db,
    handlers,
    log,
    heartbeat: touchHeartbeat,
    onRestart: () => {
      log("restore staged: restarting to apply it");
      void shutDown(RESTART_EXIT_CODE);
    },
  });
  runner.start();
  log("started");
  const folder = backupFolder();
  // Work that a clock alone would miss while the machine is off: checked at start and then hourly.
  const catchUp = async () => {
    await cleanBacklog(db)
      .then(({ rejected, deleted }) => {
        if (rejected + deleted > 0) {
          log(`backlog cleanup: items rejected: ${rejected}, old records deleted: ${deleted}`);
        }
      })
      .catch((error: unknown) => log(`could not clean the Backlog: ${String(error)}`));
    if (folder) {
      await requestScheduledBackup(db, folder).catch((error: unknown) =>
        log(`could not check the scheduled backup: ${String(error)}`),
      );
    }
    await requestScrape(db).catch((error: unknown) =>
      log(`could not check the scraper: ${String(error)}`),
    );
  };
  await catchUp();
  const catchUps = setInterval(catchUp, 3_600_000);

  let stopping = false;
  async function shutDown(code: number) {
    if (stopping) return;
    stopping = true;
    clearInterval(catchUps);
    await maintenance.destroy();
    await runner.stop();
    client.close();
    process.exit(code);
  }
  for (const signal of ["SIGINT", "SIGTERM"] as const) {
    process.on(signal, () => void shutDown(0));
  }
}

main().catch((error: unknown) => {
  const userFacing = error instanceof DbKeyMismatchError || error instanceof DbNotFoundError;
  console.error(userFacing ? (error as Error).message : error);
  process.exit(1);
});
