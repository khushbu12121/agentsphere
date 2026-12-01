import { describe, it, expect, beforeAll } from 'vitest';
import { api, setupWorld, auth } from './helpers';

let w: Awaited<ReturnType<typeof setupWorld>>;
const newAgent = { name: 'RBAC Agent', system_prompt: 'You are a test agent for RBAC checks.' };

describe('Role-based access control', () => {
  beforeAll(async () => {
    w = await setupWorld();
  });

  it('auditor and operator cannot create agents; builder can', async () => {
    expect((await api().post('/api/v1/agents').set(auth(w.tokens.auditor)).send(newAgent)).status).toBe(403);
    expect((await api().post('/api/v1/agents').set(auth(w.tokens.operator)).send(newAgent)).status).toBe(403);
    expect((await api().post('/api/v1/agents').set(auth(w.tokens.builder)).send(newAgent)).status).toBe(201);
  });

  it('auditor cannot run agents; operator can', async () => {
    const a = await w.agent('Finance Analyst');
    expect((await api().post('/api/v1/executions').set(auth(w.tokens.auditor)).send({ agentId: a.id, input: '2+2', sync: true })).status).toBe(403);
    expect((await api().post('/api/v1/executions').set(auth(w.tokens.operator)).send({ agentId: a.id, input: '2+2', sync: true })).status).toBe(201);
  });

  it('only owner/auditor can read audit logs', async () => {
    expect((await api().get('/api/v1/audit-logs').set(auth(w.tokens.auditor))).status).toBe(200);
    expect((await api().get('/api/v1/audit-logs').set(auth(w.tokens.owner))).status).toBe(200);
    expect((await api().get('/api/v1/audit-logs').set(auth(w.tokens.operator))).status).toBe(403);
  });

  it('only owner manages members, secrets and billing', async () => {
    const m = { email: 'new@acme.test', name: 'New Person', role: 'operator', password: 'Password123!' };
    expect((await api().post('/api/v1/org/members').set(auth(w.tokens.builder)).send(m)).status).toBe(403);
    expect((await api().post('/api/v1/org/members').set(auth(w.tokens.owner)).send(m)).status).toBe(201);
    expect((await api().put('/api/v1/org/providers/gemini').set(auth(w.tokens.builder)).send({ apiKey: 'AIzaFAKEKEY1234567890' })).status).toBe(403);
    expect((await api().post('/api/v1/billing/plan').set(auth(w.tokens.operator)).send({ plan: 'enterprise' })).status).toBe(403);
  });

  it('cannot demote the last owner', async () => {
    const members = (await api().get('/api/v1/org/members').set(auth(w.tokens.owner))).body.data;
    const owner = members.find((m: any) => m.role === 'owner');
    const r = await api().patch(`/api/v1/org/members/${owner.id}`).set(auth(w.tokens.owner)).send({ role: 'auditor' });
    expect(r.status).toBe(400);
  });

  it('role changes take effect immediately (checked server-side on each request)', async () => {
    const members = (await api().get('/api/v1/org/members').set(auth(w.tokens.owner))).body.data;
    const builder = members.find((m: any) => m.email === 'builder@acme.test');
    await api().patch(`/api/v1/org/members/${builder.id}`).set(auth(w.tokens.owner)).send({ role: 'auditor' });
    expect((await api().post('/api/v1/agents').set(auth(w.tokens.builder)).send({ ...newAgent, name: 'After demotion' })).status).toBe(403);
    await api().patch(`/api/v1/org/members/${builder.id}`).set(auth(w.tokens.owner)).send({ role: 'builder' });
  });

  it('scoped API keys are limited to their scopes and can be revoked', async () => {
    const k = await api().post('/api/v1/org/api-keys').set(auth(w.tokens.owner)).send({ name: 'CI runner', scopes: ['executions:run', 'agents:read'] });
    expect(k.status).toBe(201);
    const key = k.body.data.key as string;
    expect(key.startsWith('as_')).toBe(true);
    const a = await w.agent('Finance Analyst');
    expect((await api().post('/api/v1/executions').set(auth(key)).send({ agentId: a.id, input: '3*7', sync: true })).status).toBe(201);
    expect((await api().post('/api/v1/agents').set(auth(key)).send(newAgent)).status).toBe(403);
    expect((await api().get('/api/v1/knowledge/documents').set(auth(key))).status).toBe(403);
    // raw key is never listed
    const list = await api().get('/api/v1/org/api-keys').set(auth(w.tokens.owner));
    expect(JSON.stringify(list.body)).not.toContain(key);
    await api().delete(`/api/v1/org/api-keys/${k.body.data.id}`).set(auth(w.tokens.owner));
    expect((await api().get('/api/v1/agents').set(auth(key))).status).toBe(401);
  });

  it('rejects API key scopes outside the allowed set', async () => {
    const r = await api().post('/api/v1/org/api-keys').set(auth(w.tokens.owner)).send({ name: 'too much', scopes: ['members:manage'] });
    expect(r.status).toBe(400);
  });
});
