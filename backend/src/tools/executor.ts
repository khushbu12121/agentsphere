import { z } from 'zod';
import { evaluate } from './calculator';
import { searchKnowledge } from '../modules/knowledge/search';
import { isBlockedHost } from '../lib/security';

export interface ToolRow {
  id: string;
  key: string;
  name: string;
  enabled: boolean;
  requires_approval: boolean;
  implementation: string;
  config: any;
}

export interface ToolContext {
  orgId: string;
  documentIds?: string[]; // restrict retrieval to these docs (agent-linked knowledge)
}

const schemas: Record<string, z.ZodTypeAny> = {
  calculator: z.object({ expression: z.string().min(1).max(200) }),
  knowledge_search: z.object({ query: z.string().min(1).max(500) }),
  data_analyzer: z.object({ values: z.array(z.number().finite()).min(1).max(1000) }),
  email_draft: z.object({ to: z.string().email(), subject: z.string().min(1).max(200), body: z.string().min(1).max(5000) }),
  web_search: z.object({ query: z.string().min(1).max(300) }),
  http_request: z.object({ url: z.string().url(), method: z.enum(['GET', 'POST']).default('GET') }),
};

export function validateToolArgs(key: string, args: unknown) {
  const s = schemas[key];
  if (!s) throw new Error(`Unknown tool "${key}"`);
  const r = s.safeParse(args);
  if (!r.success) throw new Error(`Invalid arguments for ${key}: ${r.error.issues.map((i) => `${i.path.join('.')} ${i.message}`).join('; ')}`);
  return r.data;
}

function stats(values: number[]) {
  const sorted = [...values].sort((a, b) => a - b);
  const n = values.length;
  const sum = values.reduce((a, b) => a + b, 0);
  const mean = sum / n;
  const median = n % 2 ? sorted[(n - 1) / 2] : (sorted[n / 2 - 1] + sorted[n / 2]) / 2;
  const std = Math.sqrt(values.reduce((a, v) => a + (v - mean) ** 2, 0) / n);
  const r = (x: number) => Math.round(x * 1000) / 1000;
  return { count: n, sum: r(sum), mean: r(mean), median: r(median), min: sorted[0], max: sorted[n - 1], std_dev: r(std) };
}

const DEMO_WEB: { title: string; url: string; snippet: string; keywords: string[] }[] = [
  { title: 'What is retrieval-augmented generation?', url: 'https://docs.example.com/rag', snippet: 'RAG combines a retriever over a document store with a generator model so answers can cite source material.', keywords: ['rag', 'retrieval', 'knowledge', 'llm'] },
  { title: 'Designing human-in-the-loop AI workflows', url: 'https://blog.example.com/hitl', snippet: 'Sensitive actions such as sending emails or making payments should pause for explicit human approval.', keywords: ['approval', 'human', 'workflow', 'agent'] },
  { title: 'Multi-tenant SaaS isolation patterns', url: 'https://docs.example.com/tenancy', snippet: 'Scope every query by tenant id and enforce authorization on the server, never only in the UI.', keywords: ['tenant', 'saas', 'security', 'isolation'] },
  { title: 'Controlling LLM costs in production', url: 'https://blog.example.com/llm-costs', snippet: 'Token budgets, per-tenant quotas and step limits prevent runaway agent loops from causing cost spikes.', keywords: ['cost', 'token', 'budget', 'quota', 'pricing'] },
  { title: 'Customer support response time benchmarks', url: 'https://research.example.com/support', snippet: 'Top-performing teams reply to first contact within 1 hour and resolve 80% of tickets within 24 hours.', keywords: ['support', 'customer', 'ticket', 'sla', 'refund'] },
];

/** Execute a tool. Callers must have already checked allowlist + approval. */
export async function runTool(tool: ToolRow, rawArgs: unknown, ctx: ToolContext): Promise<unknown> {
  const args: any = validateToolArgs(tool.key, rawArgs);
  switch (tool.key) {
    case 'calculator': {
      const value = evaluate(args.expression);
      return { expression: args.expression, result: value };
    }
    case 'knowledge_search': {
      const topK = Math.min(10, Number(tool.config?.top_k ?? 4));
      const results = await searchKnowledge(ctx.orgId, args.query, { limit: topK, documentIds: ctx.documentIds });
      return { query: args.query, results };
    }
    case 'data_analyzer':
      return stats(args.values);
    case 'email_draft': {
      const domain = String(args.to).split('@')[1]?.toLowerCase();
      const allowed: string[] = tool.config?.allowed_domains ?? [];
      if (allowed.length && !allowed.includes(domain)) throw new Error(`Recipient domain "${domain}" is not in the allowlist`);
      return { sandbox: true, status: 'sent (simulated)', message_id: `sandbox-${Date.now().toString(36)}`, to: args.to, subject: args.subject, preview: args.body.slice(0, 280) };
    }
    case 'web_search': {
      const q = args.query.toLowerCase();
      const max = Number(tool.config?.max_results ?? 3);
      const scored = DEMO_WEB.map((r) => ({ r, s: r.keywords.filter((k) => q.includes(k)).length }))
        .sort((a, b) => b.s - a.s)
        .slice(0, max)
        .map(({ r }) => ({ title: r.title, url: r.url, snippet: r.snippet }));
      return { sandbox: true, query: args.query, results: scored };
    }
    case 'http_request': {
      const url = new URL(args.url);
      if (url.protocol !== 'https:') throw new Error('Only https URLs are allowed');
      if (isBlockedHost(url.hostname)) throw new Error('Requests to private or internal hosts are blocked');
      const allowed: string[] = tool.config?.allowed_hosts ?? [];
      if (!allowed.includes(url.hostname)) throw new Error(`Host "${url.hostname}" is not in the allowlist`);
      return { sandbox: true, status: 200, url: url.toString(), method: args.method, body: { ok: true, note: 'Simulated response — no real network call was made.' } };
    }
    default:
      throw new Error(`Tool "${tool.key}" has no implementation`);
  }
}

/** Run with a hard timeout so a hung tool cannot stall an execution. */
export async function runToolWithTimeout(tool: ToolRow, args: unknown, ctx: ToolContext, ms = 10000) {
  let timer: NodeJS.Timeout;
  const timeout = new Promise<never>((_, rej) => {
    timer = setTimeout(() => rej(new Error(`Tool ${tool.key} timed out after ${ms}ms`)), ms);
  });
  try {
    return await Promise.race([runTool(tool, args, ctx), timeout]);
  } finally {
    clearTimeout(timer!);
  }
}
