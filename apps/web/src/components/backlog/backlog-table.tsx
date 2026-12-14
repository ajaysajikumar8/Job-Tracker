"use client";

import {
  type ColumnDef,
  flexRender,
  getCoreRowModel,
  getPaginationRowModel,
  getSortedRowModel,
  type RowSelectionState,
  type SortingState,
  useReactTable,
} from "@tanstack/react-table";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useMemo, useState } from "react";
import { acceptItemsAction, rejectItemsAction } from "../../app/(app)/backlog/actions";
import type { BacklogRow, BulkAcceptResult } from "../../db/repositories/backlog";
import { hostOf, safeHref } from "../../jobs/intake";
import { DEFAULT_PAGE_SIZE, localDate } from "../../jobs/table";
import { cn } from "../cn";
import { Button } from "../ui/button";
import { Combobox } from "../ui/combobox";
import { Dialog, DialogClose, DialogContent, useReturnFocus } from "../ui/dialog";
import { Field, Input } from "../ui/field";
import { Select } from "../ui/select";
import { Chip } from "../ui/status-chip";
import { TablePager } from "../ui/table-pager";
import { useToast } from "../ui/toast";

type Props = {
  rows: BacklogRow[];
  /** The public demo: nothing can be changed. */
  readOnly: boolean;
  /** Items that look like another item or a tracked job. */
  flagged: string[];
};

const NO_FILTERS = { q: "", source: "all", site: "all", sector: "all", status: "all" };
const sourceOptions = [
  { value: "all", label: "Any source" },
  { value: "CLIPPER", label: "Clipped" },
  { value: "SCRAPER", label: "Scraped" },
];
const sectorOptions = [
  { value: "all", label: "Any sector" },
  { value: "GOVERNMENT", label: "Government" },
  { value: "PRIVATE", label: "Private / IT" },
  { value: "none", label: "Not set" },
];
const statusOptions = [
  { value: "all", label: "Any status" },
  { value: "needs_edit", label: "Needs an edit" },
  { value: "duplicate", label: "Possible duplicate" },
];

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

function buildColumns(readOnly: boolean, flagged: Set<string>): ColumnDef<BacklogRow>[] {
  return [
    {
      id: "select",
      enableSorting: false,
      header: ({ table }) => (
        <input
          type="checkbox"
          aria-label="Select all items on this page"
          className="size-5 cursor-pointer accent-ink"
          disabled={readOnly}
          checked={table.getIsAllPageRowsSelected()}
          onChange={table.getToggleAllPageRowsSelectedHandler()}
        />
      ),
      cell: ({ row }) => (
        <input
          type="checkbox"
          aria-label={`Select ${row.original.title ?? row.original.sourceUrl}`}
          className="size-5 cursor-pointer accent-ink"
          disabled={readOnly}
          checked={row.getIsSelected()}
          onChange={row.getToggleSelectedHandler()}
        />
      ),
    },
    {
      id: "title",
      header: "Job",
      accessorFn: (row) => (row.title ?? row.organization ?? "").toLowerCase(),
      cell: ({ row }) => {
        const { id, title, organization, ready } = row.original;
        return (
          <div className="flex flex-col gap-1">
            <span className="font-semibold">{title ?? "No title"}</span>
            <span className="text-ink-2">{organization ?? "No organisation"}</span>
            {!ready && (
              <span className="self-start">
                <Chip tone="warn">Needs an edit</Chip>
              </span>
            )}
            {flagged.has(id) && (
              <span className="self-start">
                <Chip tone="warn">Possible duplicate</Chip>
              </span>
            )}
          </div>
        );
      },
    },
    {
      id: "source",
      header: "Source",
      accessorFn: (row) => hostOf(row.sourceUrl),
      cell: ({ row }) => {
        const href = safeHref(row.original.sourceUrl);
        const host = hostOf(row.original.sourceUrl);
        return (
          <div className="flex flex-col gap-1">
            <span className="font-mono text-caption tracking-widest text-ink-3 uppercase">
              {row.original.sourceType === "CLIPPER" ? "Clipped" : "Scraped"}
            </span>
            {href ? (
              <a
                href={href}
                target="_blank"
                rel="noopener noreferrer"
                className="break-all underline underline-offset-2"
              >
                {host}
                <span className="sr-only"> (opens in a new tab)</span>
              </a>
            ) : (
              <span className="break-all">{host}</span>
            )}
          </div>
        );
      },
    },
    {
      id: "deadline",
      header: "Last date",
      accessorFn: (row) => row.deadlineOn ?? undefined,
      sortUndefined: "last",
      cell: ({ row }) => (
        <span className="font-mono tabular-nums">{row.original.deadlineOn ?? "—"}</span>
      ),
    },
    {
      id: "found",
      header: "Found",
      accessorFn: (row) => row.foundAt,
      cell: ({ row }) => (
        <span className="font-mono tabular-nums">{localDate(new Date(row.original.foundAt))}</span>
      ),
    },
    {
      id: "review",
      header: () => <span className="sr-only">Review</span>,
      enableSorting: false,
      cell: ({ row }) =>
        readOnly ? null : (
          <Button asChild>
            <Link href={`/backlog/${row.original.id}`}>
              Review<span className="sr-only"> {row.original.title ?? "this item"}</span>
            </Link>
          </Button>
        ),
    },
  ];
}

