import { z } from 'zod';
import { query, queryOne, tx } from '../db/pool';
import { config } from '../config';
import { badRequest, notFound } from '../lib/errors';
import { decryptSecret } from '../lib/crypto';
import { detectInjection, fenceUntrusted, sanitizeOutput } from '../lib/security';
import { generate, GenerateRequest } from '../providers/gateway';
import { runToolWithTimeout, ToolRow, validateToolArgs } from '../tools/executor';
import { addFlags, finishExecution, isCancelled, recordStep } from './common';
import { assertWithinQuota } from '../modules/usage/quota';
import { logger } from '../lib/logger';

/** The shape we accept from a model's planning step. Anything else is rejected. */
export const PlanSchema = z.object({
  thought: z.string().max(4000).optional().default(''),
  tool_calls: z
    .array(z.object({ tool: z.string().min(1).max(60), arguments: z.record(z.string(), z.any()).default({}) }))
    .max(5)
    .default([]),
});
export type Plan = z.infer<typeof PlanSchema>;

export function parsePlan(text: string): Plan | null {
  const start = text.indexOf('{');
  const end = text.lastIndexOf('}');
  if (start < 0 || end <= start) return null;
  try {
    const r = PlanSchema.safeParse(JSON.parse(text.slice(start, end + 1)));
    return r.success ? r.data : null;
  } catch {
    return null;
  }
}

interface RunState {
  plan?: Plan;
  nextCall?: number;
  toolResults?: { tool: string; ok: boolean; result?: unknown; error?: string }[];
  knowledge?: { filename: string; content: string }[];
}

type Hook = (exec: any) => Promise<void>;
let finishedHook: Hook | null = null;
/** Lets the workflow engine resume a parent run when a child agent run finishes. */
export function onAgentFinished(h: Hook) {
  finishedHook = h;
}

export async function createAgentExecution(p: {
  orgId: string;
  agentId: string;
  input: string;
  userId: string | null;
  idempotencyKey?: string | null;
  parentExecutionId?: string | null;
}) {
  if (!p.input?.trim()) throw badRequest('Input is required');
  if (p.idempotencyKey) {
    const existing = await queryOne(`SELECT * FROM executions WHERE org_id=$1 AND idempotency_key=$2`, [p.orgId, p.idempotencyKey]);
    if (existing) return { exec: existing, reused: true };
  }
  const agent = await queryOne(`SELECT * FROM agents WHERE id=$1 AND org_id=$2`, [p.agentId, p.orgId]);
  if (!agent) throw notFound('Agent');
  if (!agent.is_active) throw badRequest('Agent is inactive. Activate it before running.');
  if (!p.parentExecutionId) await assertWithinQuota(p.orgId);

  const prompt = agent.active_prompt_version_id
    ? await queryOne(`SELECT id, version, system_prompt FROM prompt_versions WHERE id=$1 AND org_id=$2`, [agent.active_prompt_version_id, p.orgId])
    : null;
  if (!prompt) throw badRequest('Agent has no published prompt version');

  const snapshot = {
    agent: { id: agent.id, name: agent.name, provider: agent.provider, model: agent.model, temperature: Number(agent.temperature), max_steps: agent.max_steps, token_limit: agent.token_limit },
    prompt_version: prompt.version,
  };
  try {
    const exec = await queryOne(
      `INSERT INTO executions (org_id, kind, agent_id, parent_execution_id, prompt_version_id, status, input, config_snapshot, provider, model, idempotency_key, triggered_by)
       VALUES ($1,'agent',$2,$3,$4,'queued',$5,$6,$7,$8,$9,$10) RETURNING *`,
      [p.orgId, agent.id, p.parentExecutionId ?? null, prompt.id, p.input.slice(0, 10000), snapshot, agent.provider, agent.model, p.idempotencyKey ?? null, p.userId],
    );
    return { exec, reused: false };
  } catch (e: any) {
    // Concurrent duplicate request with same idempotency key
    if (e.code === '23505' && p.idempotencyKey) {
      const existing = await queryOne(`SELECT * FROM executions WHERE org_id=$1 AND idempotency_key=$2`, [p.orgId, p.idempotencyKey]);
      return { exec: existing, reused: true };
    }
    throw e;
  }
}

