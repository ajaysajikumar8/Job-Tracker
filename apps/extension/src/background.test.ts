import type { ClipPayload } from "@jat/shared/clip";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Request } from "./messages";
import type { Entry } from "./outbox";

const clip = (id: string): ClipPayload => ({
  clip_id: id,
  source_url: "https://jobs.example.test/1",
  candidate: { title: "Clerk" },
});

afterEach(() => vi.unstubAllGlobals());

describe("the worker", () => {
  it("stores a new clip while an older one is still being sent", async () => {
    const waiting: Entry = {
      payload: clip("old"),
      state: "pending",
      attempts: 1,
      nextAttemptAt: 0,
    };
    const stored: Record<string, unknown> = { outbox: [waiting] };
    let listener: (request: Request, sender: { id: string }, reply: () => void) => void = () => {};
    vi.stubGlobal("fetch", () => new Promise(() => {}));
    vi.stubGlobal("chrome", {
      storage: {
        local: {
          get: async (key: string) => ({ [key]: stored[key] }),
          set: async (values: object) => Object.assign(stored, structuredClone(values)),
        },
      },
      alarms: { create: async () => {}, clear: async () => {}, onAlarm: { addListener: () => {} } },
      runtime: {
        id: "self",
        onMessage: {
          addListener: (added: typeof listener) => {
            listener = added;
          },
        },
        onStartup: { addListener: () => {} },
      },
    });
    await import("./background");
    listener({ type: "clip", payload: clip("new") }, { id: "self" }, () => {});
    await vi.waitFor(() =>
      expect((stored.outbox as Entry[]).map((entry) => entry.payload.clip_id)).toEqual([
        "old",
        "new",
      ]),
    );
  });
});
