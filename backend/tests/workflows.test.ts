import { describe, it, expect, beforeAll } from 'vitest';
import { api, setupWorld, auth } from './helpers';
import { queryOne } from '../src/db/pool';

let w: Awaited<ReturnType<typeof setupWorld>>;

describe('Workflows', () => {
  beforeAll(async () => {
    w = await setupWorld();
  });

  it('validates structure (start/end, known agents & tools)', async () => {
    const t = auth(w.tokens.builder);
    const noStart = await api().post('/api/v1/workflows').set(t).send({ name: 'Bad', steps: [{ type: 'end', name: 'e' }, { type: 'end', name: 'e2' }] });
    expect(noStart.status).toBe(400);
    const badTool = await api().post('/api/v1/workflows').set(t).send({ name: 'Bad tool', steps: [{ type: 'start', name: 's' }, { type: 'tool', name: 't', config: { toolKey: 'rm_rf' } }, { type: 'end', name: 'e' }] });
    expect(badTool.body.error.message).toMatch(/not found/);
    const otherTenantAgent = await queryOne(`SELECT id FROM agents WHERE org_id=$1`, [w.globex.id]);
    const cross = await api().post('/api/v1/workflows').set(t).send({ name: 'Cross', steps: [{ type: 'start', name: 's' }, { type: 'agent', name: 'a', config: { agentId: otherTenantAgent.id } }, { type: 'end', name: 'e' }] });
    expect(cross.status).toBe(400);
  });

  it('runs tool → agent workflow to completion with step-by-step results', async () => {
    const wf = await queryOne(`SELECT id FROM workflows WHERE name='Weekly metrics digest'`);
    const r = await api().post(`/api/v1/workflows/${wf.id}/run`).set(auth(w.tokens.operator)).send({ input: '120 135 128 150 162', sync: true });
    expect(r.status).toBe(202);
    const e = (await api().get(`/api/v1/executions/${r.body.data.id}`).set(auth(w.tokens.operator))).body.data;
    expect(e.status).toBe('completed');
    expect(e.steps.map((s: any) => s.type)).toEqual(['start', 'tool', 'agent', 'end']);
    expect(e.steps[1].output.mean).toBe(139);
    expect(e.children).toHaveLength(1);
    expect(e.total_tokens).toBeGreaterThan(0);
  });

  it('pauses at an approval step and resumes to completion', async () => {
    const wf = await queryOne(`SELECT id FROM workflows WHERE name='Refund request triage'`);
    const r = await api().post(`/api/v1/workflows/${wf.id}/run`).set(auth(w.tokens.operator)).send({ input: 'Customer asks about a refund for an annual plan after 10 days', sync: true });
    expect(r.body.data.status).toBe('waiting_approval');
    const ap = (await api().get('/api/v1/approvals?status=pending').set(auth(w.tokens.operator))).body.data.find((a: any) => a.execution_id === r.body.data.id);
    const d = await api().post(`/api/v1/approvals/${ap.id}/decision`).set(auth(w.tokens.operator)).send({ decision: 'approve' });
    // after approval the email tool (high-risk) needs its own approval
    expect(d.body.data.execution.status).toBe('waiting_approval');
    const ap2 = (await api().get('/api/v1/approvals?status=pending').set(auth(w.tokens.operator))).body.data.find((a: any) => a.execution_id === r.body.data.id);
    expect(ap2.payload.tool).toBe('email_draft');
    const d2 = await api().post(`/api/v1/approvals/${ap2.id}/decision`).set(auth(w.tokens.owner)).send({ decision: 'approve' });
    expect(d2.body.data.execution.status).toBe('completed');
    const e = (await api().get(`/api/v1/executions/${r.body.data.id}`).set(auth(w.tokens.operator))).body.data;
    expect(e.tool_calls.find((t: any) => t.tool_key === 'email_draft').status).toBe('succeeded');
  });

  it('condition false ends the workflow early (skipping approval)', async () => {
    const t = auth(w.tokens.builder);
    const support = await w.agent('Finance Analyst');
    const c = await api().post('/api/v1/workflows').set(t).send({
      name: 'Conditional', steps: [
        { type: 'start', name: 'Start' },
        { type: 'agent', name: 'Compute', config: { agentId: support.id, inputTemplate: '{{input}}' } },
        { type: 'condition', name: 'Large?', config: { operator: 'contains', value: 'refund', onFalse: 'end' } },
        { type: 'approval', name: 'Approve', config: {} },
        { type: 'end', name: 'End' },
      ],
    });
    expect(c.status).toBe(201);
    const r = await api().post(`/api/v1/workflows/${c.body.data.id}/run`).set(auth(w.tokens.operator)).send({ input: 'What is 2+3?', sync: true });
    expect(r.body.data.status).toBe('completed');
    const e = (await api().get(`/api/v1/executions/${r.body.data.id}`).set(auth(w.tokens.operator))).body.data;
    expect(e.steps.at(-1).output.passed).toBe(false);
    expect(e.approvals).toHaveLength(0);
  });

  it('rejecting a workflow approval fails the run', async () => {
    const wf = await queryOne(`SELECT id FROM workflows WHERE name='Refund request triage'`);
    const r = await api().post(`/api/v1/workflows/${wf.id}/run`).set(auth(w.tokens.operator)).send({ input: 'refund please for my annual plan', sync: true });
    const ap = (await api().get('/api/v1/approvals?status=pending').set(auth(w.tokens.operator))).body.data.find((a: any) => a.execution_id === r.body.data.id);
    const d = await api().post(`/api/v1/approvals/${ap.id}/decision`).set(auth(w.tokens.operator)).send({ decision: 'reject', note: 'No' });
    expect(d.body.data.execution.status).toBe('failed');
  });

  it('updates a workflow and bumps its version', async () => {
    const wf = await queryOne(`SELECT * FROM workflows WHERE name='Conditional'`);
    const r = await api().put(`/api/v1/workflows/${wf.id}`).set(auth(w.tokens.builder)).send({ name: 'Conditional v2', steps: [{ type: 'start', name: 'S' }, { type: 'end', name: 'E' }] });
    expect(r.body.data.version).toBe(wf.version + 1);
    expect(r.body.data.steps).toHaveLength(2);
  });
});
