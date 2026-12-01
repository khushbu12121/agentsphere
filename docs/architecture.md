# AgentSphere — Architecture

## 1. System architecture

```mermaid
flowchart LR
    U[Browser<br/>Next.js App Router<br/>TanStack Query] -->|REST + JWT / API key| API

    subgraph API[Express API · TypeScript · system of record owner]
        direction TB
        MW[request-id · helmet · CORS<br/>authenticate · requirePermission<br/>rate limit · error envelope]
        MOD[Modules: auth · org · agents · prompts · tools<br/>knowledge · workflows · executions · approvals<br/>usage/billing · audit · dashboard]
        ENG[Execution engine<br/>agentRunner · workflowRunner]
        TOOLS[Tool executor<br/>calculator · knowledge search · data analyzer<br/>email/web/http sandbox]
        MW --> MOD --> ENG --> TOOLS
    end

    API -->|SQL, org_id on every query| PG[(PostgreSQL 16<br/>tenants · agents · prompts · tools<br/>documents · chunks tsvector · executions<br/>approvals · usage · audit)]
    API -->|rate-limit counters| R[(Redis<br/>optional — falls back to memory)]
    API -->|/v1/generate · timeout + retry| AI
    API -->|/documents/process| AI

    subgraph AI[FastAPI AI service · stateless]
        GW[Model gateway<br/>Demo · Gemini · OpenAI<br/>retry · fallback · usage · health · SSE]
        DOC[Document pipeline<br/>validate · extract PDF/DOCX/TXT<br/>chunk · metadata · embed interface]
    end
    GW -.optional, key from env or encrypted org secret.-> EXT[Gemini / OpenAI APIs]
```

**Service ownership.** PostgreSQL is the single system of record and only the Express API reads/writes it. The FastAPI service owns *no* business data: it receives a file or a prompt payload and returns chunks / text. This avoids duplicating authoritative data across services.

**Degraded mode.** If the AI service is unreachable, the API (a) falls back to an in‑process demo provider for generation (`provider_fallback` flag on the run) and (b) processes TXT/MD uploads with a local chunker; PDFs/DOCX fail with a clear "re-index when the service is back" error.

## 2. Agent execution flow

```mermaid
sequenceDiagram
    autonumber
    actor User
    participant API as Express API
    participant DB as PostgreSQL
    participant GW as Model gateway
    participant T as Tool executor

    User->>API: POST /executions {agentId, input} (+Idempotency-Key)
    API->>DB: replay? (org_id, idempotency_key)
    API->>DB: check monthly quota (executions / tokens / spend) → 429 if exceeded
    API->>DB: INSERT execution (queued) + config snapshot + prompt version
    API-->>User: 202 Accepted (or wait when sync=true)
    API->>DB: claim: UPDATE status=running WHERE status=queued
    API->>API: detect prompt injection in input → security_flags
    API->>GW: plan (system prompt, allowed tools)
    GW-->>API: JSON plan (untrusted) → Zod PlanSchema
    alt malformed output
        API->>DB: step failed + flag malformed_model_output (continue without tools)
    end
    loop each tool call (guard: steps ≤ max_steps, tokens ≤ token_limit, timeout, cancelled?)
        alt tool not on allowlist / disabled
            API->>DB: tool_call blocked + flag
        else requires approval
            API->>DB: tool_call awaiting_approval + approval row + status waiting_approval
            Note over API,DB: run pauses — state persisted in executions.state
            User->>API: POST /approvals/:id/decision (atomic pending→decided)
            API->>API: resume run (approved) / fail run (rejected)
        else allowed
            API->>DB: claim tool_call (idempotency key = exec:index)
            API->>T: run with timeout (args validated by Zod)
            T-->>API: result
            API->>DB: tool_call succeeded/failed + step
        end
    end
    API->>GW: answer (knowledge fenced as <untrusted>, tool results)
    GW-->>API: text + token usage
    API->>API: sanitizeOutput (redact secrets, strip active HTML)
    API->>DB: steps, usage_records, totals, status=completed
```

## 3. Knowledge ingestion flow

