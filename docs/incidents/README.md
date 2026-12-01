# AI incident simulations — RCA & prevention (Assessment 15)

Each incident below can be reproduced locally, is detected by a signal the platform already records, and is locked down by an automated regression test. Times/values are from local simulation.

| # | Incident | Detection signal | Regression test |
|---|----------|------------------|-----------------|
| 1 | Token-cost spike | `/usage/summary` limit_status, per-run `total_tokens`, `token_limit_reached` flag | `execution.test.ts › enforces the per-agent token budget`, `usage.test.ts › enforces the monthly spending limit` |
| 2 | Runaway agent loop | `step_limit_reached` flag, `steps_used` | `execution.test.ts › stops runaway loops at the configured step limit` |
| 3 | Provider outage | `provider_fallback` flag, `/v1/providers/health` status `degraded`, `/ready` | `execution.test.ts › falls back to the in-process demo provider…`, `test_gateway.py › test_retry_then_fallback_on_outage` |
| 4 | Cross-tenant retrieval | none should exist — guarded by design and tests | `tenancy.test.ts › agent run in tenant A cannot retrieve tenant B knowledge` |
| 5 | Incorrect / unauthorized tool execution | `unauthorized_tool_blocked`, tool_call `blocked` / `failed` | `execution.test.ts › blocks tools that are not on the agent allowlist`, `approvals.test.ts › second decision … (no double execution)` |

---

## 1. Token-cost spike

**Reproduce.** Make the model emit a huge plan (tests do this with a fake model returning 2 000 extra characters) or lower Settings → Usage limits → Spend cap to `0`.

**Investigation.** Dashboard token chart jumps; `SELECT agent_id, sum(total_tokens) FROM usage_records WHERE created_at > now()-interval '1 hour' GROUP BY 1` points to one agent; its executions show large `prompt_tokens`.

**Root cause.** Unbounded prompt growth (retrieved context + tool results appended each step) with no per-run budget.

**Fix.** Two layers: (1) per-agent `token_limit` checked by `guardLimits()` before every step — the run stops as `failed` with `Token limit reached`; (2) org-level monthly token quota and spend cap checked in `assertWithinQuota()` *before* an execution row is created (HTTP 429 `QUOTA_EXCEEDED`). Knowledge is capped at top‑4 chunks; outputs are capped at 8 000 chars.

**Prevention.** Usage page shows `warning` at 80 % and `exceeded` at 100 %; regression tests above.

## 2. Runaway agent loop

**Reproduce.** Fake model plans 5 tool calls with the agent's `max_steps = 2`.

**Root cause.** A model that keeps requesting tools can loop forever and burn tokens.

**Fix.** Every LLM call, tool call (including blocked/failed ones) increments `steps_used`; `guardLimits()` stops the run at `max_steps` with a clear error and flag. The plan schema caps tool calls per plan at 5, workflows cap at 30 executed steps, and each run has a wall-clock timeout (`EXECUTION_TIMEOUT_MS`).

**Incident found during build.** Blocked tool calls initially did **not** count as steps; fixed and covered by the step-limit test.

## 3. Provider outage

**Reproduce.** Stop the AI service (`Ctrl+C` on uvicorn) and run any agent, or configure a Gemini key that returns 5xx.

**Investigation.** `/ready` reports `ai_service: unreachable (demo fallback active)`; executions carry the `provider_fallback` flag; provider health shows failures/last_error.

**Root cause.** External dependency failure.

**Fix.** Gateway client retries transient errors (network/5xx/429) twice with exponential backoff and a per-call timeout. Generation is side-effect free, so retrying is safe; **tools are never retried blindly** — they are protected by idempotency keys instead. On persistent failure the FastAPI gateway falls back to the Demo provider; if the whole AI service is down, the API uses its in-process demo fallback. Non-retryable errors (4xx) are not retried.

## 4. Cross-tenant retrieval

**Reproduce (attempt).** As Acme, ask the Research Assistant about "Project Hydra BLUE-FALCON" — content that exists only in Globex's knowledge base.

**Result.** No Globex chunk is returned. Search SQL always binds `c.org_id = $1` from the authenticated token (never from the request body), joins documents on `(id, org_id)`, and composite FKs prevent linking another tenant's document to an agent. Cross-tenant IDs return **404** (not 403) so existence is not leaked.

**Prevention.** `tenancy.test.ts` (7 tests) covers agents, documents, tools, executions, approvals, search and agent runs.

## 5. Incorrect / unauthorized tool execution

**Reproduce.** Fake model plans `email_draft` for the Finance Analyst (not on its allowlist), or two approvers click Approve at the same time.

**Root cause classes.** (a) model chooses a tool it should not have; (b) duplicate events resume a paused run twice; (c) model produces dangerous arguments.

**Fix.** (a) Allowlist = agent's assigned tools ∩ org-enabled tools, enforced server-side; blocked calls are recorded and flagged. (b) Approval decision is an atomic `UPDATE … WHERE status='pending'`; second decision gets 409; tool calls are claimed with `UPDATE … WHERE status IN ('pending','approved')` and keyed by `execution:index`. (c) Tool arguments are validated with Zod; the calculator is a hand-written parser (no `eval`); HTTP tool blocks non‑https, private IPs/metadata hosts and non-allowlisted hosts; email tool enforces a recipient-domain allowlist; high-risk tools can't have approval disabled.
