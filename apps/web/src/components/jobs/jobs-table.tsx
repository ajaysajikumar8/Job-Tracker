"use client";

import {
  type ColumnDef,
  flexRender,
  getCoreRowModel,
  getPaginationRowModel,
  getSortedRowModel,
  type SortingState,
  useReactTable,
} from "@tanstack/react-table";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useMemo, useState } from "react";
import { STAGE_LABELS, type Stage } from "../../jobs/lifecycle";
import {
  DEADLINE_FILTERS,
  DEFAULT_STATE,
  daysUntil,
  deadlineLabel,
  ELIGIBILITY_STATUSES,
  eligibilityRank,
  filterRows,
  isFiltered,
  localDate,
  PAGE_SIZE,
  parseTableState,
  STAGES,
  stageRank,
  type TableRow,
  type TableState,
  tableStateToSearch,
} from "../../jobs/table";
import { cn } from "../cn";
import { Button } from "../ui/button";
import { Field, Input } from "../ui/field";
import { Select } from "../ui/select";
import { EligibilityChip, StageChip } from "../ui/status-chip";

type Props = {
  sector: "GOVERNMENT" | "PRIVATE";
  rows: TableRow[];
  /** The server's local date, so a filter by deadline means the same on both sides. */
  today: string;
};

const DEADLINE_LABELS: Record<(typeof DEADLINE_FILTERS)[number], string> = {
  all: "Any deadline",
  open: "Still open",
  soon: "Closing within 7 days",
  closed: "Closed",
};
const ELIGIBILITY_LABELS: Record<(typeof ELIGIBILITY_STATUSES)[number], string> = {
  eligible: "Eligible",
  needs_info: "Needs info",
  ineligible: "Ineligible",
  not_evaluated: "Not checked",
};

const stageOptions = [
  { value: "all", label: "All stages" },
  ...STAGES.map((stage) => ({ value: stage, label: STAGE_LABELS[stage as Stage] })),
];
const deadlineOptions = DEADLINE_FILTERS.map((value) => ({ value, label: DEADLINE_LABELS[value] }));
const eligibilityOptions = [
  { value: "all", label: "Any eligibility" },
  ...ELIGIBILITY_STATUSES.map((value) => ({ value, label: ELIGIBILITY_LABELS[value] })),
];

function buildColumns(sector: Props["sector"], today: string): ColumnDef<TableRow>[] {
  const columns: ColumnDef<TableRow>[] = [
    {
      id: "title",
      header: "Job",
      accessorFn: (row) => row.title.toLowerCase(),
      cell: ({ row }) => (
        <Link
          href={`/jobs/${row.original.id}`}
          className="font-semibold underline-offset-2 hover:underline"
        >
          {row.original.title}
        </Link>
      ),
    },
    {
      id: "organization",
      header: "Organisation",
      accessorFn: (row) => row.organization.toLowerCase(),
      cell: ({ row }) => row.original.organization,
    },
    {
      id: "deadline",
      header: "Last date",
      accessorFn: (row) => row.deadlineOn ?? undefined,
      sortUndefined: "last",
      cell: ({ row }) => (
        <span className="font-mono tabular-nums">
          {row.original.deadlineOn ?? "—"}
          <span className="block text-caption text-ink-3">
            {deadlineLabel(row.original.deadlineOn, today)}
          </span>
        </span>
      ),
    },
    {
      id: "stage",
      header: "Stage",
      accessorFn: (row) => stageRank(row.stage),
      cell: ({ row }) => <StageChip stage={row.original.stage} />,
    },
  ];
  if (sector === "GOVERNMENT") {
    columns.push(
      {
        id: "eligibility",
        header: "Eligibility",
        accessorFn: (row) => eligibilityRank(row.eligibilityStatus),
        cell: ({ row }) => <EligibilityChip status={row.original.eligibilityStatus} />,
      },
      {
        id: "vacancies",
        header: "Vacancies",
        enableSorting: false,
        meta: { numeric: true },
        cell: ({ row }) => (
          <span className="font-mono tabular-nums">{row.original.vacancies ?? "—"}</span>
        ),
      },
      {
        id: "forYou",
        header: "For you",
        enableSorting: false,
        meta: { numeric: true },
        cell: ({ row }) => (
          <span className="font-mono tabular-nums">
            {row.original.forYou?.main ?? "—"}
            {row.original.forYou?.sub && (
              <span className="block text-caption text-ink-3">{row.original.forYou.sub}</span>
            )}
          </span>
        ),
      },
    );
  } else {
    columns.push(
      {
        id: "recruiter",
        header: "Recruiter",
        enableSorting: false,
        cell: ({ row }) => row.original.recruiterName ?? "—",
      },
      {
        id: "waiting",
        header: "Waiting",
        enableSorting: false,
        meta: { numeric: true },
        cell: ({ row }) => {
          const { enteredAt, stage } = row.original;
          const waiting =
            enteredAt !== null && ["APPLIED", "ASSESSMENT", "INTERVIEW"].includes(stage);
          return (
            <span className="font-mono tabular-nums">
              {waiting ? `${daysUntil(today, localDate(new Date(enteredAt)))} d` : "—"}
            </span>
          );
        },
      },
      {
        id: "fit",
        header: () => (
          <>
            Fit
            <span className="block font-normal tracking-normal whitespace-nowrap normal-case">
              topic match only
            </span>
          </>
        ),
        enableSorting: false,
        meta: { numeric: true },
        cell: ({ row }) =>
          row.original.fitScore === null ? (
            <span className="font-mono text-ink-3">
              —<span className="sr-only">Not scored</span>
            </span>
          ) : (
            <span className="inline-flex items-center justify-end gap-1.5">
              {row.original.fitStale && (
                <span className="rounded-chip bg-warn-bg px-1.5 text-caption font-semibold text-warn">
                  stale
                </span>
              )}
              <span className="font-mono tabular-nums">{row.original.fitScore.toFixed(0)}</span>
            </span>
          ),
      },
    );
  }
  return columns;
}