```mermaid
flowchart LR
    A[Upload multipart] --> B{Validate in API<br/>extension · size ≤ 5 MB<br/>magic bytes · checksum dedupe}
    B -- invalid --> X[400 / 409 with reason]
    B -- ok --> C[(knowledge_documents<br/>status=queued, file bytes)]
    C --> D[processDocument<br/>status=processing]
    D --> E[FastAPI /documents/process<br/>validate · extract text<br/>pypdf / python-docx / utf-8]
    E --> F[normalize · paragraph/sentence<br/>chunking with overlap<br/>deterministic]
    F --> G[(knowledge_chunks in one transaction<br/>tsvector GENERATED column + GIN index)]
    G --> H[status=ready · chunk_count<br/>index_version+1]
    E -- error --> Y[status=failed + error<br/>Re-index to retry]
    H --> S[Search: websearch_to_tsquery → OR fallback<br/>ts_rank_cd · ts_headline<br/>WHERE org_id = $1 AND doc filter]
```

Re-indexing re-runs the same pipeline on the stored bytes (optionally with a new chunk size). It deletes and re-inserts chunks in one transaction, so it is repeatable and idempotent.

## 4. Database ER diagram

```mermaid
erDiagram
    organizations ||--o{ memberships : has
    users ||--o{ memberships : has
    organizations ||--|| subscriptions : has
    organizations ||--o{ api_keys : issues
    organizations ||--o{ provider_credentials : stores
    users ||--o{ refresh_tokens : holds
    organizations ||--o{ agents : owns
    agents ||--o{ prompt_versions : versions
    agents |o--o| prompt_versions : "active version"
    organizations ||--o{ tools : registry
    agents ||--o{ agent_tools : allowlist
    tools ||--o{ agent_tools : ""
    organizations ||--o{ knowledge_documents : owns
    knowledge_documents ||--o{ knowledge_chunks : split_into
    agents ||--o{ agent_knowledge : scoped_to
    knowledge_documents ||--o{ agent_knowledge : ""
    organizations ||--o{ workflows : owns
    workflows ||--o{ workflow_steps : ordered
    organizations ||--o{ executions : runs
    agents ||--o{ executions : ""
    workflows ||--o{ executions : ""
    executions ||--o{ executions : "child agent runs"
    executions ||--o{ execution_steps : trace
    executions ||--o{ tool_calls : calls
    executions ||--o{ approvals : pauses_for
    tool_calls |o--o| approvals : gated_by
    executions ||--o{ usage_records : meters
    organizations ||--o{ audit_logs : records

    organizations { uuid id PK; text slug UK; text default_provider }
    memberships { uuid org_id FK; uuid user_id FK; text role "owner|builder|operator|auditor" }
    agents { uuid id PK; uuid org_id FK; text provider; int max_steps; int token_limit; bool is_active; uuid active_prompt_version_id FK }
    prompt_versions { uuid id PK; uuid agent_id FK; int version; text status; text content_hash }
    tools { uuid id PK; uuid org_id FK; text key; bool enabled; bool requires_approval; jsonb config; int schema_version }
    knowledge_chunks { uuid id PK; uuid org_id; uuid document_id FK; int position; tsvector tsv "GIN" }
    executions { uuid id PK; uuid org_id FK; text kind; text status; jsonb state; text idempotency_key "UK(org_id,key)"; text_arr security_flags }
    tool_calls { uuid id PK; text idempotency_key UK; text status }
    approvals { uuid id PK; uuid execution_id FK; text status "partial UK: one pending per execution" }
```

**Integrity choices**
- Composite FKs `(id, org_id)` on agent_tools, agent_knowledge, prompt_versions, chunks and workflow steps make it *impossible at the database level* to link rows across tenants.
- `CHECK` constraints on every status/enum, limits (`max_steps 1–20`, `temperature 0–2`) and quotas.
- Unique `(org_id, idempotency_key)` on executions and unique `idempotency_key` on tool_calls; partial unique index allows at most one pending approval per execution.
- State transitions are guarded `UPDATE … WHERE status = …` statements (claim-to-run, approve-once, cancel-once), which is the concurrency-control mechanism instead of row locks; prompt version numbers use `SELECT … FOR UPDATE` on the agent row.
