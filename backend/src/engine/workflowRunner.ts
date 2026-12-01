import { query, queryOne, tx } from '../db/pool';
import { badRequest, notFound } from '../lib/errors';
import { sanitizeOutput } from '../lib/security';
import { runToolWithTimeout, validateToolArgs } from '../tools/executor';
import { createAgentExecution, onAgentFinished, runAgentExecution } from './agentRunner';
import { finishExecution, recordStep, renderTemplate } from './common';
import { assertWithinQuota } from '../modules/usage/quota';
import { logger } from '../lib/logger';

const MAX_WORKFLOW_STEPS = 30;

interface WfState {
  pointer: number;
  last: string;
  outputs: Record<string, string>;
  approvedStep?: number | null;
  waitingChild?: string | null;
  executed: number;
}

export async function createWorkflowExecution(p: { orgId: string; workflowId: string; input: string; userId: string | null; idempotencyKey?: string | null }) {
  if (!p.input?.trim()) throw badRequest('Input is required');
  if (p.idempotencyKey) {
    const ex = await queryOne(`SELECT * FROM executions WHERE org_id=$1 AND idempotency_key=$2`, [p.orgId, p.idempotencyKey]);
    if (ex) return { exec: ex, reused: true };
  }
  const wf = await queryOne(`SELECT * FROM workflows WHERE id=$1 AND org_id=$2`, [p.workflowId, p.orgId]);
  if (!wf) throw notFound('Workflow');
  const steps = await query(`SELECT position, type, name, config FROM workflow_steps WHERE workflow_id=$1 AND org_id=$2 ORDER BY position`, [wf.id, p.orgId]);
  if (!steps.length) throw badRequest('Workflow has no steps');
  await assertWithinQuota(p.orgId);
  const exec = await queryOne(
    `INSERT INTO executions (org_id, kind, workflow_id, status, input, config_snapshot, state, idempotency_key, triggered_by, provider, model)
     VALUES ($1,'workflow',$2,'queued',$3,$4,$5,$6,$7,'n/a','workflow') RETURNING *`,
    [p.orgId, wf.id, p.input.slice(0, 10000), { workflow: { id: wf.id, name: wf.name, version: wf.version }, steps }, { pointer: 0, last: p.input, outputs: {}, executed: 0 }, p.idempotencyKey ?? null, p.userId],
  );
  return { exec, reused: false };
}

function evalCondition(cfg: any, value: string): boolean {
  const target = String(cfg.value ?? '');
  switch (cfg.operator) {
    case 'contains': return value.toLowerCase().includes(target.toLowerCase());
    case 'not_contains': return !value.toLowerCase().includes(target.toLowerCase());
    case 'equals': return value.trim().toLowerCase() === target.trim().toLowerCase();
    case 'greater_than':
    case 'less_than': {
      const n = parseFloat((value.match(/-?\d+(?:\.\d+)?/) ?? [''])[0]);
      const t = parseFloat(target);
      if (Number.isNaN(n) || Number.isNaN(t)) return false;
      return cfg.operator === 'greater_than' ? n > t : n < t;
    }
    case 'not_empty': return value.trim().length > 0;
    default: return false;
  }
}

async function pause(exec: any, state: WfState, title: string, reason: string, payload: unknown) {
  await tx(async (c) => {
    await c.query(`INSERT INTO approvals (org_id, execution_id, title, reason, payload) VALUES ($1,$2,$3,$4,$5)`, [exec.org_id, exec.id, title, reason, payload]);
    await c.query(`UPDATE executions SET status='waiting_approval', state=$2 WHERE id=$1`, [exec.id, state]);
  });
}

