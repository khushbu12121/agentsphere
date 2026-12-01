import { queryOne } from '../../db/pool';
import { quotaExceeded } from '../../lib/errors';

export const PLANS = {
  free: { label: 'Free', price_usd: 0, monthly_execution_quota: 100, monthly_token_quota: 200_000, monthly_cost_limit_usd: 5 },
  pro: { label: 'Pro', price_usd: 49, monthly_execution_quota: 5_000, monthly_token_quota: 5_000_000, monthly_cost_limit_usd: 200 },
  enterprise: { label: 'Enterprise', price_usd: 499, monthly_execution_quota: 100_000, monthly_token_quota: 100_000_000, monthly_cost_limit_usd: 5000 },
} as const;
export type Plan = keyof typeof PLANS;

export async function monthUsage(orgId: string) {
  const row = await queryOne(
    `SELECT
       (SELECT count(*)::int FROM executions WHERE org_id=$1 AND parent_execution_id IS NULL AND created_at >= date_trunc('month', now())) AS executions,
       COALESCE(sum(total_tokens),0)::int AS tokens,
       COALESCE(sum(cost_usd),0)::float AS cost_usd
     FROM usage_records WHERE org_id=$1 AND created_at >= date_trunc('month', now())`,
    [orgId],
  );
  return row as { executions: number; tokens: number; cost_usd: number };
}

export async function getSubscription(orgId: string) {
  return queryOne(`SELECT * FROM subscriptions WHERE org_id=$1`, [orgId]);
}

/** Backend-enforced quota gate. Called before any execution is created. */
export async function assertWithinQuota(orgId: string) {
  const sub = await getSubscription(orgId);
  if (!sub) throw quotaExceeded('No active subscription for this organization');
  const u = await monthUsage(orgId);
  if (u.executions >= sub.monthly_execution_quota) {
    throw quotaExceeded(`Monthly execution quota reached (${sub.monthly_execution_quota} on the ${sub.plan} plan)`, { usage: u });
  }
  if (u.tokens >= sub.monthly_token_quota) {
    throw quotaExceeded(`Monthly token quota reached (${sub.monthly_token_quota.toLocaleString()} tokens)`, { usage: u });
  }
  if (u.cost_usd >= Number(sub.monthly_cost_limit_usd)) {
    throw quotaExceeded(`Monthly spending limit reached ($${sub.monthly_cost_limit_usd})`, { usage: u });
  }
}
