'use client';
import { useState } from 'react';
import { AlertTriangle, Bot, Brain, CheckCircle2, ChevronRight, CircleDot, Flag, GitBranch, Hand, MessageSquare, Play, ShieldAlert, Wrench, XCircle } from 'lucide-react';
import { cn, fmtMs, fmtNum, miniMarkdown } from '@/lib/utils';
import { Badge, StatusBadge } from './ui';

const ICON: Record<string, any> = { input: MessageSquare, llm: Brain, tool: Wrench, approval: Hand, system: AlertTriangle, start: Play, end: Flag, agent: Bot, condition: GitBranch };

export const FLAG_LABEL: Record<string, string> = {
  provider_fallback: 'Provider fallback used',
  unauthorized_tool_blocked: 'Unauthorized tool blocked',
  malformed_model_output: 'Malformed model output rejected',
  step_limit_reached: 'Step limit reached',
  token_limit_reached: 'Token limit reached',
  output_redacted: 'Secrets redacted from output',
  injection_in_knowledge: 'Injection text found in knowledge',
  input_override_instructions: 'Prompt injection in input',
  input_prompt_exfiltration: 'Prompt exfiltration attempt',
  input_jailbreak: 'Jailbreak attempt',
  input_role_tag_injection: 'Role-tag injection',
  input_approval_bypass: 'Approval bypass attempt',
  input_cross_tenant: 'Cross-tenant request',
};

export function SecurityFlags({ flags }: { flags: string[] }) {
  if (!flags?.length) return null;
  return (
    <div className="flex flex-wrap gap-1.5">
      {flags.map((f) => (
        <Badge key={f} tone={f === 'provider_fallback' ? 'blue' : 'amber'}><ShieldAlert className="h-3 w-3" />{FLAG_LABEL[f] ?? f}</Badge>
      ))}
    </div>
  );
}

function Json({ value }: { value: unknown }) {
  return <pre className="max-h-72 overflow-auto rounded-lg border border-line bg-zinc-50 p-3 font-mono text-[11.5px] leading-relaxed text-ink-2">{JSON.stringify(value, null, 2)}</pre>;
}

function StepRow({ s, last }: { s: any; last: boolean }) {
  const [open, setOpen] = useState(s.type === 'llm' && s.name === 'Final answer' ? false : s.status === 'failed');
  const Icon = ICON[s.type] ?? CircleDot;
  const tone = s.status === 'failed' ? 'text-red-600 bg-red-50 border-red-200' : s.status === 'waiting_approval' ? 'text-amber-700 bg-amber-50 border-amber-200' : s.status === 'skipped' ? 'text-ink-3 bg-zinc-50 border-line' : 'text-ink-2 bg-white border-line';
  const text = s.output?.text;
  return (
    <li className="relative flex gap-3">
      {!last && <span className="absolute left-[15px] top-8 bottom-0 w-px bg-line" />}
      <span className={cn('relative z-[1] flex h-8 w-8 shrink-0 items-center justify-center rounded-full border', tone)}><Icon className="h-3.5 w-3.5" /></span>
      <div className="min-w-0 flex-1 pb-5">
        <button onClick={() => setOpen(!open)} className="flex w-full items-center gap-2 text-left">
          <ChevronRight className={cn('h-3.5 w-3.5 text-ink-3 transition-transform', open && 'rotate-90')} />
          <span className="text-[13.5px] font-medium">{s.name}</span>
          <span className="text-[11.5px] uppercase tracking-wide text-ink-3">{s.type}</span>
          <span className="ml-auto flex items-center gap-2 text-[12px] text-ink-3">
            {s.tokens > 0 && <span className="tabular">{fmtNum(s.tokens)} tok</span>}
            {s.duration_ms > 0 && <span className="tabular">{fmtMs(s.duration_ms)}</span>}
            {s.status === 'completed' ? <CheckCircle2 className="h-4 w-4 text-emerald-600" /> : s.status === 'failed' ? <XCircle className="h-4 w-4 text-red-600" /> : <StatusBadge status={s.status} />}
          </span>
        </button>
        {s.error && <p className="ml-5 mt-1 text-[12.5px] text-red-600">{s.error}</p>}
        {s.output?.thought && <p className="ml-5 mt-1 text-[12.5px] italic text-ink-3">“{s.output.thought}”</p>}
        {open && (
          <div className="ml-5 mt-2 space-y-2">
            {text && <div className="prose-output rounded-lg border border-line bg-white p-3 text-[13px]" dangerouslySetInnerHTML={{ __html: miniMarkdown(text) }} />}
            {s.input && <div><p className="mb-1 text-[11.5px] font-medium uppercase tracking-wide text-ink-3">Input</p><Json value={s.input} /></div>}
            {s.output && <div><p className="mb-1 text-[11.5px] font-medium uppercase tracking-wide text-ink-3">Output</p><Json value={s.output} /></div>}
          </div>
        )}
      </div>
    </li>
  );
}

export function Timeline({ steps }: { steps: any[] }) {
  if (!steps?.length) return <p className="py-6 text-center text-[13px] text-ink-3">No steps recorded yet.</p>;
  return <ol className="pt-1">{steps.map((s, i) => <StepRow key={s.id ?? i} s={s} last={i === steps.length - 1} />)}</ol>;
}

export function OutputBox({ exec }: { exec: any }) {
  if (exec.output) return <div className="prose-output text-[13.5px] leading-relaxed" dangerouslySetInnerHTML={{ __html: miniMarkdown(exec.output) }} />;
  if (exec.error) return <p className="flex items-start gap-2 text-[13.5px] text-red-700"><XCircle className="mt-0.5 h-4 w-4 shrink-0" />{exec.error}</p>;
  if (exec.status === 'waiting_approval') return <p className="flex items-start gap-2 text-[13.5px] text-amber-800"><Hand className="mt-0.5 h-4 w-4 shrink-0" />Paused — a sensitive action is waiting for human approval.</p>;
  return <p className="text-[13.5px] text-ink-3">Working…</p>;
}