const REASONS: Record<string, string> = {
  needs_edits: "needs an edit first",
  already_tracked: "is already in your tracker",
  not_found: "is no longer in the Backlog",
};

/**
 * The pending items. Search, filters, sort, selection, page and page size are held here and are not part of the URL: the
 * Backlog is a to-do list that empties, not a view to bookmark. Everything is loaded and filtered in
 * memory, which fits while the Backlog is cleared regularly; a scraper that fills it faster would need
 * the retention rule and SQL paging (P2-M4).
 */
export function BacklogTable({ rows, readOnly, flagged }: Props) {
  const router = useRouter();
  const toast = useToast();
  const [filters, setFilters] = useState(NO_FILTERS);
  const [pageIndex, setPageIndex] = useState(0);
  const [pageSize, setPageSize] = useState(DEFAULT_PAGE_SIZE);
  const [selection, setSelection] = useState<RowSelectionState>({});
  const [sorting, setSorting] = useState<SortingState>([{ id: "found", desc: true }]);
  const [busy, setBusy] = useState<"accept" | "reject" | null>(null);
  const [confirmReject, setConfirmReject] = useState(false);
  const [confirmAccept, setConfirmAccept] = useState(false);
  const returnFocus = useReturnFocus();
  const [error, setError] = useState<string>();
  const [left, setLeft] = useState<BulkAcceptResult[]>([]);

  const duplicates = useMemo(() => new Set(flagged), [flagged]);
  const columns = useMemo(() => buildColumns(readOnly, duplicates), [readOnly, duplicates]);
  const filtered = useMemo(() => {
    const { q, source, site, sector, status } = filters;
    const needle = q.trim().toLowerCase();
    return rows.filter(
      (row) =>
        `${row.title ?? ""} ${row.organization ?? ""} ${hostOf(row.sourceUrl)}`
          .toLowerCase()
          .includes(needle) &&
        (source === "all" || row.sourceType === source) &&
        (site === "all" || hostOf(row.sourceUrl) === site) &&
        (sector === "all" || (row.sector ?? "none") === sector) &&
        (status !== "needs_edit" || !row.ready) &&
        (status !== "duplicate" || duplicates.has(row.id)),
    );
  }, [rows, filters, duplicates]);
  /** Counted over every item, not the filtered ones, so the list holds still while other filters change. */
  const siteCounts = useMemo(() => {
    const counts = new Map<string, number>();
    for (const row of rows) {
      const host = hostOf(row.sourceUrl);
      counts.set(host, (counts.get(host) ?? 0) + 1);
    }
    return counts;
  }, [rows]);
  // A chosen site whose last item was just accepted or rejected stays listed at 0, so the control still
  // says why the table is empty instead of showing a blank trigger.
  const sites = [...siteCounts];
  if (filters.site !== "all" && !siteCounts.has(filters.site)) sites.push([filters.site, 0]);
  const siteOptions = [
    { value: "all", label: "Any site" },
    ...sites
      .sort(([a, m], [b, n]) => n - m || a.localeCompare(b))
      .map(([host, count]) => ({ value: host, label: `${host} (${count})` })),
  ];
  const pageCount = Math.max(1, Math.ceil(filtered.length / pageSize));
  const page = Math.min(pageIndex, pageCount - 1);

  const table = useReactTable({
    data: filtered,
    columns,
    getRowId: (row) => row.id,
    state: {
      sorting,
      rowSelection: selection,
      pagination: { pageIndex: page, pageSize },
    },
    onSortingChange: setSorting,
    onRowSelectionChange: setSelection,
    enableSortingRemoval: false,
    getCoreRowModel: getCoreRowModel(),
    getSortedRowModel: getSortedRowModel(),
    getPaginationRowModel: getPaginationRowModel(),
    autoResetPageIndex: false,
  });

  const titleOf = new Map(rows.map((row) => [row.id, row.title ?? row.sourceUrl]));
  const selectedIds = Object.keys(selection).filter((id) => selection[id] && titleOf.has(id));
  const selectedDuplicates = selectedIds.filter((id) => duplicates.has(id)).length;
  const idle = busy === null;
  const narrowed = Object.values(filters).join() !== Object.values(NO_FILTERS).join();

  /** Clears the selection, so Accept and Reject never act on a row the filters hide. */
  function filterBy(patch: Partial<typeof NO_FILTERS>) {
    setFilters({ ...filters, ...patch });
    setSelection({});
    setPageIndex(0);
  }

  async function accept() {
    setBusy("accept");
    setError(undefined);
    try {
      const result = await acceptItemsAction(selectedIds);
      if (!result.ok) {
        setError(result.error);
        return;
      }
      const done = result.results.filter((r) => r.status === "accepted").length;
      const rest = result.results.filter((r) => r.status !== "accepted");
      setLeft(rest);
      setSelection({});
      toast({
        title:
          done > 0 ? `${plural(done, "job", "jobs")} added to your tracker` : "Nothing was added",
        ...(rest.length > 0 && {
          description: `${rest.length} could not be accepted as they are.`,
        }),
      });
      router.refresh();
    } catch {
      setError("Not every item may have been added. Check the list and try again.");
      router.refresh();
    } finally {
      setBusy(null);
      setConfirmAccept(false);
    }
  }

  async function reject() {
    setBusy("reject");
    setError(undefined);
    try {
      const result = await rejectItemsAction(selectedIds);
      if (!result.ok) {
        setError(result.error);
        return;
      }
      setSelection({});
      setLeft([]);
      toast({ title: `${plural(result.rejected, "item", "items")} rejected` });
      router.refresh();
    } catch {
      setError("The items could not be rejected. Try again.");
    } finally {
      setBusy(null);
      setConfirmReject(false);
    }
  }

  return (
    <div className="flex flex-col gap-4">
      {duplicates.size > 0 && (
        <p className="rounded-sm border border-warn bg-warn-bg p-4 text-body text-warn">
          {duplicates.size === 1
            ? "1 item looks like a duplicate."
            : `${duplicates.size} items look like duplicates.`}{" "}
          <Link href="/backlog/duplicates" className="font-semibold underline underline-offset-2">
            Compare them
          </Link>
        </p>
      )}
      <div className="flex flex-wrap items-end gap-3">
        <Field label="Search" className="w-64">
          <Input
            type="search"
            value={filters.q}
            placeholder="Title, organisation or site"
            onChange={(event) => filterBy({ q: event.target.value })}
          />
        </Field>
        <Field label="Source" className="w-44">
          <Select
            options={sourceOptions}
            value={filters.source}
            onValueChange={(source) => filterBy({ source })}
          />
        </Field>
        <Field label="Site" className="w-56">
          <Combobox
            options={siteOptions}
            value={filters.site}
            onValueChange={(site) => filterBy({ site })}
            searchPlaceholder="Search sites…"
            emptyText="No site matches."
          />
        </Field>
        <Field label="Sector" className="w-44">
          <Select
            options={sectorOptions}
            value={filters.sector}
            onValueChange={(sector) => filterBy({ sector })}
          />
        </Field>
        <Field label="Status" className="w-52">
          <Select
            options={statusOptions}
            value={filters.status}
            onValueChange={(status) => filterBy({ status })}
          />
        </Field>
        {narrowed && <Button onClick={() => filterBy(NO_FILTERS)}>Clear filters</Button>}
      </div>

      <div className="flex flex-wrap items-center justify-between gap-3">
        <p aria-live="polite" className="font-mono text-small text-ink-2">
          {filtered.length === rows.length
            ? plural(rows.length, "item waiting", "items waiting")
            : `${filtered.length} of ${rows.length} items`}
          {selectedIds.length > 0 && ` · ${selectedIds.length} selected`}
        </p>
        {!readOnly && (
          <div className="flex flex-wrap items-center gap-3">
            <Button
              variant="accent"
              loading={busy === "accept"}
              disabled={selectedIds.length === 0 || !idle}
              onClick={(event) => {
                if (selectedDuplicates === 0) return accept();
                returnFocus.remember(event.currentTarget);
                setConfirmAccept(true);
              }}
            >
              Accept{selectedIds.length > 0 && ` ${selectedIds.length}`}
            </Button>
            <Button
              variant="danger"
              disabled={selectedIds.length === 0 || !idle}
              onClick={() => setConfirmReject(true)}
            >
              Reject{selectedIds.length > 0 && ` ${selectedIds.length}`}
            </Button>
          </div>
        )}
      </div>

      {error && (
        <p role="alert" className="text-body font-semibold text-bad">
          {error}
        </p>
      )}

      {left.length > 0 && (
        <div
          role="status"
          className="rounded-sm border border-warn bg-warn-bg p-4 text-body text-warn"
        >
          <p className="font-semibold">Not added:</p>
          <ul className="mt-1 list-disc pl-5">
            {left.map((item) => (
              <li key={item.id}>
                {titleOf.get(item.id) ?? "An item"} {REASONS[item.status]}
                {item.status === "needs_edits" &&
                  ` (${item.problems.map((p) => p.message).join("; ")})`}
                {item.status === "needs_edits" && (
                  <>
                    {" "}
                    <Link href={`/backlog/${item.id}`} className="font-semibold underline">
                      Review
                    </Link>
                  </>
                )}
                {item.status === "already_tracked" && (
                  <>
                    {" "}
                    <Link href={`/jobs/${item.jobId}`} className="font-semibold underline">
                      Open the job
                    </Link>
                  </>
                )}
              </li>
            ))}
          </ul>
        </div>
      )}

      {/* One scroller, the page: a box that scrolls on its own also stops the header sticking to it. Only a narrow screen gets one, for sideways scrolling. */}
      {filtered.length === 0 ? (
        <div className="dots rounded-sm border border-dashed border-ink-3 p-8">
          <p className="text-body font-semibold">No items match these filters.</p>
          <p className="mt-1 text-body text-ink-2">Change or clear them to see the rest.</p>
        </div>
      ) : (
        <div className="relative overflow-x-auto rounded-sm border border-ink lg:overflow-visible">
          <table className="w-full border-collapse text-table">
            <caption className="sr-only">
              Jobs found by the clipper or a scraper, waiting for you to accept or reject them
            </caption>
            <thead>
              {table.getHeaderGroups().map((group) => (
                <tr key={group.id}>
                  {group.headers.map((header) => {
                    const sorted = header.column.getIsSorted();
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
                        className="sticky top-0 z-10 border-b border-ink bg-surface px-3 py-2 text-left font-mono text-label font-semibold tracking-widest text-ink-3 uppercase"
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
                <tr
                  key={row.id}
                  className={cn(
                    "transition-ui border-b border-line hover:bg-surface-2",
                    row.getIsSelected() && "bg-surface-2",
                  )}
                >
                  {row.getVisibleCells().map((cell) => (
                    <td key={cell.id} className="px-3 py-3 align-top">
                      {flexRender(cell.column.columnDef.cell, cell.getContext())}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <TablePager
        total={filtered.length}
        page={page + 1}
        pageSize={pageSize}
        onPageChange={(next) => setPageIndex(next - 1)}
        onPageSizeChange={(size) => {
          setPageSize(size);
          setPageIndex(0);
        }}
      />

      <Dialog open={confirmAccept} onOpenChange={setConfirmAccept}>
        <DialogContent
          onCloseAutoFocus={returnFocus.onCloseAutoFocus}
          title={`Accept ${plural(selectedIds.length, "item", "items")}?`}
          description={`${selectedDuplicates} of ${selectedIds.length} selected ${selectedDuplicates === 1 ? "looks" : "look"} like another item or a job you already track. Accepting may add the same opening twice.`}
          footer={
            <>
              <Button asChild>
                <Link href="/backlog/duplicates">Compare them first</Link>
              </Button>
              <Button variant="accent" loading={busy === "accept"} onClick={accept}>
                Accept anyway
              </Button>
            </>
          }
        />
      </Dialog>

      <Dialog open={confirmReject} onOpenChange={(open) => idle && setConfirmReject(open)}>
        <DialogContent
          title={`Reject ${plural(selectedIds.length, "item", "items")}?`}
          description="They leave the Backlog and will not be suggested again. Jobs you add yourself are not affected."
          footer={
            <>
              <DialogClose asChild>
                <Button disabled={busy === "reject"}>Cancel</Button>
              </DialogClose>
              <Button variant="danger" loading={busy === "reject"} onClick={reject}>
                Reject
              </Button>
            </>
          }
        />
      </Dialog>
    </div>
  );
}
