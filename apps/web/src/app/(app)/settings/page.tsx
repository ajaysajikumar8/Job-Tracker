import { connection } from "next/server";
import type { ReactNode } from "react";
import { listBackups, listPreRestore } from "../../../backup/files";
import { restoreState } from "../../../backup/restore-state";
import { AiSettings } from "../../../components/ai-settings";
import { PageHeader } from "../../../components/page-header";
import { RecoveryKey } from "../../../components/recovery-key";
import { RestoreSection } from "../../../components/restore-section";
import { Empty, ErrorState } from "../../../components/ui/data-states";
import { backupFolder, dataDir } from "../../../data-dir";
import {
  loadAiConfigView,
  loadBackupTask,
  loadClipTokenCreatedAt,
  loadEmbeddingStatus,
  loadRestoreTask,
  loadScheduledBackup,
  loadScraper,
} from "../../../db/repositories/bound";
import {
  anyActive,
  isScraperOn,
  isStalled,
  STALLED_AFTER_MS,
} from "../../../db/repositories/scraper";
import { isDemo } from "../../../demo";
import { BackupButton } from "./backup-button";
import { ClipperPairing } from "./clipper-pairing";
import { ScheduledBackups } from "./scheduled-backups";
import { ScraperForm } from "./scraper-form";
import { ScraperRuns } from "./scraper-status";

export const metadata = { title: "Settings · Job Application Tracker" };

const DAY_MS = 86_400_000;

const formatSize = (bytes: number) =>
  bytes < 1024 * 1024
    ? `${Math.max(1, Math.round(bytes / 1024))} KB`
    : `${(bytes / 1024 / 1024).toFixed(1)} MB`;

export default async function SettingsPage() {
  await connection();
  return (
    <>
      <PageHeader
        label="You"
        title="Settings"
        description="Recovery, AI, job sources, the clipper and privacy."
      />
      <div className="flex max-w-2xl flex-col gap-12">
        {!isDemo() && (
          <section aria-labelledby="key-heading" className="flex flex-col gap-3">
            <h2 id="key-heading" className="font-display text-title font-bold tracking-[-0.03em]">
              Recovery key
            </h2>
            <p className="text-body text-ink-2">
              Encrypts your database and your backups. Keep a copy outside this computer: without
              it, nothing can be recovered.
            </p>
            <RecoveryKey />
          </section>
        )}
        <AiSection />
        <ScraperSection />
        <ClipperSection />
        <DataAndPrivacy />
      </div>
    </>
  );
}

async function AiSection() {
  const heading = (
    <h2 id="ai-heading" className="font-display text-title font-bold tracking-[-0.03em]">
      AI (optional)
    </h2>
  );
  if (process.env.DEMO_MODE === "1") {
    return (
      <section aria-labelledby="ai-heading" className="flex flex-col gap-3">
        {heading}
        <Empty title="Not available in the demo">The demo makes no AI calls.</Empty>
      </section>
    );
  }
  let view: Awaited<ReturnType<typeof loadAiConfigView>>;
  let embeddings: Awaited<ReturnType<typeof loadEmbeddingStatus>>;
  try {
    [view, embeddings] = await Promise.all([loadAiConfigView(), loadEmbeddingStatus()]);
  } catch {
    return (
      <section aria-labelledby="ai-heading" className="flex flex-col gap-3">
        {heading}
        <ErrorState>The AI settings could not be read.</ErrorState>
      </section>
    );
  }
  return (
    <section aria-labelledby="ai-heading" className="flex flex-col gap-4">
      {heading}
      <AiSettings key={JSON.stringify(view)} view={view} embeddings={embeddings} />
    </section>
  );
}

