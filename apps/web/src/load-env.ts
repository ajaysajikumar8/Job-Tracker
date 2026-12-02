import nextEnv from "@next/env";
import { type Env, EnvError, parseEnv } from "./env";
import { findRepoRoot } from "./repo-root";

// @next/env is CommonJS: Node ESM (tsx) cannot see its named exports, so destructure the default.
const { loadEnvConfig } = nextEnv;

/** Loads the repo-root `.env.local` (ADR 0009) into `process.env`, without checking it. Process env wins over the file. */
export function loadEnvFiles(): void {
  loadEnvConfig(findRepoRoot(), process.env.NODE_ENV !== "production", {
    info: () => {},
    error: console.error,
  });
}

/**
 * For Node entry points run by tsx (launcher, bootstrap, worker): loads the env files, then
 * validates. The web app never calls this; the launcher starts it with the environment already
 * loaded, and it uses `parseEnv(process.env)`.
 */
export function loadEnv(): Env {
  loadEnvFiles();
  return parseEnv(process.env);
}

export function loadEnvOrExit(): Env {
  try {
    return loadEnv();
  } catch (error) {
    if (error instanceof EnvError) {
      console.error(error.message);
      process.exit(1);
    }
    throw error;
  }
}
