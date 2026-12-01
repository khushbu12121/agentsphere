import { Router } from 'express';
import { z } from 'zod';
import { query, queryOne } from '../../db/pool';
import { ah, ok, parse, pageParams } from '../../lib/http';
import { notFound, conflict } from '../../lib/errors';
import { requirePermission } from '../../middleware/auth';
import { audit } from '../../lib/audit';
import { cancelExecution, createAgentExecution, runAgentExecution } from '../../engine/agentRunner';
import { rateLimit } from '../../middleware/rateLimit';

export const executionsRouter = Router();

const TERMINAL = ['completed', 'failed', 'cancelled'];

executionsRouter.get(
  '/',
  requirePermission('executions:read'),
  ah(async (req, res) => {
    const { page, pageSize, offset } = pageParams(req.query);
    const s = (v: unknown) => (typeof v === 'string' && v ? v : null);
    const p = [req.auth!.orgId, s(req.query.status), s(req.query.kind), s(req.query.agentId), s(req.query.search) ? `%${req.query.search}%` : null];
    const where = `e.org_id=$1 AND e.parent_execution_id IS NULL AND ($2::text IS NULL OR e.status=$2) AND ($3::text IS NULL OR e.kind=$3)
                   AND ($4::uuid IS NULL OR e.agent_id=$4) AND ($5::text IS NULL OR e.input ILIKE $5)`;
    const rows = await query(
      `SELECT e.id, e.kind, e.status, e.input, e.output, e.error, e.total_tokens, e.cost_usd, e.steps_used, e.provider, e.model,
              e.security_flags, e.created_at, e.started_at, e.finished_at, e.agent_id, e.workflow_id,
              a.name AS agent_name, w.name AS workflow_name,
              EXTRACT(EPOCH FROM (COALESCE(e.finished_at, now()) - COALESCE(e.started_at, e.created_at)))*1000 AS duration_ms
         FROM executions e LEFT JOIN agents a ON a.id=e.agent_id LEFT JOIN workflows w ON w.id=e.workflow_id
        WHERE ${where} ORDER BY e.created_at DESC LIMIT ${pageSize} OFFSET ${offset}`,
      p,
    );
    const total = await queryOne(`SELECT count(*)::int n FROM executions e WHERE ${where}`, p);
    ok(res, rows.map((r) => ({ ...r, duration_ms: Math.round(Number(r.duration_ms)), cost_usd: Number(r.cost_usd) })), 200, { page, pageSize, total: total.n });
  }),
);

async function loadDetail(orgId: string, id: string) {
  const e = await queryOne(
    `SELECT e.*, a.name AS agent_name, w.name AS workflow_name, pv.version AS prompt_version, pv.system_prompt, u.name AS triggered_by_name,
            EXTRACT(EPOCH FROM (COALESCE(e.finished_at, now()) - COALESCE(e.started_at, e.created_at)))*1000 AS duration_ms
       FROM executions e LEFT JOIN agents a ON a.id=e.agent_id LEFT JOIN workflows w ON w.id=e.workflow_id
       LEFT JOIN prompt_versions pv ON pv.id=e.prompt_version_id LEFT JOIN users u ON u.id=e.triggered_by
      WHERE e.id=$1 AND e.org_id=$2`,
    [id, orgId],
  );
  if (!e) throw notFound('Execution');
  e.duration_ms = Math.round(Number(e.duration_ms));
  e.cost_usd = Number(e.cost_usd);
  delete e.state;
  e.steps = await query(`SELECT * FROM execution_steps WHERE execution_id=$1 AND org_id=$2 ORDER BY step_index`, [id, orgId]);
  e.tool_calls = await query(`SELECT * FROM tool_calls WHERE execution_id=$1 AND org_id=$2 ORDER BY created_at`, [id, orgId]);
  e.approvals = await query(
    `SELECT ap.*, u.name AS decided_by_name FROM approvals ap LEFT JOIN users u ON u.id=ap.decided_by WHERE ap.execution_id=$1 AND ap.org_id=$2 ORDER BY ap.created_at`,
    [id, orgId],
  );
  e.children = await query(`SELECT id, status, agent_id, total_tokens, cost_usd, created_at FROM executions WHERE parent_execution_id=$1 AND org_id=$2 ORDER BY created_at`, [id, orgId]);
  return e;
}

