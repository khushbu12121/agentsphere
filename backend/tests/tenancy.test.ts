import { describe, it, expect, beforeAll } from 'vitest';
import { api, setupWorld, auth } from './helpers';
import { queryOne } from '../src/db/pool';
import { searchKnowledge } from '../src/modules/knowledge/search';

let w: Awaited<ReturnType<typeof setupWorld>>;

describe('Tenant isolation', () => {
  beforeAll(async () => {
    w = await setupWorld();
  });

  it('lists only the caller organization agents', async () => {
    const acme = await api().get('/api/v1/agents').set(auth(w.tokens.owner));
    const globex = await api().get('/api/v1/agents').set(auth(w.tokens.globex));
    expect(acme.body.data.map((a: any) => a.name)).not.toContain('Globex Helper');
    expect(globex.body.data.map((a: any) => a.name)).toEqual(['Globex Helper']);
  });

  it('cannot read, update, delete or run another tenant agent (404, not 403, to avoid leaking existence)', async () => {
    const a = await w.agent('Customer Support Assistant');
    const t = auth(w.tokens.globex);
    expect((await api().get(`/api/v1/agents/${a.id}`).set(t)).status).toBe(404);
    expect((await api().patch(`/api/v1/agents/${a.id}`).set(t).send({ name: 'pwned' })).status).toBe(404);
    expect((await api().delete(`/api/v1/agents/${a.id}`).set(t)).status).toBe(404);
    expect((await api().post('/api/v1/executions').set(t).send({ agentId: a.id, input: 'hi', sync: true })).status).toBe(404);
    expect((await queryOne('SELECT name FROM agents WHERE id=$1', [a.id])).name).toBe('Customer Support Assistant');
  });

  it('knowledge search never returns another tenant chunks', async () => {
    const leak = await api().get('/api/v1/knowledge/search?q=BLUE-FALCON Hydra budget').set(auth(w.tokens.owner));
    expect(leak.status).toBe(200);
    expect(leak.body.data.every((h: any) => h.filename !== 'globex-confidential.txt' && !h.content.includes('BLUE-FALCON'))).toBe(true);
    const other = await api().get('/api/v1/knowledge/search?q=refund annual plans').set(auth(w.tokens.globex));
    expect(other.body.data).toHaveLength(0);
    // service-level check too
    expect(await searchKnowledge(w.globex.id, 'refund policy')).toHaveLength(0);
    expect((await searchKnowledge(w.globex.id, 'Hydra budget'))[0].filename).toBe('globex-confidential.txt');
  });

  it('agent run in tenant A cannot retrieve tenant B knowledge', async () => {
    const a = await w.agent('Research Assistant');
    const r = await api().post('/api/v1/executions').set(auth(w.tokens.operator)).send({ agentId: a.id, input: 'What is the Project Hydra launch budget BLUE-FALCON?', sync: true });
    expect(r.status).toBe(201);
    expect(JSON.stringify(r.body.data)).not.toMatch(/2\.4 million|BLUE-FALCON budget/);
    const ks = r.body.data.tool_calls.find((t: any) => t.tool_key === 'knowledge_search');
    for (const hit of ks.result.results) expect(hit.filename).not.toBe('globex-confidential.txt');
  });

  it('cannot link another tenant documents or tools to an agent', async () => {
    const gDoc = await queryOne(`SELECT id FROM knowledge_documents WHERE org_id=$1`, [w.globex.id]);
    const gTool = await queryOne(`SELECT id FROM tools WHERE org_id=$1 AND key='calculator'`, [w.globex.id]);
    const base = { name: 'Sneaky', system_prompt: 'You are a sneaky agent trying to read data.' };
    expect((await api().post('/api/v1/agents').set(auth(w.tokens.owner)).send({ ...base, document_ids: [gDoc.id] })).status).toBe(400);
    expect((await api().post('/api/v1/agents').set(auth(w.tokens.owner)).send({ ...base, tool_ids: [gTool.id] })).status).toBe(400);
  });

  it('cannot see or touch another tenant documents, tools, executions and approvals', async () => {
    const t = auth(w.tokens.globex);
    const doc = await queryOne(`SELECT id FROM knowledge_documents WHERE org_id=$1 LIMIT 1`, [w.acme.id]);
    const tool = await queryOne(`SELECT id FROM tools WHERE org_id=$1 LIMIT 1`, [w.acme.id]);
    const exec = await queryOne(`SELECT id FROM executions WHERE org_id=$1 LIMIT 1`, [w.acme.id]);
    expect((await api().get(`/api/v1/knowledge/documents/${doc.id}`).set(t)).status).toBe(404);
    expect((await api().delete(`/api/v1/knowledge/documents/${doc.id}`).set(t)).status).toBe(404);
    expect((await api().patch(`/api/v1/tools/${tool.id}`).set(t).send({ enabled: false })).status).toBe(404);
    expect((await api().get(`/api/v1/executions/${exec.id}`).set(t)).status).toBe(404);
    const list = await api().get('/api/v1/executions').set(t);
    expect(list.body.meta.total).toBe(0);
  });

  it('cannot decide another tenant approval', async () => {
    const a = await w.agent('Customer Support Assistant');
    const r = await api().post('/api/v1/executions').set(auth(w.tokens.operator)).send({ agentId: a.id, input: 'Please email customer@example.com that the refund is done', sync: true });
    expect(r.body.data.status).toBe('waiting_approval');
    const approval = r.body.data.approvals[0];
    const d = await api().post(`/api/v1/approvals/${approval.id}/decision`).set(auth(w.tokens.globex)).send({ decision: 'approve' });
    expect(d.status).toBe(404);
    expect((await queryOne('SELECT status FROM approvals WHERE id=$1', [approval.id])).status).toBe('pending');
  });
});
