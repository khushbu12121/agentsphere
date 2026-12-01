import { Router } from 'express';
import { z } from 'zod';
import { query, queryOne } from '../../db/pool';
import { ah, ok, parse } from '../../lib/http';
import { requirePermission } from '../../middleware/auth';
import { audit } from '../../lib/audit';
import { PLANS, monthUsage, getSubscription } from './quota';

export const usageRouter = Router();
export const billingRouter = Router();

usageRouter.get(
  '/summary',
  requirePermission('usage:read'),
  ah(async (req, res) => {
    const orgId = req.auth!.orgId;
    const sub = await getSubscription(orgId);
    const month = await monthUsage(orgId);
    const all = await queryOne(
      `SELECT count(*)::int executions,
              count(*) FILTER (WHERE status='completed')::int completed,
              count(*) FILTER (WHERE status='failed')::int failed
         FROM executions WHERE org_id=$1 AND parent_execution_id IS NULL`,
      [orgId],
    );
    const pct = (a: number, b: number) => (b > 0 ? Math.min(100, Math.round((a / b) * 1000) / 10) : 0);
    const quota = {
      executions: { used: month.executions, limit: sub.monthly_execution_quota, pct: pct(month.executions, sub.monthly_execution_quota) },
      tokens: { used: month.tokens, limit: sub.monthly_token_quota, pct: pct(month.tokens, sub.monthly_token_quota) },
      cost: { used: Math.round(month.cost_usd * 10000) / 10000, limit: Number(sub.monthly_cost_limit_usd), pct: pct(month.cost_usd, Number(sub.monthly_cost_limit_usd)) },
    };
    const maxPct = Math.max(quota.executions.pct, quota.tokens.pct, quota.cost.pct);
    ok(res, {
      plan: { key: sub.plan, ...PLANS[sub.plan as keyof typeof PLANS], status: sub.status, period_start: sub.current_period_start },
      month,
      lifetime: all,
      quota,
      limit_status: maxPct >= 100 ? 'exceeded' : maxPct >= 80 ? 'warning' : 'ok',
    });
  }),
);

usageRouter.get(
  '/timeseries',
  requirePermission('usage:read'),
  ah(async (req, res) => {
    const days = parse(z.coerce.number().int().min(1).max(90).default(30), req.query.days);
    const rows = await query(
      `SELECT to_char(d, 'YYYY-MM-DD') AS date,
              COALESCE((SELECT sum(total_tokens) FROM usage_records u WHERE u.org_id=$1 AND u.created_at::date = d), 0)::int AS tokens,
              COALESCE((SELECT sum(cost_usd) FROM usage_records u WHERE u.org_id=$1 AND u.created_at::date = d), 0)::float AS cost_usd,
              (SELECT count(*) FROM executions e WHERE e.org_id=$1 AND e.parent_execution_id IS NULL AND e.created_at::date = d)::int AS executions,
              (SELECT count(*) FROM executions e WHERE e.org_id=$1 AND e.parent_execution_id IS NULL AND e.status='completed' AND e.created_at::date = d)::int AS completed,
              (SELECT count(*) FROM executions e WHERE e.org_id=$1 AND e.parent_execution_id IS NULL AND e.status='failed' AND e.created_at::date = d)::int AS failed
         FROM generate_series(current_date - ($2::int - 1), current_date, interval '1 day') d
        ORDER BY d`,
      [req.auth!.orgId, days],
    );
    ok(res, rows);
  }),
);

usageRouter.get(
  '/by-agent',
  requirePermission('usage:read'),
  ah(async (req, res) => {
    const rows = await query(
      `SELECT a.id, a.name, count(DISTINCT u.execution_id)::int AS executions, COALESCE(sum(u.total_tokens),0)::int AS tokens,
              COALESCE(sum(u.cost_usd),0)::float AS cost_usd
         FROM agents a LEFT JOIN usage_records u ON u.agent_id=a.id AND u.created_at >= date_trunc('month', now())
        WHERE a.org_id=$1 GROUP BY a.id ORDER BY tokens DESC`,
      [req.auth!.orgId],
    );
    ok(res, rows);
  }),
);

billingRouter.get('/plans', ah(async (_req, res) => ok(res, Object.entries(PLANS).map(([key, p]) => ({ key, ...p })))));

/** Simulated plan change — no payment provider is involved. */
billingRouter.post(
  '/plan',
  requirePermission('billing:write'),
  ah(async (req, res) => {
    const { plan } = parse(z.object({ plan: z.enum(['free', 'pro', 'enterprise']) }), req.body);
    const p = PLANS[plan];
    const before = await getSubscription(req.auth!.orgId);
    await query(
      `UPDATE subscriptions SET plan=$2, monthly_execution_quota=$3, monthly_token_quota=$4, monthly_cost_limit_usd=$5, updated_at=now() WHERE org_id=$1`,
      [req.auth!.orgId, plan, p.monthly_execution_quota, p.monthly_token_quota, p.monthly_cost_limit_usd],
    );
    await audit(req, req.auth!.orgId, 'billing.plan_changed', 'subscription', req.auth!.orgId, { from: before.plan, to: plan, simulated: true });
    ok(res, await getSubscription(req.auth!.orgId));
  }),
);

/** Custom limits (owner) — lets demos lower quotas to show enforcement. */
billingRouter.patch(
  '/limits',
  requirePermission('billing:write'),
  ah(async (req, res) => {
    const b = parse(
      z.object({
        monthly_execution_quota: z.number().int().min(1).max(10_000_000).optional(),
        monthly_token_quota: z.number().int().min(1000).max(1_000_000_000).optional(),
        monthly_cost_limit_usd: z.number().min(0).max(100000).optional(),
      }),
      req.body,
    );
    const s = await getSubscription(req.auth!.orgId);
    await query(
      `UPDATE subscriptions SET monthly_execution_quota=$2, monthly_token_quota=$3, monthly_cost_limit_usd=$4, updated_at=now() WHERE org_id=$1`,
      [req.auth!.orgId, b.monthly_execution_quota ?? s.monthly_execution_quota, b.monthly_token_quota ?? s.monthly_token_quota, b.monthly_cost_limit_usd ?? s.monthly_cost_limit_usd],
    );
    await audit(req, req.auth!.orgId, 'billing.limits_updated', 'subscription', req.auth!.orgId, b);
    ok(res, await getSubscription(req.auth!.orgId));
  }),
);

billingRouter.get(
  '/invoices',
  requirePermission('usage:read'),
  ah(async (req, res) => {
    const sub = await getSubscription(req.auth!.orgId);
    const rows = await query(
      `SELECT to_char(date_trunc('month', created_at), 'YYYY-MM') AS period, sum(total_tokens)::int AS tokens, sum(cost_usd)::float AS usage_cost
         FROM usage_records WHERE org_id=$1 GROUP BY 1 ORDER BY 1 DESC LIMIT 12`,
      [req.auth!.orgId],
    );
    const base = PLANS[sub.plan as keyof typeof PLANS].price_usd;
    ok(res, rows.map((r) => ({ ...r, plan: sub.plan, base_fee: base, total: Math.round((base + r.usage_cost) * 100) / 100, status: r.period === new Date().toISOString().slice(0, 7) ? 'open' : 'paid (simulated)' })));
  }),
);
