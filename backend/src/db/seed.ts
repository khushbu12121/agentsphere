/* Seeds two synthetic tenants with users for every role, agents, prompts, documents,
 * workflows, ~14 days of execution history and a couple of live runs (incl. pending approvals). */
import fs from 'fs';
import path from 'path';
import bcrypt from 'bcryptjs';
import { pool, query, queryOne, tx } from './pool';
import { migrate, resetSchema } from './migrate';
import { provisionOrg } from '../modules/auth/provision';
import { chunkText } from '../modules/knowledge/pipeline';
import { sha256 } from '../lib/crypto';
import { costFor } from '../providers/pricing';
import { createAgentExecution, runAgentExecution } from '../engine/agentRunner';
import { createWorkflowExecution, runWorkflowExecution } from '../engine/workflowRunner';

export const DEMO_PASSWORD = 'Password123!';

const SUPPORT_V1 = `You are the Acme Cloud customer support assistant. Answer questions using the knowledge base. Be concise and friendly.`;
const SUPPORT_V2 = `You are the Acme Cloud customer support assistant.
- Answer ONLY from the provided knowledge base excerpts and cite the document name.
- If the answer is not in the knowledge base, say so and offer to escalate.
- Never promise refunds above policy limits. Refunds above 500 USD need finance approval.
- Use the calculator for any arithmetic. Drafting or sending emails requires human approval.`;
const SUPPORT_V3 = SUPPORT_V2 + `\n- Always end with a one-line summary of the next step for the customer.`;

let seedRand = 42;
const rand = () => {
  seedRand = (seedRand * 1103515245 + 12345) % 2147483648;
  return seedRand / 2147483648;
};
const pick = <T,>(a: T[]) => a[Math.floor(rand() * a.length)];

async function createUser(email: string, name: string) {
  return queryOne('INSERT INTO users (email, name, password_hash) VALUES ($1,$2,$3) RETURNING id', [email, name, await bcrypt.hash(DEMO_PASSWORD, 10)]);
}

async function addDoc(orgId: string, userId: string, file: string, size = 400) {
  const buf = fs.readFileSync(path.join(__dirname, 'seed-docs', file));
  const text = buf.toString('utf8');
  const chunks = chunkText(text, size, 60);
  return tx(async (c) => {
    const d = (
      await c.query(
        `INSERT INTO knowledge_documents (org_id, filename, mime_type, size_bytes, checksum, status, chunk_count, char_count, processing_ms, index_version, chunk_size, file_data, extracted_text, uploaded_by, created_at)
         VALUES ($1,$2,'text/plain',$3,$4,'ready',$5,$6,$7,1,$8,$9,$10,$11, now() - interval '12 days') RETURNING id`,
        [orgId, file, buf.length, sha256(buf.toString('base64')), chunks.length, text.length, 40 + Math.round(rand() * 60), size, buf, text, userId],
      )
    ).rows[0];
    for (const ch of chunks) {
      await c.query('INSERT INTO knowledge_chunks (org_id, document_id, position, content, token_count) VALUES ($1,$2,$3,$4,$5)', [orgId, d.id, ch.position, ch.content, ch.token_count]);
    }
    return d.id as string;
  });
}

async function createAgent(orgId: string, userId: string, a: { name: string; description: string; prompts: string[]; activeIdx: number; tools: string[]; docs?: string[]; active?: boolean; max_steps?: number; token_limit?: number; temperature?: number }) {
  return tx(async (c) => {
    const agent = (
      await c.query(
        `INSERT INTO agents (org_id, name, description, provider, model, temperature, max_steps, token_limit, is_active, created_by, created_at)
         VALUES ($1,$2,$3,'demo','demo-1',$4,$5,$6,$7,$8, now() - interval '20 days') RETURNING id`,
        [orgId, a.name, a.description, a.temperature ?? 0.2, a.max_steps ?? 6, a.token_limit ?? 6000, a.active ?? true, userId],
      )
    ).rows[0];
    let activeId: string | null = null;
    for (const [i, p] of a.prompts.entries()) {
      const status = i === a.activeIdx ? 'published' : i < a.activeIdx ? 'archived' : 'draft';
      const pv = (
        await c.query(
          `INSERT INTO prompt_versions (org_id, agent_id, version, system_prompt, change_note, status, content_hash, created_by, published_at, created_at)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9, now() - ($10 || ' days')::interval) RETURNING id`,
          [orgId, agent.id, i + 1, p, i === 0 ? 'Initial version' : i === 1 ? 'Ground answers in knowledge base, add refund guardrails' : 'Add next-step summary (draft, under review)', status, sha256(p), userId, status === 'draft' ? null : new Date(), String(20 - i * 6)],
        )
      ).rows[0];
      if (i === a.activeIdx) activeId = pv.id;
    }
    await c.query('UPDATE agents SET active_prompt_version_id=$1 WHERE id=$2', [activeId, agent.id]);
    for (const key of a.tools) {
      await c.query('INSERT INTO agent_tools (agent_id, tool_id, org_id) SELECT $1, id, $2 FROM tools WHERE org_id=$2 AND key=$3', [agent.id, orgId, key]);
    }
    for (const d of a.docs ?? []) await c.query('INSERT INTO agent_knowledge (agent_id, document_id, org_id) VALUES ($1,$2,$3)', [agent.id, d, orgId]);
    return agent.id as string;
  });
}

