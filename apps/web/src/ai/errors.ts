/** Why one provider call failed, in the terms the routing rules (ADR 0005) care about. */
export type FailureKind =
  | "transient" // timeout, connection trouble, 5xx, 429: worth retrying
  | "auth" // 401 / 403: a configuration problem, fall back and warn
  | "bad_request" // 400 / 422: the next provider would fail the same way
  | "model_not_found" // the provider does not serve the model
  | "invalid_output" // the reply did not match the schema
  | "wrong_dimensions"; // an embedding of the wrong size: never write it

/** Why a `transient` failure happened. Only used to word a message: the routing rules treat them all alike. */
export type TransientCause =
  | "rate_limited"
  | "overloaded"
  | "timeout"
  | "unreachable"
  | "not_an_api"; // something answered, but not as an API: a wrong address, a Wi-Fi sign-in page

/** Thrown by a provider. Carries no provider text, which could hold a URL or a key. */
export class ProviderError extends Error {
  override name = "ProviderError";
  constructor(
    readonly kind: FailureKind,
    readonly cause?: TransientCause,
  ) {
    super(kind);
  }
}

export type AiErrorKind =
  | "disabled" // mode is none
  | "consent_needed" // personal data, and no provider it may go to: waits for the user
  | "unavailable" // providers are down or rate limited: try again later
  | "model_unavailable" // no provider serves the model
  | "rejected" // the request itself was refused
  | "auth" // every provider rejected its credentials
  | "invalid_output"
  | "wrong_dimensions";

/** What a task gets when no provider could do the work. Messages are fixed text, never provider text. */
export class AiError extends Error {
  override name = "AiError";
  constructor(
    readonly kind: AiErrorKind,
    message: string,
    readonly warnings: string[] = [],
  ) {
    super(message);
  }

  /** True when the same task may succeed later, so it should stay queued rather than fail. */
  get retryable() {
    return this.kind === "unavailable" || this.kind === "consent_needed";
  }
}
