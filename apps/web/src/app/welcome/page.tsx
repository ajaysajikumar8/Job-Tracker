import { redirect } from "next/navigation";
import { connection } from "next/server";
import { restoreState } from "../../backup/restore-state";
import { RecoveryKey } from "../../components/recovery-key";
import { RestoreSection } from "../../components/restore-section";
import { dataDir } from "../../data-dir";
import { loadKeyConfirmed, loadRestoreTask } from "../../db/repositories/bound";
import { ConfirmForm } from "./confirm-form";

export const metadata = { title: "Welcome · Job Application Tracker" };

export default async function WelcomePage() {
  await connection();
  if (process.env.DEMO_MODE === "1" || (await loadKeyConfirmed())) redirect("/dashboard");
  const restore = await loadRestoreTask();

  return (
    <main className="dots mx-auto flex min-h-screen max-w-2xl flex-col justify-center gap-8 px-4 py-12">
      <header>
        <div className="font-mono text-label tracking-widest text-ink-3 uppercase">First run</div>
        <h1 className="mt-1.5 font-display text-display font-extrabold tracking-[-0.03em]">
          Save your recovery key
        </h1>
        <p className="mt-3 max-w-prose text-body text-ink-2">
          Your data is encrypted on this computer with a recovery key. Your backups use the same
          key. If you lose it, your data and every backup are gone for good, and nobody can recover
          them. Store it in a password manager, somewhere other than this computer.
        </p>
      </header>

      <section
        aria-labelledby="key-heading"
        className="flex flex-col gap-3 border border-ink bg-surface p-6"
      >
        <h2 id="key-heading" className="font-display text-title font-bold tracking-[-0.03em]">
          Your key
        </h2>
        <RecoveryKey />
      </section>

      <ConfirmForm />

      <section
        aria-labelledby="restore-heading"
        className="flex flex-col items-start gap-3 border-t border-line pt-6"
      >
        <h2 id="restore-heading" className="text-body font-semibold">
          Already have a backup?
        </h2>
        <p className="max-w-prose text-small text-ink-2">
          Restore it here instead of starting fresh. You will type the recovery key the backup was
          made with; this install keeps the key shown above. When the restore is done you will be
          asked once to confirm that key is saved.
        </p>
        <RestoreSection {...restoreState(restore, dataDir())} />
      </section>
    </main>
  );
}