executionsRouter.get('/:id', requirePermission('executions:read'), ah(async (req, res) => ok(res, await loadDetail(req.auth!.orgId, parse(z.string().uuid(), req.params.id)))));

/**
 * Start an agent execution. Supports an Idempotency-Key header: retries with
 * the same key return the original execution instead of running again.
 */
executionsRouter.post(
  '/',
  requirePermission('executions:run'),
  rateLimit(60, 60),
  ah(async (req, res) => {
    const b = parse(z.object({ agentId: z.string().uuid(), input: z.string().trim().min(1, 'Input is required').max(10000), sync: z.boolean().default(false) }), req.body);
    const orgId = req.auth!.orgId;
    const idem = (req.header('Idempotency-Key') ?? '').slice(0, 100) || null;
    const { exec, reused } = await createAgentExecution({ orgId, agentId: b.agentId, input: b.input, userId: req.auth!.userId, idempotencyKey: idem });
    if (!reused) {
      await audit(req, orgId, 'execution.started', 'execution', exec.id, { kind: 'agent', agent_id: b.agentId });
      if (b.sync) await runAgentExecution(exec.id, orgId);
      else setImmediate(() => runAgentExecution(exec.id, orgId));
    }
    const detail = await loadDetail(orgId, exec.id);
    ok(res, { ...detail, reused }, reused ? 200 : b.sync ? 201 : 202);
  }),
);

executionsRouter.post(
  '/:id/cancel',
  requirePermission('executions:run'),
  ah(async (req, res) => {
    const id = parse(z.string().uuid(), req.params.id);
    const row = await cancelExecution(id, req.auth!.orgId);
    if (!row) {
      const exists = await queryOne('SELECT status FROM executions WHERE id=$1 AND org_id=$2', [id, req.auth!.orgId]);
      if (!exists) throw notFound('Execution');
      throw conflict(`Execution is already ${exists.status}`);
    }
    await audit(req, req.auth!.orgId, 'execution.cancelled', 'execution', id);
    ok(res, await loadDetail(req.auth!.orgId, id));
  }),
);

/** Server-Sent Events stream of status + step updates until the execution is terminal. */
executionsRouter.get(
  '/:id/stream',
  requirePermission('executions:read'),
  ah(async (req, res) => {
    const id = parse(z.string().uuid(), req.params.id);
    const orgId = req.auth!.orgId;
    const first = await queryOne('SELECT id FROM executions WHERE id=$1 AND org_id=$2', [id, orgId]);
    if (!first) throw notFound('Execution');
    res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache', Connection: 'keep-alive' });
    let sent = -1;
    let closed = false;
    req.on('close', () => (closed = true));
    const started = Date.now();
    while (!closed && Date.now() - started < 120000) {
      const steps = await query('SELECT step_index, type, name, status, tokens, duration_ms, error FROM execution_steps WHERE execution_id=$1 AND step_index > $2 ORDER BY step_index', [id, sent]);
      for (const s of steps) {
        res.write(`event: step\ndata: ${JSON.stringify(s)}\n\n`);
        sent = s.step_index;
      }
      const e = await queryOne('SELECT status, output, error, total_tokens, cost_usd FROM executions WHERE id=$1', [id]);
      res.write(`event: status\ndata: ${JSON.stringify(e)}\n\n`);
      if (TERMINAL.includes(e.status) || e.status === 'waiting_approval') break;
      await new Promise((r) => setTimeout(r, 500));
    }
    res.write('event: end\ndata: {}\n\n');
    res.end();
  }),
);
