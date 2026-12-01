import { query, queryOne } from '../db/pool';

export type ExecStatus = 'queued' | 'running' | 'completed' | 'failed' | 'cancelled' | 'waiting_approval';

export async function nextStepIndex(execId: string): Promise<number> {
  const r = await queryOne<{ n: number }>(`SELECT COALESCE(max(step_index), -1) + 1 AS n FROM execution_steps WHERE execution_id=$1`, [execId]);
  return r?.n ?? 0;
}

export async function recordStep(
  orgId: string,
  execId: string,
  s: { type: string; name: string; status: string; input?: unknown; output?: unknown; error?: string | null; tokens?: number; duration_ms?: number },
) {
  const idx = await nextStepIndex(execId);
  const row = await queryOne(
    `INSERT INTO execution_steps (org_id, execution_id, step_index, type, name, status, input, output, error, tokens, duration_ms)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) RETURNING id, step_index`,
    [orgId, execId, idx, s.type, s.name, s.status, toJson(s.input), toJson(s.output), s.error ?? null, s.tokens ?? 0, s.duration_ms ?? 0],
  );
  return row!;
}

const toJson = (v: unknown) => (v === undefined ? null : JSON.stringify(v));

export async function finishExecution(execId: string, status: ExecStatus, fields: { output?: string | null; error?: string | null } = {}) {
  await query(
    `UPDATE executions SET status=$2, output=COALESCE($3, output), error=$4, finished_at=now()
      WHERE id=$1 AND status NOT IN ('completed','failed','cancelled')`,
    [execId, status, fields.output ?? null, fields.error ?? null],
  );
}

export async function isCancelled(execId: string) {
  const r = await queryOne<{ status: string }>(`SELECT status FROM executions WHERE id=$1`, [execId]);
  return r?.status === 'cancelled';
}

export async function addFlags(execId: string, flags: string[]) {
  if (!flags.length) return;
  await query(
    `UPDATE executions SET security_flags = (SELECT array_agg(DISTINCT f) FROM unnest(security_flags || $2::text[]) f) WHERE id=$1`,
    [execId, flags],
  );
}

export function renderTemplate(tpl: string, vars: { input: string; last: string; steps: Record<string, string> }) {
  return String(tpl ?? '')
    .replace(/\{\{\s*input\s*\}\}/g, vars.input)
    .replace(/\{\{\s*last\s*\}\}/g, vars.last)
    .replace(/\{\{\s*steps\.(\d+)\s*\}\}/g, (_, n) => vars.steps[n] ?? '');
}
