import type { AiConfig } from "../db/repositories/ai-config";
import { AIClient } from "./client";
import { createProviders } from "./openai-provider";

let cached: { signature: string; client: AIClient } | undefined;

/**
 * One client per configuration, kept for as long as the settings do not change, so the circuit
 * breaker remembers a provider that keeps failing instead of starting over with every task.
 */
export function clientFor(config: AiConfig): AIClient {
  const signature = JSON.stringify(config);
  if (cached?.signature !== signature) {
    cached = { signature, client: new AIClient({ config, providers: createProviders(config) }) };
  }
  return cached.client;
}
