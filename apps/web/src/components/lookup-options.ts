import type { LookupOption } from "../db/repositories/lookups";

/** Deprecated lookup rows stay out of the choices unless something already uses them. */
export function optionsOf(rows: LookupOption[], current: (string | undefined)[] = []) {
  return rows
    .filter((row) => !row.deprecated || current.includes(row.key))
    .map((row) => ({ value: row.key, label: row.label }));
}

export const labelOf = (rows: LookupOption[], key: string | undefined) =>
  rows.find((row) => row.key === key)?.label ?? key ?? "Not set";
