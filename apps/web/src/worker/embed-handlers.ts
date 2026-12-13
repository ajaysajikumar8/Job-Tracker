import { z } from "zod";
import type { AIClient } from "../ai/client";
import { embeddingChunks, poolVectors } from "../ai/embedding-text";
import { AiError } from "../ai/errors";
import { type AiConfig, getAiConfig } from "../db/repositories/ai-config";
import {
  clearPauseIfSet,
  type EmbedTarget,
  embeddingSource,
  ensurePin,
  getPause,
  pauseEmbedding,
  resolveEmbeddingModel,
  storeEmbedding,
} from "../db/repositories/embeddings";
import { requestFitScore } from "../db/repositories/fit";
import {
  DeferTaskError,
  defineHandler,
  type HandlerRegistry,
  PermanentTaskError,
} from "./registry";

export const PROVIDER_DOWN_RETRY_MS = 60_000;
export const NEEDS_USER_RETRY_MS = 10 * 60_000;

/**
 * Embeds one row. A provider that is down, or a key that needs fixing, leaves the task queued and
 * waiting (nothing is lost); a request that can never work fails it. A vector is written only if
 * the text it came from is still the row's text.
 */
export function embedHandlers(makeClient: (config: AiConfig) => AIClient): HandlerRegistry {
  async function embedTarget(
    db: Parameters<Parameters<typeof defineHandler>[0]["run"]>[1]["db"],
    target: EmbedTarget,
  ) {
    const config = await getAiConfig(db);
    if (config.mode === "none") return; // turned off while the task waited
    const text = await embeddingSource(db, target);
    if (text === "") return; // the row is gone, or has nothing left to describe it

    const { model } = await resolveEmbeddingModel(db, config.embeddingModel);
    if ((await getPause(db))?.model === model) {
      throw new DeferTaskError(
        "Embedding is paused: the model is not available. Try again from Settings → AI.",
        NEEDS_USER_RETRY_MS,
      );
    }

    const parts: { vector: number[]; weight: number }[] = [];
    try {
      const task = target.kind === "job" ? "embedJob" : "embedProfile";
      const client = makeClient(config);
      // One request per chunk, so each stays inside the request timeout on a slow CPU.
      for (const chunk of embeddingChunks(text)) {
        const [vector] = (await client.embed(task, [chunk.text], { model })).vectors;
        if (!vector) throw new PermanentTaskError("The provider returned no vector.");
        parts.push({ vector, weight: chunk.weight });
      }
    } catch (error) {
      if (!(error instanceof AiError)) throw error;
      if (error.kind === "disabled") return;
      if (error.retryable) {
        throw new DeferTaskError(error.message, PROVIDER_DOWN_RETRY_MS);
      }
      if (error.kind === "auth") throw new DeferTaskError(error.message, NEEDS_USER_RETRY_MS);
      if (error.kind === "model_unavailable") {
        await pauseEmbedding(db, model);
        throw new DeferTaskError(error.message, NEEDS_USER_RETRY_MS);
      }
      throw new PermanentTaskError(error.message);
    }
    const vector = poolVectors(parts);

    // The text may have been edited while the provider was working: then this vector is stale, and
    // the edit has queued its own task.
    if ((await embeddingSource(db, target)) !== text) return;
    await storeEmbedding(db, target, vector, model);
    await ensurePin(db, model);
    await clearPauseIfSet(db);
    await requestFitScore(db);
  }

  return {
    embed_job: defineHandler({
      payload: z.object({ jobId: z.string().min(1) }),
      run: ({ jobId }, { db }) => embedTarget(db, { kind: "job", id: jobId }),
    }),
    embed_profile: defineHandler({
      payload: z.object({}),
      run: (_payload, { db }) => embedTarget(db, { kind: "profile" }),
    }),
  };
}
