/** Simulated USD price per 1K tokens. Demo provider is priced so billing screens have meaningful numbers. */
export const PRICING: Record<string, { input: number; output: number }> = {
  'demo-1': { input: 0.0005, output: 0.0015 },
  'gemini-2.0-flash': { input: 0.0001, output: 0.0004 },
  'gpt-4o-mini': { input: 0.00015, output: 0.0006 },
};

export const MODELS: Record<string, string[]> = {
  demo: ['demo-1'],
  gemini: ['gemini-2.0-flash'],
  openai: ['gpt-4o-mini'],
};

export const estimateTokens = (text: string) => Math.max(1, Math.ceil((text ?? '').length / 4));

export function costFor(model: string, promptTokens: number, completionTokens: number) {
  const p = PRICING[model] ?? PRICING['demo-1'];
  return Math.round(((promptTokens / 1000) * p.input + (completionTokens / 1000) * p.output) * 1e6) / 1e6;
}