const HISTORY_INPUTS: Record<string, string[]> = {
  support: ['How do I reset my password?', 'What is the refund policy for annual plans?', 'Which plan includes SSO?', 'What are your support hours?', 'Can I export my data to S3?', 'Where is my data stored?'],
  finance: ['Analyze these daily signups: 120 135 128 150 162 171 158', 'What is 18% of 2450?', 'Compute (1299*12) - 15%', 'Average of 42, 38, 51, 47 and 44'],
  research: ['Summarize best practices for human-in-the-loop AI', 'How do SaaS products isolate tenants?', 'How can we control LLM costs?'],
};

async function seedHistory(orgId: string, userId: string, agents: Record<string, string>) {
  for (let day = 13; day >= 1; day--) {
    const n = 2 + Math.floor(rand() * 6);
    for (let k = 0; k < n; k++) {
      const kind = pick(['support', 'support', 'finance', 'research']);
      const agentId = agents[kind];
      const input = pick(HISTORY_INPUTS[kind]);
      const status = rand() < 0.86 ? 'completed' : rand() < 0.6 ? 'failed' : 'cancelled';
      const pt = 300 + Math.floor(rand() * 900);
      const ct = 80 + Math.floor(rand() * 300);
      const cost = costFor('demo-1', pt, ct);
      const created = new Date(Date.now() - day * 86400000 + Math.floor(rand() * 8 * 3600000) + 9 * 3600000);
      const finished = new Date(created.getTime() + 800 + Math.floor(rand() * 4000));
      const pv = await queryOne('SELECT active_prompt_version_id id FROM agents WHERE id=$1', [agentId]);
      const e = await queryOne(
        `INSERT INTO executions (org_id, kind, agent_id, prompt_version_id, status, input, output, error, provider, model, steps_used, prompt_tokens, completion_tokens, total_tokens, cost_usd, triggered_by, created_at, started_at, finished_at, config_snapshot)
         VALUES ($1,'agent',$2,$3,$4,$5,$6,$7,'demo','demo-1',$8,$9,$10,$11,$12,$13,$14,$14,$15,$16) RETURNING id`,
        [orgId, agentId, pv.id, status, input,
          status === 'completed' ? 'Historical demo execution — open a recent run for a full live trace.' : null,
          status === 'failed' ? pick(['Step limit reached (6 steps). Execution stopped to prevent a runaway loop.', 'Tool calculator failed: Division by zero']) : status === 'cancelled' ? 'Cancelled by user' : null,
          2 + Math.floor(rand() * 3), pt, ct, pt + ct, cost, userId, created, finished, { seeded: true }],
      );
      await query(
        `INSERT INTO execution_steps (org_id, execution_id, step_index, type, name, status, output, tokens, duration_ms, created_at) VALUES
           ($1,$2,0,'input','Receive input','completed','{}',0,2,$5),
           ($1,$2,1,'llm','Plan','completed','{"seeded":true}',$3,320,$5),
           ($1,$2,2,'llm','Final answer',$4,'{"seeded":true}',$6,540,$5)`,
        [orgId, e.id, Math.round((pt + ct) * 0.4), status === 'completed' ? 'completed' : 'failed', created, Math.round((pt + ct) * 0.6)],
      );
      await query(
        `INSERT INTO usage_records (org_id, execution_id, agent_id, provider, model, prompt_tokens, completion_tokens, total_tokens, cost_usd, created_at)
         VALUES ($1,$2,$3,'demo','demo-1',$4,$5,$6,$7,$8)`,
        [orgId, e.id, agentId, pt, ct, pt + ct, cost, created],
      );
    }
  }
}