/**
 * The applications table. Filters, sort and page live in the URL, so a view can be bookmarked and
 * survives a reload. All rows are loaded and filtered in memory: a single user tracks hundreds of
 * jobs, and 50 rows per page keeps the DOM small. Past a few thousand rows, filter in SQL instead.
 */
export function JobsTable({ sector, rows, today }: Props) {
  const params = useSearchParams();
  const [state, setState] = useState(() => parseTableState(params));
  const columns = useMemo(() => buildColumns(sector, today), [sector, today]);
  const filtered = useMemo(() => filterRows(rows, state, today), [rows, state, today]);
  const pageCount = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  const page = Math.min(state.page, pageCount);

  function update(patch: Partial<TableState>, keepPage = false) {
    const next = { ...state, ...patch, page: keepPage ? (patch.page ?? state.page) : 1 };
    setState(next);
    const search = tableStateToSearch(next);
    window.history.replaceState(null, "", search ? `?${search}` : window.location.pathname);
  }

  const sorting: SortingState = [{ id: state.sort, desc: state.dir === "desc" }];
  const table = useReactTable({
    data: filtered,
    columns,
    state: { sorting, pagination: { pageIndex: page - 1, pageSize: PAGE_SIZE } },
    onSortingChange: (updater) => {
      const next = typeof updater === "function" ? updater(sorting) : updater;
      const first = next[0];
      if (first) update({ sort: first.id as TableState["sort"], dir: first.desc ? "desc" : "asc" });
    },
    enableSortingRemoval: false,
    manualPagination: false,
    autoResetPageIndex: false,
    getCoreRowModel: getCoreRowModel(),
    getSortedRowModel: getSortedRowModel(),
    getPaginationRowModel: getPaginationRowModel(),
  });

  const first = filtered.length === 0 ? 0 : (page - 1) * PAGE_SIZE + 1;
  const last = Math.min(page * PAGE_SIZE, filtered.length);

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-end gap-3">
        <Field label="Search" className="w-64">
          <Input
            type="search"
            value={state.q}
            placeholder="Title or organisation"
            onChange={(event) => update({ q: event.target.value })}
          />
        </Field>
        <Field label="Stage" className="w-44">
          <Select
            options={stageOptions}
            value={state.stage}
            onValueChange={(stage) => update({ stage })}
          />
        </Field>
        <Field label="Deadline" className="w-56">
          <Select
            options={deadlineOptions}
            value={state.deadline}
            onValueChange={(deadline) => update({ deadline: deadline as TableState["deadline"] })}
          />
        </Field>
        {sector === "GOVERNMENT" && (
          <Field label="Eligibility" className="w-48">
            <Select
              options={eligibilityOptions}
              value={state.eligibility}
              onValueChange={(eligibility) => update({ eligibility })}
            />
          </Field>
        )}
        {isFiltered(state) && (
          <Button
            onClick={() =>
              update({
                q: DEFAULT_STATE.q,
                stage: DEFAULT_STATE.stage,
                deadline: DEFAULT_STATE.deadline,
                eligibility: DEFAULT_STATE.eligibility,
              })
            }
          >
            Clear filters
          </Button>
        )}
      </div>

      <p aria-live="polite" className="font-mono text-small text-ink-2">
        {filtered.length === rows.length
          ? `${rows.length} ${rows.length === 1 ? "job" : "jobs"}`
          : `${filtered.length} of ${rows.length} jobs`}
      </p>

      {/* One scroller, the page: a box that scrolls on its own also stops the header sticking to it. Only a narrow screen gets one, for sideways scrolling. */}
      {filtered.length === 0 ? (
        <div className="dots rounded-sm border border-dashed border-ink-3 p-8">
          <p className="text-body font-semibold">No jobs match these filters.</p>
          <p className="mt-1 text-body text-ink-2">Change or clear them to see the rest.</p>
        </div>
      ) : (
        <div className="relative overflow-x-auto rounded-sm border border-ink lg:overflow-visible">
          <table className="w-full border-collapse text-table">
            <caption className="sr-only">
              {sector === "GOVERNMENT" ? "Government jobs" : "Private and IT jobs"}, sortable by
              column headers
            </caption>
            <thead>
              {table.getHeaderGroups().map((group) => (
                <tr key={group.id}>
                  {group.headers.map((header) => {
                    const sorted = header.column.getIsSorted();
                    const numeric = (header.column.columnDef.meta as { numeric?: boolean })
                      ?.numeric;
                    return (
                      <th
                        key={header.id}
                        scope="col"
                        aria-sort={
                          sorted === "asc"
                            ? "ascending"
                            : sorted === "desc"
                              ? "descending"
                              : undefined
                        }
                        className={cn(
                          "sticky top-0 z-10 border-b border-ink bg-surface px-3 py-2 font-mono text-label font-semibold tracking-widest text-ink-3 uppercase",
                          numeric ? "text-right" : "text-left",
                        )}
                      >
                        {header.column.getCanSort() ? (
                          <button
                            type="button"
                            onClick={header.column.getToggleSortingHandler()}
                            className="transition-ui inline-flex min-h-8 cursor-pointer items-center gap-1 uppercase hover:text-ink"
                          >
                            {flexRender(header.column.columnDef.header, header.getContext())}
                            <span aria-hidden="true">
                              {sorted === "asc" ? "↑" : sorted === "desc" ? "↓" : ""}
                            </span>
                          </button>
                        ) : (
                          flexRender(header.column.columnDef.header, header.getContext())
                        )}
                      </th>
                    );
                  })}
                </tr>
              ))}
            </thead>
            <tbody>
              {table.getRowModel().rows.map((row) => (
                <tr key={row.id} className="transition-ui border-b border-line hover:bg-surface-2">
                  {row.getVisibleCells().map((cell) => {
                    const numeric = (cell.column.columnDef.meta as { numeric?: boolean })?.numeric;
                    return (
                      <td
                        key={cell.id}
                        className={cn("px-3 py-3 align-top", numeric && "text-right")}
                      >
                        {flexRender(cell.column.columnDef.cell, cell.getContext())}
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {pageCount > 1 && (
        <nav aria-label="Pages" className="flex items-center gap-3">
          <Button disabled={page <= 1} onClick={() => update({ page: page - 1 }, true)}>
            Previous
          </Button>
          <span className="font-mono text-small tabular-nums">
            {first}–{last} of {filtered.length}
          </span>
          <Button disabled={page >= pageCount} onClick={() => update({ page: page + 1 }, true)}>
            Next
          </Button>
        </nav>
      )}
    </div>
  );
}
