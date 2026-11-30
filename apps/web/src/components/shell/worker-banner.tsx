import { connection } from "next/server";
import { getWorkerStalled } from "../../db/repositories/worker-status";

/** Dynamic, so `next build` never opens the database. It updates on a page load, not on client navigation. */
export async function WorkerBanner() {
  await connection();
  if (process.env.DEMO_MODE === "1" || !(await getWorkerStalled())) return null;
  return (
    <p
      role="status"
      className="mb-6 flex items-center gap-2 border border-warn bg-warn-bg px-4 py-2.5 text-table font-semibold text-warn"
    >
      <span aria-hidden="true" className="size-1.5 rounded-full bg-current" />
      Background worker isn't running, tasks are waiting.
    </p>
  );
}
