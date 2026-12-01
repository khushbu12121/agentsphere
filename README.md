
# AgentSphere

**Multi-tenant AI Agent, Knowledge & Workflow Automation Platform**

AgentSphere is an advanced full-stack platform that enables organizations to build, configure, execute, and monitor AI agents with versioned prompts, tools, knowledge sources, workflows, human approval gates, usage tracking, and audit trails.

The platform is designed around multi-tenant isolation, secure execution, bounded resource usage, traceability, and extensible AI provider integrations.

> **Project:** Project 09 — Advanced MVP  
> **Environment:** Local development  
> **Data:** Synthetic/demo data  
> **Deployment:** Not deployed publicly

![AgentSphere Dashboard](docs/screenshots/dashboard.png)

---

## Table of Contents

1. [Features](#features)
2. [Technology Stack](#technology-stack)
3. [Architecture](#architecture)
4. [Project Structure](#project-structure)
5. [Database Design](#database-design)
6. [Getting Started](#getting-started)
7. [Environment Variables](#environment-variables)
8. [Application URLs](#application-urls)
9. [Testing](#testing)
10. [Demo Accounts](#demo-accounts)
11. [API Documentation](#api-documentation)
12. [Examples](#examples)
13. [Real vs Simulated Functionality](#real-vs-simulated-functionality)
14. [Security](#security)
15. [Known Limitations](#known-limitations)
16. [Documentation & Evidence](#documentation--evidence)

---

## 1. Features

### Dashboard

- Organization-level dashboard
- Agent and execution statistics
- Execution success rate
- Token usage and estimated cost
- Pending approvals
- Knowledge document statistics
- 14-day token usage chart
- Execution outcome visualization
- Recent execution history
- Audit activity feed

### Agent Builder

Create, configure, manage, and execute AI agents.

- Create, edit, delete, activate, and deactivate agents
- Configure provider and model
- Set temperature, maximum steps, and token limits
- Configure allowed tools
- Scope agents to knowledge sources
- Interactive Playground
- Execution trace visualization

### Prompt Versioning

- Immutable prompt versions
- Draft and publish lifecycle
- Version history
- Rollback by publishing an older version
- Change notes
- Prompt comparison and line-diff review
- Content hashes
- Audit trail
- Execution records preserve the exact prompt version used

### Tool Registry

The platform includes six tools:

| Tool | Functionality |
|---|---|
| Calculator | Mathematical calculations |
| Knowledge Search | Search organization knowledge |
| Data Analyzer | Analyze numerical datasets |
| Email Draft & Send | Sandboxed email workflow |
| Web Search | Curated simulated search results |
| HTTP Request | Sandboxed HTTP request workflow |

Tool capabilities include:

- Enable/disable controls
- Approval requirements
- Tool allowlisting
- Input validation
- JSON configuration
- Schema versioning
- Tool testing console

### Knowledge Management

Upload and manage organizational knowledge.

Supported formats:

- TXT
- Markdown
- PDF
- DOCX

Pipeline:

1. Upload document
2. Validate file type, size, and content
3. Extract text
4. Normalize content
5. Split into chunks
6. Store chunks in PostgreSQL
7. Generate full-text search indexes
8. Search and retrieve relevant content

Additional functionality:

- Drag-and-drop uploads
- Processing status
- Chunk count
- Document size
- Processing duration
- Error tracking
- Chunk viewer
- Full-text search
- Highlighted search snippets
- Re-indexing with configurable chunk size
- Document deletion
- Duplicate upload detection

### Workflow Builder

Build workflows using structured steps:

- Start
- Agent
- Tool
- Condition
- Human Approval
- End

Features:

- Add, remove, reorder, and configure steps
- Workflow versioning
- Input/output templating
- Conditional branching
- Tool execution
- Agent execution
- Approval pauses
- Step-by-step execution results

Supported templates include:

- `{{input}}`
- `{{last}}`
- `{{steps.N}}`

### Execution Engine

A bounded execution engine for agent and workflow runs.

- Queued and running execution states
- Agent planning
- Tool calling
- Tool allowlisting
- Tool argument validation
- Human approval pauses
- Execution resume
- Execution cancellation
- Maximum step limits
- Token limits
- Execution timeout
- Idempotent tool calls
- Execution-level idempotency keys
- Persisted execution state
- Full execution traces

Execution statuses:

`queued` · `running` · `completed` · `failed` · `cancelled` · `waiting_approval`

### AI Provider Gateway

Provider abstraction supporting:

- Demo provider
- Google Gemini
- OpenAI

Gateway functionality:

- Provider selection
- Request validation
- Timeout handling
- Retry with backoff
- Provider fallback
- Token usage tracking
- Cost estimation
- Provider health checks
- Streaming endpoint support

### Human Approvals

Sensitive operations can require human approval.

- Pending approval queue
- Approval history
- Approve/reject decisions
- Decision notes
- Atomic approval decisions
- Resume approved executions
- Terminate rejected executions
- Approval events in execution traces

### Usage & Billing

Simulated subscription and usage management.

Plans:

- Free
- Pro
- Enterprise

Tracked limits:

- Monthly executions
- Tokens
- Estimated spend

Features:

- Usage progress
- Warning states
- Usage history
- Agent-level usage
- Simulated plan changes
- Simulated invoices
- API-enforced quotas
- HTTP 429 when quotas are exceeded

### Multi-Tenancy & Access Control

Roles:

- Owner
- AI Builder
- Operator
- Auditor

Features:

- Organization management
- Membership management
- Role-based access control
- JWT authentication
- Refresh token rotation
- Revocation
- Scoped API keys
- Tenant-scoped database queries
- Encrypted provider credentials

### Execution Traces & Audit Logs

Execution details include:

- Input
- Agent configuration snapshot
- Prompt version
- Execution status
- Step timeline
- Model outputs
- Tool calls
- Tool outputs
- Token usage
- Estimated cost
- Duration
- Errors
- Approval events
- Security flags

Audit logs capture important events involving:

- Agents
- Prompts
- Tools
- Documents
- Workflows
- Executions
- Approvals
- Members
- API keys
- Billing

### Organization Settings

- Organization details
- Members and roles
- Permission matrix
- Provider credentials
- API key management
- Usage limits

---

## 2. Technology Stack

| Layer | Technology |
|---|---|
| Frontend | Next.js 15 App Router |
| UI | React 19, TypeScript |
| Styling | Tailwind CSS v4 |
| State & Data | TanStack Query |
| Forms | React Hook Form + Zod |
| Charts | Recharts |
| Icons | Lucide |
| API | Node.js 22, Express 4 |
| API Validation | Zod |
| Database Access | PostgreSQL + parameterized SQL |
| Authentication | JWT, bcryptjs |
| File Uploads | Multer |
| Logging | Pino |
| API Documentation | OpenAPI 3, Swagger UI |
| AI Service | Python 3.12, FastAPI |
| AI Validation | Pydantic v2 |
| HTTP Client | httpx |
| Document Processing | pypdf, python-docx |
| Database | PostgreSQL 16 |
| Search | PostgreSQL Full-Text Search |
| Cache / Rate Limiting | Redis 7 |
| Backend Tests | Vitest, Supertest |
| AI Tests | pytest, FastAPI TestClient |
| Frontend Tests | Vitest, React Testing Library |
| E2E Tests | Playwright |
| Containerization | Docker, Docker Compose |
| CI | GitHub Actions |

### Database / Query-Layer Decision

AgentSphere uses raw parameterized SQL through a lightweight query helper instead of a large ORM.

This provides:

- Explicit tenant scoping
- Easier security review
- Transparent SQL queries
- PostgreSQL full-text search support
- Partial indexes
- Guarded state transitions
- Transaction control

This approach keeps database behavior understandable and reviewable.

---

## 3. Architecture

```text
┌──────────────────────────────────┐
│           Browser                │
│                                  │
│ Next.js · React · TanStack Query │
└─────────────────┬────────────────┘
                  │ REST + JWT/API Key
                  ▼
┌──────────────────────────────────┐
│          Express API             │
│          TypeScript              │
│                                  │
│ Authentication & RBAC            │
│ Organization & Tenant Management │
│ Agents & Prompt Versioning       │
│ Tools & Knowledge                │
│ Workflows & Executions           │
│ Approvals & Usage                │
│ Audit Logs                       │
└─────────┬───────────────┬────────┘
          │               │
          │ SQL           │ HTTP
          ▼               ▼
┌─────────────────┐  ┌─────────────────────┐
│ PostgreSQL 16   │  │ FastAPI AI Service  │
│                 │  │                     │
│ System of Record│  │ Model Gateway       │
│ Tenant Data     │  │ Demo/Gemini/OpenAI  │
│ Agents          │  │ Document Processing │
│ Executions      │  │ Text Extraction     │
│ Knowledge       │  │ Chunking            │
│ Approvals       │  │                     │
│ Audit Logs      │  └──────────┬──────────┘
└─────────────────┘             │
                               ▼
                    ┌─────────────────────┐
                    │ External AI APIs    │
                    │ Gemini / OpenAI     │
                    └─────────────────────┘

                    ┌─────────────────────┐
                    │ Redis (Optional)    │
                    │ Rate-limit counters │
                    └─────────────────────┘
```

### Service Ownership

- **Next.js:** Frontend UI only.
- **Express API:** Owns business logic, authorization, execution orchestration, and database access.
- **PostgreSQL:** Single system of record.
- **FastAPI:** Stateless document processing and AI model interactions.
- **Redis:** Optional shared rate-limit counters.

Only the Express API reads and writes authoritative business data in PostgreSQL.

### Degraded Mode

If the AI service is unavailable:

- Generation can fall back to an in-process Demo provider.
- Execution records can flag `provider_fallback`.
- TXT/Markdown uploads can use local chunking.
- PDF/DOCX processing requires the AI service to be available.

### Detailed Architecture

See:

- [System Architecture](docs/architecture.md)
- [Assessment Mapping](docs/assessment-mapping.md)

The architecture documentation contains:

1. System architecture diagram
2. Agent execution sequence diagram
3. Knowledge ingestion flow
4. Database ER diagram

---

## 4. Project Structure

```text
agentsphere/
│
├── frontend/
│   └── src/
│       ├── app/
│       │   ├── (app)/
│       │   │   ├── dashboard/
│       │   │   ├── agents/
│       │   │   ├── tools/
│       │   │   ├── knowledge/
│       │   │   ├── workflows/
│       │   │   ├── executions/
│       │   │   ├── approvals/
│       │   │   ├── usage/
│       │   │   ├── audit/
│       │   │   └── settings/
│       │   ├── login/
│       │   └── register/
│       ├── components/
│       └── lib/
│
├── backend/
│   ├── src/
│   │   ├── db/
│   │   │   ├── migrations/
│   │   │   ├── migrate.ts
│   │   │   ├── seed.ts
│   │   │   └── seed-docs/
│   │   ├── middleware/
│   │   ├── modules/
│   │   ├── engine/
│   │   ├── providers/
│   │   ├── tools/
│   │   ├── lib/
│   │   └── openapi.ts
│   └── tests/
│
├── ai-service/
│   ├── app/
│   │   ├── main.py
│   │   ├── gateway.py
│   │   ├── demo_provider.py
│   │   └── documents.py
│   ├── tests/
│   └── benchmarks/
│
├── e2e/
├── evals/
├── sample-data/
├── docs/
│   ├── architecture.md
│   ├── assessment-mapping.md
│   ├── api/
│   ├── incidents/
│   ├── screenshots/
│   └── test-results/
│
├── .github/
│   └── workflows/
│       └── ci.yml
│
├── docker-compose.yml
├── .env.example
└── README.md
```

---

## 5. Database Design

AgentSphere uses PostgreSQL 16.

The database contains 22 tables:

| Category | Tables |
|---|---|
| Organizations & Users | organizations, users, memberships |
| Authentication | refresh_tokens, api_keys |
| Providers & Billing | provider_credentials, subscriptions |
| Agents | agents, prompt_versions |
| Tools | tools, agent_tools |
| Knowledge | knowledge_documents, knowledge_chunks, agent_knowledge |
| Workflows | workflows, workflow_steps |
| Executions | executions, execution_steps, tool_calls |
| Approvals | approvals |
| Metering | usage_records |
| Audit | audit_logs |

### Key Database Design Decisions

- Composite foreign keys using `(id, org_id)` prevent cross-tenant relationships.
- `CHECK` constraints validate statuses, enums, and configuration limits.
- Generated `tsvector` columns support PostgreSQL full-text search.
- GIN indexes optimize knowledge search.
- Unique idempotency keys prevent duplicate executions.
- Partial unique indexes restrict pending approvals.
- Indexes on `(org_id, created_at)` support tenant-scoped lists and time-series queries.
- Guarded `UPDATE ... WHERE status = ...` statements protect state transitions.
- Prompt version numbers use row-level locking during creation.

### Migrations

Database migrations are forward-only SQL files.

They are applied transactionally and tracked through the `schema_migrations` table.

---

## 6. Getting Started

### Prerequisites

- Docker Desktop
- Git
- Node.js 22+ (for local development outside Docker)
- Python 3.11+ (for local AI service development)

### Option A — Docker Compose (Recommended)

Clone the repository:

```bash
git clone <repository-url>
cd agentsphere
```

Create the environment file:

```bash
cp .env.example .env
```

Update the security values in `.env`:

```env
JWT_SECRET=replace-with-a-long-random-secret
ENCRYPTION_KEY=replace-with-a-32-byte-base64-key
```

Start the application:

```bash
docker compose up --build
```

The Docker Compose stack starts:

- Frontend
- Express API
- FastAPI AI service
- PostgreSQL
- Redis (optional)

The API performs database migrations and seeds demo data when configured.

To stop:

```bash
docker compose down
```

To stop and remove local database volumes:

```bash
docker compose down -v
```

> **Warning:** `docker compose down -v` removes persisted database data.

### Option B — Run Services Individually

#### 1. PostgreSQL

Create the databases:

```bash
createdb agentsphere
createdb agentsphere_test
```

#### 2. AI Service

```bash
cd ai-service

pip install -r requirements.txt

uvicorn app.main:app --port 8000
```

AI Service:

```text
http://localhost:8000
```

#### 3. Backend API

```bash
cd backend

npm install

npm run db:setup

npm run dev
```

API:

```text
http://localhost:4000
```

#### 4. Frontend

```bash
cd frontend

npm install

npm run dev
```

Frontend:

```text
http://localhost:3000
```

---

## 7. Environment Variables

| Variable | Service | Description |
|---|---|---|
| `DATABASE_URL` | API | PostgreSQL connection string |
| `JWT_SECRET` | API | HMAC signing key |
| `ACCESS_TOKEN_TTL` | API | Access token lifetime |
| `REFRESH_TOKEN_DAYS` | API | Refresh token lifetime |
| `ENCRYPTION_KEY` | API | AES-256-GCM encryption key |
| `AI_SERVICE_URL` | API | AI service URL |
| `AI_SERVICE_TIMEOUT_MS` | API | AI service timeout |
| `REDIS_URL` | API | Optional Redis connection |
| `CORS_ORIGIN` | API | Allowed frontend origin |
| `UPLOAD_MAX_BYTES` | API | Upload size limit |
| `EXECUTION_TIMEOUT_MS` | API | Execution timeout |
| `SEED_ON_START` | API | Seed demo data |
| `GEMINI_API_KEY` | AI | Optional Gemini API key |
| `OPENAI_API_KEY` | AI | Optional OpenAI API key |
| `PROVIDER_TIMEOUT_S` | AI | Provider timeout |
| `PROVIDER_MAX_RETRIES` | AI | Provider retry count |
| `NEXT_PUBLIC_API_URL` | Web | API base URL |

### Security Notes

- Never commit `.env`.
- Use unique production secrets.
- `.env.example` contains development/demo values only.
- Provider API keys are optional when using the Demo provider.

---

## 8. Application URLs

### Docker Compose

| Service | URL |
|---|---|
| Frontend | http://localhost:3005 |
| API Base | http://localhost:4005/api/v1 |
| Swagger UI | http://localhost:4005/docs |
| OpenAPI JSON | http://localhost:4005/openapi.json |
| API Health | http://localhost:4005/health |
| API Readiness | http://localhost:4005/ready |
| API Metrics | http://localhost:4005/metrics |
| AI Service | http://localhost:8005 |
| AI Documentation | http://localhost:8005/docs |
| AI Health | http://localhost:8005/health |
| PostgreSQL | localhost:5438 |
| Redis | Docker internal service |

### Direct Local Development

| Service | URL |
|---|---|
| Frontend | http://localhost:3000 |
| API | http://localhost:4000 |
| AI Service | http://localhost:8000 |
| PostgreSQL | localhost:5432 |

---

## 9. Testing

### Test Results

| Test Suite | Tests | Result |
|---|---:|---|
| Backend API | 77 | Passed |
| AI Service | 31 | Passed |
| Frontend | 12 | Passed |
| End-to-End | 5 | Passed |
| **Total** | **125** | **Passed** |

### Backend Tests

```bash
cd backend
npm test
```

The backend test suite covers:

- Authentication
- Refresh token rotation
- Tenant isolation
- Role-based access control
- Scoped API keys
- Agent CRUD
- Prompt versioning
- Prompt rollback
- Execution engine
- Tool allowlisting
- Disabled tools
- Malformed model outputs
- Step limits
- Token limits
- Provider fallback
- Provider failures
- Idempotency
- Prompt injection flags
- Secret redaction
- Invalid tool arguments
- Execution cancellation
- Approval resume
- Concurrent approvals
- Approval rejection
- Knowledge ingestion
- Invalid uploads
- Spoofed files
- Duplicate uploads
- AI service outages
- Re-indexing
- Knowledge search
- Workflow validation
- Agent and tool workflow steps
- Approval pauses
- Conditions
- Usage quotas
- Billing

### AI Service Tests

```bash
cd ai-service
python -m pytest -q
```

### Benchmark

```bash
cd ai-service
python -m benchmarks.bench_pipeline
```

### Frontend Tests

```bash
cd frontend
npm test
```

### End-to-End Tests

Start the complete application first.

```bash
pytest e2e -q
```

Install Playwright browsers if required:

```bash
playwright install chromium
```

### Type Checking

Backend:

```bash
cd backend
npm run typecheck
```

Frontend:

```bash
cd frontend
npm run typecheck
```

### Production Build

```bash
cd frontend
npm run build
```

---

## 10. Demo Accounts

All demo accounts use the following password:

```text
Password123!
```

| Email | Organization | Role |
|---|---|---|
| `owner@acme.test` | Acme Corp | Owner |
| `builder@acme.test` | Acme Corp | AI Builder |
| `operator@acme.test` | Acme Corp | Operator |
| `auditor@acme.test` | Acme Corp | Auditor |
| `owner@globex.test` | Globex Industries | Owner |

### Roles

**Owner**

Full organization access, including members, API keys, and billing.

**AI Builder**

Can create and manage agents, prompts, tools, knowledge, and workflows.

**Operator**

Can execute agents/workflows and manage approval decisions.

**Auditor**

Read-only access, including audit logs.

### Multi-Tenant Demo

Acme Corp and Globex Industries are separate organizations.

The Globex account is used to demonstrate that tenant-scoped data is isolated from Acme Corp.

---

## 11. API Documentation

### Swagger

Swagger UI:

```text
http://localhost:4005/docs
```

OpenAPI specification:

```text
http://localhost:4005/openapi.json
```

### Postman Collection

```text
docs/api/agentsphere.postman_collection.json
```

The collection contains approximately 57 requests.

Log in first to store the authentication token before executing authenticated requests.

### Response Format

Successful responses:

```json
{
  "data": {},
  "meta": {
    "page": 1,
    "pageSize": 20,
    "total": 100
  }
}
```

Error responses:

```json
{
  "error": {
    "code": "ERROR_CODE",
    "message": "Human-readable error",
    "details": {},
    "requestId": "request-id"
  }
}
```

Every API response includes:

```text
x-request-id
```

### Example API Workflow

Login:

```bash
curl -X POST http://localhost:4005/api/v1/auth/login \
  -H "Content-Type: application/json" \
  -d '{
    "email": "operator@acme.test",
    "password": "Password123!"
  }'
```

Create an execution:

```bash
curl -X POST http://localhost:4005/api/v1/executions \
  -H "Authorization: Bearer YOUR_TOKEN" \
  -H "Content-Type: application/json" \
  -H "Idempotency-Key: demo-1" \
  -d '{
    "agentId": "YOUR_AGENT_ID",
    "input": "What is 18% of 2450?",
    "sync": true
  }'
```

Streaming execution:

```bash
curl -N http://localhost:4005/api/v1/executions/YOUR_EXECUTION_ID/stream \
  -H "Authorization: Bearer YOUR_TOKEN"
```

---

## 12. Examples

### Example Agent: Customer Support Assistant

Configuration:

- Provider: Demo
- Prompt version: Published v2
- Knowledge: Refund policy, product FAQ, onboarding documents
- Tools: Knowledge Search, Calculator, Email Draft
- Maximum steps: 6
- Token limit: 6,000

#### Knowledge Question

Input:

```text
What is the refund policy for annual plans?
```

Expected workflow:

```text
User Input
    ↓
Agent Planning
    ↓
Knowledge Search
    ↓
Retrieve Relevant Documents
    ↓
Grounded Response
```

The answer uses retrieved knowledge from the organization’s documents.

#### Approval-Gated Email

Input:

```text
Please email customer@example.com to confirm their refund was processed.
```

Expected workflow:

```text
Execution
    ↓
Email Tool Selected
    ↓
Approval Required
    ↓
Waiting for Approval
    ↓
Human Approves
    ↓
Simulated Email Send
    ↓
Execution Completed
```

### Example Agent: Finance Analyst

Tools:

- Calculator
- Data Analyzer

Example:

```text
What is 18% of 2450?
```

Expected result:

```text
441
```

Another example:

```text
Analyze these daily signups:
120, 135, 128, 150, 162
```

The agent can calculate statistical summaries such as mean, median, and standard deviation.

### Example Agent: Research Assistant

Uses:

- Web Search sandbox
- Knowledge Search

### Example Agent: Ops Status Notifier

Uses:

- HTTP Request tool
- Approval-gated execution

### Example Workflow: Refund Request Triage

```text
Start
  ↓
Customer Support Agent
  ↓
Condition: Does output contain "refund"?
  ↓
Human Approval
  ↓
Email Customer
  ↓
End
```

### Example Workflow: Weekly Metrics Digest

```text
Start
  ↓
Data Analyzer Tool
  ↓
Finance Analyst
  ↓
End
```

Input:

```text
120 135 128 150 162
```

### Sample Knowledge Documents

Synthetic documents are provided in `sample-data/`.

Examples:

- Refund policy
- Product FAQ
- Onboarding guide
- Security handbook

The security handbook contains a deliberate prompt-injection example used to demonstrate detection.

---

## 13. Real vs Simulated Functionality

| Real Functionality | Simulated / Sandbox | Optional |
|---|---|---|
| Authentication | Email sending | Gemini |
| JWT and refresh token rotation | Web search results | OpenAI |
| RBAC | HTTP response simulation | Redis |
| Tenant isolation | Billing and invoices | |
| Encrypted secrets | Demo LLM provider | |
| Calculator | Demo token estimation | |
| Knowledge search | Illustrative provider costs | |
| Data Analyzer | | |
| PDF/DOCX/TXT processing | | |
| PostgreSQL full-text search | | |
| Agent execution engine | | |
| Workflows | | |
| Human approvals | | |
| Usage quota enforcement | | |
| Audit logs | | |

### Demo AI Provider

The Demo provider is deterministic and rule-based.

It uses intent-based planning and extractive responses grounded in available knowledge.

It is not a neural language model.

### Real AI Providers

Gemini and OpenAI adapters are implemented but require valid API keys for live testing.

---

## 14. Security

### Tenant Isolation

- Organization ID is derived from the verified authentication token.
- Every database query is tenant-scoped.
- Composite foreign keys prevent cross-tenant relationships.
- Cross-tenant resource access returns 404.

### Authentication & Authorization

- Password hashing using bcrypt.
- Short-lived access tokens.
- Refresh token rotation.
- Refresh token hashing in the database.
- Token revocation.
- Membership and role verification.
- Permission checks on protected routes.
- Scoped API keys.

### Secret Management

- Provider credentials encrypted using AES-256-GCM.
- Random IVs and authentication tags.
- Only credential hints are returned to the UI.
- `.env` is excluded from Git.
- Authorization headers are redacted from logs.

### Model Output Safety

- Model plans are validated using Zod.
- Tool arguments are validated against schemas.
- Tool allowlists are enforced server-side.
- Retrieved knowledge is treated as untrusted input.
- Output sanitization removes sensitive patterns.
- Active HTML is stripped.
- UI rendering uses escaped content.

### Prompt Injection

- Heuristic prompt-injection detection.
- Security flags on executions.
- Retrieved injected content is treated as untrusted.
- Demo answer generation skips detected injected sentences.

### Tool Safety

- No `eval()` execution.
- Calculator uses a hand-written arithmetic parser.
- HTTP requests require HTTPS.
- Private and metadata IPs are blocked.
- Hosts must be allowlisted.
- Email recipients use an allowlist.
- Sensitive tools require approval.
- Approval requirements cannot be disabled for high-risk tools.
- Approval-gated tools cannot be executed directly through the testing console.

### Abuse & Resource Limits

- Agent step limits.
- Token limits.
- Execution timeout.
- Monthly execution quotas.
- Token and spend quotas.
- Rate limiting.
- File upload size limits.
- File type validation.
- Magic-byte validation.
- Duplicate upload detection.

### Error Handling

- Standardized error envelopes.
- Request IDs.
- No stack traces exposed to users.
- Internal error details are not leaked.

---

## 15. Known Limitations

- The platform is currently a local development project and is not publicly deployed.
- Background execution and document processing run in-process rather than through a durable queue such as BullMQ.
- Interrupted executions are marked failed during recovery.
- Queued documents are reprocessed during recovery.
- No persistent retry queue is implemented.
- Knowledge retrieval uses keyword-based PostgreSQL full-text search rather than vector similarity.
- An embedding interface exists, but a vector database is not integrated.
- The Demo provider is rule-based and has limited response quality.
- Live Gemini/OpenAI integration requires API keys and was not validated against live APIs in this environment.
- Scanned PDF OCR is not supported.
- Upload limit is 5 MB.
- Raw document files are stored in PostgreSQL for re-indexing.
- Users currently belong to one organization per login.
- An organization switcher is not implemented.
- There is no platform administrator super-role.
- Member invitations are not email-based; members are added with temporary passwords.
- Prompt-injection detection is heuristic.
- Rate limiting is per API instance unless Redis is configured.

---

## 16. Documentation & Evidence

Additional documentation:

| Document | Description |
|---|---|
| `docs/architecture.md` | System, execution, ingestion, and ER diagrams |
| `docs/assessment-mapping.md` | Assessment requirements and implementation mapping |
| `docs/api/openapi.json` | OpenAPI specification |
| `docs/api/agentsphere.postman_collection.json` | Postman API collection |
| `docs/incidents/` | Incident documentation |
| `docs/test-results/` | Test reports and results |
| `docs/screenshots/` | Application screenshots |
| `evals/` | Prompt regression evaluation data |
| `sample-data/` | Synthetic knowledge documents |

---

## Project Status

AgentSphere MVP includes the core implementation of:

- Multi-tenant authentication and RBAC
- Agent creation and configuration
- Prompt versioning
- Tool registry
- Knowledge ingestion and search
- Workflow builder and execution
- Human approval workflows
- Execution tracing
- Usage metering and quotas
- Audit logging
- AI provider abstraction
- API documentation
- Automated test suites
- Docker Compose configuration
- GitHub Actions CI workflow

### Local Validation Summary

| Area | Status |
|---|---|
| Backend tests | 77 passed |
| AI service tests | 31 passed |
| Frontend tests | 12 passed |
| E2E tests | 5 passed |
| Total automated tests | **125 passed** |
| Type checking | Passed |
| Frontend build | Passed |
| Docker Compose | Validated |
| Local Docker services | Smoke-tested |
| Public deployment | Not completed |
| CI execution on GitHub | Pending verification |

---

**AgentSphere — Secure, Traceable and Multi-Tenant AI Agent Automation.**
