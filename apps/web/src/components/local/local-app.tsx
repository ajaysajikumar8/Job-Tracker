"use client";

import { useEffect, useRef, useState } from "react";
import { z } from "zod";
import { STAGE_LABELS } from "../../jobs/lifecycle";
import { deadlineLabel, localDate } from "../../jobs/table";
import { clearSample, followedUp } from "../../local/records";
import { isJob, type LocalJob, liveJobs, SECTOR_LABELS, SECTORS, STAGES } from "../../local/schema";
import { keepStorage } from "../../local/store";
import { backupDue, closingNext, type Filters, followUpsDue, searchJobs } from "../../local/view";
import { PageHeader } from "../page-header";
import { Button } from "../ui/button";
import { Empty, ErrorState, Loading } from "../ui/data-states";
import { Dialog, DialogClose, DialogContent, useReturnFocus } from "../ui/dialog";
import { Field, Input } from "../ui/field";
import { Select } from "../ui/select";
import { StageChip } from "../ui/status-chip";
import { useToast } from "../ui/toast";
import { DataPanel, type PendingExport } from "./data-panel";
import { focusFallback } from "./focus";
import { JobDialog } from "./job-dialog";
import { Damaged } from "./unreadable";
import { type Update, useLocalState } from "./use-local-state";
import { useOffline } from "./use-offline";

const stageOptions = [
  { value: "all", label: "All stages" },
  ...STAGES.map((value) => ({ value, label: STAGE_LABELS[value] })),
];
const sectorOptions = [
  { value: "all", label: "Both sectors" },
  ...SECTORS.map((value) => ({ value, label: SECTOR_LABELS[value] })),
];

const heading = "font-display text-title font-bold tracking-[-0.03em]";

export function LocalApp() {
  const { state, problem, retry, repair, update } = useLocalState();
  const offline = useOffline();
  const toast = useToast();
  const [tab, setTab] = useState<"list" | "data">("list");
  const [pending, setPending] = useState<PendingExport>();
  /** The id of the job being edited, "new" to add one, or nothing. */
  const [open, setOpen] = useState<string | null>(null);

  const run: Update = async (change) => {
    try {
      return await update(change);
    } catch (error) {
      toast({
        title: "That was not saved",
        description:
          error instanceof Error && !(error instanceof z.ZodError)
            ? error.message
            : "Something in that change is not valid.",
      });
      throw error;
    }
  };

  const jobs = state ? liveJobs(state) : [];
  const editing = jobs.find((job) => job.id === open);
  const hasSample = jobs.some((job) => job.sample);

  return (
    <main
      id="main"
      data-offline-ready={offline.ready || undefined}
      data-local-app
      tabIndex={-1}
      // The space under the last row keeps a message from covering its buttons.
      className="mx-auto flex w-full max-w-3xl flex-col gap-6 px-4 pt-4 pb-28 md:pt-8 lg:max-w-6xl"
    >
      <div className="[&>header]:mb-0">
        {/* A full load, not a client route: `/app` has its own security headers (ADR 0021). */}
        <a href="/" className="inline-flex min-h-12 items-center gap-1 text-table font-semibold">
          <span aria-hidden="true">&larr;</span>
          <span className="underline underline-offset-2">Job Tracker</span>
        </a>
        <PageHeader
          label="Saved on this device"
          title="My applications"
          action={
            <Button
              // One lime button on screen: the empty list and "Your data" have their own.
              variant={tab === "data" || (state && jobs.length === 0) ? "default" : "accent"}
              disabled={!state}
              onClick={() => setOpen("new")}
            >
              Add application
            </Button>
          }
        />
      </div>
      {/* A failed reread keeps what is on screen, and any form open over it. */}
      {!state ? (
        problem === "damaged" ? (
          <Damaged onRepair={repair} />
        ) : problem ? (
          <ErrorState note="" onRetry={problem === "newer" ? () => location.reload() : retry}>
            {problem === "newer"
              ? "Your data was saved by a newer version. Reload this page."
              : "This browser could not open your saved data. A private window can block it."}
          </ErrorState>
        ) : (
          <>
            <Loading label="Opening your applications" />
            <noscript>This page needs JavaScript.</noscript>
            <p className="late text-body">
              Taking too long? Check your connection, then{" "}
              <a href="/app" className="font-semibold underline">
                reload
              </a>
              .
            </p>
          </>
        )
      ) : (
        <>
          {hasSample && <SampleNotice jobs={state.records.filter(isJob)} update={run} />}
          <div className="flex gap-2">
            {(["list", "data"] as const).map((value) => (
              <Button
                key={value}
                aria-pressed={tab === value}
                className="aria-pressed:bg-ink aria-pressed:text-bg aria-[pressed=false]:border-ink-3"
                onClick={() => setTab(value)}
              >
                {value === "list" ? "Applications" : "Your data"}
              </Button>
            ))}
          </div>
          {tab === "list" && backupDue(state, Date.now()) && (
            <div className="flex flex-wrap items-center justify-between gap-3 border border-line p-3">
              <p className="text-table">Some changes are not in an export yet.</p>
              <Button onClick={() => setTab("data")}>Go to export</Button>
            </div>
          )}
          {tab === "list" ? (
            <Applications jobs={jobs} update={run} onOpen={setOpen} />
          ) : (
            <DataPanel
              state={state}
              update={run}
              install={offline.install}
              pending={pending}
              setPending={setPending}
            />
          )}
          {/* A job deleted elsewhere closes its dialog, rather than turn it into a new one. */}
          {(open === "new" || editing) && (
            <JobDialog job={editing} update={run} onClose={() => setOpen(null)} />
          )}
        </>
      )}
    </main>
  );
}

