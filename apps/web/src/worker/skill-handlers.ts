import { z } from "zod";
import type { AIClient } from "../ai/client";
import { splitText } from "../ai/embedding-text";
import { AiError } from "../ai/errors";
import { groundedSkills, skillRequest } from "../ai/skills";
import { type AiConfig, getAiConfig } from "../db/repositories/ai-config";
import { requestEmbedding } from "../db/repositories/embeddings";
import {
  jobSkillSource,
  resumeSkillSource,
  type SkillProvenance,
  storeJobSkills,
  storeResumeSuggestions,
} from "../db/repositories/skills";
import { NEEDS_USER_RETRY_MS, PROVIDER_DOWN_RETRY_MS } from "./embed-handlers";
import {
  DeferTaskError,
  defineHandler,
  type HandlerRegistry,
  PermanentTaskError,
} from "./registry";

/**
 * Finds skills in text with the chat model, one chunk at a time. A provider that is down, or a
 * key that needs fixing, leaves the task waiting; a reply that never becomes usable ends it.
 * Nothing is written here: each handler writes only if the text is still the one the model read,
 * and only the skills that really appear in it.
 */
export function skillHandlers(makeClient: (config: AiConfig) => AIClient): HandlerRegistry {
  /**
   * The skills found across the whole text and who found them, or undefined when AI was turned
   * off while the task waited.
   */
  async function ask(config: AiConfig, task: "skillExtraction" | "resumeParse", source: string) {
    try {
      const client = makeClient(config);
      const found: string[] = [];
      let by: SkillProvenance | undefined;
      for (const chunk of splitText(source)) {
        const reply = await client.generate(task, skillRequest(chunk));
        found.push(...reply.value.skills);
        by = {
          provider: reply.provider,
          model: reply.model,
          promptVersion: reply.promptVersion,
        };
      }
      return by && { skills: groundedSkills(found, source), by };
    } catch (error) {
      if (!(error instanceof AiError)) throw error;
      if (error.kind === "disabled") return undefined;
      if (error.retryable) {
        throw new DeferTaskError(error.message, PROVIDER_DOWN_RETRY_MS);
      }
      if (error.kind === "auth" || error.kind === "model_unavailable") {
        throw new DeferTaskError(error.message, NEEDS_USER_RETRY_MS);
      }
      throw new PermanentTaskError(error.message);
    }
  }

  return {
    // A private job's description. Government jobs never reach here (see `jobSkillSource`).
    skill_extract: defineHandler({
      payload: z.object({ jobId: z.string().min(1) }),
      run: async ({ jobId }, { db }) => {
        const config = await getAiConfig(db);
        if (config.mode === "none") return; // turned off while the task waited
        const source = await jobSkillSource(db, jobId);
        if (source === "") return; // the job is gone, or has no description left
        const reply = await ask(config, "skillExtraction", source);
        if (!reply) return;

        await db.transaction(async (tx) => {
          // Edited while the model was working: this answer is stale, and the edit queued its own task.
          if ((await jobSkillSource(tx, jobId)) !== source) return;
          await storeJobSkills(tx, jobId, reply.skills, reply.by);
          // The job's vector is made from its skills too.
          if (reply.skills.length > 0) await requestEmbedding(tx, { kind: "job", id: jobId });
        });
      },
    }),

    // The resume holds personal data: the client sends it to a cloud provider only with consent.
    // The result is suggestions for the user to confirm, never written into their own skills.
    resume_parse: defineHandler({
      payload: z.object({}),
      run: async (_payload, { db }) => {
        const config = await getAiConfig(db);
        if (config.mode === "none") return;
        const source = await resumeSkillSource(db);
        if (source === "") return; // the resume was removed, or its text is not ready
        const reply = await ask(config, "resumeParse", source);
        if (!reply) return;

        await db.transaction(async (tx) => {
          if ((await resumeSkillSource(tx)) !== source) return; // a newer resume queued its own task
          await storeResumeSuggestions(tx, reply.skills, reply.by);
        });
      },
    }),
  };
}
