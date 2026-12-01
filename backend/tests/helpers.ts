import request from 'supertest';
import { createApp } from '../src/app';
import { seed, DEMO_PASSWORD } from '../src/db/seed';
import { setGeneratorOverride, GenerateRequest } from '../src/providers/gateway';
import { localDemoGenerate } from '../src/providers/localDemo';
import { costFor, estimateTokens } from '../src/providers/pricing';
import { queryOne } from '../src/db/pool';

export const app = createApp();
export const api = () => request(app);

/** Deterministic fake model used by tests (no network). */
export function fakeModel(textFor?: (req: GenerateRequest) => string | undefined) {
  setGeneratorOverride(async (req) => {
    const text = textFor?.(req) ?? localDemoGenerate(req);
    const pt = estimateTokens(req.system_prompt + req.user_input);
    const ct = estimateTokens(text);
    return { text, provider: 'demo', model: 'demo-1', prompt_tokens: pt, completion_tokens: ct, cost_usd: costFor('demo-1', pt, ct), fallback: false, latency_ms: 1, attempts: 1 };
  });
}

export async function login(email: string) {
  const r = await api().post('/api/v1/auth/login').send({ email, password: DEMO_PASSWORD });
  if (r.status !== 200) throw new Error(`login failed for ${email}: ${r.status}`);
  return r.body.data as { accessToken: string; refreshToken: string; organization: { id: string } };
}

export async function setupWorld() {
  fakeModel();
  const { acme, globex } = await seed({ reset: true, live: false });
  const tokens = {
    owner: (await login('owner@acme.test')).accessToken,
    builder: (await login('builder@acme.test')).accessToken,
    operator: (await login('operator@acme.test')).accessToken,
    auditor: (await login('auditor@acme.test')).accessToken,
    globex: (await login('owner@globex.test')).accessToken,
  };
  const agent = async (name: string, orgId = acme.id) => (await queryOne('SELECT * FROM agents WHERE name=$1 AND org_id=$2', [name, orgId]))!;
  return { acme, globex, tokens, agent };
}

export const auth = (t: string) => ({ Authorization: `Bearer ${t}` });