function SampleNotice({ jobs, update }: { jobs: LocalJob[]; update: Update }) {
  const [asking, setAsking] = useState(false);
  const focus = useReturnFocus();
  const count = jobs.filter((job) => job.sample).length;
  return (
    <div className="dots flex flex-wrap items-center justify-between gap-3 border border-ink p-4">
      <p className="text-body">
        <strong>You are looking at sample applications.</strong> Try anything.
      </p>
      <Button
        onClick={(event) => {
          focus.remember(event.currentTarget);
          setAsking(true);
        }}
      >
        Clear and add my own
      </Button>
      <Dialog open={asking} onOpenChange={setAsking}>
        <DialogContent
          onCloseAutoFocus={focus.onCloseAutoFocus}
          title="Remove the sample data?"
          description={`${count} sample applications go, including any you only moved to another stage. The ones you added or edited stay.`}
          footer={
            <>
              <DialogClose asChild>
                <Button>Cancel</Button>
              </DialogClose>
              <Button
                variant="accent"
                onClick={async () => {
                  // A failure has already been said.
                  await update(clearSample).then(keepStorage, () => {});
                  setAsking(false);
                  focusFallback("all");
                }}
              >
                Remove sample data
              </Button>
            </>
          }
        />
      </Dialog>
    </div>
  );
}

/** Today's date, read on every render, with a regular one so a page left open passes midnight. */
function useToday() {
  const [, setTick] = useState(0);
  useEffect(() => {
    const timer = setInterval(() => setTick((tick) => tick + 1), 30_000);
    return () => clearInterval(timer);
  }, []);
  return localDate();
}

type ApplicationsProps = { jobs: LocalJob[]; update: Update; onOpen: (id: string) => void };

