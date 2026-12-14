"use client";

import { PAGE_SIZES } from "../../jobs/table";
import { Button } from "./button";
import { Field } from "./field";
import { Select } from "./select";

type Props = {
  total: number;
  /** Counted from 1. */
  page: number;
  pageSize: number;
  onPageChange: (page: number) => void;
  onPageSizeChange: (size: number) => void;
};

const sizeOptions = PAGE_SIZES.map((size) => ({ value: String(size), label: String(size) }));

export function TablePager({ total, page, pageSize, onPageChange, onPageSizeChange }: Props) {
  if (total === 0) return null;
  const pageCount = Math.ceil(total / pageSize);
  return (
    <div className="flex flex-wrap items-end justify-between gap-3">
      <nav aria-label="Pages" className="flex flex-wrap items-center gap-3">
        {pageCount > 1 && (
          <Button disabled={page <= 1} onClick={() => onPageChange(page - 1)}>
            Previous
          </Button>
        )}
        <span className="flex min-h-11 items-center font-mono text-small tabular-nums">
          {(page - 1) * pageSize + 1}–{Math.min(page * pageSize, total)} of {total}
        </span>
        {pageCount > 1 && (
          <Button disabled={page >= pageCount} onClick={() => onPageChange(page + 1)}>
            Next
          </Button>
        )}
      </nav>
      <Field label="Rows per page" className="w-32">
        <Select
          options={sizeOptions}
          value={String(pageSize)}
          onValueChange={(size) => onPageSizeChange(Number(size))}
        />
      </Field>
    </div>
  );
}
