import { PoolClient } from 'pg';
import { TOOL_CATALOG } from '../../tools/catalog';
import { PLANS, Plan } from '../usage/quota';

export function slugify(name: string) {
  return name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40) || 'org';
}

/** Create an organization with its subscription and default tool registry (inside a transaction). */
export async function provisionOrg(c: PoolClient, name: string, plan: Plan = 'free') {
  let slug = slugify(name);
  const taken = await c.query('SELECT 1 FROM organizations WHERE slug=$1', [slug]);
  if (taken.rowCount) slug = `${slug}-${Math.random().toString(36).slice(2, 7)}`;
  const org = (await c.query(`INSERT INTO organizations (name, slug) VALUES ($1,$2) RETURNING *`, [name, slug])).rows[0];
  const p = PLANS[plan];
  await c.query(
    `INSERT INTO subscriptions (org_id, plan, monthly_execution_quota, monthly_token_quota, monthly_cost_limit_usd) VALUES ($1,$2,$3,$4,$5)`,
    [org.id, plan, p.monthly_execution_quota, p.monthly_token_quota, p.monthly_cost_limit_usd],
  );
  for (const t of TOOL_CATALOG) {
    await c.query(
      `INSERT INTO tools (org_id, key, name, description, category, implementation, risk_level, requires_approval, config, input_schema)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,
      [org.id, t.key, t.name, t.description, t.category, t.implementation, t.risk_level, t.requires_approval, t.config, t.input_schema],
    );
  }
  return org;
}
