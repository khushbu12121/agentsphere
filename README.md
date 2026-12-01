# AgentSphere

**Multi-tenant AI agent, knowledge & workflow automation platform** — Project 09 (Advanced) MVP.

Organizations build AI agents (versioned prompts, model, guardrails, allowlisted tools, knowledge sources), upload documents that are extracted/chunked/indexed for retrieval, chain agents and tools into workflows, run them through a bounded execution engine with human approval for sensitive actions, and inspect every run as a full trace — all metered against simulated plans and quotas, with strict tenant isolation.

> Local-only build: nothing is deployed, committed or pushed. All data is synthetic.

![Dashboard](docs/screenshots/dashboard.png)

---

## Contents
1. [Features](#features) · 2. [Tech stack](#technology-stack) · 3. [Architecture](#architecture) · 4. [Folder structure](#folder-structure) · 5. [Database](#database-design) · 6. [Setup & running](#setup) · 7. [Environment variables](#environment-variables) · 8. [Tests](#running-tests) · 9. [Demo logins](#demo-login-credentials) · 10. [API docs](#api-documentation) · 11. [Examples](#examples) · 12. [Real vs simulated](#what-is-real-vs-simulated) · 13. [Security](#security-considerations) · 14. [Known limitations](#known-limitations)

Further docs: [`docs/architecture.md`](docs/architecture.md) (4 Mermaid diagrams) · [`docs/assessment-mapping.md`](docs/assessment-mapping.md) · [`docs/incidents/README.md`](docs/incidents/README.md) · [`docs/test-results/`](docs/test-results) · [`docs/screenshots/`](docs/screenshots)

---

## Features

| Module | What works |
|---|---|
| **Dashboard** | 8 KPIs (agents, active, executions, success rate, tokens, est. cost, pending approvals, documents), 14-day token chart, executions-by-outcome chart, recent runs, audit activity feed |
| **Agent builder** | Create / edit / delete / activate-deactivate; name, description, provider + model, temperature, max steps, token limit, tool allowlist, knowledge scope; live **Playground** with streaming-style trace |
| **Prompt versioning** | Immutable versions with content hash, draft → publish, **rollback** (publish an older version), change notes, line-diff review vs live version, audit trail; every execution records the exact prompt version |
| **Tool registry** | 6 tools: Calculator ✱, Knowledge Search ✱, Data Analyzer ✱, Email Draft & Send (sandbox), Web Search (sandbox), HTTP Request (sandbox). Enable/disable, approval toggle, JSON config with schema version, input schemas, test console. ✱ = real implementation |
| **Knowledge** | Upload TXT/MD/PDF/DOCX (drag & drop) → validate → extract → chunk → store → index → search; status, chunk count, size, processing time, errors, chunk viewer, re-index (optionally new chunk size), delete, full-text search with highlighted snippets |
| **Workflows** | Structured builder: Start, Agent, Tool, Condition, Human approval, End; add/remove/reorder/configure, templating (`{{input}}`, `{{last}}`, `{{steps.N}}`), versioned saves, run with step-by-step results |
| **Execution engine** | Bounded plan → tools → answer loop, persisted state, tool calling, approval pauses & resume, cancellation, step/token/time limits, idempotent tool calls, Idempotency-Key on runs, statuses `queued · running · completed · failed · cancelled · waiting_approval` |
| **Provider gateway** | Demo provider (no keys, contextual), Gemini & OpenAI adapters (optional), validation, timeouts, retries with backoff, fallback, token & cost metering, provider health, SSE streaming endpoint |
| **Approvals** | Pending queue + history, approve/reject with note, atomic decisions, resume/terminate, shown on the execution trace and dashboard |
| **Usage & billing (simulated)** | Plan (Free / Pro / Enterprise), monthly quotas (executions, tokens, spend) with progress + warning states, usage over time, by agent, simulated plan switch and invoices; **quota enforced in the API (HTTP 429)** |
| **Multi-tenancy & security** | Orgs, roles (Owner, AI Builder, Operator, Auditor), JWT access + rotating refresh tokens, revocation, scoped API keys, server-side RBAC, tenant-scoped queries, encrypted provider secrets |
| **Traces & audit** | Execution detail: input, config snapshot, prompt version, status, step timeline, model outputs, tool calls & outputs, tokens, cost, duration, errors, approval events, security flags. Audit log of agent/prompt/tool/document/workflow/execution/approval/member/key/billing events |
| **Settings** | Organization, members & roles, permission matrix, provider keys (encrypted), API keys (shown once), usage limits |

## Technology stack

| Layer | Choice |
|---|---|
| Frontend | Next.js 15 (App Router), React 19, TypeScript, Tailwind CSS v4, TanStack Query, React Hook Form + Zod, Recharts, Lucide, Radix Dialog, Sonner toasts. Small shadcn-style component set in `components/ui.tsx` (hand-written to avoid a CLI/registry dependency) |
| API | Node 22, Express 4, TypeScript, Zod, `pg` (thin query helper + transactions), jsonwebtoken, bcryptjs, multer, pino structured logs, swagger-ui-express |
| AI service | Python 3.12, FastAPI, Pydantic v2, httpx, pypdf, python-docx |
| Data | PostgreSQL 16 (FTS with `tsvector` + GIN). Redis 7 for shared rate-limit counters (optional; in-memory fallback) |
| Tests | Vitest + Supertest (API, real Postgres), pytest + FastAPI TestClient (AI), Vitest + React Testing Library (web), Playwright (E2E) |
| DevOps | Docker (multi-stage, non-root, healthchecks), Docker Compose with resource limits, GitHub Actions workflow file |

**ORM/query-layer justification:** raw parameterized SQL through a 30-line helper (`db/pool.ts`) keeps tenant scoping explicit and reviewable in every query, makes FTS / partial indexes / guarded state transitions easy, and avoids ORM magic in an assessment where correctness must be explained line by line.

## Architecture

```
Browser (Next.js) ──REST/JWT──▶ Express API ──SQL (org_id on every query)──▶ PostgreSQL
                                   │  ├─ execution engine (agents + workflows)
                                   │  └─ tool executor (sandboxed)
                                   ├──HTTP (timeout+retry)──▶ FastAPI AI service
                                   │                          ├─ model gateway (Demo / Gemini / OpenAI)
                                   │                          └─ document pipeline (extract / chunk / embed)
                                   └──▶ Redis (rate-limit counters, optional)
```

- **Next.js** is only UI. **Express** owns all business rules and is the only writer to **PostgreSQL** (system of record). **FastAPI** is stateless processing: text extraction/chunking and model calls.
- If FastAPI is down the platform keeps working in **degraded mode** (in-process demo provider, local TXT chunking) and flags runs with `provider_fallback`.
- Full diagrams (system, execution sequence, ingestion, ER): [`docs/architecture.md`](docs/architecture.md).

**Interview explanation (30 seconds):** *"A user clicks Run in the Playground. The browser POSTs `/executions` with a JWT. Express authenticates, re-checks the role in the DB, checks the org's monthly quota, and inserts a queued execution with a snapshot of the agent and its published prompt version. The engine claims the run, asks the model gateway for a JSON plan, validates it with Zod, and executes only allowlisted tools — pausing in `waiting_approval` for risky ones like email. Every step, tool call, token and cent is written to Postgres, so the trace page and dashboards are just queries over that data."*

## Folder structure

```
agentsphere/
├─ frontend/                 Next.js app
│  └─ src/
│     ├─ app/(app)/          dashboard, agents, tools, knowledge, workflows, executions, approvals, usage, audit, settings
│     ├─ app/login|register  auth screens
│     ├─ components/         ui.tsx (design system), app-shell, agent-form, workflow-editor, trace, charts
│     └─ lib/                api client (refresh on 401), auth context, hooks, utils, diff
├─ backend/                  Express API
│  ├─ src/
│  │  ├─ db/                 migrations/*.sql, migrate.ts, seed.ts, seed-docs/
│  │  ├─ middleware/         auth (JWT + API key + RBAC), error envelope, rate limit
│  │  ├─ modules/            auth, org, agents(+prompts), tools, knowledge, workflows, executions, approvals, usage, dashboard
│  │  ├─ engine/             agentRunner, workflowRunner, common
│  │  ├─ providers/          gateway client (retry/fallback), local demo fallback, pricing
│  │  ├─ tools/              catalog, executor, safe calculator
│  │  ├─ lib/                crypto (AES-GCM), security (injection/redaction/SSRF), rbac, audit, logger
│  │  └─ openapi.ts          OpenAPI 3 spec (served at /docs)
│  └─ tests/                 10 Vitest suites (77 tests)
├─ ai-service/               FastAPI service
│  ├─ app/                   main.py, gateway.py, demo_provider.py, documents.py
│  ├─ tests/                 pytest (31 tests incl. prompt-regression evals)
│  └─ benchmarks/            pipeline benchmark
├─ e2e/                      Playwright end-to-end tests
├─ evals/                    prompt-regression.json
├─ sample-data/              synthetic documents to upload
├─ docs/                     architecture, assessment mapping, incidents, API (OpenAPI + Postman), screenshots, test results
├─ .github/workflows/ci.yml  CI pipeline (not executed — no push)
├─ docker-compose.yml
└─ .env.example
```

## Database design

22 tables in `backend/src/db/migrations/001_init.sql` — organizations, users, memberships, refresh_tokens, api_keys, provider_credentials, subscriptions, agents, prompt_versions, tools, agent_tools, knowledge_documents, knowledge_chunks, agent_knowledge, workflows, workflow_steps, executions (agent + workflow runs, parent/child), execution_steps, tool_calls, approvals, usage_records, audit_logs.

Key decisions: composite `(id, org_id)` foreign keys so cross-tenant links are impossible in SQL; `CHECK` constraints on all enums/limits; generated `tsvector` column + GIN index for retrieval; unique idempotency keys; partial unique index (one pending approval per execution); indexes on `(org_id, created_at)` for every list/time-series query; guarded `UPDATE … WHERE status=…` transitions for concurrency. Migrations are forward-only SQL files applied in a transaction and tracked in `schema_migrations`.

## Setup

### Option A — Docker Compose (recommended)
```bash
cp .env.example .env
# set JWT_SECRET (openssl rand -base64 48) and ENCRYPTION_KEY (openssl rand -base64 32)
docker compose up --build
```
On first start the API migrates and seeds demo data (`SEED_ON_START=true`).

### Option B — run services directly
Prereqs: Node 22+, Python 3.11+, PostgreSQL 16 (and optionally Redis).
```bash
# 1) database
createdb agentsphere && createdb agentsphere_test

# 2) AI service  → http://localhost:8000
cd ai-service && pip install -r requirements.txt
uvicorn app.main:app --port 8000

# 3) API  → http://localhost:4000
cd backend && cp .env.example .env && npm install
npm run db:setup        # migrate + seed (resets the database)
npm run dev

# 4) Web  → http://localhost:3000
cd frontend && cp .env.example .env.local && npm install
npm run dev
```

### URLs & ports
| Service | URL |
|---|---|
| Web app | http://localhost:3000 |
| API base | http://localhost:4000/api/v1 |
| Swagger UI | http://localhost:4000/docs (`/openapi.json`) |
| API health / readiness / metrics | `/health`, `/ready`, `/metrics` on :4000 |
| AI service | http://localhost:8000 (`/docs` for its own OpenAPI, `/health`, `/analytics`, `/v1/providers/health`) |
| PostgreSQL | localhost:5432 |

## Environment variables

| Variable | Service | Purpose |
|---|---|---|
| `DATABASE_URL` | api | Postgres connection |
| `JWT_SECRET` | api | HMAC key for access tokens (≥16 chars, use 48+ random bytes) |
| `ACCESS_TOKEN_TTL` / `REFRESH_TOKEN_DAYS` | api | Token lifetimes (default 15m / 7d) |
| `ENCRYPTION_KEY` | api | 32-byte key (base64 or hex) for AES-256-GCM secret encryption |
| `AI_SERVICE_URL`, `AI_SERVICE_TIMEOUT_MS` | api | Gateway location and per-call timeout |
| `REDIS_URL` | api | Optional shared rate-limit store |
| `CORS_ORIGIN` | api | Allowed web origin(s) |
| `UPLOAD_MAX_BYTES`, `EXECUTION_TIMEOUT_MS` | api | Upload cap (5 MB), run wall-clock limit (60 s) |
| `SEED_ON_START` | api | Seed demo data if DB has no organizations |
| `GEMINI_API_KEY`, `OPENAI_API_KEY` | ai-service | Optional real providers (or store per-org keys in Settings → Providers) |
| `PROVIDER_TIMEOUT_S`, `PROVIDER_MAX_RETRIES` | ai-service | Gateway retry policy |
| `NEXT_PUBLIC_API_URL` | web | API base URL used by the browser |

## Running tests

```bash
cd backend && npm test                     # 77 tests — needs Postgres db "agentsphere_test" (TEST_DATABASE_URL to override)
cd ai-service && python -m pytest -q       # 31 tests incl. prompt-regression evals
cd ai-service && python -m benchmarks.bench_pipeline
cd frontend && npm test                    # 12 tests (Vitest + RTL)
pytest e2e -q                              # 5 Playwright tests — needs the full stack running + `playwright install chromium`
```

Latest local results (saved in `docs/test-results/`): **API 77/77 · AI 31/31 · Web 12/12 · E2E 5/5 — 125 passing.**

What the API suites cover: authentication & refresh rotation, tenant isolation (7), RBAC & scoped API keys (8), agent CRUD & prompt versioning/rollback, the execution engine (tool calls, allowlist blocking, disabled tools, malformed model output, step limit, token limit, provider outage fallback, provider crash, idempotency, injection flags & secret redaction, invalid tool args, cancellation), approvals (resume once, concurrent double-approve, reject, RBAC), knowledge (pipeline, invalid/spoofed/duplicate files, service outage + re-index, search), workflows (validation, tool→agent, approval pauses, conditions, reject), usage quotas & billing.

## Demo login credentials

Password for all: **`Password123!`**

| Email | Org | Role | Try |
|---|---|---|---|
| owner@acme.test | Acme Corp (Pro) | Owner | everything incl. members, API keys, billing |
| builder@acme.test | Acme Corp | AI Builder | agents, prompts, tools, knowledge, workflows |
| operator@acme.test | Acme Corp | Operator | run agents/workflows, decide approvals |
| auditor@acme.test | Acme Corp | Auditor | read-only + audit log |
| owner@globex.test | Globex Industries (Free) | Owner | separate tenant — sees none of Acme's data |

## API documentation

- Swagger UI at **http://localhost:4000/docs**; spec at `/openapi.json` and `docs/api/openapi.json`.
- Postman collection: `docs/api/agentsphere.postman_collection.json` (57 requests; run *Log in* first — it stores the token). Regenerate: `cd backend && npm run postman`.
- Formats: success `{ "data": …, "meta"?: {page,pageSize,total} }`; error `{ "error": { "code", "message", "details"?, "requestId" } }`. Every response has `x-request-id`.

```bash
TOKEN=$(curl -s localhost:4000/api/v1/auth/login -H 'content-type: application/json' \
  -d '{"email":"operator@acme.test","password":"Password123!"}' | jq -r .data.accessToken)
AGENT=$(curl -s localhost:4000/api/v1/agents -H "Authorization: Bearer $TOKEN" | jq -r '.data[] | select(.name=="Finance Analyst") | .id')
curl -s localhost:4000/api/v1/executions -H "Authorization: Bearer $TOKEN" -H 'content-type: application/json' \
  -H 'Idempotency-Key: demo-1' -d "{\"agentId\":\"$AGENT\",\"input\":\"What is 18% of 2450?\",\"sync\":true}" | jq '.data | {status, output, total_tokens}'
curl -N localhost:4000/api/v1/executions/<id>/stream -H "Authorization: Bearer $TOKEN"   # SSE trace stream
```

## Examples

**Example agent — Customer Support Assistant** (seeded): provider Demo, prompt v2 published (v1 archived, v3 draft for review), tools Knowledge Search + Calculator + Email Draft (approval), knowledge limited to refund-policy, product-faq and onboarding docs, ≤ 6 steps, ≤ 6 000 tokens.
- *"What is the refund policy for annual plans?"* → `knowledge_search` → grounded answer citing `refund-policy.txt`.
- *"Please email customer@example.com to confirm their refund was processed."* → plan selects `email_draft` → run pauses **Waiting for approval** → approve in Approvals → email "sent (simulated)" → completed.

Other seeded agents: **Finance Analyst** (calculator + data analyzer: *"What is 18% of 2450?"* → 441; *"Analyze these daily signups: 120 135 …"* → mean/median/std), **Research Assistant** (web search sandbox + knowledge), **Ops Status Notifier** (inactive; HTTP tool behind approval).

**Example workflows**
1. *Refund request triage*: Start → Support agent answers → Condition (output contains "refund") → Human approval (finance) → Tool: email customer (also approval-gated) → End.
2. *Weekly metrics digest*: Start → Tool: data analyzer on `{{input}}` → Agent: Finance commentary → End. Input: `120 135 128 150 162`.

**Example knowledge documents** (`sample-data/`, synthetic): refund policy, product FAQ, onboarding guide, security handbook (contains a deliberate prompt-injection line to demonstrate detection — runs that retrieve it get the `injection_in_knowledge` flag). Globex has a "confidential" memo used to prove cross-tenant retrieval is impossible.

## What is real vs simulated

| Real (fully functional) | Simulated / sandbox | Optional |
|---|---|---|
| Auth, JWT + refresh rotation, RBAC, scoped API keys | Email sending (returns a sandbox message id) | Gemini / OpenAI (adapters implemented; need keys) |
| Tenant isolation, encrypted secrets | Web search (curated synthetic results, no network) | Redis (rate limiting falls back to memory) |
| Calculator, Knowledge Search, Data Analyzer tools | HTTP request tool (allowlist + SSRF checks, response simulated) | |
| PDF/DOCX/TXT extraction, chunking, Postgres FTS | **Demo LLM provider** — deterministic intent-based planner + extractive grounded answers (not a neural model) | |
| Execution engine, approvals, workflows, quotas | Billing, plans, invoices (no payment provider) | |
| Token & cost metering | Token counts for Demo are estimated (chars/4); prices are illustrative | |

## Security considerations

- **Tenant isolation:** `org_id` comes only from the verified token; every query binds it; composite FKs block cross-tenant joins; foreign IDs return 404.
- **AuthN/Z:** bcrypt password hashes; 15-min access tokens; refresh tokens stored hashed, rotated on use and revocable; membership/role re-read from DB on every request; `requirePermission()` on every route; API keys are hashed, scoped, revocable and shown once.
- **Secrets:** provider keys encrypted with AES‑256‑GCM (random IV, auth tag) using `ENCRYPTION_KEY`; only a hint (`AIz…abcd`) is ever returned; `.env` is git-ignored and only `.env.example` placeholders exist; logs redact `Authorization`.
- **Model output is untrusted:** plans validated by Zod (shape, ≤ 5 calls); tool args validated per tool; allowlist enforced server-side; retrieved knowledge fenced as `<untrusted>` data; outputs sanitized (API keys / card-like numbers / private keys redacted, `<script>`/`<iframe>` stripped) and rendered via an escaping mini-markdown renderer in the UI.
- **Prompt injection:** heuristic detector on input and retrieved chunks records security flags; demo answerer skips injected sentences.
- **Tools:** no `eval` (hand-written arithmetic parser); HTTP tool requires https, blocks private/metadata IPs and non-allowlisted hosts; email recipient domain allowlist; high-risk tools cannot have approval disabled; approval-gated tools can't be run from the test console.
- **Abuse & cost:** per-agent step/token limits, run timeout, monthly execution/token/spend quotas (429), rate limiting on run endpoints, upload size/type/magic-byte checks, duplicate-upload detection.
- **Errors:** consistent envelope, no stack traces or internal messages leaked (tested), request IDs for correlation.

## Known limitations

- **Not deployed / no Git history / CI not executed** — by instruction. The CI workflow and Dockerfiles are provided; Docker images were not built in the build sandbox (no Docker daemon), although the compose file validates and the production API build was verified to boot, migrate and self-seed.
- Background work (document processing, async runs) runs in-process with `setImmediate`, not a durable queue (BullMQ). On restart, interrupted runs are marked failed and queued documents are re-processed (recovery path), but there is no retry queue.
- Retrieval is keyword full-text search, not vector similarity. An embedding interface exists (`/documents/embed`) but no vector store is wired in.
- The Demo provider is rule-based; answer quality is intentionally modest. Real-provider adapters are untested against live APIs here (no keys).
- No OCR for scanned PDFs; 5 MB upload cap; raw files stored in Postgres (`bytea`) for re-indexing.
- Single organization per login (no org switcher UI); no "platform administrator" super-role; no email invitations (members are added with a temporary password).
- Prompt-injection detection is heuristic, not a classifier.
- Rate limiting is per API instance unless `REDIS_URL` is set.
