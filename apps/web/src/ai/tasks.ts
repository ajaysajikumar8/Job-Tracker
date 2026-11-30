import type { ProviderName } from "./client";

export type TaskSpec = {
  kind: "generate" | "embed";
  /** Providers to try, in order. In mode byok, `textProvider` moves the user's provider first for generate tasks. */
  chain: readonly ProviderName[];
  /** Personal data goes in: it never reaches a cloud provider unless the user allowed it. */
  containsPii: boolean;
};

/** Per-task routing (ADR 0005). `fit_score` is plain arithmetic on embeddings, so it has no task here. */
export const AI_TASKS = {
  skillExtraction: { kind: "generate", chain: ["ollama", "byok"], containsPii: false },
  resumeParse: { kind: "generate", chain: ["ollama", "byok"], containsPii: true },
  embedJob: { kind: "embed", chain: ["ollama", "byok"], containsPii: false },
  embedProfile: { kind: "embed", chain: ["ollama", "byok"], containsPii: true },
} as const satisfies Record<string, TaskSpec>;

export type AiTaskName = keyof typeof AI_TASKS;
export type GenerateTaskName = {
  [K in AiTaskName]: (typeof AI_TASKS)[K]["kind"] extends "generate" ? K : never;
}[AiTaskName];
export type EmbedTaskName = {
  [K in AiTaskName]: (typeof AI_TASKS)[K]["kind"] extends "embed" ? K : never;
}[AiTaskName];
