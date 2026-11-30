import { z } from "zod";

const emptyToUndefined = (value: unknown) => (value === "" ? undefined : value);
const optional = <T extends z.ZodType>(schema: T) => z.preprocess(emptyToUndefined, schema);

/** The AI defaults (ADR 0005). Settings → AI can override any of them. */
export const aiEnvSchema = z.object({
  AI_MODE: optional(z.enum(["none", "ollama", "byok"]).default("none")),
  OLLAMA_BASE_URL: optional(z.url().default("http://localhost:11434/v1")),
  EMBEDDING_MODEL: optional(z.string().default("nomic-embed-text")),
  EXTRACTION_MODEL: optional(z.string().default("qwen2.5:3b")),
  BYOK_BASE_URL: optional(z.url().optional()),
  BYOK_API_KEY: optional(z.string().optional()),
  BYOK_MODEL: optional(z.string().optional()),
  TEXT_PROVIDER: optional(z.enum(["byok", "ollama"]).default("byok")),
});

const baseSchema = aiEnvSchema.extend({
  DEMO_MODE: optional(z.enum(["0", "1"]).optional()),
  /** Demo only: where the read-only demo data lives (a Turso `libsql:` URL, or `file:` to try it locally). */
  TURSO_DATABASE_URL: optional(
    z
      .string()
      .regex(/^(libsql|https|file):/, "must start with libsql:, https: or file:")
      .optional(),
  ),
  TURSO_AUTH_TOKEN: optional(z.string().optional()),
});

type Base = Omit<
  z.output<typeof baseSchema>,
  "DEMO_MODE" | "TURSO_DATABASE_URL" | "TURSO_AUTH_TOKEN"
>;
export type Env = Base &
  (
    | {
        DEMO_MODE: true;
        RECOVERY_KEY?: undefined;
        TURSO_DATABASE_URL: string;
        TURSO_AUTH_TOKEN?: string;
      }
    | { DEMO_MODE: false; RECOVERY_KEY: string }
  );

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

  const {
    DEMO_MODE: _demo,
    TURSO_DATABASE_URL: demoUrl,
    TURSO_AUTH_TOKEN: demoToken,
    ...rest
  } = parsed.data;
  return demo
    ? {
        ...rest,
        DEMO_MODE: true,
        TURSO_DATABASE_URL: demoUrl as string,
        ...(demoToken !== undefined && { TURSO_AUTH_TOKEN: demoToken }),
      }
    : { ...rest, DEMO_MODE: false, RECOVERY_KEY: rawKey as string };
}
