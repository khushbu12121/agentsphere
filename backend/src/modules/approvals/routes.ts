import { Router } from 'express';
import { z } from 'zod';
import { query, queryOne, tx } from '../../db/pool';
import { ah, ok, parse } from '../../lib/http';
import { conflict, notFound } from '../../lib/errors';
import { requirePermission } from '../../middleware/auth';
import { audit } from '../../lib/audit';
import { runAgentExecution } from '../../engine/agentRunner';
import { runWorkflowExecution } from '../../engine/workflowRunner';
import { finishExecution, recordStep } from '../../engine/common';

export const approvalsRouter = Router();

approvalsRouter.get(
  '/',
  requirePermission('executions:read'),
  ah(async (req, res) => {
    const status = typeof req.query.status === 'string' && req.query.status !== 'all' ? req.query.status : null;
    const rows = await query(
      `SELECT ap.*, e.kind, e.input AS execution_input, e.status AS execution_status, a.name AS agent_name, w.name AS workflow_name,
              u.name AS decided_by_name
         FROM approvals ap JOIN executions e ON e.id=ap.execution_id
         LEFT JOIN agents a ON a.id=e.agent_id LEFT JOIN workflows w ON w.id=e.workflow_id
         LEFT JOIN users u ON u.id=ap.decided_by
        WHERE ap.org_id=$1 AND ($2::text IS NULL OR ap.status=$2)
        ORDER BY (ap.status='pending') DESC, ap.created_at DESC LIMIT 100`,
      [req.auth!.orgId, status],
    );
    ok(res, rows);
  }),
);

/**
 * Approve or reject. The status transition is atomic (pending → decided),
 * so double-clicks or concurrent approvers cannot resume an execution twice.
 */
approvalsRouter.post(
  '/:id/decision',
  requirePermission('approvals:decide'),
  ah(async (req, res) => {
    const id = parse(z.string().uuid(), req.params.id);
    const b = parse(z.object({ decision: z.enum(['approve', 'reject']), note: z.string().trim().max(500).optional() }), req.body);
    const orgId = req.auth!.orgId;
    const approval = await tx(async (c) => {
      const r = await c.query(
        `UPDATE approvals SET status=$3, decided_by=$4, decision_note=$5, decided_at=now()
          WHERE id=$1 AND org_id=$2 AND status='pending' RETURNING *`,
        [id, orgId, b.decision === 'approve' ? 'approved' : 'rejected', req.auth!.userId, b.note ?? null],
      );
      if (!r.rowCount) {
        const ex = await c.query('SELECT status FROM approvals WHERE id=$1 AND org_id=$2', [id, orgId]);
        if (!ex.rowCount) throw notFound('Approval');
        throw conflict(`Approval was already ${ex.rows[0].status}`);
      }
      const ap = r.rows[0];
      if (ap.tool_call_id) {
        await c.query(`UPDATE tool_calls SET status=$2 WHERE id=$1 AND status='awaiting_approval'`, [ap.tool_call_id, b.decision === 'approve' ? 'approved' : 'rejected']);
      }
      return ap;
    });
    await audit(req, orgId, b.decision === 'approve' ? 'approval.approved' : 'approval.rejected', 'approval', id, { execution_id: approval.execution_id, note: b.note });

    const exec = await queryOne('SELECT id, kind, state, status FROM executions WHERE id=$1 AND org_id=$2', [approval.execution_id, orgId]);
    if (exec && exec.status === 'waiting_approval') {
      await query(`UPDATE execution_steps SET status=$2 WHERE execution_id=$1 AND status='waiting_approval'`, [exec.id, b.decision === 'approve' ? 'completed' : 'failed']);
      await recordStep(orgId, exec.id, {
        type: 'approval', name: `Approval ${b.decision === 'approve' ? 'granted' : 'rejected'}`, status: b.decision === 'approve' ? 'completed' : 'failed',
        output: { decided_by: req.auth!.email, note: b.note ?? null },
      });
      if (exec.kind === 'agent') {
        await runAgentExecution(exec.id, orgId, { resume: true });
      } else if (b.decision === 'approve') {
        await query(`UPDATE executions SET state = state || jsonb_build_object('approvedStep', (state->>'pointer')::int) WHERE id=$1`, [exec.id]);
        await runWorkflowExecution(exec.id, orgId, { resume: true });
      } else {
        await finishExecution(exec.id, 'failed', { error: `Rejected by ${req.auth!.email}${b.note ? `: ${b.note}` : ''}` });
      }
    }
    const after = await queryOne('SELECT status, output, error FROM executions WHERE id=$1', [approval.execution_id]);
    ok(res, { approval: { ...approval }, execution: { id: approval.execution_id, ...after } });
  }),
);
