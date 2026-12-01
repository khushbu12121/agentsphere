import { Router } from 'express';
import { z } from 'zod';
import { query, queryOne, tx } from '../../db/pool';
import { ah, ok, parse } from '../../lib/http';
import { badRequest, notFound } from '../../lib/errors';
import { requirePermission } from '../../middleware/auth';
import { audit } from '../../lib/audit';
import { createWorkflowExecution, runWorkflowExecution } from '../../engine/workflowRunner';
import { rateLimit } from '../../middleware/rateLimit';

export const workflowsRouter = Router();

const stepSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('start'), name: z.string().trim().min(1).max(80), config: z.object({}).passthrough().default({}) }),
  z.object({ type: z.literal('end'), name: z.string().trim().min(1).max(80), config: z.object({}).passthrough().default({}) }),
  z.object({ type: z.literal('agent'), name: z.string().trim().min(1).max(80), config: z.object({ agentId: z.string().uuid(), inputTemplate: z.string().max(4000).default('{{last}}') }) }),
  z.object({
    type: z.literal('tool'), name: z.string().trim().min(1).max(80),
    config: z.object({ toolKey: z.string().min(2).max(40), arguments: z.record(z.string(), z.any()).default({}), requireApproval: z.boolean().default(false) }),
  }),
  z.object({
    type: z.literal('condition'), name: z.string().trim().min(1).max(80),
    config: z.object({ operator: z.enum(['contains', 'not_contains', 'equals', 'greater_than', 'less_than', 'not_empty']), value: z.string().max(500).default(''), onFalse: z.enum(['end', 'skip_next']).default('end') }),
  }),
  z.object({
    type: z.literal('approval'), name: z.string().trim().min(1).max(80),
    config: z.object({ title: z.string().max(200).default(''), reason: z.string().max(500).default('') }),
  }),
]);

const workflowSchema = z.object({
  name: z.string().trim().min(2).max(80),
  description: z.string().trim().max(500).default(''),
  steps: z.array(stepSchema).min(2).max(20),
});

async function validateSteps(orgId: string, steps: z.infer<typeof stepSchema>[]) {
  if (steps[0].type !== 'start') throw badRequest('The first step must be a Start step');
  if (steps[steps.length - 1].type !== 'end') throw badRequest('The last step must be an End step');
  if (steps.filter((s) => s.type === 'start').length > 1 || steps.filter((s) => s.type === 'end').length > 1) {
    throw badRequest('A workflow can have only one Start and one End step');
  }
  for (const s of steps) {
    if (s.type === 'agent') {
      const a = await queryOne('SELECT id FROM agents WHERE id=$1 AND org_id=$2', [s.config.agentId, orgId]);
      if (!a) throw badRequest(`Step "${s.name}": agent not found in this organization`);
    }
    if (s.type === 'tool') {
      const t = await queryOne('SELECT id FROM tools WHERE key=$1 AND org_id=$2', [s.config.toolKey, orgId]);
      if (!t) throw badRequest(`Step "${s.name}": tool "${s.config.toolKey}" not found`);
    }
  }
}

async function loadWorkflow(orgId: string, id: string) {
  const wf = await queryOne('SELECT * FROM workflows WHERE id=$1 AND org_id=$2', [id, orgId]);
  if (!wf) throw notFound('Workflow');
  wf.steps = await query('SELECT id, position, type, name, config FROM workflow_steps WHERE workflow_id=$1 AND org_id=$2 ORDER BY position', [id, orgId]);
  wf.recent_runs = await query(
    `SELECT id, status, created_at, finished_at, total_tokens, cost_usd FROM executions WHERE workflow_id=$1 AND org_id=$2 ORDER BY created_at DESC LIMIT 10`,
    [id, orgId],
  );
  return wf;
}

workflowsRouter.get(
  '/',
  requirePermission('workflows:read'),
  ah(async (req, res) => {
    const rows = await query(
      `SELECT w.*, (SELECT count(*)::int FROM workflow_steps s WHERE s.workflow_id=w.id) AS step_count,
              (SELECT count(*)::int FROM executions e WHERE e.workflow_id=w.id) AS run_count,
              (SELECT status FROM executions e WHERE e.workflow_id=w.id ORDER BY created_at DESC LIMIT 1) AS last_status,
              (SELECT array_agg(type ORDER BY position) FROM workflow_steps s WHERE s.workflow_id=w.id) AS step_types
         FROM workflows w WHERE w.org_id=$1 ORDER BY w.updated_at DESC`,
      [req.auth!.orgId],
    );
    ok(res, rows);
  }),
);