function Applications({ jobs, update, onOpen }: ApplicationsProps) {
  const [filters, setFilters] = useState<Filters>({ query: "", stage: "all", sector: "all" });
  const today = useToday();
  /** A second click lands on the next row once the first one's has gone. */
  const lastDone = useRef(0);
  if (jobs.length === 0) {
    return (
      <Empty
        title="Nothing tracked yet"
        action={
          <Button variant="accent" onClick={() => onOpen("new")}>
            Add your first application
          </Button>
        }
      >
        Last dates, follow-ups and stages show up here.
      </Empty>
    );
  }
  const due = followUpsDue(jobs, today);
  const closing = closingNext(jobs, today).slice(0, 3);
  const shown = searchJobs(jobs, filters, today);

  return (
    <div className="flex flex-col gap-10">
      {(closing.length > 0 || due.length > 0) && (
        <div
          className={`grid items-start gap-10 lg:gap-12 ${
            closing.length > 0 && due.length > 0 ? "lg:grid-cols-[minmax(0,7fr)_minmax(0,5fr)]" : ""
          }`}
        >
          {closing.length > 0 && (
            <section aria-labelledby="closing" className="flex flex-col gap-2">
              <h2 id="closing" className={heading}>
                Closing next
              </h2>
              <ol className="border-t border-ink">
                {closing.map((job) => (
                  <li key={job.id} className="flex items-baseline gap-3 border-b border-line py-3">
                    <span className="min-w-0 flex-1 break-words">
                      <span className="block font-semibold">{job.title}</span>
                      <span className="block text-small text-ink-2">{job.organisation}</span>
                    </span>
                    <span className="font-mono text-table tabular-nums">
                      {deadlineLabel(job.deadlineOn, today)}
                    </span>
                  </li>
                ))}
              </ol>
            </section>
          )}
          {due.length > 0 && (
            <section aria-labelledby="followups" className="flex flex-col gap-2">
              <h2 id="followups" tabIndex={-1} className={heading}>
                Follow up
              </h2>
              <ul className="border-t border-ink">
                {due.map((job) => (
                  <li key={job.id} className="flex items-center gap-3 border-b border-line py-2">
                    <span className="min-w-0 flex-1 break-words">
                      <span className="block font-semibold">{job.title}</span>
                      <span className="block text-small text-ink-2">{job.organisation}</span>
                    </span>
                    <Button
                      aria-label={`Followed up on ${job.title}`}
                      onClick={() => {
                        if (Date.now() - lastDone.current < 600) return;
                        lastDone.current = Date.now();
                        update((state) => followedUp(state, job.id, Date.now())).then(
                          () => focusFallback(due.length > 1 ? "followups" : "all"),
                          () => {},
                        );
                      }}
                    >
                      Done
                    </Button>
                  </li>
                ))}
              </ul>
            </section>
          )}
        </div>
      )}
      <section aria-labelledby="all" className="flex flex-col gap-3">
        <h2 id="all" tabIndex={-1} className={heading}>
          All applications
        </h2>
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-[2fr_1fr_1fr]">
          <Field label="Search" className="col-span-2 sm:col-span-1">
            <Input
              type="search"
              value={filters.query}
              onChange={(event) => setFilters({ ...filters, query: event.target.value })}
            />
          </Field>
          <Field label="Stage">
            <Select
              options={stageOptions}
              value={filters.stage}
              onValueChange={(stage) =>
                setFilters({ ...filters, stage: stage as Filters["stage"] })
              }
            />
          </Field>
          <Field label="Sector">
            <Select
              options={sectorOptions}
              value={filters.sector}
              onValueChange={(sector) =>
                setFilters({ ...filters, sector: sector as Filters["sector"] })
              }
            />
          </Field>
        </div>
        {shown.length === 0 && <p className="text-body text-ink-2">No application matches.</p>}
        <ul aria-label="All applications" className="border-t border-ink">
          {shown.map((job) => (
            <li
              key={job.id}
              className="flex items-start gap-3 border-b border-line py-3 lg:items-center lg:py-2"
            >
              <div className="flex min-w-0 flex-1 flex-col gap-1 break-words lg:flex-row lg:items-center lg:gap-4">
                <span className="min-w-0 lg:flex-1">
                  <span className="block font-semibold">{job.title}</span>
                  <span className="block text-small text-ink-2">{job.organisation}</span>
                </span>
                <span className="flex flex-wrap items-center gap-x-4 gap-y-1 font-mono text-small text-ink-2 lg:grid lg:w-[34rem] lg:grid-cols-[9rem_7rem_minmax(0,1fr)]">
                  <span>
                    <StageChip stage={job.stage} />
                  </span>
                  <span>{SECTOR_LABELS[job.sector]}</span>
                  {job.deadlineOn && (
                    <span className="tabular-nums">
                      {job.deadlineOn}, {deadlineLabel(job.deadlineOn, today)}
                    </span>
                  )}
                </span>
              </div>
              <Button aria-label={`Edit ${job.title}`} onClick={() => onOpen(job.id)}>
                Edit
              </Button>
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}
