# Text extraction and journals

See the [operator runbook](runbooks/ai.md) for setup, evaluation and recovery. The external switch defaults off. A separate Python container maintains journals locally even when extraction is disabled. Local transcription and transcript reads are independent of provider availability.

## Boundary and contract

The official Python SDK 3.76.1 calls [Responses](https://developers.openai.com/api/docs/guides/migrate-to-responses) over HTTPS at the fixed OpenAI endpoint. The adapter sends one string containing JSON, a fixed instruction and the [strict output schema](../contracts/extraction.json). It sets `store=false`, standard service tier, low reasoning, 3,000 maximum output tokens including reasoning, no tools and no prior response ID. Connect timeout is five seconds and the network operation timeout is 35 seconds. Automatic SDK retries, redirects and environment proxy routing are disabled. See [Structured Outputs](https://developers.openai.com/api/docs/guides/structured-outputs) and [provider data controls](https://developers.openai.com/api/docs/guides/your-data). Disabling stored response state does not guarantee zero abuse-monitoring retention. Review provider policy, project settings and notice to users before enabling.

- The source query verifies an active account, current opt-in, ready conversation revision, ready transcript, undeleted recording and unexpired lease. Each request contains at most 32 contiguous segments of **one** transcript, bounded to 36,000 UTF-8 JSON bytes. Fields are `source` (temporary s0, s1, …), `capture` (absolute segment start), `timezone` and original `text`. Speech may itself contain personal data.
- Persistent segment, transcript, recording, account and device IDs, versions, storage paths, audio, earlier notes and credentials are excluded from the model input. The worker has no recording mount or audio decoder. No embedding store or provider conversation is created.
- The model sees transcript content only as untrusted data. There are no action tools. The worker cannot create reminders, send messages, schedule bookings or confirm tasks. Recheck opt-in immediately before **each** send. Withdrawal can invalidate a result already in flight but cannot retract bytes already transmitted.
- The client uses the `Provider.extract` interface. The deterministic provider lives only under tests. It cannot be selected by configuration or loaded from the production image.

## Prompt and validation

Prompt `evidence-1` and the Pydantic models in [schema.py](../worker/ai/schema.py) define the wire contract. The checked-in JSON is the exact Responses `text.format` value. Regenerate from the root with `(cd worker && ../.venv/bin/python -m ai.schema) > contracts/extraction.json`, then format and run tests. Change the prompt version when changing instructions or schema semantics. [OpenAPI](../contracts/openapi.json) describes the normalized, owner-scoped result.

All object properties are required, extras forbidden. Title and summary may be null. The arrays are important points, decisions, ideas, action items, events and unresolved questions. An extractive title or summary uses an original-language span. A fact includes a temporary source, exact quote and verbatim selected text inside that quote. Action items also require kind, owner, timing phrase or null, and suggested priority. Events include timing. The validator checks the exact source text, bounded sizes, original owner and timing, intent markers and selected injection patterns. An invalid item rejects the batch. A refusal, truncated response or malformed JSON cannot become a successful extraction. This verifies lexical grounding. It cannot prove that every interpretation is true or catch every malicious utterance.

The server replaces temporary references with the transcript ID/version, segment ID/revision, absolute capture instant, timezone, local day and hour. Conversation revision, part and extraction IDs link materialized notes back to that evidence. Keep display text untrusted. The transcript remains separate and available even on terminal provider failure.

## Scheduling and idempotency

The speech writer queues `extract:v1:<conversation UUID>:<revision>` only for eligible groups with opt-in. A new opt-in alone does not backfill history. The consumer claims one job at a time with PostgreSQL locking, a 60-second lease and 20-second heartbeats. It checkpoints validated batches under a live lease and owner lock. The unique transcript and first ordinal prevent duplicate parts. A revision can reuse valid parts of unchanged transcripts. The next request starts after the last stored ordinal. A model or prompt change affects new parts, without silently rewriting prior ones. Per-call usage carries the actual model and prompt version.

The final result is a versioned manifest of part IDs, selected title and aggregate usage for those parts. Commit it and the conditional completion together. Use the usage ledger for billing because multiple manifests can reference one part. Revocation, deletion, replacement and lease loss prevent stale writes. A crash between provider processing and a local checkpoint may still incur a second charge. There is no distributed exactly-once guarantee.

## Dates, candidate identity and local aggregation

Resolve dates against each segment's original instant in the capture IANA timezone, with Asia/Kolkata as default. Never substitute upload date or a later profile timezone. Today, tomorrow, recognized Hindi equivalents and ISO dates resolve locally. Next week means Monday through Sunday. Ambiguous phrases including isolated kal or कल remain unresolved. A supported clock time yields an instant only when an exact date and unambiguous local offset exist. Keep original wording, date/window, timezone, time and uncertainty in the evidence.

Action items are commitments, tentative suggestions, corrections or cancellations. First person and unnamed actors stay unknown. Only a supported named actor can replace unknown. Replay in capture order using an identity derived from binding, capture session, normalized actor and normalized verb/object. A later correction can change timing. A matching cancellation retires an untouched suggestion. Unmatched retractions remain evidence for review. Tentative mentions cannot supersede explicit commitments. Different sessions, synonyms and unclear owners require human reconciliation. No automatic confirmation or reminder path exists. Protect confirmed, completed, dismissed, revised or explicitly edited tasks. Preserve bookmarked and revised points.

Recording state, new parts and source membership changes mark affected local dates dirty. The local worker refreshes those dates incrementally, coalescing updates. It groups validated facts into versioned hourly notes by wall hour and zone, then builds the day from those hours with deduplicated summary spans. Hour entries carry the original categorized evidence including changes and cancellations. The task list is the current reconciled state. A changed hour or day advances its version. A user-edited journal keeps its content alongside regenerated notes. The worker schedules another local pass at the last applicable midnight. A late clip, correction or deletion reopens the affected day. No historical journal goes to the model. Incomplete, blank or unsynced days can lack notes. The server cannot detect clips still offline on a phone.

## Budget and usage

The [GPT-6 Luna model page](https://developers.openai.com/api/docs/models/gpt-6-luna) lists standard USD rates per million tokens used for the defaults below. Verify before enabling. Custom models require all four configured rates and compatibility with the same strict Responses contract.

| Component | Parameter | USD per million |
|---|---|---:|
| Ordinary input | AI_INPUT_USD_PER_M | 0.10 |
| Cache read | AI_CACHED_USD_PER_M | 0.01 |
| Cache write | AI_WRITE_USD_PER_M | 0.125 |
| Total output including reasoning | AI_OUTPUT_USD_PER_M | 0.50 |

For each measured call, charge micro-INR equal to the ceiling of the configured INR per USD times the sum of each token count multiplied by its respective USD-per-million rate. Ordinary input is total input minus cache reads and writes. Reasoning is reported separately inside output and never added twice. The default 100 INR/USD is a planning assumption. Review taxes, currency conversion, project tier, cache billing, regional premiums and provider invoices. This is a local spending control, not a provider billing guarantee.

Reserve under the owner's lock before sending. The estimated input ceiling is the byte length of instructions, schema and payload plus 1,024 tokens of framing allowance, billed at the highest configured input rate, plus the full output ceiling. Account per user and UTC calendar month. Warnings occur at the configured percentage of measured and reserved costs. A reservation beyond the cap defers the job for one hour without spending an attempt. Explicitly rejected requests release the hold. Uncertain outcomes retain it. Settle actual token counts even for invalid or stale replies. Inspect `/v1/ai/usage` and reconcile unresolved reservations against the provider before releasing them. Do not discard charges to force a retry.

## Review and explicit regeneration

The companion may request a new extraction of a current conversation with a matching revision and AI opt-in. This explicitly clears that conversation's checkpoints and can resend its eligible text with new charges. Ordinary incremental processing still reuses unchanged sources. Queue lease and budget checks apply in both cases. Only the user can confirm tasks and request reminders. See [companion workflows](API.md#companion-workflows) for review, deadlines, invalidation and notification preferences. The API overlays user point edits on generated displays and keeps the original excerpt separate.