async function ScraperSection() {
  const frame = (children: ReactNode) => (
    <section aria-labelledby="scraper-heading" className="flex flex-col gap-3">
      <h2 id="scraper-heading" className="font-display text-title font-bold tracking-[-0.03em]">
        Job scraper
      </h2>
      {children}
    </section>
  );
  if (process.env.DEMO_MODE === "1") {
    return frame(<Empty title="Not available in the demo">The demo fetches nothing.</Empty>);
  }
  let scraper: Awaited<ReturnType<typeof loadScraper>>;
  try {
    scraper = await loadScraper();
  } catch {
    return frame(<ErrorState>The scraper's settings could not be read.</ErrorState>);
  }
  const {
    settings = { enabled: false, keywords: [], sources: ["freejobalert"] },
    runs,
    latest,
    heldUntil,
  } = scraper;
  const now = Date.now();
  return frame(
    <>
      <p className="text-body text-ink-2">
        Once a day, or when you choose Check now, this computer looks in the places you choose below
        for openings that match your keywords and puts them in the Backlog. It is off until you
        switch it on. A found item you leave waiting is rejected once its last date has passed, or
        after 60 days if it has none.
      </p>
      <ScraperForm
        key={JSON.stringify(settings)}
        saved={settings}
        running={anyActive(latest)}
        heldUntil={heldUntil}
        // Only a run nobody has taken up points to a missing worker: a run itself takes minutes.
        stalled={isStalled(latest, now)}
      />
      <ScraperRuns
        runs={runs}
        latest={latest}
        on={isScraperOn(scraper.settings)}
        keywords={settings.keywords}
        now={now}
      />
    </>,
  );
}

async function ClipperSection() {
  const frame = (children: ReactNode) => (
    <section aria-labelledby="clipper-heading" className="flex flex-col gap-3">
      <h2 id="clipper-heading" className="font-display text-title font-bold tracking-[-0.03em]">
        Browser clipper
      </h2>
      {children}
    </section>
  );
  if (process.env.DEMO_MODE === "1") {
    return frame(<Empty title="Not available in the demo">The demo accepts no clips.</Empty>);
  }
  let createdAt: number | null;
  try {
    createdAt = await loadClipTokenCreatedAt();
  } catch {
    return frame(<ErrorState>The pairing status could not be read.</ErrorState>);
  }
  return frame(
    <ClipperPairing
      pairedSince={createdAt === null ? null : new Date(createdAt).toLocaleDateString()}
    />,
  );
}

async function DataAndPrivacy() {
  const heading = (
    <h2 id="data-heading" className="font-display text-title font-bold tracking-[-0.03em]">
      Data and privacy
    </h2>
  );
  if (process.env.DEMO_MODE === "1") {
    return (
      <section aria-labelledby="data-heading" className="flex flex-col gap-3">
        {heading}
        <Empty title="Not available in the demo">The demo holds no data to back up.</Empty>
      </section>
    );
  }

  const dir = dataDir();
  let backups: Awaited<ReturnType<typeof listBackups>>;
  let preRestore: Awaited<ReturnType<typeof listPreRestore>>;
  let task: Awaited<ReturnType<typeof loadBackupTask>>;
  let restoreTask: Awaited<ReturnType<typeof loadRestoreTask>>;
  let scheduled: Awaited<ReturnType<typeof loadScheduledBackup>>;
  try {
    [backups, preRestore, task, restoreTask, scheduled] = await Promise.all([
      listBackups(dir),
      listPreRestore(dir),
      loadBackupTask(),
      loadRestoreTask(),
      loadScheduledBackup(),
    ]);
  } catch {
    return (
      <section aria-labelledby="data-heading" className="flex flex-col gap-3">
        {heading}
        <ErrorState>The backups could not be listed.</ErrorState>
      </section>
    );
  }

  const now = Date.now();
  const running = task?.status === "queued" || task?.status === "running";
  const restore = restoreState(restoreTask, dir, now);
  const last = backups[0];
  const total = backups.reduce((sum, file) => sum + file.size, 0);
  const daysAgo = last ? Math.floor((now - last.createdAt) / DAY_MS) : null;

  return (
    <section aria-labelledby="data-heading" className="flex flex-col gap-4">
      {heading}
      <p className="text-body text-ink-2">
        An encrypted backup holds everything you entered, in one file you can keep anywhere. The
        recovery key is <strong>not</strong> inside it, and a backup without the key cannot be
        opened.
      </p>
      <p className="font-mono text-small text-ink-2">
        {last ? (
          <>
            Last backup {new Date(last.createdAt).toLocaleString()} (
            {daysAgo === 0 ? "today" : `${daysAgo} ${daysAgo === 1 ? "day" : "days"} ago`})
          </>
        ) : (
          "No manual backup yet"
        )}
      </p>
      <BackupButton
        running={running}
        stalled={running && task !== null && now - task.createdAt > STALLED_AFTER_MS}
        failure={task?.status === "failed" ? (task.lastError ?? "unknown error") : null}
      />

      {backups.length > 0 && (
        <div className="flex flex-col gap-2">
          <h3 className="font-mono text-label tracking-widest text-ink-3 uppercase">
            Backups on this computer ({backups.length}, {formatSize(total)})
          </h3>
          <ul className="border-t border-ink">
            {backups.map((file) => (
              <li
                key={file.name}
                className="flex flex-wrap items-center gap-x-4 gap-y-1 border-b border-line py-2"
              >
                <span className="min-w-0 flex-1 font-mono text-small break-all">{file.name}</span>
                <span className="font-mono text-small text-ink-2">{formatSize(file.size)}</span>
                <a
                  href={`/api/backups/${file.name}`}
                  className="text-body font-semibold underline"
                  download
                >
                  Download
                </a>
              </li>
            ))}
          </ul>
          <p className="text-small text-ink-2">
            The backups listed here are never deleted automatically. Remove old ones from{" "}
            <code>data/backups/</code> yourself.
          </p>
        </div>
      )}

      <ScheduledBackups folder={backupFolder()} last={scheduled} />

      {/* Keyed so that dismissing the start-up warning also clears the message here. */}
      <RestoreSection key={restore.failure} {...restore} />

      {preRestore.length > 0 && (
        <div className="flex flex-col gap-2">
          <h3 className="font-mono text-label tracking-widest text-ink-3 uppercase">
            Copies made before a restore ({preRestore.length})
          </h3>
          <ul className="border-t border-ink">
            {preRestore.map((file) => (
              <li
                key={file.name}
                className="flex flex-wrap items-center gap-x-4 gap-y-1 border-b border-line py-2"
              >
                <span className="min-w-0 flex-1 font-mono text-small break-all">{file.name}</span>
                <span className="font-mono text-small text-ink-2">{formatSize(file.size)}</span>
                <a
                  href={`/api/backups/${file.name}`}
                  className="text-body font-semibold underline"
                  download
                >
                  Download
                </a>
              </li>
            ))}
          </ul>
          <p className="text-small text-ink-2">
            The newest three are kept. Each opens with this install's recovery key.
          </p>
        </div>
      )}
    </section>
  );
}
