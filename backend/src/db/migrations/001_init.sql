-- AgentSphere schema v1
-- Every tenant-owned table carries org_id and is always queried with it.
CREATE EXTENSION IF NOT EXISTS pgcrypto;

CREATE TABLE organizations (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name        text NOT NULL CHECK (length(name) BETWEEN 2 AND 120),
  slug        text NOT NULL UNIQUE CHECK (slug ~ '^[a-z0-9-]{2,60}$'),
  default_provider text NOT NULL DEFAULT 'demo',
  settings    jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at  timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE users (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  email         text NOT NULL UNIQUE CHECK (email = lower(email)),
  name          text NOT NULL,
  password_hash text NOT NULL,
  created_at    timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE memberships (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id     uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  user_id    uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  role       text NOT NULL CHECK (role IN ('owner','builder','operator','auditor')),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (org_id, user_id)
);
CREATE INDEX idx_memberships_user ON memberships(user_id);

CREATE TABLE refresh_tokens (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id     uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  org_id      uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  token_hash  text NOT NULL UNIQUE,
  expires_at  timestamptz NOT NULL,
  revoked_at  timestamptz,
  created_at  timestamptz NOT NULL DEFAULT now()
);

-- Scoped API keys: only a SHA-256 hash is stored, the raw key is shown once.
CREATE TABLE api_keys (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id      uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  name        text NOT NULL,
  prefix      text NOT NULL,
  key_hash    text NOT NULL UNIQUE,
  scopes      text[] NOT NULL,
  created_by  uuid REFERENCES users(id) ON DELETE SET NULL,
  last_used_at timestamptz,
  revoked_at  timestamptz,
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX idx_api_keys_org ON api_keys(org_id);

-- Provider secrets are encrypted with AES-256-GCM (ENCRYPTION_KEY env var).
CREATE TABLE provider_credentials (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id        uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  provider      text NOT NULL CHECK (provider IN ('gemini','openai')),
  encrypted_key text NOT NULL,
  key_hint      text NOT NULL,
  updated_at    timestamptz NOT NULL DEFAULT now(),
  UNIQUE (org_id, provider)
);

CREATE TABLE subscriptions (
  org_id                 uuid PRIMARY KEY REFERENCES organizations(id) ON DELETE CASCADE,
  plan                   text NOT NULL CHECK (plan IN ('free','pro','enterprise')),
  monthly_execution_quota integer NOT NULL CHECK (monthly_execution_quota > 0),
  monthly_token_quota    integer NOT NULL CHECK (monthly_token_quota > 0),
  monthly_cost_limit_usd numeric(10,2) NOT NULL CHECK (monthly_cost_limit_usd >= 0),
  status                 text NOT NULL DEFAULT 'active',
  current_period_start   date NOT NULL DEFAULT date_trunc('month', now())::date,
  updated_at             timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE agents (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id            uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  name              text NOT NULL CHECK (length(name) BETWEEN 2 AND 80),
  description       text NOT NULL DEFAULT '',
  provider          text NOT NULL DEFAULT 'demo' CHECK (provider IN ('demo','gemini','openai')),
  model             text NOT NULL DEFAULT 'demo-1',
  temperature       numeric(3,2) NOT NULL DEFAULT 0.2 CHECK (temperature BETWEEN 0 AND 2),
  max_steps         integer NOT NULL DEFAULT 6 CHECK (max_steps BETWEEN 1 AND 20),
  token_limit       integer NOT NULL DEFAULT 4000 CHECK (token_limit BETWEEN 100 AND 200000),
  is_active         boolean NOT NULL DEFAULT true,
  active_prompt_version_id uuid,
  created_by        uuid REFERENCES users(id) ON DELETE SET NULL,
  created_at        timestamptz NOT NULL DEFAULT now(),
  updated_at        timestamptz NOT NULL DEFAULT now(),
  UNIQUE (org_id, name),
  UNIQUE (id, org_id)
);
CREATE INDEX idx_agents_org ON agents(org_id, created_at DESC);

CREATE TABLE prompt_versions (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id        uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  agent_id      uuid NOT NULL,
  version       integer NOT NULL CHECK (version > 0),
  system_prompt text NOT NULL CHECK (length(system_prompt) BETWEEN 10 AND 20000),
  change_note   text NOT NULL DEFAULT '',
  status        text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','published','archived')),
  content_hash  text NOT NULL,
  created_by    uuid REFERENCES users(id) ON DELETE SET NULL,
  published_at  timestamptz,
  created_at    timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (agent_id, org_id) REFERENCES agents(id, org_id) ON DELETE CASCADE,
  UNIQUE (agent_id, version)
);
ALTER TABLE agents ADD CONSTRAINT fk_agents_active_prompt
  FOREIGN KEY (active_prompt_version_id) REFERENCES prompt_versions(id) ON DELETE SET NULL DEFERRABLE INITIALLY DEFERRED;

CREATE TABLE tools (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id            uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  key               text NOT NULL CHECK (key ~ '^[a-z_]{2,40}$'),
  name              text NOT NULL,
  description       text NOT NULL,
  category          text NOT NULL,
  implementation    text NOT NULL CHECK (implementation IN ('real','sandbox')),
  risk_level        text NOT NULL CHECK (risk_level IN ('low','medium','high')),
  requires_approval boolean NOT NULL DEFAULT false,
  enabled           boolean NOT NULL DEFAULT true,
  config            jsonb NOT NULL DEFAULT '{}'::jsonb,
  input_schema      jsonb NOT NULL DEFAULT '{}'::jsonb,
  schema_version    integer NOT NULL DEFAULT 1,
  updated_at        timestamptz NOT NULL DEFAULT now(),
  UNIQUE (org_id, key),
  UNIQUE (id, org_id)
);

CREATE TABLE agent_tools (
  agent_id uuid NOT NULL,
  tool_id  uuid NOT NULL,
  org_id   uuid NOT NULL,
  PRIMARY KEY (agent_id, tool_id),
  FOREIGN KEY (agent_id, org_id) REFERENCES agents(id, org_id) ON DELETE CASCADE,
  FOREIGN KEY (tool_id, org_id) REFERENCES tools(id, org_id) ON DELETE CASCADE
);

CREATE TABLE knowledge_documents (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id         uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  filename       text NOT NULL,
  mime_type      text NOT NULL,
  size_bytes     integer NOT NULL CHECK (size_bytes >= 0),
  checksum       text NOT NULL,
  status         text NOT NULL DEFAULT 'queued' CHECK (status IN ('queued','processing','ready','failed')),
  error          text,
  chunk_count    integer NOT NULL DEFAULT 0,
  char_count     integer NOT NULL DEFAULT 0,
  processing_ms  integer,
  index_version  integer NOT NULL DEFAULT 0,
  chunk_size     integer NOT NULL DEFAULT 800,
  file_data      bytea,
  extracted_text text,
  uploaded_by    uuid REFERENCES users(id) ON DELETE SET NULL,
  created_at     timestamptz NOT NULL DEFAULT now(),
  updated_at     timestamptz NOT NULL DEFAULT now(),
  UNIQUE (org_id, checksum),
  UNIQUE (id, org_id)
);
CREATE INDEX idx_docs_org ON knowledge_documents(org_id, created_at DESC);

CREATE TABLE knowledge_chunks (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id      uuid NOT NULL,
  document_id uuid NOT NULL,
  position    integer NOT NULL,
  content     text NOT NULL,
  token_count integer NOT NULL,
  tsv         tsvector GENERATED ALWAYS AS (to_tsvector('english', content)) STORED,
  FOREIGN KEY (document_id, org_id) REFERENCES knowledge_documents(id, org_id) ON DELETE CASCADE,
  UNIQUE (document_id, position)
);
CREATE INDEX idx_chunks_tsv ON knowledge_chunks USING gin(tsv);
CREATE INDEX idx_chunks_org ON knowledge_chunks(org_id);

CREATE TABLE agent_knowledge (
  agent_id    uuid NOT NULL,
  document_id uuid NOT NULL,
  org_id      uuid NOT NULL,
  PRIMARY KEY (agent_id, document_id),
  FOREIGN KEY (agent_id, org_id) REFERENCES agents(id, org_id) ON DELETE CASCADE,
  FOREIGN KEY (document_id, org_id) REFERENCES knowledge_documents(id, org_id) ON DELETE CASCADE
);

CREATE TABLE workflows (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id      uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  name        text NOT NULL CHECK (length(name) BETWEEN 2 AND 80),
  description text NOT NULL DEFAULT '',
  version     integer NOT NULL DEFAULT 1,
  created_by  uuid REFERENCES users(id) ON DELETE SET NULL,
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now(),
  UNIQUE (id, org_id)
);

CREATE TABLE workflow_steps (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id      uuid NOT NULL,
  workflow_id uuid NOT NULL,
  position    integer NOT NULL,
  type        text NOT NULL CHECK (type IN ('start','agent','tool','condition','approval','end')),
  name        text NOT NULL,
  config      jsonb NOT NULL DEFAULT '{}'::jsonb,
  FOREIGN KEY (workflow_id, org_id) REFERENCES workflows(id, org_id) ON DELETE CASCADE,
  UNIQUE (workflow_id, position)
);

-- One table for both agent runs and workflow runs (kind).
CREATE TABLE executions (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id            uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  kind              text NOT NULL CHECK (kind IN ('agent','workflow')),
  agent_id          uuid REFERENCES agents(id) ON DELETE SET NULL,
  workflow_id       uuid REFERENCES workflows(id) ON DELETE SET NULL,
  parent_execution_id uuid REFERENCES executions(id) ON DELETE SET NULL,
  prompt_version_id uuid REFERENCES prompt_versions(id) ON DELETE SET NULL,
  status            text NOT NULL DEFAULT 'queued'
                    CHECK (status IN ('queued','running','completed','failed','cancelled','waiting_approval')),
  input             text NOT NULL,
  output            text,
  error             text,
  config_snapshot   jsonb NOT NULL DEFAULT '{}'::jsonb,
  state             jsonb NOT NULL DEFAULT '{}'::jsonb,
  provider          text,
  model             text,
  steps_used        integer NOT NULL DEFAULT 0,
  prompt_tokens     integer NOT NULL DEFAULT 0,
  completion_tokens integer NOT NULL DEFAULT 0,
  total_tokens      integer NOT NULL DEFAULT 0,
  cost_usd          numeric(12,6) NOT NULL DEFAULT 0,
  idempotency_key   text,
  security_flags    text[] NOT NULL DEFAULT '{}',
  triggered_by      uuid REFERENCES users(id) ON DELETE SET NULL,
  started_at        timestamptz,
  finished_at       timestamptz,
  created_at        timestamptz NOT NULL DEFAULT now(),
  UNIQUE (org_id, idempotency_key)
);
CREATE INDEX idx_exec_org_created ON executions(org_id, created_at DESC);
CREATE INDEX idx_exec_org_status ON executions(org_id, status);
CREATE INDEX idx_exec_agent ON executions(agent_id);

CREATE TABLE execution_steps (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id        uuid NOT NULL,
  execution_id  uuid NOT NULL REFERENCES executions(id) ON DELETE CASCADE,
  step_index    integer NOT NULL,
  type          text NOT NULL,
  name          text NOT NULL,
  status        text NOT NULL CHECK (status IN ('running','completed','failed','skipped','waiting_approval','cancelled')),
  input         jsonb,
  output        jsonb,
  error         text,
  tokens        integer NOT NULL DEFAULT 0,
  duration_ms   integer NOT NULL DEFAULT 0,
  created_at    timestamptz NOT NULL DEFAULT now(),
  UNIQUE (execution_id, step_index)
);

CREATE TABLE tool_calls (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id          uuid NOT NULL,
  execution_id    uuid NOT NULL REFERENCES executions(id) ON DELETE CASCADE,
  tool_key        text NOT NULL,
  arguments       jsonb NOT NULL,
  result          jsonb,
  status          text NOT NULL CHECK (status IN ('pending','running','approved','succeeded','failed','blocked','awaiting_approval','rejected')),
  error           text,
  idempotency_key text NOT NULL UNIQUE,
  duration_ms     integer NOT NULL DEFAULT 0,
  created_at      timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX idx_tool_calls_exec ON tool_calls(execution_id);

CREATE TABLE approvals (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id         uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  execution_id   uuid NOT NULL REFERENCES executions(id) ON DELETE CASCADE,
  tool_call_id   uuid REFERENCES tool_calls(id) ON DELETE SET NULL,
  title          text NOT NULL,
  reason         text NOT NULL,
  payload        jsonb NOT NULL DEFAULT '{}'::jsonb,
  status         text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','approved','rejected')),
  decided_by     uuid REFERENCES users(id) ON DELETE SET NULL,
  decision_note  text,
  decided_at     timestamptz,
  created_at     timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX idx_approvals_org_status ON approvals(org_id, status, created_at DESC);
-- at most one pending approval per execution
CREATE UNIQUE INDEX uq_approvals_pending ON approvals(execution_id) WHERE status = 'pending';

CREATE TABLE usage_records (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id        uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  execution_id  uuid REFERENCES executions(id) ON DELETE SET NULL,
  agent_id      uuid REFERENCES agents(id) ON DELETE SET NULL,
  provider      text NOT NULL,
  model         text NOT NULL,
  prompt_tokens integer NOT NULL DEFAULT 0,
  completion_tokens integer NOT NULL DEFAULT 0,
  total_tokens  integer NOT NULL DEFAULT 0,
  cost_usd      numeric(12,6) NOT NULL DEFAULT 0,
  created_at    timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX idx_usage_org_created ON usage_records(org_id, created_at);

CREATE TABLE audit_logs (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id      uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  actor_id    uuid REFERENCES users(id) ON DELETE SET NULL,
  actor_label text NOT NULL DEFAULT 'system',
  action      text NOT NULL,
  entity_type text NOT NULL,
  entity_id   text,
  metadata    jsonb NOT NULL DEFAULT '{}'::jsonb,
  request_id  text,
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX idx_audit_org_created ON audit_logs(org_id, created_at DESC);
