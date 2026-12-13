# 5. AI Strategy: Optional, Local-First, Provider-Agnostic

Date: 2026-10-30

## Status

Accepted. Replaces the original ADR 0007 (`local | cloud | hybrid` AIClient with an OpenAI fallback) from commit `3de4acf`.

Amended (November 2026): the "Configuration: environment defaults, database overrides" section was added, and the entry for a chain provider that is not configured was clarified (below).

Amended (2026-11-29): `fit_score` is computed from embeddings, and the AI settings storage is recorded (amendment at the end).

Amended (2026-11-09): embeddings may run on BYOK, and the pinned unit is the model and vector size, not the provider (amendment at the end; the sections it affects were updated in place).

## Context

AI speeds up several tasks but is not required for any of them:

| Task | Phase | Without AI |
|:---|:---|:---|
| Resume text → structured skills | 1 | Manual skill entry (already required by Epic 7) |
| Semantic fit score (private jobs) | 1 | No score shown |
| Skill extraction from job descriptions | 1–2 | Manual tags |
| Duplicate detection in the Backlog | 2 | Exact/fuzzy title + organisation match |
| Post-mortem keyword extraction | 2 | Manual tags |
| Government PDF table parsing | 3 | Rule-based parsing, then manual correction |

Government eligibility (age, category, degree, domicile) is **rule-based and never uses an LLM**.

ADR 0002 rules out paying for inference on anyone's behalf and requires personal data to stay local by default.

## Decision

### Three provider modes, set by the user

| Mode | Meaning |
|:---|:---|
| `none` | AI features hidden. The app is fully usable. **Default** until a provider is configured. |
| `ollama` | Local Ollama server, installed by the user. Free and private. |
| `byok` | The user's own key for any OpenAI-compatible endpoint (OpenAI, Groq, OpenRouter, Gemini, Anthropic compatibility endpoints). |

Ollama is not bundled. The README documents installing it and pulling the models.

### Configuration: environment defaults, database overrides

- **Defaults come from the environment** (`.env.local`, or the Docker env): `AI_MODE`, `OLLAMA_BASE_URL`, `EMBEDDING_MODEL`, `EXTRACTION_MODEL`, `BYOK_BASE_URL`, `BYOK_API_KEY`, `BYOK_MODEL`. All are optional. With none set, the mode is `none`. They are validated by the shared `env.ts` (Zod).
- **Settings → AI can override any field.** Overrides are stored in the database. A single resolver (`getAiConfig()`, used by the worker, where all AI runs) returns the database override if there is one, otherwise the environment value, otherwise the built-in default.
- **Each field shows its source** ("from environment" or "overridden") and has **Reset to default**, which deletes the override.
- **Secrets are never returned to the browser**, whether they came from the environment or from an override. The UI shows only "set" or "not set".
- **Consent is not configurable by env.** "Allow cloud processing of personal data" lives only in Settings and defaults to off, so a Docker config cannot silently send personal data to a provider.
- **Backups:** an API key saved as an override is a secret in the database and is excluded from backups (ADR 0008). A key supplied by the environment is not in the database at all, so there is nothing to export and nothing to re-enter after a restore.
- **Changing the embedding model** is allowed in both places. It is a guarded action and never re-embeds silently (see "Embeddings are pinned").
- **Docker:** inside a container `localhost` is the container itself, so `OLLAMA_BASE_URL` must point at the host (for example `http://host.docker.internal:11434/v1`). The README says so.
- **Mode and chains:** `AI_MODE` is the master switch. In `none` no chain runs. In `ollama` or `byok`, a chain entry whose provider is not configured (no URL, or no key) is skipped rather than treated as a failure.

### One client, OpenAI-compatible

- A single `AIClient` built on the `openai` npm SDK. Switching provider changes only `baseURL`, key and model name.
- Rejected: **LangChain** (the calls are single structured requests, not chains or agents). **Vercel AI SDK** would also work, and is worth reconsidering only if a non-OpenAI-compatible provider is ever needed.

### Per-task routing with fallback chains

Each task declares an ordered chain of providers and a `containsPii` flag:

```ts
fitScoring:      { chain: ["byok", "ollama"], containsPii: true }  // removed 2026-11-29: fit_score is embedding similarity (see the last amendment)
skillExtraction: { chain: ["ollama", "byok"], containsPii: false }
embedJob:        { chain: ["ollama", "byok"], pinned: true, containsPii: false }
embedProfile:    { chain: ["ollama", "byok"], pinned: true, containsPii: true }
```

