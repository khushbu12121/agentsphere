import { describe, it, expect, beforeAll } from 'vitest';
import { api, setupWorld, auth } from './helpers';

let w: Awaited<ReturnType<typeof setupWorld>>;

describe('Usage, quotas & billing simulation', () => {
  beforeAll(async () => {
    w = await setupWorld();
  });

  it('reports plan, monthly usage and quota status', async () => {
    const r = await api().get('/api/v1/usage/summary').set(auth(w.tokens.owner));
    expect(r.status).toBe(200);
    expect(r.body.data.plan.key).toBe('pro');
    expect(r.body.data.quota.executions.limit).toBe(5000);
    expect(['ok', 'warning', 'exceeded']).toContain(r.body.data.limit_status);
    const ts = await api().get('/api/v1/usage/timeseries?days=7').set(auth(w.tokens.owner));
    expect(ts.body.data).toHaveLength(7);
    const byAgent = await api().get('/api/v1/usage/by-agent').set(auth(w.tokens.owner));
    expect(byAgent.body.data.length).toBeGreaterThan(0);
  });

  it('enforces the monthly execution quota on the backend', async () => {
    const summary = (await api().get('/api/v1/usage/summary').set(auth(w.tokens.owner))).body.data;
    const used = summary.month.executions;
    await api().patch('/api/v1/billing/limits').set(auth(w.tokens.owner)).send({ monthly_execution_quota: used + 1 });
    const a = await w.agent('Finance Analyst');
    const ok = await api().post('/api/v1/executions').set(auth(w.tokens.operator)).send({ agentId: a.id, input: '1+1', sync: true });
    expect(ok.status).toBe(201);
    const blocked = await api().post('/api/v1/executions').set(auth(w.tokens.operator)).send({ agentId: a.id, input: '1+1', sync: true });
    expect(blocked.status).toBe(429);
    expect(blocked.body.error.code).toBe('QUOTA_EXCEEDED');
    const wf = (await api().get('/api/v1/workflows').set(auth(w.tokens.operator))).body.data[0];
    expect((await api().post(`/api/v1/workflows/${wf.id}/run`).set(auth(w.tokens.operator)).send({ input: '1 2 3', sync: true })).status).toBe(429);
  });

  it('enforces the monthly spending limit', async () => {
    await api().patch('/api/v1/billing/limits').set(auth(w.tokens.owner)).send({ monthly_execution_quota: 100000, monthly_cost_limit_usd: 0 });
    const a = await w.agent('Finance Analyst');
    const r = await api().post('/api/v1/executions').set(auth(w.tokens.operator)).send({ agentId: a.id, input: '1+1', sync: true });
    expect(r.status).toBe(429);
    expect(r.body.error.message).toMatch(/spending limit/);
  });

  it('changes plan (simulated) and resets limits; lists plans and invoices', async () => {
    const r = await api().post('/api/v1/billing/plan').set(auth(w.tokens.owner)).send({ plan: 'enterprise' });
    expect(r.body.data.plan).toBe('enterprise');
    expect(Number(r.body.data.monthly_cost_limit_usd)).toBe(5000);
    expect((await api().get('/api/v1/billing/plans')).body.data).toHaveLength(3);
    const inv = await api().get('/api/v1/billing/invoices').set(auth(w.tokens.owner));
    expect(inv.body.data[0].plan).toBe('enterprise');
    expect((await api().post('/api/v1/billing/plan').set(auth(w.tokens.owner)).send({ plan: 'platinum' })).status).toBe(400);
  });

  it('dashboard summary aggregates tenant data', async () => {
    const r = await api().get('/api/v1/dashboard/summary').set(auth(w.tokens.owner));
    expect(r.body.data.stats.total_agents).toBe(4);
    expect(r.body.data.series).toHaveLength(14);
    expect(r.body.data.stats.success_rate).toBeGreaterThan(0);
  });
});
