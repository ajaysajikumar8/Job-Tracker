import { z } from "zod";

const emptyToUndefined = (value: unknown) => (value === "" ? undefined : value);
const optional = <T extends z.ZodType>(schema: T) => z.preprocess(emptyToUndefined, schema);

// AI settings are not environment variables: they live in Settings → AI (ADR 0005 amendment).
const baseSchema = z.object({
  DEMO_MODE: optional(z.enum(["0", "1"]).optional()),
  /** Demo only: where the read-only demo data lives (a Turso `libsql:` URL, or `file:` to try it locally). */
  TURSO_DATABASE_URL: optional(
    z
      .string()
      .regex(/^(libsql|https|file):/, "must start with libsql:, https: or file:")
      .optional(),
  ),
  TURSO_AUTH_TOKEN: optional(z.string().optional()),
  SCRAPER_IGNORE_HOLD: optional(z.enum(["0", "1"]).optional()),
});

export type Env =
  | {
      DEMO_MODE: true;
      RECOVERY_KEY?: undefined;
      SCRAPER_IGNORE_HOLD?: undefined;
      TURSO_DATABASE_URL: string;
      TURSO_AUTH_TOKEN?: string;
    }
  | { DEMO_MODE: false; RECOVERY_KEY: string; SCRAPER_IGNORE_HOLD?: true };

const KEY_PATTERN = /^[0-9a-f]{64}$/i;

export class EnvError extends Error {
  override name = "EnvError";
}

/**
 * Validates a plain object. Messages are built from issue paths and fixed text only,
 * never from input values, so RECOVERY_KEY cannot leak into an error.
 */
export function parseEnv(source: Record<string, string | undefined>): Env {
  const problems: string[] = [];
  const demo = source.DEMO_MODE === "1";

  const parsed = baseSchema.safeParse(source);
  if (!parsed.success) {
    for (const issue of parsed.error.issues) {
      problems.push(`${issue.path.join(".") || "(env)"}: ${issue.message}`);
    }
  }

  if (demo && parsed.success && !parsed.data.TURSO_DATABASE_URL) {
    problems.push("TURSO_DATABASE_URL: missing (the demo reads its data from it)");
  }

  const rawKey = source.RECOVERY_KEY;
  if (!demo) {
    if (!rawKey) {
      problems.push("RECOVERY_KEY: missing");
    } else if (!KEY_PATTERN.test(rawKey)) {
      problems.push("RECOVERY_KEY: must be exactly 64 hex characters (32 bytes)");
    }
  }

  if (problems.length > 0 || !parsed.success) {
    const needsKeyHelp = problems.some((p) => p.startsWith("RECOVERY_KEY"));
    throw new EnvError(
      [
        "Invalid environment configuration:",
        ...problems.map((p) => `  - ${p}`),
        ...(needsKeyHelp
          ? ["", "Generate a recovery key with: pnpm keygen  (or: openssl rand -hex 32)"]
          : []),
      ].join("\n"),
    );
  }

  const { TURSO_DATABASE_URL: demoUrl, TURSO_AUTH_TOKEN: demoToken } = parsed.data;
  return demo
    ? {
        DEMO_MODE: true,
        TURSO_DATABASE_URL: demoUrl as string,
        ...(demoToken !== undefined && { TURSO_AUTH_TOKEN: demoToken }),
      }
    : {
        DEMO_MODE: false,
        RECOVERY_KEY: rawKey as string,
        ...(parsed.data.SCRAPER_IGNORE_HOLD === "1" && { SCRAPER_IGNORE_HOLD: true as const }),
      };
}
