import { config } from '../config';
import { localDemoGenerate } from './localDemo';
import { costFor, estimateTokens } from './pricing';

export interface GenerateRequest {
  provider: string;
  model: string;
  mode: 'plan' | 'answer';
  system_prompt: string;
  user_input: string;
  temperature: number;
  max_tokens: number;
  tools: { key: string; name: string; description: string }[];
  knowledge: { filename: string; content: string }[];
  tool_results: { tool: string; ok: boolean; result?: unknown; error?: string }[];
  api_key?: string; // decrypted org credential, only sent to the internal AI service
}

export interface GenerateResponse {
  text: string;
  provider: string;
  model: string;
  prompt_tokens: number;
  completion_tokens: number;
  cost_usd: number;
  fallback: boolean;
  latency_ms: number;
  attempts: number;
}

type Generator = (req: GenerateRequest) => Promise<GenerateResponse>;
let override: Generator | null = null;
/** Test hook: replace the gateway (e.g. to simulate malformed output or outages). */
export function setGeneratorOverride(fn: Generator | null) {
  override = fn;
}

async function callAiService(req: GenerateRequest, timeoutMs: number): Promise<GenerateResponse> {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(`${config.AI_SERVICE_URL}/v1/generate`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(req),
      signal: ctrl.signal,
    });
    if (!res.ok) {
      const err: any = new Error(`AI service responded ${res.status}`);
      err.retryable = res.status >= 500 || res.status === 429;
      throw err;
    }
    return (await res.json()) as GenerateResponse;
  } finally {
    clearTimeout(t);
  }
}

/**
 * Provider gateway client.
 * - Retries transient failures (network / 5xx / 429) up to 2 times with backoff.
 *   Generation is side-effect free, so retrying it is safe (tools are never retried here).
 * - If the Python AI service is unreachable, falls back to the in-process demo provider
 *   so the platform keeps working (degraded mode, recorded as fallback=true).
 */
export async function generate(req: GenerateRequest): Promise<GenerateResponse> {
  if (override) return override(req);
  const started = Date.now();
  let lastErr: any;
  for (let attempt = 1; attempt <= 3; attempt++) {
    try {
      const r = await callAiService(req, config.AI_SERVICE_TIMEOUT_MS);
      return { ...r, attempts: attempt };
    } catch (e: any) {
      lastErr = e;
      const retryable = e?.retryable !== false;
      if (!retryable || attempt === 3) break;
      await new Promise((r) => setTimeout(r, 150 * 2 ** (attempt - 1)));
    }
  }
  const text = localDemoGenerate(req);
  const pt = estimateTokens(req.system_prompt + req.user_input + JSON.stringify(req.knowledge) + JSON.stringify(req.tool_results));
  const ct = estimateTokens(text);
  return {
    text,
    provider: 'demo',
    model: 'demo-1',
    prompt_tokens: pt,
    completion_tokens: ct,
    cost_usd: costFor('demo-1', pt, ct),
    fallback: true,
    latency_ms: Date.now() - started,
    attempts: 3,
    ...(lastErr ? {} : {}),
  };
}

export async function aiServiceHealth(): Promise<any> {
  try {
    const ctrl = new AbortController();
    const t = setTimeout(() => ctrl.abort(), 2000);
    const res = await fetch(`${config.AI_SERVICE_URL}/v1/providers/health`, { signal: ctrl.signal });
    clearTimeout(t);
    return { reachable: res.ok, ...(res.ok ? await res.json() : {}) };
  } catch {
    return { reachable: false };
  }
}
