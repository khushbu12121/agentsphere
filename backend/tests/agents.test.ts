import { describe, it, expect, beforeAll } from 'vitest';
import { api, setupWorld, auth } from './helpers';
import { query } from '../src/db/pool';

let w: Awaited<ReturnType<typeof setupWorld>>;

describe('Agents & prompt versioning', () => {
  beforeAll(async () => {
    w = await setupWorld();
  });

  it('validates agent input', async () => {
    const t = auth(w.tokens.builder);
    expect((await api().post('/api/v1/agents').set(t).send({ name: 'x' })).status).toBe(400);
    expect((await api().post('/api/v1/agents').set(t).send({ name: 'Temp', system_prompt: 'Valid system prompt here', temperature: 9 })).status).toBe(400);
    const badModel = await api().post('/api/v1/agents').set(t).send({ name: 'Model', system_prompt: 'Valid system prompt here', provider: 'demo', model: 'gpt-99' });
    expect(badModel.status).toBe(400);
    expect(badModel.body.error.message).toMatch(/not available/);
    expect((await api().get('/api/v1/agents/not-a-uuid').set(t)).status).toBe(400);
  });

  it('creates, reads, updates, deactivates and deletes an agent with audit trail', async () => {
    const t = auth(w.tokens.builder);
    const tools = (await api().get('/api/v1/tools').set(t)).body.data;
    const calc = tools.find((x: any) => x.key === 'calculator');
    const c = await api().post('/api/v1/agents').set(t).send({ name: 'Math Bot', description: 'Does math', system_prompt: 'You are a precise math assistant.', tool_ids: [calc.id], max_steps: 4 });
    expect(c.status).toBe(201);
    expect(c.body.data.prompt_version).toBe(1);
    expect(c.body.data.tools.map((x: any) => x.key)).toEqual(['calculator']);
    const id = c.body.data.id;

    const dup = await api().post('/api/v1/agents').set(t).send({ name: 'Math Bot', system_prompt: 'Duplicate name prompt' });
    expect(dup.status).toBe(409);

    const u = await api().patch(`/api/v1/agents/${id}`).set(t).send({ description: 'Updated', temperature: 0.7 });
    expect(u.body.data.description).toBe('Updated');
    expect(u.body.data.tools.map((x: any) => x.key)).toEqual(['calculator']); // PATCH must not wipe links
    const off = await api().patch(`/api/v1/agents/${id}`).set(t).send({ is_active: false });
    expect(off.body.data.is_active).toBe(false);
    const run = await api().post('/api/v1/executions').set(t).send({ agentId: id, input: '2+2', sync: true });
    expect(run.status).toBe(400);
    expect(run.body.error.message).toMatch(/inactive/i);

    const list = await api().get('/api/v1/agents?search=Math&status=inactive').set(t);
    expect(list.body.data).toHaveLength(1);

    expect((await api().delete(`/api/v1/agents/${id}`).set(t)).status).toBe(200);
    expect((await api().get(`/api/v1/agents/${id}`).set(t)).status).toBe(404);
    const actions = (await query(`SELECT action FROM audit_logs WHERE entity_id=$1 ORDER BY created_at`, [id])).map((r) => r.action);
    expect(actions).toEqual(['agent.created', 'agent.updated', 'agent.deactivated', 'agent.deleted']);
  });

  it('versions, publishes and rolls back prompts; executions record the version used', async () => {
    const t = auth(w.tokens.builder);
    const agent = await w.agent('Finance Analyst');
    const v2 = await api().post(`/api/v1/agents/${agent.id}/prompts`).set(t).send({ system_prompt: 'You are finance analyst v2. Always show figures.', change_note: 'v2' });
    expect(v2.status).toBe(201);
    expect(v2.body.data.status).toBe('draft');
    const same = await api().post(`/api/v1/agents/${agent.id}/prompts`).set(t).send({ system_prompt: 'You are finance analyst v2. Always show figures.' });
    expect(same.status).toBe(400);

    const pub = await api().post(`/api/v1/agents/${agent.id}/prompts/${v2.body.data.id}/publish`).set(t);
    expect(pub.body.data).toEqual({ published: 2, rollback: false });
    const run = await api().post('/api/v1/executions').set(t).send({ agentId: agent.id, input: '10*10', sync: true });
    expect(run.body.data.prompt_version).toBe(2);

    const versions = (await api().get(`/api/v1/agents/${agent.id}/prompts`).set(t)).body.data;
    const v1 = versions.find((v: any) => v.version === 1);
    expect(v1.status).toBe('archived');
    const rb = await api().post(`/api/v1/agents/${agent.id}/prompts/${v1.id}/publish`).set(t);
    expect(rb.body.data.rollback).toBe(true);
    const after = (await api().get(`/api/v1/agents/${agent.id}`).set(t)).body.data;
    expect(after.prompt_version).toBe(1);
    const audit = await query(`SELECT action FROM audit_logs WHERE action='prompt.rolled_back'`);
    expect(audit.length).toBe(1);
  });

  it('operators cannot publish prompts', async () => {
    const agent = await w.agent('Finance Analyst');
    const r = await api().post(`/api/v1/agents/${agent.id}/prompts`).set(auth(w.tokens.operator)).send({ system_prompt: 'Operator tries to change the prompt.' });
    expect(r.status).toBe(403);
  });
});