/** Step-by-step interpreter over the workflow's saved steps. */
export async function runWorkflowExecution(execId: string, orgId: string, opts: { resume?: boolean } = {}) {
  const claimed = await queryOne(
    `UPDATE executions SET status='running', started_at=COALESCE(started_at, now())
      WHERE id=$1 AND org_id=$2 AND status = ANY($3::text[]) RETURNING *`,
    [execId, orgId, opts.resume ? ['waiting_approval'] : ['queued']],
  );
  if (!claimed) return;
  const exec = claimed;
  const steps: any[] = exec.config_snapshot.steps;
  const state: WfState = { pointer: 0, last: exec.input, outputs: {}, executed: 0, ...exec.state };
  const vars = () => ({ input: exec.input, last: state.last, steps: state.outputs });

  try {
    while (state.pointer < steps.length) {
      const cur = await queryOne(`SELECT status FROM executions WHERE id=$1`, [execId]);
      if (cur.status === 'cancelled') return;
      if (++state.executed > MAX_WORKFLOW_STEPS) throw new Error(`Workflow exceeded ${MAX_WORKFLOW_STEPS} steps`);
      const step = steps[state.pointer];
      const cfg = step.config ?? {};
      const t0 = Date.now();

      switch (step.type) {
        case 'start':
          await recordStep(orgId, execId, { type: 'start', name: step.name, status: 'completed', output: { input: exec.input } });
          break;

        case 'agent': {
          if (state.waitingChild) {
            const child = await queryOne(`SELECT * FROM executions WHERE id=$1`, [state.waitingChild]);
            state.waitingChild = null;
            if (child.status !== 'completed') throw new Error(`Agent step "${step.name}" ${child.status}: ${child.error ?? ''}`);
            state.last = child.output ?? '';
            await recordStep(orgId, execId, { type: 'agent', name: step.name, status: 'completed', output: { execution_id: child.id, text: state.last }, tokens: child.total_tokens });
            break;
          }
          const input = renderTemplate(cfg.inputTemplate || '{{last}}', vars());
          const { exec: child } = await createAgentExecution({ orgId, agentId: cfg.agentId, input, userId: exec.triggered_by, parentExecutionId: execId });
          await runAgentExecution(child.id, orgId);
          const done = await queryOne(`SELECT * FROM executions WHERE id=$1`, [child.id]);
          if (done.status === 'waiting_approval') {
            state.waitingChild = done.id;
            await query(`UPDATE executions SET status='waiting_approval', state=$2 WHERE id=$1`, [execId, state]);
            await recordStep(orgId, execId, { type: 'agent', name: step.name, status: 'waiting_approval', output: { execution_id: done.id, note: 'Child agent run is waiting for approval' } });
            return;
          }
          if (done.status !== 'completed') throw new Error(`Agent step "${step.name}" failed: ${done.error ?? done.status}`);
          state.last = done.output ?? '';
          await recordStep(orgId, execId, { type: 'agent', name: step.name, status: 'completed', input: { text: input }, output: { execution_id: done.id, text: state.last }, tokens: done.total_tokens, duration_ms: Date.now() - t0 });
          break;
        }

        case 'tool': {
          const tool = await queryOne(`SELECT * FROM tools WHERE org_id=$1 AND key=$2`, [orgId, cfg.toolKey]);
          if (!tool) throw new Error(`Tool "${cfg.toolKey}" not found`);
          if (!tool.enabled) throw new Error(`Tool "${tool.name}" is disabled`);
          const rawArgs: Record<string, unknown> = {};
          for (const [k, v] of Object.entries(cfg.arguments ?? {})) {
            rawArgs[k] = typeof v === 'string' ? renderTemplate(v, vars()) : v;
          }
          if (tool.key === 'data_analyzer' && typeof rawArgs.values === 'string') {
            rawArgs.values = ((rawArgs.values as string).match(/-?\d+(?:\.\d+)?/g) ?? []).map(Number);
          }
          const args = validateToolArgs(tool.key, rawArgs);
          if ((tool.requires_approval || cfg.requireApproval) && state.approvedStep !== state.pointer) {
            await pause(exec, state, `Workflow step "${step.name}" wants to use ${tool.name}`, `${tool.name} requires human approval before it runs.`, { step: step.name, tool: tool.key, arguments: args });
            await recordStep(orgId, execId, { type: 'approval', name: `Approval required: ${step.name}`, status: 'waiting_approval', input: args });
            return;
          }
          const key = `${execId}:wf:${state.pointer}`;
          const ins = await queryOne(
            `INSERT INTO tool_calls (org_id, execution_id, tool_key, arguments, status, idempotency_key) VALUES ($1,$2,$3,$4,'running',$5)
             ON CONFLICT (idempotency_key) DO NOTHING RETURNING id`,
            [orgId, execId, tool.key, args, key],
          );
          if (!ins) throw new Error('Duplicate tool execution prevented');
          try {
            const result = await runToolWithTimeout(tool, args, { orgId });
            await query(`UPDATE tool_calls SET status='succeeded', result=$2, duration_ms=$3 WHERE id=$1`, [ins.id, JSON.stringify(result), Date.now() - t0]);
            state.last = typeof result === 'object' ? JSON.stringify(result) : String(result);
            await recordStep(orgId, execId, { type: 'tool', name: step.name, status: 'completed', input: args, output: result, duration_ms: Date.now() - t0 });
          } catch (e: any) {
            await query(`UPDATE tool_calls SET status='failed', error=$2 WHERE id=$1`, [ins.id, e.message]);
            throw new Error(`Tool step "${step.name}" failed: ${e.message}`);
          }
          state.approvedStep = null;
          break;
        }

        case 'condition': {
          const passed = evalCondition(cfg, state.last);
          await recordStep(orgId, execId, { type: 'condition', name: step.name, status: 'completed', input: { operator: cfg.operator, value: cfg.value }, output: { passed, onFalse: cfg.onFalse ?? 'end' } });
          if (!passed) {
            if ((cfg.onFalse ?? 'end') === 'skip_next') {
              const skipped = steps[state.pointer + 1];
              if (skipped) await recordStep(orgId, execId, { type: skipped.type, name: skipped.name, status: 'skipped', output: { reason: 'Condition was false' } });
              state.pointer += 2;
              await query(`UPDATE executions SET state=$2 WHERE id=$1`, [execId, state]);
              continue;
            }
            state.pointer = steps.length;
            continue;
          }
          break;
        }

        case 'approval': {
          if (state.approvedStep !== state.pointer) {
            await pause(exec, state, cfg.title || `Approve workflow step "${step.name}"`, cfg.reason || 'This workflow step requires a human decision.', { step: step.name, preview: state.last.slice(0, 1000) });
            await recordStep(orgId, execId, { type: 'approval', name: step.name, status: 'waiting_approval', output: { preview: state.last.slice(0, 500) } });
            return;
          }
          state.approvedStep = null;
          await recordStep(orgId, execId, { type: 'approval', name: step.name, status: 'completed', output: { decision: 'approved' } });
          break;
        }

        case 'end':
          await recordStep(orgId, execId, { type: 'end', name: step.name, status: 'completed', output: { text: state.last.slice(0, 2000) } });
          state.pointer = steps.length;
          continue;

        default:
          throw new Error(`Unsupported step type "${step.type}"`);
      }
      state.outputs[String(state.pointer)] = state.last;
      state.pointer++;
      await query(`UPDATE executions SET state=$2 WHERE id=$1`, [execId, state]);
    }
    // Roll child usage up into the workflow run for reporting.
    await query(
      `UPDATE executions w SET total_tokens = s.t, prompt_tokens = s.p, completion_tokens = s.c, cost_usd = s.cost, steps_used = $2
         FROM (SELECT COALESCE(sum(total_tokens),0) t, COALESCE(sum(prompt_tokens),0) p, COALESCE(sum(completion_tokens),0) c, COALESCE(sum(cost_usd),0) cost
                 FROM executions WHERE parent_execution_id=$1) s
        WHERE w.id=$1`,
      [execId, state.executed],
    );
    await query(`UPDATE executions SET state=$2 WHERE id=$1`, [execId, state]);
    await finishExecution(execId, 'completed', { output: sanitizeOutput(state.last).text });
  } catch (e: any) {
    logger.warn({ execId, err: e.message }, 'workflow failed');
    await recordStep(orgId, execId, { type: 'system', name: 'Workflow stopped', status: 'failed', error: e.message }).catch(() => undefined);
    await query(`UPDATE executions SET state=$2 WHERE id=$1`, [execId, state]).catch(() => undefined);
    await finishExecution(execId, 'failed', { error: e.message });
  }
}

/** When a child agent run finishes after an approval, continue the parent workflow. */
onAgentFinished(async (child) => {
  const parent = await queryOne(`SELECT * FROM executions WHERE id=$1 AND kind='workflow'`, [child.parent_execution_id]);
  if (parent && parent.status === 'waiting_approval' && parent.state?.waitingChild === child.id) {
    await runWorkflowExecution(parent.id, parent.org_id, { resume: true });
  }
});