Fallback rules:
- **Retry, then fall back** on timeouts, 5xx and 429.
- **Fall back and surface a warning** on 401/403, since a bad key is a configuration bug.
- **Do not fall back** on 400, because the next provider would fail the same way.
- **Model not found** (404, or a "model not found" error): permanent for that provider and model, so it is not retried. Generative tasks move to the next provider in the chain. Embeddings never move to a different model (see "Embeddings are pinned").
- **Invalid structured output:** retry once, then try the next provider in the chain.
- A simple circuit breaker skips a provider after repeated failures, so a dead provider doesn't add a timeout to every task.
- **PII guard:** a task with `containsPii: true` never goes to a `byok` provider unless the user has explicitly allowed cloud processing of personal data in settings.

### Structured output is always validated

Every extraction prompt has a Zod schema. Model output is parsed with it, and invalid output is treated as a failure. Small local models produce malformed JSON often enough that this is required.

### Embeddings are pinned

- **The pinned identity is the model id plus the vector size.** It is stored in settings (`embedding_model`, `embedding_dimensions`) when the first vector is written, and every vector row also stores `embedding_model`. The default is `nomic-embed-text` at 768. Vectors from different models are **never** compared, and embeddings **never** fall back to a different model.
- **Any provider that serves the pinned model at the pinned size may be used**, in the order `ollama`, `byok`. Switching between `none`, `ollama` and `byok` in any direction is free while the model is unchanged: stored vectors stay valid and nothing is re-embedded. With `none`, no embedding task is queued and existing vectors are left unused.
- **PII:** a profile embedding is built from resume text, so `embedProfile` is `containsPii: true` and reaches a BYOK provider only if cloud processing is allowed. A job embedding is built from a job description and is treated like skill extraction (`containsPii: false`).
- **The vector size is fixed by the schema.** The column is `F32_BLOB(768)` (ADR 0004). Settings offers only models that return exactly that size, natively or through the provider's output-size parameter. The connection test checks it, and every response length is checked again: a wrong-length vector fails the task and is never written. Moving to a different size is a maintainer release, not a setting: a new Drizzle migration for the column plus a forced full re-embed. Vectors are derived data (ADR 0008), so nothing is lost.
- **Changing the model is a guarded action.** Settings shows the number of rows affected and, on BYOK, a warning that the re-embed makes one API call per row. After the user confirms, a full re-embed is queued. Until it finishes, similarity features skip rows whose `embedding_model` differs from the active model.
- **Re-embeds that can cost money are never silent.** If the configured model differs from the pinned one at start-up (for example after an env change), the app shows a banner and offers the re-embed. After a restore (ADR 0008), vectors are rebuilt automatically on Ollama, and on BYOK the app asks first. A new default model shipped in a release therefore applies to new installs only, and existing installs keep their pin until the user re-embeds.
- **Provider down** (timeout, 5xx, 429): the task stays queued and retries later.
- **Model unavailable** (the provider no longer serves the pinned model: removed from Ollama, or retired by a cloud provider): this is permanent and not retried. Embedding tasks pause and a banner says so. Existing vectors stay valid, and Settings shows coverage ("N of M jobs have embeddings"). Similarity features skip rows without a vector, and duplicate detection falls back to title and organisation matching. The fix is to choose another model and run the guarded re-embed. A provider that cannot serve embeddings at all (for example an Anthropic key, since Anthropic offers no embedding model) is reported the same way by the connection test.

### Provenance on every AI output

Every AI-generated value stores `provider`, `model` and `prompt_version`. The UI can show "scored by local model", and stale results can be re-run after a prompt or model change.

### Where AI runs

All AI calls run in the **worker** (ADR 0003), never inside a web request. The demo makes **no AI calls**: a seed/export script runs the pipeline locally over sample data and writes the results into the demo database (ADR 0002).

### Default local models (configurable)

| Model | Use |
|:---|:---|
| `nomic-embed-text` | Embeddings |
| `llama3.2:3b` (or another small instruct model) | Structured extraction |

## Consequences

- **Positive:** Zero AI cost to the author. Personal data stays local unless the user opts in.
- **Positive:** Every feature degrades gracefully to manual entry, so AI never blocks core use.
- **Positive:** Provenance and pinned embeddings keep scores comparable and debuggable.
- **Negative:** Local models on CPU are slow (3–8 s per call) and lower quality for nuanced fit scoring. This is acceptable because the calls run in the background.
- **Negative:** Ollama needs roughly 2.5 GB of extra RAM, which is the user's cost to choose.

## Amendment (2026-11-09): embeddings may use BYOK; the model is pinned, the provider is not

The sections above were updated in place (routing, fallback rules, "Embeddings are pinned"). This section records why.

**Problem.** The original decision set `embeddings: { chain: ["ollama"], pinned: true }`, which tied two rules together. What must stay fixed is the embedding **model** and its vector size, because vectors from different models cannot be compared. The provider that serves it does not matter. An Ollama-only chain left a user with a BYOK key and no Ollama without similarity features, and the ADR gave no privacy reason for it.