async function loadContext(execId: string, orgId: string) {
  const exec = await queryOne(`SELECT * FROM executions WHERE id=$1 AND org_id=$2`, [execId, orgId]);
  if (!exec) throw notFound('Execution');
  const agent = await queryOne(`SELECT * FROM agents WHERE id=$1 AND org_id=$2`, [exec.agent_id, orgId]);
  if (!agent) throw notFound('Agent');
  const prompt = await queryOne(`SELECT * FROM prompt_versions WHERE id=$1 AND org_id=$2`, [exec.prompt_version_id, orgId]);
  // Tool allowlist = tools assigned to this agent AND enabled at org level.
  const tools = await query<ToolRow & { description: string }>(
    `SELECT t.* FROM tools t JOIN agent_tools at ON at.tool_id=t.id AND at.org_id=t.org_id
      WHERE at.agent_id=$1 AND t.org_id=$2 AND t.enabled = true ORDER BY t.key`,
    [agent.id, orgId],
  );
  const docs = await query<{ document_id: string }>(`SELECT document_id FROM agent_knowledge WHERE agent_id=$1 AND org_id=$2`, [agent.id, orgId]);
  let apiKey: string | undefined;
  if (agent.provider !== 'demo') {
    const cred = await queryOne(`SELECT encrypted_key FROM provider_credentials WHERE org_id=$1 AND provider=$2`, [orgId, agent.provider]);
    if (cred) {
      try {
        apiKey = decryptSecret(cred.encrypted_key);
      } catch {
        apiKey = undefined;
      }
    }
  }
  return { exec, agent, prompt, tools, documentIds: docs.map((d) => d.document_id), apiKey };
}

type Ctx = Awaited<ReturnType<typeof loadContext>>;

class StopRun extends Error {
  constructor(public status: 'failed' | 'cancelled' | 'paused', message: string) {
    super(message);
  }
}

async function guardLimits(ctx: Ctx, started: number) {
  const e = await queryOne(`SELECT status, steps_used, total_tokens FROM executions WHERE id=$1`, [ctx.exec.id]);
  if (e.status === 'cancelled') throw new StopRun('cancelled', 'Cancelled by user');
  if (e.steps_used >= ctx.agent.max_steps) {
    await addFlags(ctx.exec.id, ['step_limit_reached']);
    throw new StopRun('failed', `Step limit reached (${ctx.agent.max_steps} steps). Execution stopped to prevent a runaway loop.`);
  }
  if (e.total_tokens >= ctx.agent.token_limit) {
    await addFlags(ctx.exec.id, ['token_limit_reached']);
    throw new StopRun('failed', `Token limit reached (${e.total_tokens}/${ctx.agent.token_limit}).`);
  }
  if (Date.now() - started > config.EXECUTION_TIMEOUT_MS) throw new StopRun('failed', 'Execution timed out');
}