workflowsRouter.get('/:id', requirePermission('workflows:read'), ah(async (req, res) => ok(res, await loadWorkflow(req.auth!.orgId, parse(z.string().uuid(), req.params.id)))));

async function saveSteps(c: any, orgId: string, wfId: string, steps: z.infer<typeof stepSchema>[]) {
  await c.query('DELETE FROM workflow_steps WHERE workflow_id=$1 AND org_id=$2', [wfId, orgId]);
  for (const [i, s] of steps.entries()) {
    await c.query('INSERT INTO workflow_steps (org_id, workflow_id, position, type, name, config) VALUES ($1,$2,$3,$4,$5,$6)', [orgId, wfId, i, s.type, s.name, s.config]);
  }
}

workflowsRouter.post(
  '/',
  requirePermission('workflows:write'),
  ah(async (req, res) => {
    const b = parse(workflowSchema, req.body);
    const orgId = req.auth!.orgId;
    await validateSteps(orgId, b.steps);
    const id = await tx(async (c) => {
      const wf = (await c.query('INSERT INTO workflows (org_id, name, description, created_by) VALUES ($1,$2,$3,$4) RETURNING id', [orgId, b.name, b.description, req.auth!.userId])).rows[0];
      await saveSteps(c, orgId, wf.id, b.steps);
      return wf.id;
    });
    await audit(req, orgId, 'workflow.created', 'workflow', id, { name: b.name, steps: b.steps.length });
    ok(res, await loadWorkflow(orgId, id), 201);
  }),
);

workflowsRouter.put(
  '/:id',
  requirePermission('workflows:write'),
  ah(async (req, res) => {
    const id = parse(z.string().uuid(), req.params.id);
    const b = parse(workflowSchema, req.body);
    const orgId = req.auth!.orgId;
    await validateSteps(orgId, b.steps);
    await tx(async (c) => {
      const r = await c.query('UPDATE workflows SET name=$3, description=$4, version=version+1, updated_at=now() WHERE id=$1 AND org_id=$2 RETURNING id', [id, orgId, b.name, b.description]);
      if (!r.rowCount) throw notFound('Workflow');
      await saveSteps(c, orgId, id, b.steps);
    });
    await audit(req, orgId, 'workflow.updated', 'workflow', id, { name: b.name, steps: b.steps.map((s) => s.type) });
    ok(res, await loadWorkflow(orgId, id));
  }),
);

workflowsRouter.delete(
  '/:id',
  requirePermission('workflows:write'),
  ah(async (req, res) => {
    const id = parse(z.string().uuid(), req.params.id);
    const row = await queryOne('DELETE FROM workflows WHERE id=$1 AND org_id=$2 RETURNING name', [id, req.auth!.orgId]);
    if (!row) throw notFound('Workflow');
    await audit(req, req.auth!.orgId, 'workflow.deleted', 'workflow', id, { name: row.name });
    ok(res, { deleted: true });
  }),
);

workflowsRouter.post(
  '/:id/run',
  requirePermission('executions:run'),
  rateLimit(30, 60),
  ah(async (req, res) => {
    const id = parse(z.string().uuid(), req.params.id);
    const b = parse(z.object({ input: z.string().trim().min(1).max(10000), sync: z.boolean().default(false) }), req.body);
    const orgId = req.auth!.orgId;
    const idem = (req.header('Idempotency-Key') ?? '').slice(0, 100) || null;
    const { exec, reused } = await createWorkflowExecution({ orgId, workflowId: id, input: b.input, userId: req.auth!.userId, idempotencyKey: idem });
    if (!reused) await audit(req, orgId, 'execution.started', 'execution', exec.id, { kind: 'workflow', workflow_id: id });
    if (!reused) {
      if (b.sync) await runWorkflowExecution(exec.id, orgId);
      else setImmediate(() => runWorkflowExecution(exec.id, orgId));
    }
    const fresh = await queryOne('SELECT * FROM executions WHERE id=$1', [exec.id]);
    ok(res, { ...fresh, reused }, reused ? 200 : 202);
  }),
);
