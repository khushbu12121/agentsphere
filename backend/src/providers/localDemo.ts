import type { GenerateRequest } from './gateway';
import { extractExpression } from '../tools/calculator';

/**
 * In-process fallback for the demo provider, used only when the Python AI service
 * is unreachable. Mirrors the planning contract of the Python demo provider
 * (same JSON shape) but with simpler heuristics.
 */
export function localDemoGenerate(req: GenerateRequest): string {
  return req.mode === 'plan' ? plan(req) : answer(req);
}

const has = (req: GenerateRequest, k: string) => req.tools.some((t) => t.key === k);

function plan(req: GenerateRequest): string {
  const input = req.user_input;
  const calls: { tool: string; arguments: Record<string, unknown> }[] = [];
  const expr = extractExpression(input);
  if (expr && has(req, 'calculator')) calls.push({ tool: 'calculator', arguments: { expression: expr } });
  const email = input.match(/[\w.+-]+@[\w-]+\.[\w.]+/);
  if (email && /\b(email|send|mail)\b/i.test(input) && has(req, 'email_draft')) {
    calls.push({ tool: 'email_draft', arguments: { to: email[0], subject: 'Follow-up from AgentSphere', body: `Hello,\n\n${input}\n\nBest regards` } });
  }
  const nums = (input.match(/-?\d+(?:\.\d+)?/g) ?? []).map(Number);
  if (nums.length >= 3 && /\b(analy[sz]e|average|mean|median|stats?|statistics)\b/i.test(input) && has(req, 'data_analyzer')) {
    calls.push({ tool: 'data_analyzer', arguments: { values: nums } });
  }
  if (!expr && has(req, 'knowledge_search') && input.trim().length > 3) {
    calls.push({ tool: 'knowledge_search', arguments: { query: input.slice(0, 300) } });
  }
  return JSON.stringify({ thought: 'Fallback planner selected tools by keyword heuristics.', tool_calls: calls.slice(0, 3) });
}

function answer(req: GenerateRequest): string {
  const parts: string[] = [];
  for (const r of req.tool_results) {
    if (!r.ok) {
      parts.push(`The ${r.tool} tool could not complete: ${r.error}.`);
      continue;
    }
    const res: any = r.result;
    if (r.tool === 'calculator') parts.push(`The result of ${res.expression} is **${res.result}**.`);
    else if (r.tool === 'data_analyzer') parts.push(`Across ${res.count} values the mean is ${res.mean}, median ${res.median}, range ${res.min}–${res.max}.`);
    else if (r.tool === 'email_draft') parts.push(`The email to ${res.to} was ${res.status}.`);
  }
  if (req.knowledge.length) {
    const top = req.knowledge[0];
    const sentence = top.content.replace(/<\/?untrusted[^>]*>/g, '').trim().split(/(?<=[.!?])\s+/).slice(0, 2).join(' ');
    parts.push(`According to ${top.filename}: ${sentence}`);
  }
  if (!parts.length) parts.push(`I received your request: "${req.user_input.slice(0, 200)}". I don't have supporting knowledge or tool output for it yet.`);
  return parts.join('\n\n') + '\n\n_(Generated in degraded mode: AI service unavailable.)_';
}
