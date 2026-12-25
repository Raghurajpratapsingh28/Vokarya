# Text processing runbook

## Default startup

1. Install [development dependencies](../DEVELOPMENT.md) and run `make setup` to generate the separate local `AI_DB_PASSWORD`. Existing credentials are preserved. For native PostgreSQL provision a limited login with `pendant_ai` membership. The Compose migrator enables the independent login once.
2. Keep `EXTERNAL_AI_ENABLED=false`. Run `make start`, `make status` and `make smoke`. Expect `local_journals_only` from `docker compose -f compose.yaml -f compose.dev.yaml logs --tail=10 ai`. There should be no recording mount, SMTP credentials, auth secrets or speech model in this image. The separate speech service keeps its internal-only network.
3. Use `make eval-ai` for a deterministic scoring check and `make integration` for isolated database coverage. Neither sends text. The [AI guide](../AI.md) documents the source schema, prompts, grouping, costs and retention boundary.

## Opt-in live synthetic evaluation

This procedure costs money. Obtain explicit authorization for the project, the 60 synthetic examples and a separate evaluation cap first. Check project access, service tier, rate limits and [current pricing](https://developers.openai.com/api/docs/models/gpt-6-luna). Use a restricted evaluation key. Keep production and Compose switches off. Only fixed synthetic strings in `worker/tests/ai_cases.py` go into evaluation. No database, local files or speech fixtures are read as model input.

From the repository root in Bash with the project venv installed, replace the sample cap with the approved amount. These settings are confined to a subshell. Do not use shell tracing or put a key in a command line.

```bash
(
  set +x
  read -r -s -p "Evaluation key " OPENAI_API_KEY
  echo
  export OPENAI_API_KEY
  export EXTERNAL_AI_ENABLED=true AI_LIVE_EVAL=authorize-synthetic-60
  export OPENAI_MODEL=gpt-6-luna AI_INR_PER_USD=100 AI_MONTHLY_BUDGET_INR=25
  make eval-ai-live
)
```

The command requires all gates and preflights the sum of per-case reservations against the separate cap. It makes one call per case with no retries. The local estimate cannot enforce a provider-side hard cap. Use a restricted project and reconcile billed usage. Inspect the aggregate JSON only. Require zero unavailable or malformed responses before interpreting scores. Review unsupported evidence separately, investigate misses and confirm at least 90% explicit-task precision before release. Replayed labels never establish model accuracy. Repeat after model, prompt, schema or policy changes. Hindi transcription quality and representative-device evaluation remain independent release gates.

## Enabling real workloads

Keep this separate from evaluation. Review consent and privacy notices, provider data controls, spending thresholds, network controls and quality gates. Check the backlog first. Enabling the worker can process queued recordings of users who remain opted in. Inject a dedicated key only into the text process. Set the model, current rates and conversion, monthly budget, warning threshold and operator switch in a protected server environment. Restart only that process. For native execution use the limited PGHOST, PGDATABASE, PGUSER and PGPASSWORD settings and run `cd worker && ../.venv/bin/python -m ai.worker`. A native worker reads process environment only. In Compose, supply a protected env file. Never print rendered Compose configuration.

## Incidents

| Signal | Action |
|---|---|
| ai_enabled | Verify user opt-in, policy version and expected backlog before permitting egress |
| ai_configuration_error | Review missing key, price fields, model access and compatibility. Local aggregation can continue without the adapter |
| ai_budget_warning or ai_budget | Review the owner's UTC-month usage and holds. Over-cap work sleeps one hour per check. Do not bypass the cap by resetting attempts |
| ai_provider | Inspect project availability and quota. The worker honors Retry-After, retry-after-ms and exhausted request/token reset headers up to one day, with the queue's exponential backoff floor. Four total attempts |
| ai_invalid_output or ai_unsupported_evidence | No rejected payload is stored. Reproduce with synthetic cases, review the strict schema and prompt, then version any changes |
| ai_worker_error | Check migration 007, role permissions, clock, memory limits and PostgreSQL locks without printing environment or payloads |
| ai_stale or cancelled | Check revision changes, deletion and withdrawn consent. Never revive the old lease |

For emergency disablement stop the AI container, deny outbound traffic, rotate compromised credentials and set the operator switch false before restarting. The API and speech process run independently. Leave successful transcript versions and the usage ledger intact. Review pending jobs and unresolved cost holds using aggregate queries. Never paste raw notes in tickets or logs.