async function llmStep(ctx: Ctx, mode: 'plan' | 'answer', state: RunState) {
  const req: GenerateRequest = {
    provider: ctx.agent.provider,
    model: ctx.agent.model,
    mode,
    system_prompt: ctx.prompt.system_prompt,
    user_input: ctx.exec.input,
    temperature: Number(ctx.agent.temperature),
    max_tokens: Math.min(2048, ctx.agent.token_limit),
    tools: ctx.tools.map((t: any) => ({ key: t.key, name: t.name, description: t.description })),
    knowledge: state.knowledge ?? [],
    tool_results: state.toolResults ?? [],
    api_key: ctx.apiKey,
  };
  const t0 = Date.now();
  const r = await generate(req);
  const tokens = r.prompt_tokens + r.completion_tokens;
  await query(
    `UPDATE executions SET steps_used=steps_used+1, prompt_tokens=prompt_tokens+$2, completion_tokens=completion_tokens+$3,
            total_tokens=total_tokens+$4, cost_usd=cost_usd+$5, provider=$6, model=$7 WHERE id=$1`,
    [ctx.exec.id, r.prompt_tokens, r.completion_tokens, tokens, r.cost_usd, r.provider, r.model],
  );
  await query(
    `INSERT INTO usage_records (org_id, execution_id, agent_id, provider, model, prompt_tokens, completion_tokens, total_tokens, cost_usd)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
    [ctx.exec.org_id, ctx.exec.id, ctx.agent.id, r.provider, r.model, r.prompt_tokens, r.completion_tokens, tokens, r.cost_usd],
  );
  if (r.fallback) await addFlags(ctx.exec.id, ['provider_fallback']);
  return { r, tokens, duration: Date.now() - t0 };
}

async function executeToolCall(ctx: Ctx, state: RunState, i: number): Promise<'continue' | 'paused'> {
  const call = state.plan!.tool_calls[i];
  const key = `${ctx.exec.id}:${i}`;
  const tool = ctx.tools.find((t) => t.key === call.tool);
  const existing = await queryOne(`SELECT * FROM tool_calls WHERE idempotency_key=$1`, [key]);
  state.toolResults = state.toolResults ?? [];

  if (!tool) {
    if (!existing) {
      await query(
        `INSERT INTO tool_calls (org_id, execution_id, tool_key, arguments, status, error, idempotency_key) VALUES ($1,$2,$3,$4,'blocked',$5,$6)`,
        [ctx.exec.org_id, ctx.exec.id, call.tool, call.arguments, 'Tool is not in this agent\'s allowlist', key],
      );
      await recordStep(ctx.exec.org_id, ctx.exec.id, { type: 'tool', name: call.tool, status: 'failed', input: call.arguments, error: 'Blocked: tool not permitted for this agent' });
      await addFlags(ctx.exec.id, ['unauthorized_tool_blocked']);
      await query(`UPDATE executions SET steps_used=steps_used+1 WHERE id=$1`, [ctx.exec.id]);
    }
    state.toolResults.push({ tool: call.tool, ok: false, error: 'tool not permitted' });
    return 'continue';
  }

  if (existing && ['succeeded', 'failed', 'blocked'].includes(existing.status)) {
    // idempotent replay: never run a completed tool call twice
    state.toolResults.push({ tool: tool.key, ok: existing.status === 'succeeded', result: existing.result, error: existing.error ?? undefined });
    return 'continue';
  }
  if (existing?.status === 'rejected') throw new StopRun('failed', `Action "${tool.name}" was rejected by an approver`);
  if (existing?.status === 'awaiting_approval') throw new StopRun('paused', 'Waiting for approval');

  let args: unknown;
  try {
    args = validateToolArgs(tool.key, call.arguments);
  } catch (e: any) {
    await query(
      `INSERT INTO tool_calls (org_id, execution_id, tool_key, arguments, status, error, idempotency_key) VALUES ($1,$2,$3,$4,'failed',$5,$6)
       ON CONFLICT (idempotency_key) DO NOTHING`,
      [ctx.exec.org_id, ctx.exec.id, tool.key, call.arguments, e.message, key],
    );
    await query(`UPDATE executions SET steps_used=steps_used+1 WHERE id=$1`, [ctx.exec.id]);
    await recordStep(ctx.exec.org_id, ctx.exec.id, { type: 'tool', name: tool.name, status: 'failed', input: call.arguments, error: e.message });
    state.toolResults.push({ tool: tool.key, ok: false, error: e.message });
    return 'continue';
  }

  if (tool.requires_approval && !existing) {
    await tx(async (c) => {
      const tc = await c.query(
        `INSERT INTO tool_calls (org_id, execution_id, tool_key, arguments, status, idempotency_key) VALUES ($1,$2,$3,$4,'awaiting_approval',$5) RETURNING id`,
        [ctx.exec.org_id, ctx.exec.id, tool.key, args, key],
      );
      await c.query(
        `INSERT INTO approvals (org_id, execution_id, tool_call_id, title, reason, payload) VALUES ($1,$2,$3,$4,$5,$6)`,
        [ctx.exec.org_id, ctx.exec.id, tc.rows[0].id, `${ctx.agent.name} wants to use ${tool.name}`, `${tool.name} is a ${tool.key === 'email_draft' ? 'sensitive outbound' : 'high-risk'} action and requires human approval.`, { tool: tool.key, arguments: args }],
      );
      await c.query(`UPDATE executions SET status='waiting_approval', state=$2 WHERE id=$1`, [ctx.exec.id, { ...state, nextCall: i }]);
    });
    await recordStep(ctx.exec.org_id, ctx.exec.id, { type: 'approval', name: `Approval required: ${tool.name}`, status: 'waiting_approval', input: args });
    throw new StopRun('paused', 'Waiting for approval');
  }

  // Claim the call atomically so concurrent resumes cannot double-execute it.
  let tcId: string;
  if (existing) {
    const claimed = await queryOne(`UPDATE tool_calls SET status='running' WHERE id=$1 AND status IN ('pending','approved') RETURNING id`, [existing.id]);
    if (!claimed) throw new StopRun('failed', 'Tool call is already being processed');
    tcId = claimed.id;
  } else {
    const ins = await queryOne(
      `INSERT INTO tool_calls (org_id, execution_id, tool_key, arguments, status, idempotency_key) VALUES ($1,$2,$3,$4,'running',$5)
       ON CONFLICT (idempotency_key) DO NOTHING RETURNING id`,
      [ctx.exec.org_id, ctx.exec.id, tool.key, args, key],
    );
    if (!ins) throw new StopRun('failed', 'Duplicate tool call detected');
    tcId = ins.id;
  }

  const t0 = Date.now();
  try {
    const result = await runToolWithTimeout(tool, args, { orgId: ctx.exec.org_id, documentIds: ctx.documentIds });
    const ms = Date.now() - t0;
    await query(`UPDATE tool_calls SET status='succeeded', result=$2, duration_ms=$3 WHERE id=$1`, [tcId, JSON.stringify(result), ms]);
    await query(`UPDATE executions SET steps_used=steps_used+1 WHERE id=$1`, [ctx.exec.id]);
    await recordStep(ctx.exec.org_id, ctx.exec.id, { type: 'tool', name: tool.name, status: 'completed', input: args, output: result, duration_ms: ms });
    state.toolResults.push({ tool: tool.key, ok: true, result });
    if (tool.key === 'knowledge_search') {
      const hits = ((result as any).results ?? []) as { filename: string; content: string }[];
      const flagged = hits.some((h) => detectInjection(h.content).length > 0);
      if (flagged) await addFlags(ctx.exec.id, ['injection_in_knowledge']);
      state.knowledge = hits.slice(0, 4).map((h) => ({ filename: h.filename, content: fenceUntrusted(h.filename, h.content) }));
    }
  } catch (e: any) {
    const ms = Date.now() - t0;
    await query(`UPDATE tool_calls SET status='failed', error=$2, duration_ms=$3 WHERE id=$1`, [tcId, e.message, ms]);
    await query(`UPDATE executions SET steps_used=steps_used+1 WHERE id=$1`, [ctx.exec.id]);
    await recordStep(ctx.exec.org_id, ctx.exec.id, { type: 'tool', name: tool.name, status: 'failed', input: args, error: e.message, duration_ms: ms });
    state.toolResults.push({ tool: tool.key, ok: false, error: e.message });
  }
  return 'continue';
}

/**
 * Bounded agent loop: plan (LLM) → tool calls (allowlisted, approval-gated, idempotent) → answer (LLM).
 * State is persisted after each phase so a paused run can resume after approval.
 */
export async function runAgentExecution(execId: string, orgId: string, opts: { resume?: boolean } = {}) {
  const claimed = await queryOne(
    `UPDATE executions SET status='running', started_at=COALESCE(started_at, now())
      WHERE id=$1 AND org_id=$2 AND status = ANY($3::text[]) RETURNING id`,
    [execId, orgId, opts.resume ? ['waiting_approval'] : ['queued']],
  );
  if (!claimed) return; // someone else is running it, or it is already finished
  const started = Date.now();
  let ctx: Ctx | null = null;
  try {
    ctx = await loadContext(execId, orgId);
    const state: RunState = ctx.exec.state ?? {};

    if (!state.plan) {
      const flags = detectInjection(ctx.exec.input);
      if (flags.length) await addFlags(execId, flags.map((f) => `input_${f}`));
      await recordStep(orgId, execId, {
        type: 'input', name: 'Receive input', status: 'completed',
        input: { text: ctx.exec.input },
        output: { prompt_version: ctx.prompt.version, tools: ctx.tools.map((t) => t.key), knowledge_scope: ctx.documentIds.length ? `${ctx.documentIds.length} linked documents` : 'all organization documents', injection_flags: flags },
      });
      await guardLimits(ctx, started);
      const { r, tokens, duration } = await llmStep(ctx, 'plan', state);
      const plan = parsePlan(r.text);
      if (!plan) {
        await addFlags(execId, ['malformed_model_output']);
        await recordStep(orgId, execId, { type: 'llm', name: 'Plan (model output rejected)', status: 'failed', output: { raw: sanitizeOutput(r.text, 500).text }, error: 'Model returned output that does not match the plan schema; continuing without tools.', tokens, duration_ms: duration });
        state.plan = { thought: '', tool_calls: [] };
      } else {
        state.plan = plan;
        await recordStep(orgId, execId, { type: 'llm', name: 'Plan', status: 'completed', output: { thought: plan.thought, tool_calls: plan.tool_calls, provider: r.provider, model: r.model, fallback: r.fallback }, tokens, duration_ms: duration });
      }
      state.nextCall = 0;
      await query(`UPDATE executions SET state=$2 WHERE id=$1`, [execId, state]);
    }

    for (let i = state.nextCall ?? 0; i < state.plan!.tool_calls.length; i++) {
      await guardLimits(ctx, started);
      await executeToolCall(ctx, state, i);
      state.nextCall = i + 1;
      await query(`UPDATE executions SET state=$2 WHERE id=$1`, [execId, state]);
    }

    await guardLimits(ctx, started);
    const { r, tokens, duration } = await llmStep(ctx, 'answer', state);
    const clean = sanitizeOutput(r.text);
    if (clean.redacted) await addFlags(execId, ['output_redacted']);
    await recordStep(orgId, execId, { type: 'llm', name: 'Final answer', status: 'completed', output: { text: clean.text, provider: r.provider, model: r.model, fallback: r.fallback, attempts: r.attempts }, tokens, duration_ms: duration });
    if (await isCancelled(execId)) throw new StopRun('cancelled', 'Cancelled by user');
    await finishExecution(execId, 'completed', { output: clean.text });
  } catch (e: any) {
    if (e instanceof StopRun) {
      if (e.status === 'paused') return; // status already set to waiting_approval
      if (e.status === 'cancelled') await finishExecution(execId, 'cancelled', { error: e.message });
      else {
        await recordStep(orgId, execId, { type: 'system', name: 'Execution stopped', status: 'failed', error: e.message });
        await finishExecution(execId, 'failed', { error: e.message });
      }
    } else {
      logger.error({ err: e, execId }, 'execution crashed');
      await recordStep(orgId, execId, { type: 'system', name: 'Unexpected error', status: 'failed', error: 'Internal error during execution' }).catch(() => undefined);
      await finishExecution(execId, 'failed', { error: 'Execution failed due to an internal error' });
    }
  }
  const final = await queryOne(`SELECT * FROM executions WHERE id=$1`, [execId]);
  if (final?.parent_execution_id && finishedHook && final.status !== 'waiting_approval') {
    await finishedHook(final).catch((err) => logger.error({ err }, 'parent resume failed'));
  }
}

export async function cancelExecution(execId: string, orgId: string) {
  const row = await queryOne(
    `UPDATE executions SET status='cancelled', error='Cancelled by user', finished_at=now()
      WHERE id=$1 AND org_id=$2 AND status IN ('queued','running','waiting_approval') RETURNING *`,
    [execId, orgId],
  );
  if (row) {
    await query(`UPDATE approvals SET status='rejected', decision_note='Execution cancelled', decided_at=now() WHERE execution_id=$1 AND status='pending'`, [execId]);
    await query(`UPDATE executions SET status='cancelled', error='Parent cancelled', finished_at=now() WHERE parent_execution_id=$1 AND status IN ('queued','running','waiting_approval')`, [execId]);
  }
  return row;
}
