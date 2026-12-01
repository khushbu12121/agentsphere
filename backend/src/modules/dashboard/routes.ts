import { Router } from 'express';
import { query, queryOne } from '../../db/pool';
import { ah, ok } from '../../lib/http';
import { requirePermission } from '../../middleware/auth';

export const dashboardRouter = Router();

dashboardRouter.get(
  '/summary',
  requirePermission('executions:read'),
  ah(async (req, res) => {
    const orgId = req.auth!.orgId;
    const stats = await queryOne(
      `SELECT
         (SELECT count(*)::int FROM agents WHERE org_id=$1) AS total_agents,
         (SELECT count(*)::int FROM agents WHERE org_id=$1 AND is_active) AS active_agents,
         (SELECT count(*)::int FROM executions WHERE org_id=$1 AND parent_execution_id IS NULL) AS total_executions,
         (SELECT count(*)::int FROM executions WHERE org_id=$1 AND parent_execution_id IS NULL AND status='completed') AS completed,
         (SELECT count(*)::int FROM executions WHERE org_id=$1 AND parent_execution_id IS NULL AND status IN ('completed','failed','cancelled')) AS finished,
         (SELECT COALESCE(sum(total_tokens),0)::bigint FROM usage_records WHERE org_id=$1) AS total_tokens,
         (SELECT COALESCE(sum(cost_usd),0)::float FROM usage_records WHERE org_id=$1) AS total_cost,
         (SELECT count(*)::int FROM approvals WHERE org_id=$1 AND status='pending') AS pending_approvals,
         (SELECT count(*)::int FROM knowledge_documents WHERE org_id=$1) AS documents,
         (SELECT COALESCE(sum(chunk_count),0)::int FROM knowledge_documents WHERE org_id=$1) AS chunks,
         (SELECT count(*)::int FROM workflows WHERE org_id=$1) AS workflows`,
      [orgId],
    );
    const recent = await query(
      `SELECT e.id, e.kind, e.status, e.input, e.total_tokens, e.cost_usd::float, e.created_at, a.name AS agent_name, w.name AS workflow_name
         FROM executions e LEFT JOIN agents a ON a.id=e.agent_id LEFT JOIN workflows w ON w.id=e.workflow_id
        WHERE e.org_id=$1 AND e.parent_execution_id IS NULL ORDER BY e.created_at DESC LIMIT 8`,
      [orgId],
    );
    const activity = await query(`SELECT id, actor_label, action, entity_type, metadata, created_at FROM audit_logs WHERE org_id=$1 ORDER BY created_at DESC LIMIT 10`, [orgId]);
    const series = await query(
      `SELECT to_char(d, 'Mon DD') AS label,
              COALESCE((SELECT sum(total_tokens) FROM usage_records u WHERE u.org_id=$1 AND u.created_at::date = d), 0)::int AS tokens,
              COALESCE((SELECT sum(cost_usd) FROM usage_records u WHERE u.org_id=$1 AND u.created_at::date = d), 0)::float AS cost_usd,
              (SELECT count(*) FROM executions e WHERE e.org_id=$1 AND e.parent_execution_id IS NULL AND e.status='completed' AND e.created_at::date = d)::int AS completed,
              (SELECT count(*) FROM executions e WHERE e.org_id=$1 AND e.parent_execution_id IS NULL AND e.status='failed' AND e.created_at::date = d)::int AS failed,
              (SELECT count(*) FROM executions e WHERE e.org_id=$1 AND e.parent_execution_id IS NULL AND e.status NOT IN ('completed','failed') AND e.created_at::date = d)::int AS other
         FROM generate_series(current_date - 13, current_date, interval '1 day') d ORDER BY d`,
      [orgId],
    );
    const statusBreakdown = await query(
      `SELECT status, count(*)::int AS count FROM executions WHERE org_id=$1 AND parent_execution_id IS NULL GROUP BY status`,
      [orgId],
    );
    ok(res, {
      stats: {
        ...stats,
        total_tokens: Number(stats.total_tokens),
        success_rate: stats.finished ? Math.round((stats.completed / stats.finished) * 1000) / 10 : 0,
      },
      recent_executions: recent,
      activity,
      series,
      status_breakdown: statusBreakdown,
    });
  }),
);
