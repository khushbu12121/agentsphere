/* OpenAPI 3.0 description of the AgentSphere REST API (served at /docs and /openapi.json). */
const ref = (n: string) => ({ $ref: `#/components/schemas/${n}` });
const json = (schema: any) => ({ content: { 'application/json': { schema } } });
const okData = (schema: any, desc = 'OK') => ({ description: desc, ...json({ type: 'object', properties: { data: schema } }) });
const err = { $ref: '#/components/responses/Error' };
const idParam = (name = 'id') => ({ name, in: 'path', required: true, schema: { type: 'string', format: 'uuid' } });
const page = [
  { name: 'page', in: 'query', schema: { type: 'integer', default: 1 } },
  { name: 'pageSize', in: 'query', schema: { type: 'integer', default: 20, maximum: 100 } },
];
const std = { '400': err, '401': err, '403': err, '404': err };

function op(tag: string, summary: string, extra: any = {}) {
  return { tags: [tag], summary, responses: { '200': { description: 'OK' }, ...std }, ...extra };
}

export const openapi: any = {
  openapi: '3.0.3',
  info: {
    title: 'AgentSphere API',
    version: '1.0.0',
    description:
      'Multi-tenant AI agent, knowledge & workflow automation platform.\n\n' +
      '**Auth:** `Authorization: Bearer <JWT access token>` from `/auth/login`, or a scoped API key (`as_…`).\n\n' +
      '**Responses:** success → `{ data, meta? }`; error → `{ error: { code, message, details?, requestId } }`.\n\n' +
      'Every request gets an `x-request-id` header for correlation. All data is scoped to the caller\'s organization.',
  },
  servers: [{ url: '/api/v1' }],
  security: [{ bearer: [] }],
  components: {
    securitySchemes: { bearer: { type: 'http', scheme: 'bearer', bearerFormat: 'JWT or as_ API key' } },
    responses: {
      Error: { description: 'Error', ...json(ref('Error')) },
    },
    schemas: {
      Error: { type: 'object', properties: { error: { type: 'object', properties: { code: { type: 'string', example: 'BAD_REQUEST' }, message: { type: 'string' }, details: {}, requestId: { type: 'string' } } } } },
      LoginRequest: { type: 'object', required: ['email', 'password'], properties: { email: { type: 'string', example: 'owner@acme.test' }, password: { type: 'string', example: 'Password123!' } } },
      RegisterRequest: { type: 'object', required: ['orgName', 'name', 'email', 'password'], properties: { orgName: { type: 'string' }, name: { type: 'string' }, email: { type: 'string' }, password: { type: 'string', minLength: 8 } } },
      Tokens: { type: 'object', properties: { accessToken: { type: 'string' }, refreshToken: { type: 'string' }, role: { type: 'string' } } },
      AgentInput: {
        type: 'object', required: ['name', 'system_prompt'],
        properties: {
          name: { type: 'string' }, description: { type: 'string' }, provider: { type: 'string', enum: ['demo', 'gemini', 'openai'] }, model: { type: 'string' },
          temperature: { type: 'number', minimum: 0, maximum: 2 }, max_steps: { type: 'integer', minimum: 1, maximum: 20 }, token_limit: { type: 'integer' },
          is_active: { type: 'boolean' }, system_prompt: { type: 'string' }, tool_ids: { type: 'array', items: { type: 'string', format: 'uuid' } }, document_ids: { type: 'array', items: { type: 'string', format: 'uuid' } },
        },
      },
      Agent: { type: 'object', properties: { id: { type: 'string' }, name: { type: 'string' }, provider: { type: 'string' }, model: { type: 'string' }, is_active: { type: 'boolean' }, prompt_version: { type: 'integer' }, tools: { type: 'array', items: { type: 'object' } } } },
      PromptVersion: { type: 'object', properties: { id: { type: 'string' }, version: { type: 'integer' }, system_prompt: { type: 'string' }, status: { type: 'string', enum: ['draft', 'published', 'archived'] }, change_note: { type: 'string' }, content_hash: { type: 'string' } } },
      Tool: {
        type: 'object',
        properties: {
          id: { type: 'string' }, key: { type: 'string', example: 'calculator' }, name: { type: 'string' }, implementation: { type: 'string', enum: ['real', 'sandbox'] },
          risk_level: { type: 'string', enum: ['low', 'medium', 'high'] }, requires_approval: { type: 'boolean' }, enabled: { type: 'boolean' },
          config: { type: 'object' }, input_schema: { type: 'object', description: 'JSON Schema of the tool arguments' }, schema_version: { type: 'integer' },
        },
      },
      Document: { type: 'object', properties: { id: { type: 'string' }, filename: { type: 'string' }, status: { type: 'string', enum: ['queued', 'processing', 'ready', 'failed'] }, chunk_count: { type: 'integer' }, size_bytes: { type: 'integer' }, error: { type: 'string', nullable: true } } },
      SearchHit: { type: 'object', properties: { chunk_id: { type: 'string' }, document_id: { type: 'string' }, filename: { type: 'string' }, score: { type: 'number' }, snippet: { type: 'string' } } },
      Execution: {
        type: 'object',
        properties: {
          id: { type: 'string' }, kind: { type: 'string', enum: ['agent', 'workflow'] },
          status: { type: 'string', enum: ['queued', 'running', 'completed', 'failed', 'cancelled', 'waiting_approval'] },
          input: { type: 'string' }, output: { type: 'string', nullable: true }, error: { type: 'string', nullable: true },
          total_tokens: { type: 'integer' }, cost_usd: { type: 'number' }, steps_used: { type: 'integer' }, security_flags: { type: 'array', items: { type: 'string' } },
          steps: { type: 'array', items: { type: 'object' } }, tool_calls: { type: 'array', items: { type: 'object' } }, approvals: { type: 'array', items: { type: 'object' } },
        },
      },
      WorkflowStep: {
        type: 'object', required: ['type', 'name'],
        properties: { type: { type: 'string', enum: ['start', 'agent', 'tool', 'condition', 'approval', 'end'] }, name: { type: 'string' }, config: { type: 'object', description: 'agent: {agentId, inputTemplate}; tool: {toolKey, arguments, requireApproval}; condition: {operator, value, onFalse}; approval: {title, reason}. Templates support {{input}}, {{last}}, {{steps.N}}' } },
      },
      Workflow: { type: 'object', required: ['name', 'steps'], properties: { name: { type: 'string' }, description: { type: 'string' }, steps: { type: 'array', items: ref('WorkflowStep') } } },
    },
  },
  paths: {
    '/auth/register': { post: op('Auth', 'Register a user and a new organization (owner role)', { security: [], requestBody: json(ref('RegisterRequest')), responses: { '201': okData(ref('Tokens'), 'Created'), '400': err, '409': err } }) },
    '/auth/login': { post: op('Auth', 'Log in and receive access + refresh tokens', { security: [], requestBody: json(ref('LoginRequest')), responses: { '200': okData(ref('Tokens')), '401': err } }) },
    '/auth/refresh': { post: op('Auth', 'Rotate refresh token (old token is revoked)', { security: [], requestBody: json({ type: 'object', properties: { refreshToken: { type: 'string' } } }) }) },
    '/auth/logout': { post: op('Auth', 'Revoke a refresh token', { security: [], requestBody: json({ type: 'object', properties: { refreshToken: { type: 'string' } } }) }) },
    '/auth/me': { get: op('Auth', 'Current user, organization, role and permissions') },

    '/agents': {
      get: op('Agents', 'List agents (search, status filter, pagination)', { parameters: [...page, { name: 'search', in: 'query', schema: { type: 'string' } }, { name: 'status', in: 'query', schema: { type: 'string', enum: ['active', 'inactive'] } }] }),
      post: op('Agents', 'Create agent (creates prompt v1, published)', { requestBody: json(ref('AgentInput')), responses: { '201': okData(ref('Agent')), ...std } }),
    },
    '/agents/{id}': {
      get: op('Agents', 'Get agent with tools, knowledge and active prompt', { parameters: [idParam()] }),
      patch: op('Agents', 'Update agent / activate / deactivate / reassign tools & knowledge', { parameters: [idParam()], requestBody: json(ref('AgentInput')) }),
      delete: op('Agents', 'Delete agent', { parameters: [idParam()] }),
    },
    '/agents/{id}/prompts': {
      get: op('Prompts', 'List prompt versions', { parameters: [idParam()] }),
      post: op('Prompts', 'Create a new prompt version (optionally publish)', { parameters: [idParam()], requestBody: json({ type: 'object', properties: { system_prompt: { type: 'string' }, change_note: { type: 'string' }, publish: { type: 'boolean' } } }) }),
    },
    '/agents/{id}/prompts/{versionId}/publish': { post: op('Prompts', 'Publish a version (publishing an older version = rollback)', { parameters: [idParam(), idParam('versionId')] }) },

    '/tools': { get: op('Tools', 'List tool registry with schemas, permissions and usage', { responses: { '200': okData({ type: 'array', items: ref('Tool') }), ...std } }) },
    '/tools/{id}': { patch: op('Tools', 'Enable/disable, toggle approval, update config (bumps schema_version)', { parameters: [idParam()], requestBody: json({ type: 'object', properties: { enabled: { type: 'boolean' }, requires_approval: { type: 'boolean' }, config: { type: 'object' } } }) }) },
    '/tools/{id}/test': { post: op('Tools', 'Test a tool (approval-gated tools are dry-run only)', { parameters: [idParam()], requestBody: json({ type: 'object', properties: { arguments: { type: 'object', example: { expression: '(12+8)*3' } } } }) }) },

    '/knowledge/documents': {
      get: op('Knowledge', 'List documents', { parameters: [...page, { name: 'search', in: 'query', schema: { type: 'string' } }, { name: 'status', in: 'query', schema: { type: 'string' } }] }),
      post: op('Knowledge', 'Upload a TXT/MD/PDF/DOCX document → validate → extract → chunk → index', {
        parameters: [{ name: 'wait', in: 'query', schema: { type: 'boolean' }, description: 'Process synchronously' }],
        requestBody: { content: { 'multipart/form-data': { schema: { type: 'object', properties: { file: { type: 'string', format: 'binary' }, chunk_size: { type: 'integer', default: 800 } } } } } },
        responses: { '201': okData(ref('Document')), '202': okData(ref('Document'), 'Accepted, processing'), '400': err, '409': err, '413': err },
      }),
    },
    '/knowledge/documents/{id}': { get: op('Knowledge', 'Get document with chunks', { parameters: [idParam()] }), delete: op('Knowledge', 'Delete document and its chunks', { parameters: [idParam()] }) },
    '/knowledge/documents/{id}/reindex': { post: op('Knowledge', 'Re-run extraction + chunking (repeatable, idempotent)', { parameters: [idParam()], requestBody: json({ type: 'object', properties: { chunk_size: { type: 'integer' } } }) }) },
    '/knowledge/search': { get: op('Knowledge', 'Full-text search (tenant-scoped)', { parameters: [{ name: 'q', in: 'query', required: true, schema: { type: 'string' } }, { name: 'limit', in: 'query', schema: { type: 'integer' } }], responses: { '200': okData({ type: 'array', items: ref('SearchHit') }), ...std } }) },

    '/workflows': { get: op('Workflows', 'List workflows'), post: op('Workflows', 'Create workflow', { requestBody: json(ref('Workflow')) }) },
    '/workflows/{id}': { get: op('Workflows', 'Get workflow with steps and recent runs', { parameters: [idParam()] }), put: op('Workflows', 'Replace workflow definition (version++)', { parameters: [idParam()], requestBody: json(ref('Workflow')) }), delete: op('Workflows', 'Delete workflow', { parameters: [idParam()] }) },
    '/workflows/{id}/run': {
      post: op('Workflows', 'Run a workflow', {
        parameters: [idParam(), { name: 'Idempotency-Key', in: 'header', schema: { type: 'string' } }],
        requestBody: json({ type: 'object', properties: { input: { type: 'string' }, sync: { type: 'boolean' } } }),
        responses: { '202': okData(ref('Execution')), '429': err, ...std },
      }),
    },

    '/executions': {
      get: op('Executions', 'List executions (filters: status, kind, agentId, search)', { parameters: [...page, { name: 'status', in: 'query', schema: { type: 'string' } }, { name: 'kind', in: 'query', schema: { type: 'string' } }, { name: 'agentId', in: 'query', schema: { type: 'string' } }] }),
      post: op('Executions', 'Execute an agent (bounded steps, tool calls, approvals, quotas)', {
        parameters: [{ name: 'Idempotency-Key', in: 'header', schema: { type: 'string' }, description: 'Retries with the same key return the original execution' }],
        requestBody: json({ type: 'object', required: ['agentId', 'input'], properties: { agentId: { type: 'string', format: 'uuid' }, input: { type: 'string' }, sync: { type: 'boolean', description: 'Wait for completion or approval pause' } } }),
        responses: { '201': okData(ref('Execution')), '202': okData(ref('Execution')), '200': okData(ref('Execution'), 'Idempotent replay'), '429': err, ...std },
      }),
    },
    '/executions/{id}': { get: op('Executions', 'Execution trace: steps, tool calls, approvals, tokens, cost', { parameters: [idParam()], responses: { '200': okData(ref('Execution')), ...std } }) },
    '/executions/{id}/cancel': { post: op('Executions', 'Cancel a queued/running/waiting execution', { parameters: [idParam()], responses: { '200': okData(ref('Execution')), '409': err, ...std } }) },
    '/executions/{id}/stream': { get: op('Executions', 'Server-Sent Events stream: `step`, `status`, `end` events', { parameters: [idParam()], responses: { '200': { description: 'text/event-stream' } } }) },

    '/approvals': { get: op('Approvals', 'List approvals', { parameters: [{ name: 'status', in: 'query', schema: { type: 'string', enum: ['pending', 'approved', 'rejected', 'all'] } }] }) },
    '/approvals/{id}/decision': { post: op('Approvals', 'Approve or reject; resumes or terminates the execution', { parameters: [idParam()], requestBody: json({ type: 'object', properties: { decision: { type: 'string', enum: ['approve', 'reject'] }, note: { type: 'string' } } }), responses: { '200': { description: 'OK' }, '409': err, ...std } }) },

    '/usage/summary': { get: op('Usage & Billing', 'Plan, monthly usage and quota status') },
    '/usage/timeseries': { get: op('Usage & Billing', 'Daily tokens/cost/executions', { parameters: [{ name: 'days', in: 'query', schema: { type: 'integer', default: 30 } }] }) },
    '/usage/by-agent': { get: op('Usage & Billing', 'Usage by agent (current month)') },
    '/billing/plans': { get: op('Usage & Billing', 'Available plans', { security: [] }) },
    '/billing/plan': { post: op('Usage & Billing', 'Change plan (simulated)', { requestBody: json({ type: 'object', properties: { plan: { type: 'string', enum: ['free', 'pro', 'enterprise'] } } }) }) },
    '/billing/limits': { patch: op('Usage & Billing', 'Set custom monthly limits') },
    '/billing/invoices': { get: op('Usage & Billing', 'Simulated invoices by month') },

    '/org': { get: op('Organization', 'Get organization'), patch: op('Organization', 'Update organization settings') },
    '/org/roles': { get: op('Organization', 'Roles and permission matrix') },
    '/org/members': { get: op('Organization', 'List members'), post: op('Organization', 'Add member') },
    '/org/members/{userId}': { patch: op('Organization', 'Change role', { parameters: [idParam('userId')] }), delete: op('Organization', 'Remove member', { parameters: [idParam('userId')] }) },
    '/org/api-keys': { get: op('Organization', 'List scoped API keys'), post: op('Organization', 'Create scoped API key (raw key shown once)') },
    '/org/api-keys/{id}': { delete: op('Organization', 'Revoke API key', { parameters: [idParam()] }) },
    '/org/providers': { get: op('Providers', 'Provider configuration + gateway health') },
    '/org/providers/{provider}': {
      put: op('Providers', 'Store provider API key (AES-256-GCM encrypted)', { parameters: [{ name: 'provider', in: 'path', required: true, schema: { type: 'string', enum: ['gemini', 'openai'] } }], requestBody: json({ type: 'object', properties: { apiKey: { type: 'string' } } }) }),
      delete: op('Providers', 'Remove provider key', { parameters: [{ name: 'provider', in: 'path', required: true, schema: { type: 'string' } }] }),
    },
    '/audit-logs': { get: op('Audit', 'Audit log (owner/auditor)', { parameters: [...page, { name: 'action', in: 'query', schema: { type: 'string' } }, { name: 'entityType', in: 'query', schema: { type: 'string' } }] }) },
    '/dashboard/summary': { get: op('Dashboard', 'KPIs, charts, recent executions and activity') },
  },
};
