import Link from "next/link";

/** Shown on every page of the public demo (ADR 0002). Rendered inside the dynamic app layout, so it reads the env at request time. */
export function DemoBanner() {
  if (process.env.DEMO_MODE !== "1") return null;
  return (
    <aside
      aria-label="About this demo"
      className="mb-6 flex flex-wrap items-baseline gap-x-3 gap-y-1 rounded-sm border border-dashed border-ink-3 bg-surface px-4 py-2.5"
    >
      <span className="font-mono text-label tracking-widest text-ink-3 uppercase">Demo</span>
      <p className="text-table text-ink-2">
        This is a read-only demo. Changes are turned off and no AI runs live.
      </p>
      <Link href="/" className="text-table font-semibold text-ink underline underline-offset-4">
        About this project
      </Link>
    </aside>
  );
}
