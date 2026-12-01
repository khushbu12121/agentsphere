'use client';
import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { ArrowDown, ArrowUp, Bot, Flag, GitBranch, Hand, Play, Plus, Trash2, Wrench } from 'lucide-react';
import { api } from '@/lib/api';
import { cn } from '@/lib/utils';
import { Badge, Button, Card, Input, Label, Select, Textarea } from './ui';

export type Step = { type: 'start' | 'agent' | 'tool' | 'condition' | 'approval' | 'end'; name: string; config: any };

export const STEP_META: Record<Step['type'], { label: string; icon: any; color: string; help: string }> = {
  start: { label: 'Start', icon: Play, color: 'bg-zinc-900 text-white', help: 'Receives the run input.' },
  agent: { label: 'Agent', icon: Bot, color: 'bg-indigo-50 text-indigo-700 ring-1 ring-indigo-200', help: 'Runs an agent (with its own tools, limits and approvals).' },
  tool: { label: 'Tool', icon: Wrench, color: 'bg-sky-50 text-sky-700 ring-1 ring-sky-200', help: 'Calls a tool directly with templated arguments.' },
  condition: { label: 'Condition', icon: GitBranch, color: 'bg-violet-50 text-violet-700 ring-1 ring-violet-200', help: 'Checks the previous output; ends or skips the next step when false.' },
  approval: { label: 'Human approval', icon: Hand, color: 'bg-amber-50 text-amber-800 ring-1 ring-amber-200', help: 'Pauses until someone approves or rejects.' },
  end: { label: 'End', icon: Flag, color: 'bg-zinc-900 text-white', help: 'Returns the last output.' },
};

const DEFAULTS: Record<string, any> = {
  agent: { agentId: '', inputTemplate: '{{last}}' },
  tool: { toolKey: 'calculator', arguments: { expression: '{{input}}' }, requireApproval: false },
  condition: { operator: 'contains', value: '', onFalse: 'end' },
  approval: { title: '', reason: '' },
};

function StepConfig({ step, onChange, agents, tools }: { step: Step; onChange: (c: any) => void; agents: any[]; tools: any[] }) {
  const c = step.config ?? {};
  const set = (k: string, v: any) => onChange({ ...c, [k]: v });
  if (step.type === 'agent')
    return (
      <div className="grid gap-3 sm:grid-cols-2">
        <div><Label>Agent</Label><Select value={c.agentId} onChange={(e) => set('agentId', e.target.value)}><option value="">Select an agent…</option>{agents.map((a) => <option key={a.id} value={a.id}>{a.name}{a.is_active ? '' : ' (inactive)'}</option>)}</Select></div>
        <div><Label hint="{{input}} {{last}} {{steps.N}}">Input template</Label><Input value={c.inputTemplate} onChange={(e) => set('inputTemplate', e.target.value)} /></div>
      </div>
    );
  if (step.type === 'tool') {
    const [argText, setArgText] = [JSON.stringify(c.arguments ?? {}, null, 2), (t: string) => { try { set('arguments', JSON.parse(t)); } catch { /* keep editing */ } }];
    return (
      <div className="grid gap-3 sm:grid-cols-2">
        <div className="space-y-3">
          <div><Label>Tool</Label><Select value={c.toolKey} onChange={(e) => set('toolKey', e.target.value)}>{tools.map((t) => <option key={t.key} value={t.key}>{t.name}{t.requires_approval ? ' — approval' : ''}</option>)}</Select></div>
          <label className="flex items-center gap-2 text-[12.5px] text-ink-2"><input type="checkbox" checked={!!c.requireApproval} onChange={(e) => set('requireApproval', e.target.checked)} className="accent-[#4f46e5]" />Always require approval for this step</label>
        </div>
        <div><Label hint="JSON, templated">Arguments</Label><Textarea key={step.name + c.toolKey} rows={4} className="font-mono text-[12px]" defaultValue={argText} onBlur={(e) => setArgText(e.target.value)} /></div>
      </div>
    );
  }
  if (step.type === 'condition')
    return (
      <div className="grid gap-3 sm:grid-cols-3">
        <div><Label>Previous output…</Label><Select value={c.operator} onChange={(e) => set('operator', e.target.value)}>
          <option value="contains">contains</option><option value="not_contains">does not contain</option><option value="equals">equals</option><option value="greater_than">number &gt;</option><option value="less_than">number &lt;</option><option value="not_empty">is not empty</option>
        </Select></div>
        <div><Label>Value</Label><Input value={c.value} onChange={(e) => set('value', e.target.value)} disabled={c.operator === 'not_empty'} /></div>
        <div><Label>If false</Label><Select value={c.onFalse} onChange={(e) => set('onFalse', e.target.value)}><option value="end">End workflow</option><option value="skip_next">Skip next step</option></Select></div>
      </div>
    );
  if (step.type === 'approval')
    return (
      <div className="grid gap-3 sm:grid-cols-2">
        <div><Label>Approval title</Label><Input value={c.title} onChange={(e) => set('title', e.target.value)} placeholder="Approve refund communication" /></div>
        <div><Label>Reason shown to approver</Label><Input value={c.reason} onChange={(e) => set('reason', e.target.value)} /></div>
      </div>
    );
  return <p className="text-[12.5px] text-ink-3">{STEP_META[step.type].help}</p>;
}