**What changed**
- The chain is `ollama`, `byok`, and the pinned unit is model id plus vector size, not the provider.
- The single `embeddings` task is split into `embedJob` (no PII, like skill extraction) and `embedProfile` (resume text, PII), so the consent switch applies to the profile embedding only.
- Changing the model, a start-up mismatch and a restore never start a paid re-embed silently.
- Model-not-found is a permanent failure with a defined degraded state (coverage shown, duplicate detection falls back to fuzzy matching).
- ADR 0004 (vector size) and ADR 0008 (restore step 9) were aligned.

### Alternatives considered

| Option | Why not |
|:---|:---|
| Lock the user to one provider mode (Ollama or BYOK) | The mode governs every AI task, not only embeddings. What decides vector compatibility is the model. Locking also strands a user who uninstalls Ollama or whose cloud model is retired. |
| Runtime-configurable vector size | Bootstrap applies only pre-generated migrations (ADR 0004), so Settings cannot change the column. A different size is a release change. |
| Keep embeddings Ollama-only | BYOK-only users lose similarity features for no technical reason. |
| Lock the embedding model for good, with no change path | Cloud embedding models are retired from time to time. A guarded re-embed is the safer exit. |

### Consequences

- **Positive:** a user whose BYOK provider has a suitable embedding model gets similarity features without Ollama.
- **Positive:** provider and mode can change without touching stored vectors.
- **Negative:** with BYOK, resume text leaves the machine for embeddings. The consent switch gates it, and the README must say so.
- **Negative:** Settings offers only models that return 768 values. A model of another size needs a release.
- **Negative:** a model change or restore on BYOK costs one API call per row.
- **Open question:** the same model name on two different hosts is assumed to give equivalent vectors. Quantisation or normalisation differences could break that. If it matters, a provider change with the same model name would also need a re-embed.
- **Open question:** which cloud embedding models return 768 values, and whether their endpoint is OpenAI-compatible, has not been verified. Check before documenting any as supported. (Voyage AI, the provider Anthropic points to, lists 256, 512, 1024 and 2048 and no 768.)
- **Open question (settled 2026-11-29, see the amendment below):** how `fit_score` is computed.
- **Follow-ups:** `docs/PHASE-1-PLAN.md` M9 (done alongside this amendment) carries the tests for the length check, the mismatch banner and the model-unavailable state.

## Amendment (2026-11-29): `fit_score` from embeddings; where the AI settings live (M9 slice 9a)

**`fit_score` is embedding similarity, not a generative judgement.** It is the cosine similarity between the profile vector and the job vector, scaled to 0 to 100, for private jobs only. The `fitScoring` generative task is removed from the routing table, and `fit_score` needs no extraction model.

- **Why:** it is deterministic and cheap, runs the same on a local CPU as in the cloud, and sends nothing beyond what `embedProfile` and `embedJob` already send. A generative judge is slow on CPU, varies between runs and would send resume text again.
- **Consequence:** with no embedding model available (a BYOK provider with no 768-value model and no Ollama) there is no fit score. Nothing else is affected.
- **Provenance:** `fit_model` is the embedding model, and `fit_prompt_version` becomes a version of the scoring formula, bumped when it changes so stale scores can be recomputed.
- **PII:** the profile vector already comes from `embedProfile`, so the consent switch gates the profile side as before. Computing the score is local arithmetic.

**Storage of the AI settings**

| Settings key | Holds | In backups |
|:---|:---|:---|
| `ai_overrides` | only the fields the user overrode (`mode`, `ollama_base_url`, `embedding_model`, `extraction_model`, `byok_base_url`, `byok_model`) | yes |
| `ai_byok_api_key` | a key saved in Settings | no (secret-named, ADR 0008) |
| `ai_allow_cloud_pii` | the consent switch | no: install-specific, so a restore keeps this install's value and a backup can never grant consent |

`getAiConfig(db, env)` resolves each field as override, else environment, else built-in default, and `describeAiConfig` is the browser-safe view: each field's source, and the key only as set or not set. Reset to default deletes the override. A stored override that no longer validates is ignored, so a bad value cannot stop the worker.

## Amendment (2026-11-29): how the routing rules were built (M9 slice 9b)

The client is `src/ai/client.ts` (`AIClient`), the SDK adapter is `src/ai/openai-provider.ts`, and the per-task table is `src/ai/tasks.ts`. Where the ADR left room, this is what was decided:

