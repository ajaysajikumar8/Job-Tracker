import type { ClipPayload } from "@jat/shared/clip";
import type { Failure, SendResult } from "./api";
import type { Sent } from "./outbox";

/** What the popup asks of the background worker, the only sender. */
export type Request =
  | { type: "clip"; payload: ClipPayload }
  | { type: "retry"; id?: string }
  | { type: "discard"; id: string };

export type Reply = { ok: true; sent?: Sent } | { ok: false };

export const ask = (request: Request) => chrome.runtime.sendMessage<Request, Reply>(request);

export type Tone = "ok" | "warn" | "bad";
export type Note = { tone: Tone; text: string };

export function failureNote(failure: Failure, appUrl: string, reason?: string): Note {
  switch (failure) {
    case "unreachable":
      return {
        tone: "warn",
        text: `Can't reach the app at ${appUrl}. Start it (pnpm dev or pnpm start). Your clip is saved and will be sent.`,
      };
    case "app_error":
      return {
        tone: "warn",
        text: "The app hit an error. Your clip is saved and will be tried again.",
      };
    case "wrong_code":
      return {
        tone: "bad",
        text: "The pairing code is wrong or revoked. Pair again in the extension settings, then try again.",
      };
    case "wrong_origin":
      return {
        tone: "bad",
        text: "The app refused this extension. Check that it was loaded from this repository.",
      };
    case "demo":
      return { tone: "bad", text: "That is the read-only demo. It accepts no clips." };
    case "too_large":
      return { tone: "bad", text: "Too large to send. Shorten the description." };
    case "invalid":
      return { tone: "bad", text: `The app rejected it. ${reason ?? "Check the fields."}` };
    case "not_the_app":
      return {
        tone: "bad",
        text: "Something answered, but it is not the job tracker. Check the address in settings.",
      };
  }
}

function deliveredText(result: Extract<SendResult, { kind: "delivered" }>, attempts: number) {
  const tracked = result.target === "posting";
  switch (result.status) {
    case "created":
      return "Added to your Backlog.";
    case "restored":
      return "Back in your Backlog. You had rejected it.";
    case "updated":
      return tracked ? "Updated your tracked job." : "Updated the Backlog item.";
    case "unchanged":
      // On a resend, "no change" means an earlier attempt arrived and only its answer was lost.
      if (attempts > 1) return "Sent. The app has it.";
      return tracked ? "Already in your tracker." : "Already in your Backlog.";
    case "ignored":
      return "Already in your tracker. A job you entered by hand is not changed.";
  }
}

export function sentNote({ result, attempts }: Sent, appUrl: string): Note {
  return result.kind === "delivered"
    ? { tone: "ok", text: deliveredText(result, attempts) }
    : failureNote(result.kind, appUrl, result.reason);
}
