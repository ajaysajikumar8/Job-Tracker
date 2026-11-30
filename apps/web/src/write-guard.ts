import { parseEnv } from "./env";

export class ReadOnlyError extends Error {
  override name = "ReadOnlyError";
  constructor() {
    super("This demo is read-only. Changes are turned off.");
  }
}

/**
 * First line of every Server Action and mutating Route Handler (`write-guard.test.ts` enforces it).
 * Goes through `parseEnv`, so an invalid DEMO_MODE throws instead of silently allowing writes.
 */
export function assertWritable(): void {
  if (parseEnv(process.env).DEMO_MODE) throw new ReadOnlyError();
}