- **Mode decides which providers are in play.** In `none` no task runs. In `ollama` only Ollama is used, so a cloud key that happens to be saved is never called. In `byok` each task's chain runs in order and Ollama is a local fallback. A cloud provider with no URL, key or model is skipped quietly. Ollama is always eligible, because it has a built-in local address, so a user with only a cloud key sees a refused connection first, and the circuit breaker stops that costing time after a few tasks.
- **Fallback on a missing model.** A 404 or "model not found" is permanent for that provider (no retry) and the next provider is tried. For embeddings the model stays the same, so "next provider" means the same model elsewhere, never a different model. If no provider serves it, the error is `model_unavailable`.
- **Retries.** A timeout, 5xx, 429 or refused connection is retried twice, after 500 ms and 1 s, before moving on. The SDK's own retries are turned off so these rules are the only ones.
- **Circuit breaker.** Three failed tasks in a row (each already retried) put a provider to rest for 60 seconds, in memory per worker process. Any success resets the count. Only "provider down" failures count, never a bad key or a missing model.
- **Personal data.** A task that handles personal data skips the cloud provider unless consent is on, and adds a warning that says so, so a task stuck behind a stopped Ollama shows both reasons.
- **Errors.** A task that cannot be done gets an `AiError` with a kind and fixed text: `unavailable` (retry later, so keep it queued), `model_unavailable`, `auth`, `rejected`, `invalid_output`, `wrong_dimensions`, `disabled`. Messages and warnings never carry provider text, a URL or a key. A bug (anything that is not a provider failure) is not caught.
- **Embeddings** are checked on the way out: the right count, exactly 768 finite numbers each. A wrong-sized vector stops the chain at once, since another provider serving the same model would return the same size.
- **Tasks:** `resumeParse` was added to the table (personal data, chain `ollama`, `byok`), since resume text is the most personal input there is.

## Amendment (2026-11-29): the connection test (M9 slice 9c)

The connection test is the one AI call made inside a web request, not in the worker. It is started by a person who is waiting for the answer, sends a fixed one-word prompt and never any of their data, and uses shorter timeouts (30 s chat, 15 s embeddings). It tests the saved settings only, never unsaved form values, so a key typed into the page is not sent anywhere until it is saved. It checks each provider the current mode would use, for chat and for embeddings separately, and reports a missing model, a rejected key, an unreachable server and an embedding model that does not return exactly 768 values. The embedding check is what catches a provider with no usable embedding model (for example an Anthropic key).

## Amendment (2026-11-29): how embeddings were built (M9 slice 9d)

- **What is embedded.** Private jobs that have a description (or extracted skills), and the profile when it has resume text or skills. Government jobs are matched by rules, so they get no vector. The text is the title and organisation plus the description and skills for a job, and the resume text, skills and years of experience for the profile (never date of birth, category or domicile), capped at 8,000 characters.
- **When a vector is replaced.** Any edit that changes that text drops the old vector at once (it no longer describes the row) and queues a new one, but only when AI is on. With AI off nothing is ever queued, and switching it on queues what is missing. `updated_at` is never touched by a vector write.
- **The pin** is the `embedding_pin` setting (`{model, dimensions}`), written with the first vector and backed up. While no vector exists it simply follows the configured model. While vectors exist it is the model every new vector uses, even if the settings name another, so models are never mixed.
- **Who decides what.** On Ollama, missing vectors are queued automatically at worker start and after a settings change. On a cloud provider, and after any change of model, nothing is queued until the user confirms (one API call per row). A restore keeps the pin but not the vectors, so Ollama rebuilds them and a cloud provider asks first.
- **Re-embed is checked first.** Before the pin moves, the new model is tried once with a fixed word: it must exist and return exactly 768 values, or the re-embed is refused with the reason and nothing changes. (Found in the live check: without this, one wrong choice such as a 1024-value model orphaned every good vector.)
- **Waiting is not failing.** A task whose provider is down, or whose key is rejected, goes back in the queue to try later (`DeferTaskError`, 1 minute and 10 minutes) and its attempt is not counted, so it can wait indefinitely. Only a request that can never work (refused, wrong-sized vector) fails the task, and Settings shows that with the reason and a Try again button.
- **Paused** (`embedding_paused`, install-specific, never backed up) is set when no provider serves the pinned model. Tasks wait without calling the provider. Try again, or moving the pin, clears it, and a paused install that also has a model change still offers the re-embed.
- A user action that starts work (Try again, Embed them now, Re-embed) also makes tasks that were told to wait run now.

## Amendment (2026-11-29): which embedding models fit, and asking cloud providers for 768 values (M9, after slice 9d)