export function WorkflowEditor({ steps, onChange, readOnly }: { steps: Step[]; onChange: (s: Step[]) => void; readOnly?: boolean }) {
  const agents = useQuery({ queryKey: ['agents', 'all'], queryFn: () => api.get<any[]>('/agents?pageSize=100') });
  const tools = useQuery({ queryKey: ['tools'], queryFn: () => api.get<any[]>('/tools') });
  const [adding, setAdding] = useState(false);
  const update = (i: number, patch: Partial<Step>) => onChange(steps.map((s, j) => (j === i ? { ...s, ...patch } : s)));
  const move = (i: number, d: -1 | 1) => {
    const n = [...steps];
    [n[i], n[i + d]] = [n[i + d], n[i]];
    onChange(n);
  };
  const add = (type: Step['type']) => {
    const n = [...steps];
    const endIdx = n.findIndex((s) => s.type === 'end');
    n.splice(endIdx < 0 ? n.length : endIdx, 0, { type, name: STEP_META[type].label, config: structuredClone(DEFAULTS[type] ?? {}) });
    onChange(n);
    setAdding(false);
  };

  return (
    <div>
      <ol className="space-y-0">
        {steps.map((s, i) => {
          const M = STEP_META[s.type];
          const fixed = s.type === 'start' || s.type === 'end';
          return (
            <li key={i} className="relative">
              {i > 0 && <div className="mx-auto h-5 w-px bg-line-strong" />}
              <Card className="p-4">
                <div className="flex items-center gap-3">
                  <span className={cn('flex h-8 w-8 shrink-0 items-center justify-center rounded-lg', M.color)}><M.icon className="h-4 w-4" /></span>
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2"><Badge>{i + 1}</Badge><span className="text-[11.5px] font-medium uppercase tracking-wide text-ink-3">{M.label}</span></div>
                    <input value={s.name} disabled={readOnly} onChange={(e) => update(i, { name: e.target.value })} className="mt-0.5 w-full bg-transparent text-[14px] font-medium outline-none focus:underline disabled:text-ink" aria-label="Step name" />
                  </div>
                  {!readOnly && !fixed && (
                    <div className="flex gap-0.5">
                      <Button type="button" size="icon" variant="ghost" disabled={i <= 1} onClick={() => move(i, -1)} aria-label="Move up"><ArrowUp className="h-3.5 w-3.5" /></Button>
                      <Button type="button" size="icon" variant="ghost" disabled={i >= steps.length - 2} onClick={() => move(i, 1)} aria-label="Move down"><ArrowDown className="h-3.5 w-3.5" /></Button>
                      <Button type="button" size="icon" variant="ghost" onClick={() => onChange(steps.filter((_, j) => j !== i))} aria-label="Remove step"><Trash2 className="h-3.5 w-3.5 text-red-600" /></Button>
                    </div>
                  )}
                </div>
                {!fixed && <div className={cn('mt-3 border-t border-line pt-3', readOnly && 'pointer-events-none opacity-80')}><StepConfig step={s} agents={agents.data ?? []} tools={tools.data ?? []} onChange={(config) => update(i, { config })} /></div>}
              </Card>
            </li>
          );
        })}
      </ol>
      {!readOnly && (
        <div className="mt-4">
          {adding ? (
            <Card className="grid grid-cols-2 gap-2 p-3 sm:grid-cols-4">
              {(['agent', 'tool', 'condition', 'approval'] as const).map((t) => {
                const M = STEP_META[t];
                return (
                  <button type="button" key={t} onClick={() => add(t)} className="flex flex-col items-start gap-1.5 rounded-lg border border-line p-3 text-left hover:bg-zinc-50">
                    <span className={cn('flex h-7 w-7 items-center justify-center rounded-md', M.color)}><M.icon className="h-3.5 w-3.5" /></span>
                    <span className="text-[13px] font-medium">{M.label}</span>
                    <span className="text-[11.5px] text-ink-3">{M.help}</span>
                  </button>
                );
              })}
            </Card>
          ) : (
            <Button type="button" variant="secondary" className="w-full border-dashed" onClick={() => setAdding(true)}><Plus className="h-4 w-4" />Add step</Button>
          )}
        </div>
      )}
    </div>
  );
}
