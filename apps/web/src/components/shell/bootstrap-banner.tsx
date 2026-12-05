import { connection } from "next/server";
import { dismissRestoreFailureAction } from "../../app/(app)/settings/actions";
import { readNotices } from "../../bootstrap-notices";
import { dataDir } from "../../data-dir";
import { DismissButton } from "./dismiss-button";

/** What went wrong at the last start-up. Dynamic, so `next build` never reads an install's files. */
export async function BootstrapBanner() {
  await connection();
  if (process.env.DEMO_MODE === "1") return null;
  return readNotices(dataDir()).map(({ kind, message }) =>
    kind === "restore_failed" ? (
      <div
        key={kind}
        role="alert"
        className="mb-6 flex flex-wrap items-center justify-between gap-3 border border-bad bg-bad-bg px-4 py-2.5 text-table text-bad"
      >
        <p className="min-w-0 break-words">
          <strong>The restore did not go ahead.</strong> Your existing data was kept. {message}
        </p>
        <form action={dismissRestoreFailureAction}>
          <DismissButton />
        </form>
      </div>
    ) : (
      <p
        key={kind}
        role="status"
        className="mb-6 break-words border border-warn bg-warn-bg px-4 py-2.5 text-table text-warn"
      >
        <strong>The built-in lists could not be updated.</strong> The app is using the ones it
        already had, and tries again at the next start. {message}
      </p>
    ),
  );
}
