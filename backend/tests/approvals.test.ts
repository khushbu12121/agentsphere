import { describe, it, expect, beforeAll } from 'vitest';
import { api, setupWorld, auth } from './helpers';
import { query } from '../src/db/pool';

let w: Awaited<ReturnType<typeof setupWorld>>;
const emailRun = async () => {
  const a = await w.agent('Customer Support Assistant');
  const r = await api().post('/api/v1/executions').set(auth(w.tokens.operator)).send({ agentId: a.id, input: 'Please email customer@example.com to confirm their refund of 120 USD', sync: true });
  return r.body.data;
};

describe('Human approval flow', () => {
  beforeAll(async () => {
    w = await setupWorld();
  });

  it('pauses on a sensitive tool, then resumes and executes exactly once on approval', async () => {
    const e = await emailRun();
    expect(e.status).toBe('waiting_approval');
    expect(e.approvals).toHaveLength(1);
    expect(e.tool_calls.find((t: any) => t.tool_key === 'email_draft')).toMatchObject({ status: 'awaiting_approval' });

    const pending = await api().get('/api/v1/approvals?status=pending').set(auth(w.tokens.operator));
    expect(pending.body.data.some((a: any) => a.id === e.approvals[0].id)).toBe(true);

    const d = await api().post(`/api/v1/approvals/${e.approvals[0].id}/decision`).set(auth(w.tokens.operator)).send({ decision: 'approve', note: 'Looks good' });
    expect(d.status).toBe(200);
    expect(d.body.data.execution.status).toBe('completed');
    expect(d.body.data.execution.output).toMatch(/sent \(simulated\)/);

    const detail = (await api().get(`/api/v1/executions/${e.id}`).set(auth(w.tokens.operator))).body.data;
    expect(detail.tool_calls.filter((t: any) => t.tool_key === 'email_draft' && t.status === 'succeeded')).toHaveLength(1);
    expect(detail.approvals[0]).toMatchObject({ status: 'approved', decision_note: 'Looks good' });
  });

  it('second decision on the same approval is rejected (no double execution)', async () => {
    const e = await emailRun();
    const id = e.approvals[0].id;
    const [a, b] = await Promise.all([
      api().post(`/api/v1/approvals/${id}/decision`).set(auth(w.tokens.operator)).send({ decision: 'approve' }),
      api().post(`/api/v1/approvals/${id}/decision`).set(auth(w.tokens.owner)).send({ decision: 'approve' }),
    ]);
    expect([a.status, b.status].sort()).toEqual([200, 409]);
    const calls = await query(`SELECT status FROM tool_calls WHERE execution_id=$1 AND tool_key='email_draft' AND status='succeeded'`, [e.id]);
    expect(calls).toHaveLength(1);
  });

  it('rejection terminates the execution and never runs the tool', async () => {
    const e = await emailRun();
    const d = await api().post(`/api/v1/approvals/${e.approvals[0].id}/decision`).set(auth(w.tokens.owner)).send({ decision: 'reject', note: 'Wrong amount' });
    expect(d.body.data.execution.status).toBe('failed');
    expect(d.body.data.execution.error).toMatch(/rejected/);
    const tc = await query(`SELECT status FROM tool_calls WHERE execution_id=$1 AND tool_key='email_draft'`, [e.id]);
    expect(tc[0].status).toBe('rejected');
  });

  it('auditors cannot decide approvals', async () => {
    const e = await emailRun();
    const d = await api().post(`/api/v1/approvals/${e.approvals[0].id}/decision`).set(auth(w.tokens.auditor)).send({ decision: 'approve' });
    expect(d.status).toBe(403);
  });

  it('high-risk tools cannot have approval switched off', async () => {
    const tools = (await api().get('/api/v1/tools').set(auth(w.tokens.owner))).body.data;
    const email = tools.find((t: any) => t.key === 'email_draft');
    const r = await api().patch(`/api/v1/tools/${email.id}`).set(auth(w.tokens.owner)).send({ requires_approval: false });
    expect(r.status).toBe(400);
  });

  it('records approval decisions in the audit log', async () => {
    const rows = await query(`SELECT action FROM audit_logs WHERE action LIKE 'approval.%'`);
    expect(rows.map((r) => r.action)).toEqual(expect.arrayContaining(['approval.approved', 'approval.rejected']));
  });
});