Research done to answer the open question about 768-value models (sources are the vendors' own pages unless said):

- **Ollama.** `nomic-embed-text` is the default: 274 MB, "2K" context on its Ollama page. Its 768 values are not stated on that page (third-party sources and the model's own documentation give it), so the connection test is the real check. `embeddinggemma` is 622 MB, also "2K" context, needs Ollama 0.11.10 or later, and Google's model card gives 768 (shortenable to 512, 256 or 128). `mxbai-embed-large` and `bge-m3` return 1024 and are refused by the app. Ollama's OpenAI-compatibility page lists `dimensions` as supported on `/v1/embeddings`.
- **Cloud.** OpenAI's reference says `dimensions` is "only supported in `text-embedding-3` and later models", so those models can be asked for 768 (their default is larger). Gemini's compatibility page shows an embeddings example but does not mention `dimensions`, so a Gemini key is unverified. Models that return 768 natively (Fireworks `nomic-embed-text-v1.5`, `bge-base-en-v1.5`, Jina v2 base) are known only from third-party catalogues and should be checked on the provider's own page before being documented as supported.

Decisions:

- The input cap is now 6,000 characters (about 1,500 tokens), inside the 2K-token context Ollama lists for both local models. It replaces the 8,000 given in the slice 9d amendment.
- The cloud provider is sent `dimensions: 768` with every embedding request, as the 2026-11-09 amendment already intended ("natively or through the provider's output-size parameter"). Ollama is not sent it, since its usual models return 768 already. A provider that rejects the field answers 400, which the connection test and the pre-flight probe explain in plain words ("some providers do not accept the size setting this app sends for embeddings: try another embedding model").
- Still open: a real run against Ollama and `nomic-embed-text` (slice 9g), and a Gemini or Fireworks key to confirm those two.

## Amendment (2026-11-29): checked against a real Ollama (M9, after slice 9d)

Run on Ollama 0.40.19 with `nomic-embed-text` (274 MB, 137M parameters), on a CPU-only machine, with the app on its built-in defaults and no overrides.

- **Size and shape.** Vectors are 768 values, unit length (norm 1.0), all finite. The app stored them as 3,072-byte blobs (768 x 4), and the database's `vector_distance_cos` gave the same similarities as an independent calculation, to three decimals.
- **Speed.** About 0.5 s for the first call (model load), 0.04 s warm. Whole tasks, including the queue, took 0.3 to 0.8 s each. A 6,000-character input took about 5 s on this CPU.
- **`dimensions`.** Ollama accepts it for `nomic-embed-text` on `/v1/embeddings` (768 returns 768, 256 returns 256), so it would be harmless to send. It is still sent to the cloud provider only.
- **Oversized input.** Ollama does not error: inputs of 12,000 and 40,000 characters were accepted and took the same time, so the text is truncated silently. The 6,000-character cap is about speed and about keeping the part of a resume that matters, not about avoiding errors.
- **Errors.** An unknown model is `404 model 'x' not found`, which the client already treats as "model not found". A port with nothing listening reads as "No answer", and the task waits and finishes by itself once the address is right (about 36 s later with the 60 s wait).
- **Quality: raw cosine is compressed, so it cannot be shown as a percentage.** For a profile of "Skills: Go, SQL, 5 years", related jobs scored 0.59 to 0.60, a security job 0.46, and an unrelated pastry-chef job 0.39, against 0.37 for a Kubernetes platform job. Nothing scored near 0. A richer profile text (resume-like) separated the best match clearly (0.73 against 0.40 for the unrelated job). Nomic's task prefixes (`search_query:`, `search_document:`) changed little: they fixed one ordering on the sparse profile and did not change the ranking on the rich one, so they are not worth a model-specific setting yet.
- **For slice 9f.** The fit score must be relative, not `cosine x 100`: scale between a floor (what unrelated jobs score, about 0.40 here) and a ceiling, or rank within the user's own jobs, and say that it is a ranking aid. It gets better with a resume on file, so the screen should say when the profile is too thin to score well.
- **Chat model.** Not installed here: the connection test reports it, correctly, as `llama3.2:3b` missing. Slice 9e needs `ollama pull llama3.2:3b`, a download of roughly 2 GB, and this machine has about 5 GB free.

## Amendment (2026-11-30): the chat model, and how skills are asked for (M9 slice 9e)

Measured on Ollama 0.40.19 on a CPU-only machine, with the app's own prompt, JSON mode and `temperature: 0`.

- **Default chat model is now `qwen2.5:3b` (about 1.9 GB), not `llama3.2:3b`.** On the same inputs both read at 30 to 80 tokens per second and write at about 8, so raw speed is equal. The difference is what they write. On a 4.6k-character resume `llama3.2:3b` listed 51 skills, 18 of them not in the text ("Scrum", "Banking", "Agile"), and took 52 s; `qwen2.5:3b` listed 13, all in the text, in 26 s. Time follows output length, so the model that lists only what is there is also faster. Both give an empty list for text that holds an injected instruction, even when it also holds real skills: that fails safe (nothing injected appears) but loses the real ones. The model is still a setting (`EXTRACTION_MODEL`, Settings → AI), so a larger one can replace it.
- **An output cap is required.** The provider now sends `max_tokens: 400`. Without it a small model in JSON mode can repeat a list until its context is full: one request ran for over 8 minutes on a CPU, against the 120 s timeout. `max_tokens` is used because Ollama ignores `max_completion_tokens`. OpenAI's newer reasoning models reject `max_tokens`; that would surface as "the provider refused the request".
- **Skills are checked against the text.** A suggested skill that does not appear in the text the model was shown (compared ignoring case) is dropped, then the list is deduplicated and capped at 30 skills of at most 60 characters. A prompt cannot make a small model stop inventing, so the check is in code.
- **Input is cut at 6,000 characters** (whitespace collapsed), sent as one `<document>` block, with the instructions only in the system prompt. At that size reading took 26 to 55 s here, inside the timeout, and a skill that appears only in the last paragraph was still found. Long text is cut, not refused.
- **One prompt, one version.** Job descriptions and resumes share `skills-v1`; changing the prompt changes the constant, and the stored provenance says which version made a value.
- **Jobs.** `skill_extract` runs for private jobs only (government jobs are matched by rules, never by AI). A description edit clears the skills and all four provenance fields at once and queues a new run; a result is written only if the description is still the one the model read. New skills queue a new embedding, because a job's vector includes them. Private jobs that never had skills (from before AI was on) are queued by the same start-up and "Embed them now" paths as embeddings.

## Amendment (2026-11-30): how the fit score is computed (M9 slice 9f)

- **Formula.** `score = clamp((cosine − floor) / (ceiling − floor)) × 100`, to one decimal, using true cosine (dot product over both lengths), so a provider that does not return unit-length vectors scores the same. Version `fit-1` (`FIT_VERSION`, stored as `fit_prompt_version`). The score is a ranking aid, never shown as a percentage.
- **Calibration is per model** (`src/ai/fit.ts`). `nomic-embed-text` has floor 0.40 and ceiling 0.75, from the measurements above (unrelated jobs about 0.40, best match on a rich profile 0.73). Any other model uses the same numbers but is reported as "not calibrated", since its vectors spread differently. Add a model's own numbers only after measuring it, and bump `FIT_VERSION` when any calibration changes.
- **Each job is scored on its own**, so adding a job never changes another job's score. Ranking within the user's own jobs was rejected: it means nothing with one to three jobs and would rewrite every row on each change.
- **Task.** `fit_score` (no payload, dedupe key `fit_score`) re-scores every private job whose vector came from the same model as the profile's; vectors from different models are never compared. It is local arithmetic, so it needs no provider, never waits or retries, and runs in `byok` mode without the confirmation embeddings need. It does nothing in mode `none`. It is queued after every stored vector, at worker start and after a settings change (which also picks up a new `FIT_VERSION`). Provenance: `fit_provider` is `local`, `fit_model` is the embedding model, `fit_prompt_version` is `FIT_VERSION`.
- **Clearing.** A job's score and provenance are cleared with its vector when its text changes. A change to the profile text clears every score. Both go through `requestEmbedding`.
- **Same model name, different provider.** A vector row stores the model name, not the provider. A model served by Ollama and by a cloud provider under the same name is assumed to be the same vector space; this is not verified. A future provider column would allow a refusal to compare across providers; it was left out because it needs a migration for a rare case.


## Amendment (2026-11-30): Settings → AI shows only the chosen mode's fields

The form shows one block per mode. **Ollama** shows its address, the model for reading text and the model for matching. **Your own provider** shows its address, the model for reading text, the model for matching, the key and the consent switch. The model for matching is one setting shared by both modes, so it appears in whichever block is open. Hidden fields keep their saved values, and the Ollama backup in `byok` mode still uses them; its settings are edited by switching the mode to Ollama. In `byok` mode Test connection lists Ollama last as "(backup)", and its problems are warnings, not errors, since not having Ollama is fine there.

## Amendment (2026-11-30): clearer connection-test messages

A `transient` provider failure now carries a `cause` (`rate_limited` for 429, `overloaded` for 5xx, `timeout`, `unreachable`), used only to word the Settings message; the routing rules still treat them all alike. The old text ("check that it is running at that address") was written for Ollama and misled with a cloud provider. When your own provider cannot serve the pinned embedding model but Ollama can, the Matching result is a warning that says Ollama does the matching, and the embeddings notice says each vector is made by Ollama if it has the model, otherwise by the provider.

## Amendment (2026-11-30): Test connection tests only the chosen mode

This supersedes the earlier statements that the test checks every provider a mode would use, and the "(backup)" and "Ollama does the matching" wording above. In mode `ollama` only Ollama is tested; in mode `byok` only your own provider is, and Ollama is never called, so the test is no slower than one provider (about 4 s against a cloud provider). A failed check carries its `kind`. When your provider reports a missing embedding model, Matching is a warning that says Ollama does the matching if it has that model; it is not verified, since Ollama is not tested in that mode.

## Amendment (2026-11-30): the matching message is checked, not assumed

This replaces the unverified "if Ollama has this model" wording in the previous amendment. In mode `byok`, only when your own provider reports it has no such embedding model, the test makes one small embedding request to Ollama (`ollamaMatching` on the report). If Ollama serves the model, Matching is a warning, "done by Ollama". If it does not, Matching is a problem that gives Ollama's reason and says to pick a "Model for matching" the provider offers (768 values) or set up Ollama with the model. In every other case Ollama is not called.

## Amendment (2026-11-30): wording of the missing-embedding-model notice

When your own provider lacks the embedding model, `missingModelNotice` (in `connection-test.ts`) words the result: a warning "done by Ollama" when Ollama has it; "Neither your provider nor Ollama on this computer has <model>" when Ollama lacks it too; otherwise Ollama's own reason and a pointer to check that Ollama is running and has the model. The model-not-found sentence is never repeated.

## Amendment (2026-11-30): which provider reads text first in mode byok

A real run on a Gemini free-tier key showed that every task tried Ollama first, so the provider the user set up never read anything unless Ollama was down, and the footnote "Ollama is used as a backup" had it the wrong way round. This replaces the "Ollama first" chain for text in mode `byok`.

- **Text tasks** (`skillExtraction`, `resumeParse`) in mode `byok` now try the user's provider first and Ollama second. A new setting `text_provider` (`byok` | `ollama`, default `byok`, environment variable `TEXT_PROVIDER`, resettable like the other fields) lets a user who runs both put Ollama first. `AIClient.order` decides this in one place; mode `ollama` and mode `none` ignore it.
- **Embeddings** keep the chain `ollama`, then `byok`: the pinned `nomic-embed-text` is local and free, and the fit score is calibrated for it.
- **Consent is unchanged and runs after the ordering.** With cloud processing off, a resume skips the provider and is read by Ollama (the existing warning is kept); if Ollama is down, the task waits. Job descriptions are not personal data and go to the provider either way.
- **A provider that is not fully set up is skipped quietly**, so a user with only Ollama is unaffected. The choice appears in Settings only once the address, model and key are set, and the screen words it from the saved settings and the consent switch, without claiming Ollama is installed.
- **Test connection** still tests your provider only, plus one small Ollama chat request (`ollamaReading`) when Ollama is chosen to read first, since nothing else would have tried it.
- **Cost of a quota limit:** when the provider's daily quota is used up, each text task makes three requests (the first try and two retries on 429) before Ollama is tried. This repeats until the quota resets and is accepted for now.

## Amendment (2026-11-30): `text_provider` has no environment variable

The 2026-11-30 routing amendment gave `text_provider` an environment variable, `TEXT_PROVIDER`. It is removed: only a user who runs both Ollama and a cloud provider ever changes it, the choice is hidden in Settings until the provider is set up, and a headless setup is configured through the other AI variables anyway. `text_provider` is now a Settings-only field (`byok` or `ollama`, default `byok`, resettable like the others); it still shows "default" or "overridden", never "from environment". Everything else in that amendment stands.

## Amendment (2026-11-30): AI settings are Settings-only

This supersedes "Configuration: environment defaults, database overrides". The AI environment variables (`AI_MODE`, `OLLAMA_BASE_URL`, `EMBEDDING_MODEL`, `EXTRACTION_MODEL`, `BYOK_BASE_URL`, `BYOK_API_KEY`, `BYOK_MODEL`) are removed. Every AI field is set in Settings → AI, is stored in the database, and has **Reset to default**, which deletes the override so the built-in default applies. The resolver (`getAiConfig`) returns the override, else the built-in default.

- **Why:** for a single user with a Settings screen the variables were a second way to set the same thing. A key in `.env.local` is plain text on disk, while a key saved in Settings sits in the encrypted database. The only argument for the environment was a headless or Docker setup, and no Docker image exists yet.
- **Fields show "default" or "overridden"**; "from environment" is gone. Old `AI_*` lines left in an `.env.local` are ignored, not an error.
- **API key after a restore:** a saved key was already excluded from backups, so it must be entered again after a restore. The environment option that avoided this is gone.
- **Docker, when the image exists:** inside a container `localhost` is the container, so set the Ollama address in Settings to the host (for example `http://host.docker.internal:11434/v1`). A pre-seeded default can be reconsidered then, with its own amendment.
- Consent, the pinned embedding model, routing and every other rule in this ADR are unchanged. `.env.example` now holds only the recovery key, the data folder and port, and the demo settings.

## Amendment (2026-12-02): stale statements

- **The demo's AI results are hand-written.** The text above says a seed/export script runs the pipeline over sample data. That was replaced by the ADR 0002 amendment of 2026-11-30: skills and fit scores in the demo are hand-written sample values, with no AI pass.
- **No embedding duplicate matcher is planned.** Embeddings exist only for private jobs, and Backlog items are not embedded before Accept (ADR 0004 amendment, 2026-12-01). The Phase 2 duplicate check is a non-AI matcher; an embedding matcher is dropped unless real misses are recorded (`docs/PHASE-2-PLAN.md`, decision D6).
- **PDF table parsing is Phase 3**, not Phase 2.

## Amendment (2026-12-06): consent covers anything off this computer, and is tied to an address

From the security review of the AI calls. Mode `ollama` was treated as local whatever its address, so a remote Ollama received resume text without consent; and consent and the saved key stayed when the provider address changed.

- **Personal data leaves this computer only with consent.** The user's own provider always counts as elsewhere. Ollama does unless its address is `localhost`, `127.0.0.0/8`, `[::1]` or `host.docker.internal` over `http(s)`. Anything else, including an address that cannot be read, is elsewhere. The address is judged as written: neither DNS nor a server's redirect is followed.
- **A task with nowhere to go waits** (`consent_needed`) and says so.
- **One consent, tied to servers.** It records the scheme, host and port of each outside address saved when it was given, and counts only while every current one matches, so an address that arrives by a restore reads as not consented. A value stored before this amendment (`true`) reads as off, and is asked for once more.
- **Moving drops.** Saving or resetting the provider address to another server removes consent and the saved API key (a key saved before any address existed is kept). Pointing Ollama at a new outside server removes consent. A change of path alone changes neither.

## Amendment (2026-12-06): replies that are not an API, shell variables, and addresses

The rest of the small findings from the same review.

- **A reply that cannot be read as an API reply** (a web page, a Wi-Fi sign-in page, other JSON, a broken vector) is a temporary failure, cause `not_an_api`: retried, then the other provider, and the task waits. Chosen over failing it, since a wrong address or a sign-in page would otherwise lose queued readings. A well-formed reply with unusable content is still `invalid_output`.
- **Nothing is taken from the shell.** OpenAI's organisation, project, admin-key and custom-header variables are switched off for both providers. SDK logging is left to `OPENAI_LOG`: it hides bodies and keys.
- **Settings accepts only `http` and `https` addresses.** Stored values are read as before: the strict reader drops every override when one field fails.
- **Plain `http` to another machine stays allowed**, so a server on a home network keeps working. It sends text and any key unencrypted; the README says so.


## Amendment (2026-12-07): stored overrides are read one field at a time

This replaces the sentence of 2026-12-06 that says the strict reader drops every override when one field fails. Each stored field of `ai_overrides` is now checked on its own: a value that fails, and a key the app does not know, are ignored and the built-in default applies to that field. The other fields keep working, and a later save from Settings writes back only what was usable, so one damaged value no longer wipes the rest. Every field that cannot be read falls back to a safe default (`mode` to `none`, an address to none), so nothing can start sending data because of a bad value. Writes are unchanged and still strict.

## Amendment (2026-12-13): long texts are read in chunks

This replaces the 6,000-character input cap of 2026-11-29. The cap cut every longer posting before matching and before skill extraction, and since the skills line came last in a job's embedding text, long postings lost it.

- **Order.** A job's embedding text is title and organisation, skills, then description. The profile's is skills, experience, then resume.
- **Chunks.** 6,000 characters per model call, cut after a sentence or word, overlapping by 200, at most 4. Text past the fourth chunk (about 23,000 characters) is still not read.
- **Embeddings.** Each chunk starts with the header (title and skills, or skills and experience) and is sent on its own. The stored vector is the average of the chunk directions, weighted by body length, at unit length. A one-chunk text is stored as the model returned it. No schema change, one vector per row.
- **Skills.** Each chunk is read on its own. The replies are merged, checked against the whole text, and capped at 60 (was 30, which one chunk could fill). `skills-v2`: jobs read by an older version are read again, keeping the old skills until then. A resume is chunked the same way but not re-read, so dismissed suggestions stay dismissed.
- **Rebuild.** The `embedding_recipe` setting records how vectors were built. When the worker starts and it differs, vectors and fit scores are dropped and queued again. In mode `byok` nothing is queued until the user chooses "Embed them now".
- **Cost.** Time, and calls to a cloud provider, grow with the number of chunks.
- **Calibration (`fit-2`).** Under the new text every similarity rose: with 0.40 / 0.75, five of six real jobs read 100. `nomic-embed-text`, and the default for unmeasured models, now use floor 0.60 and ceiling 0.85. This replaces the numbers of 2026-11-30. Measured on one profile: five made-up unrelated or distant jobs scored 0.55 to 0.62, and six real ones 0.74 to 0.82. A small sample, so revisit it with more jobs.
- **Limit.** The score ranks by topic. It does not tell whether a required skill is present.
- **Tried and not built:** scoring the share of a posting's requirements that the profile meets, with `gemini-3.5-flash-lite` listing them. Even voting over three readings, two of six jobs still moved by 13 and 15 points between sets of readings, and one `qwen2.5:3b` reading ran past the chat timeout with an unusable reply.
- **Not chosen:** a vector per chunk with best-match scoring. It needs a new table, a migration and backup changes.