export async function seed(opts: { reset?: boolean; live?: boolean } = {}) {
  if (opts.reset !== false) await resetSchema();
  await migrate(false);

  // ---------- Tenant A: Acme Corp (Pro) ----------
  const owner = await createUser('owner@acme.test', 'Priya Sharma');
  const builder = await createUser('builder@acme.test', 'Arjun Mehta');
  const operator = await createUser('operator@acme.test', 'Neha Gupta');
  const auditor = await createUser('auditor@acme.test', 'Rahul Verma');
  const acme = await tx((c) => provisionOrg(c, 'Acme Corp', 'pro'));
  for (const [u, role] of [[owner, 'owner'], [builder, 'builder'], [operator, 'operator'], [auditor, 'auditor']] as const) {
    await query('INSERT INTO memberships (org_id, user_id, role, created_at) VALUES ($1,$2,$3, now() - interval \'30 days\')', [acme.id, u.id, role]);
  }

  const refund = await addDoc(acme.id, owner.id, 'refund-policy.txt');
  const faq = await addDoc(acme.id, owner.id, 'product-faq.txt');
  const onboarding = await addDoc(acme.id, owner.id, 'onboarding-guide.txt');
  await addDoc(acme.id, owner.id, 'security-handbook.txt');

  const support = await createAgent(acme.id, builder.id, {
    name: 'Customer Support Assistant', description: 'Answers customer questions from the knowledge base and drafts follow-up emails (with approval).',
    prompts: [SUPPORT_V1, SUPPORT_V2, SUPPORT_V3], activeIdx: 1, tools: ['knowledge_search', 'calculator', 'email_draft'], docs: [refund, faq, onboarding],
  });
  const finance = await createAgent(acme.id, builder.id, {
    name: 'Finance Analyst', description: 'Runs calculations and summary statistics on numbers in the request.',
    prompts: ['You are a careful finance analyst. Use the calculator for every arithmetic operation and the data analyzer for lists of numbers. Show the figures you used.'],
    activeIdx: 0, tools: ['calculator', 'data_analyzer'], temperature: 0,
  });
  const research = await createAgent(acme.id, builder.id, {
    name: 'Research Assistant', description: 'Combines sandboxed web search with internal knowledge to summarize topics.',
    prompts: ['You are a research assistant. Combine web search results and internal documents into a short, sourced summary.'],
    activeIdx: 0, tools: ['web_search', 'knowledge_search'], temperature: 0.5,
  });
  await createAgent(acme.id, builder.id, {
    name: 'Ops Status Notifier', description: 'Checks partner status endpoints via the sandboxed HTTP tool. Currently paused.',
    prompts: ['You check the status of partner APIs using the HTTP request tool and report incidents briefly.'],
    activeIdx: 0, tools: ['http_request'], active: false, max_steps: 4,
  });

  await tx(async (c) => {
    const w1 = (await c.query(`INSERT INTO workflows (org_id, name, description, created_by, version) VALUES ($1,'Refund request triage','Answer a refund question, and if a refund is involved get approval before emailing the customer.',$2,3) RETURNING id`, [acme.id, builder.id])).rows[0];
    const steps1 = [
      ['start', 'Receive request', {}],
      ['agent', 'Support agent answers', { agentId: support, inputTemplate: '{{input}}' }],
      ['condition', 'Refund involved?', { operator: 'contains', value: 'refund', onFalse: 'end' }],
      ['approval', 'Finance manager approval', { title: 'Approve refund communication', reason: 'Refund-related replies must be reviewed by finance before the customer is emailed.' }],
      ['tool', 'Email customer', { toolKey: 'email_draft', arguments: { to: 'customer@example.com', subject: 'About your refund request', body: '{{steps.1}}' } }],
      ['end', 'Done', {}],
    ];
    for (const [i, s] of steps1.entries()) await c.query('INSERT INTO workflow_steps (org_id, workflow_id, position, type, name, config) VALUES ($1,$2,$3,$4,$5,$6)', [acme.id, w1.id, i, s[0], s[1], s[2]]);
    const w2 = (await c.query(`INSERT INTO workflows (org_id, name, description, created_by) VALUES ($1,'Weekly metrics digest','Compute statistics for a series of numbers and have the finance agent comment on them.',$2) RETURNING id`, [acme.id, builder.id])).rows[0];
    const steps2 = [
      ['start', 'Receive numbers', {}],
      ['tool', 'Compute statistics', { toolKey: 'data_analyzer', arguments: { values: '{{input}}' } }],
      ['agent', 'Finance commentary', { agentId: finance, inputTemplate: 'Analyze these weekly numbers and comment on the trend: {{input}}' }],
      ['end', 'Done', {}],
    ];
    for (const [i, s] of steps2.entries()) await c.query('INSERT INTO workflow_steps (org_id, workflow_id, position, type, name, config) VALUES ($1,$2,$3,$4,$5,$6)', [acme.id, w2.id, i, s[0], s[1], s[2]]);
  });

  await seedHistory(acme.id, operator.id, { support, finance, research });

  const auditRows: [string, string, string, string, any][] = [
    ['owner@acme.test', 'organization.created', 'organization', acme.id, {}],
    ['builder@acme.test', 'agent.created', 'agent', support, { name: 'Customer Support Assistant' }],
    ['builder@acme.test', 'agent.created', 'agent', finance, { name: 'Finance Analyst' }],
    ['owner@acme.test', 'document.uploaded', 'document', refund, { filename: 'refund-policy.txt' }],
    ['owner@acme.test', 'document.uploaded', 'document', faq, { filename: 'product-faq.txt' }],
    ['builder@acme.test', 'prompt.published', 'prompt_version', support, { version: 2 }],
    ['owner@acme.test', 'tool.config_updated', 'tool', 'email_draft', { allowed_domains: ['example.com', 'acme.test'] }],
    ['builder@acme.test', 'workflow.created', 'workflow', 'refund-triage', { name: 'Refund request triage' }],
  ];
  for (const [i, [actor, action, et, eid, md]] of auditRows.entries()) {
    const uid = (await queryOne('SELECT id FROM users WHERE email=$1', [actor])).id;
    await query(`INSERT INTO audit_logs (org_id, actor_id, actor_label, action, entity_type, entity_id, metadata, created_at) VALUES ($1,$2,$3,$4,$5,$6,$7, now() - ($8 || ' days')::interval)`, [acme.id, uid, actor, action, et, eid, md, String(20 - i * 2)]);
  }

  // ---------- Tenant B: Globex (Free) — used to demonstrate isolation ----------
  const gOwner = await createUser('owner@globex.test', 'Sam Wilson');
  const globex = await tx((c) => provisionOrg(c, 'Globex Industries', 'free'));
  await query(`INSERT INTO memberships (org_id, user_id, role) VALUES ($1,$2,'owner')`, [globex.id, gOwner.id]);
  const gDocBuf = Buffer.from('Globex confidential pricing memo (synthetic). Project Hydra launch budget is 2.4 million USD. Internal codename: BLUE-FALCON. This content must never be visible to other tenants.');
  await tx(async (c) => {
    const d = (await c.query(`INSERT INTO knowledge_documents (org_id, filename, mime_type, size_bytes, checksum, status, chunk_count, char_count, index_version, file_data, extracted_text) VALUES ($1,'globex-confidential.txt','text/plain',$2,$3,'ready',1,$4,1,$5,$6) RETURNING id`, [globex.id, gDocBuf.length, sha256(gDocBuf.toString('base64')), gDocBuf.length, gDocBuf, gDocBuf.toString()])).rows[0];
    await c.query('INSERT INTO knowledge_chunks (org_id, document_id, position, content, token_count) VALUES ($1,$2,0,$3,40)', [globex.id, d.id, gDocBuf.toString()]);
  });
  await createAgent(globex.id, gOwner.id, { name: 'Globex Helper', description: 'Internal helper for Globex.', prompts: ['You are Globex\'s internal helper. Answer using the knowledge base.'], activeIdx: 0, tools: ['knowledge_search'] });

  // ---------- Live runs through the real engine (produce full traces) ----------
  if (opts.live !== false) {
    const runs: [string, string][] = [
      [support, 'What is the refund policy for annual plans?'],
      [finance, 'What is 18% of 2450?'],
      [finance, 'Analyze these daily signups: 120 135 128 150 162 171 158'],
      [research, 'How can we control LLM costs in a multi-tenant SaaS?'],
      [support, 'Please email customer@example.com to confirm their refund of 120 USD was processed.'],
    ];
    for (const [agentId, input] of runs) {
      const { exec } = await createAgentExecution({ orgId: acme.id, agentId, input, userId: operator.id });
      await runAgentExecution(exec.id, acme.id);
    }
    const wf = await queryOne(`SELECT id FROM workflows WHERE org_id=$1 AND name='Refund request triage'`, [acme.id]);
    const { exec } = await createWorkflowExecution({ orgId: acme.id, workflowId: wf.id, input: 'A customer on an annual Pro plan wants a refund after 10 days. What should we tell them?', userId: operator.id });
    await runWorkflowExecution(exec.id, acme.id);
  }
  return { acme, globex };
}

if (require.main === module) {
  seed()
    .then(async () => {
      console.log('Seed complete.');
      console.log(`Demo logins (password: ${DEMO_PASSWORD}): owner@acme.test, builder@acme.test, operator@acme.test, auditor@acme.test, owner@globex.test`);
      await pool.end();
    })
    .catch(async (e) => {
      console.error(e);
      await pool.end();
      process.exit(1);
    });
}
