export interface ToolDefinition {
  key: string;
  name: string;
  description: string;
  category: string;
  implementation: 'real' | 'sandbox';
  risk_level: 'low' | 'medium' | 'high';
  requires_approval: boolean;
  config: Record<string, unknown>;
  input_schema: Record<string, unknown>;
}

/** Default tool catalog seeded into every new organization. */
export const TOOL_CATALOG: ToolDefinition[] = [
  {
    key: 'calculator',
    name: 'Calculator',
    description: 'Evaluates arithmetic expressions safely (no code execution). Supports + - * / % ^ and sqrt/abs/round.',
    category: 'Utility',
    implementation: 'real',
    risk_level: 'low',
    requires_approval: false,
    config: { precision: 6 },
    input_schema: { type: 'object', required: ['expression'], properties: { expression: { type: 'string', maxLength: 200 } } },
  },
  {
    key: 'knowledge_search',
    name: 'Knowledge Search',
    description: "Full-text search over the organization's ingested documents (PostgreSQL tsvector ranking).",
    category: 'Retrieval',
    implementation: 'real',
    risk_level: 'low',
    requires_approval: false,
    config: { top_k: 4 },
    input_schema: { type: 'object', required: ['query'], properties: { query: { type: 'string', maxLength: 500 } } },
  },
  {
    key: 'data_analyzer',
    name: 'Data Analyzer',
    description: 'Computes count, sum, mean, median, min, max and std-dev for a list of numbers found in the input.',
    category: 'Analytics',
    implementation: 'real',
    risk_level: 'low',
    requires_approval: false,
    config: { max_values: 1000 },
    input_schema: { type: 'object', required: ['values'], properties: { values: { type: 'array', items: { type: 'number' } } } },
  },
  {
    key: 'email_draft',
    name: 'Email Draft & Send',
    description: 'Drafts an email and (in sandbox) "sends" it. Sending is a sensitive action and requires human approval.',
    category: 'Communication',
    implementation: 'sandbox',
    risk_level: 'high',
    requires_approval: true,
    config: { allowed_domains: ['example.com', 'acme.test'], sender: 'agent@agentsphere.local' },
    input_schema: {
      type: 'object',
      required: ['to', 'subject', 'body'],
      properties: { to: { type: 'string' }, subject: { type: 'string' }, body: { type: 'string' } },
    },
  },
  {
    key: 'web_search',
    name: 'Web Search (Demo)',
    description: 'Sandboxed web search that returns curated synthetic results. Makes no real network calls.',
    category: 'Retrieval',
    implementation: 'sandbox',
    risk_level: 'medium',
    requires_approval: false,
    config: { max_results: 3 },
    input_schema: { type: 'object', required: ['query'], properties: { query: { type: 'string' } } },
  },
  {
    key: 'http_request',
    name: 'HTTP Request (Demo)',
    description: 'Simulated outbound HTTP call restricted to an allowlist of hosts. Private/internal addresses are always blocked.',
    category: 'Integration',
    implementation: 'sandbox',
    risk_level: 'high',
    requires_approval: true,
    config: { allowed_hosts: ['api.example.com', 'status.acme.test'], method: 'GET' },
    input_schema: { type: 'object', required: ['url'], properties: { url: { type: 'string' }, method: { type: 'string' } } },
  },
];
