'use client';
import Link from 'next/link';
import { Suspense, useMemo, useState } from 'react';
import { useParams, useRouter, useSearchParams } from 'next/navigation';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, Bot, Clock, Coins, Cpu, ExternalLink, FileText, History, Loader2, Play, RotateCcw, Send, Settings2, Sparkles, Square, Upload } from 'lucide-react';
import { toast } from 'sonner';
import { api, errorMessage } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { useExecution } from '@/lib/hooks';
import { diffLines } from '@/lib/diff';
import { cn, fmtDate, fmtMs, fmtNum, fmtUsd, timeAgo, truncate } from '@/lib/utils';
import { AgentForm, AgentFormValues } from '@/components/agent-form';
import { OutputBox, SecurityFlags, Timeline } from '@/components/trace';
import { Badge, Button, Card, CardHeader, ConfirmDialog, EmptyState, ErrorState, Input, Label, Skeleton, StatusBadge, Table, Tabs, Td, Textarea, Th } from '@/components/ui';

type Tab = 'run' | 'config' | 'prompts' | 'runs';

const SAMPLES: Record<string, string[]> = {
  default: ['What is the refund policy for annual plans?', 'What is 18% of 2450?', 'Analyze these daily signups: 120 135 128 150 162 171 158', 'Please email customer@example.com to confirm their refund was processed.'],
};

function Playground({ agent }: { agent: any }) {
  const { can } = useAuth();
  const qc = useQueryClient();
  const [input, setInput] = useState('');
  const [execId, setExecId] = useState<string | null>(null);
  const exec = useExecution(execId);
  const run = useMutation({
    mutationFn: () => api.post('/executions', { agentId: agent.id, input }, { 'Idempotency-Key': `ui-${crypto.randomUUID()}` }),
    onSuccess: (e: any) => { setExecId(e.id); qc.invalidateQueries({ queryKey: ['dashboard'] }); },
    onError: (e) => toast.error(errorMessage(e)),
  });
  const cancel = useMutation({
    mutationFn: () => api.post(`/executions/${execId}/cancel`),
    onSuccess: () => { toast.success('Execution cancelled'); exec.refetch(); },
    onError: (e) => toast.error(errorMessage(e)),
  });
  const e = exec.data;
  const live = e && ['queued', 'running', 'waiting_approval'].includes(e.status);

  return (
    <div className="grid gap-4 lg:grid-cols-[1fr_1.1fr]">
      <Card className="h-fit">
        <CardHeader title="Playground" description={`Runs prompt v${agent.prompt_version} with ${agent.tools.length} tools`} />
        <div className="space-y-3 p-5">
          {!agent.is_active && <p className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-[12.5px] text-amber-800">This agent is inactive. Activate it in Configuration to run it.</p>}
          <Textarea rows={5} value={input} onChange={(ev) => setInput(ev.target.value)} placeholder="Ask the agent something…" aria-label="Agent input"
            onKeyDown={(ev) => { if ((ev.metaKey || ev.ctrlKey) && ev.key === 'Enter' && input.trim()) run.mutate(); }} />
          <div className="flex flex-wrap gap-1.5">
            {SAMPLES.default.map((s) => (
              <button key={s} onClick={() => setInput(s)} className="rounded-full border border-line bg-white px-2.5 py-1 text-[12px] text-ink-2 hover:bg-zinc-50">{truncate(s, 42)}</button>
            ))}
          </div>
          <div className="flex items-center justify-between">
            <span className="text-[12px] text-ink-3">⌘/Ctrl + Enter to run</span>
            <div className="flex gap-2">
              {live && can('executions:run') && <Button variant="secondary" onClick={() => cancel.mutate()} loading={cancel.isPending}><Square className="h-3.5 w-3.5" />Cancel</Button>}
              <Button onClick={() => run.mutate()} loading={run.isPending} disabled={!input.trim() || !agent.is_active || !can('executions:run')}><Send className="h-3.5 w-3.5" />Run agent</Button>
            </div>
          </div>
        </div>
      </Card>
      <Card>
        <CardHeader title="Result" description={e ? <span className="flex items-center gap-2">Execution <Link className="font-mono hover:underline" href={`/executions/${e.id}`}>{e.id.slice(0, 8)}</Link></span> : 'Run the agent to see a live trace'}
          action={e && <StatusBadge status={e.status} />} />
        {!execId ? <EmptyState icon={<Sparkles className="h-5 w-5" />} title="No run yet" description="Pick a sample or type a request. Each step, tool call and token is traced." /> : !e ? <div className="p-5"><Skeleton className="h-32" /></div> : (
          <div className="space-y-4 p-5">
            <div className="rounded-lg border border-line bg-zinc-50/60 p-4"><OutputBox exec={e} /></div>
            {e.status === 'waiting_approval' && <Link href="/approvals"><Button variant="secondary" size="sm">Open approvals queue <ExternalLink className="h-3 w-3" /></Button></Link>}
            <SecurityFlags flags={e.security_flags} />
            <div className="grid grid-cols-3 gap-2 text-[12.5px]">
              <div className="rounded-lg border border-line p-2.5"><p className="text-ink-3">Tokens</p><p className="tabular font-medium">{fmtNum(e.total_tokens)}</p></div>
              <div className="rounded-lg border border-line p-2.5"><p className="text-ink-3">Cost</p><p className="tabular font-medium">{fmtUsd(e.cost_usd, 5)}</p></div>
              <div className="rounded-lg border border-line p-2.5"><p className="text-ink-3">Steps</p><p className="tabular font-medium">{e.steps_used} / {agent.max_steps}</p></div>
            </div>
            <div>
              <p className="mb-2 text-[12px] font-medium uppercase tracking-wide text-ink-3">Trace {live && <Loader2 className="ml-1 inline h-3 w-3 animate-spin" />}</p>
              <Timeline steps={e.steps} />
            </div>
          </div>
        )}
      </Card>
    </div>
  );
}

function Prompts({ agent }: { agent: any }) {
  const { can } = useAuth();
  const qc = useQueryClient();
  const versions = useQuery({ queryKey: ['prompts', agent.id], queryFn: () => api.get<any[]>(`/agents/${agent.id}/prompts`) });
  const [selected, setSelected] = useState<string | null>(null);
  const [draft, setDraft] = useState<string | null>(null);
  const [note, setNote] = useState('');
  const [confirm, setConfirm] = useState<any>(null);
  const active = versions.data?.find((v) => v.is_active);
  const current = versions.data?.find((v) => v.id === selected) ?? active;
  const editorText = draft ?? current?.system_prompt ?? '';
  const diff = useMemo(() => (active && current && active.id !== current.id ? diffLines(active.system_prompt, current.system_prompt) : null), [active, current]);
  const draftDiff = useMemo(() => (draft !== null && active ? diffLines(active.system_prompt, draft) : null), [draft, active]);

  const save = useMutation({
    mutationFn: (publish: boolean) => api.post(`/agents/${agent.id}/prompts`, { system_prompt: draft, change_note: note, publish }),
    onSuccess: (v: any) => {
      toast.success(`Version ${v.version} ${v.status === 'published' ? 'published' : 'saved as draft'}`);
      setDraft(null); setNote(''); setSelected(v.id);
      qc.invalidateQueries({ queryKey: ['prompts', agent.id] }); qc.invalidateQueries({ queryKey: ['agent', agent.id] });
    },
    onError: (e) => toast.error(errorMessage(e)),
  });
  const publish = useMutation({
    mutationFn: (v: any) => api.post(`/agents/${agent.id}/prompts/${v.id}/publish`),
    onSuccess: (r: any) => {
      toast.success(r.rollback ? `Rolled back to version ${r.published}` : `Version ${r.published} published`);
      setConfirm(null);
      qc.invalidateQueries({ queryKey: ['prompts', agent.id] }); qc.invalidateQueries({ queryKey: ['agent', agent.id] });
    },
    onError: (e) => toast.error(errorMessage(e)),
  });

  if (versions.isLoading) return <Skeleton className="h-96 rounded-xl" />;
  const canWrite = can('prompts:write');
  return (
    <div className="grid gap-4 lg:grid-cols-[300px_1fr]">
      <Card className="h-fit">
        <CardHeader title="Version history" description={`${versions.data?.length} versions`} />
        <ul className="divide-y divide-line">
          {versions.data?.map((v) => (
            <li key={v.id}>
              <button onClick={() => { setSelected(v.id); setDraft(null); }} className={cn('w-full px-4 py-3 text-left hover:bg-zinc-50', current?.id === v.id && 'bg-brand-50/50')}>
                <div className="flex items-center gap-2">
                  <span className="text-[13.5px] font-semibold">v{v.version}</span>
                  <StatusBadge status={v.status} />
                  {v.is_active && <Badge tone="violet">Live</Badge>}
                </div>
                <p className="mt-1 truncate text-[12.5px] text-ink-2">{v.change_note || 'No change note'}</p>
                <p className="mt-0.5 text-[11.5px] text-ink-3">{v.author ?? 'system'} · {timeAgo(v.created_at)} · <span className="font-mono">{v.content_hash.slice(0, 7)}</span></p>
              </button>
            </li>
          ))}
        </ul>
      </Card>
      <div className="space-y-4">
        <Card>
          <CardHeader title={draft !== null ? 'New version (unsaved)' : `Version ${current?.version}`}
            description={draft !== null ? 'Editing creates a new immutable version — existing versions never change.' : current?.is_active ? 'This version is live for new executions.' : 'Not live. Publish it to make it active (publishing an older version is a rollback).'}
            action={draft === null && current && !current.is_active && can('prompts:publish') && (
              <Button size="sm" variant={current.version < (active?.version ?? 0) ? 'secondary' : 'primary'} onClick={() => setConfirm(current)}>
                {current.version < (active?.version ?? 0) ? <><RotateCcw className="h-3.5 w-3.5" />Roll back to v{current.version}</> : <><Upload className="h-3.5 w-3.5" />Publish v{current.version}</>}
              </Button>
            )} />
          <div className="space-y-3 p-5">
            <Textarea rows={12} className="font-mono text-[12.5px]" value={editorText} readOnly={!canWrite} onChange={(e) => setDraft(e.target.value)} aria-label="System prompt" />
            {draft !== null && (
              <>
                <div><Label htmlFor="note" hint="recommended">Change note</Label><Input id="note" value={note} onChange={(e) => setNote(e.target.value)} placeholder="What changed and why?" /></div>
                <div className="flex justify-end gap-2">
                  <Button variant="ghost" onClick={() => setDraft(null)}>Discard</Button>
                  <Button variant="secondary" onClick={() => save.mutate(false)} loading={save.isPending && save.variables === false}>Save draft</Button>
                  {can('prompts:publish') && <Button onClick={() => save.mutate(true)} loading={save.isPending && save.variables === true}>Save & publish</Button>}
                </div>
              </>
            )}
          </div>
        </Card>
        {(draftDiff ?? diff) && (
          <Card>
            <CardHeader title="Review changes" description={`Compared with live version v${active?.version}`} />
            <pre className="overflow-x-auto p-4 font-mono text-[12px] leading-relaxed">
              {(draftDiff ?? diff)!.map((l, i) => (
                <div key={i} className={cn('px-2', l.type === 'add' && 'bg-emerald-50 text-emerald-800', l.type === 'del' && 'bg-red-50 text-red-700 line-through decoration-red-300')}>
                  <span className="mr-2 select-none text-ink-3">{l.type === 'add' ? '+' : l.type === 'del' ? '−' : ' '}</span>{l.text || ' '}
                </div>
              ))}
            </pre>
          </Card>
        )}
      </div>
      <ConfirmDialog open={!!confirm} onOpenChange={(o) => !o && setConfirm(null)} title={confirm && active && confirm.version < active.version ? `Roll back to v${confirm?.version}?` : `Publish v${confirm?.version}?`}
        description="New executions will immediately use this prompt version. The change is recorded in the audit log." confirmLabel="Publish" loading={publish.isPending} onConfirm={() => publish.mutate(confirm)} />
    </div>
  );
}

function Runs({ agentId }: { agentId: string }) {
  const q = useQuery({ queryKey: ['executions', 'agent', agentId], queryFn: () => api.get<any[]>(`/executions?agentId=${agentId}&pageSize=25`) });
  if (q.isLoading) return <Skeleton className="h-64 rounded-xl" />;
  return (
    <Card>
      {q.data!.length === 0 ? <EmptyState title="No runs yet" /> : (
        <Table>
          <thead><tr><Th>Input</Th><Th>Status</Th><Th className="text-right">Tokens</Th><Th className="text-right">Cost</Th><Th className="text-right">Duration</Th><Th>When</Th></tr></thead>
          <tbody>
            {q.data!.map((e) => (
              <tr key={e.id} className="hover:bg-zinc-50">
                <Td><Link href={`/executions/${e.id}`} className="hover:underline">{truncate(e.input, 70)}</Link></Td>
                <Td><StatusBadge status={e.status} /></Td>
                <Td className="tabular text-right">{fmtNum(e.total_tokens)}</Td>
                <Td className="tabular text-right">{fmtUsd(e.cost_usd, 5)}</Td>
                <Td className="tabular text-right">{fmtMs(e.duration_ms)}</Td>
                <Td className="text-ink-3">{fmtDate(e.created_at)}</Td>
              </tr>
            ))}
          </tbody>
        </Table>
      )}
    </Card>
  );
}

function AgentDetail() {
  const { id } = useParams<{ id: string }>();
  const sp = useSearchParams();
  const router = useRouter();
  const { can } = useAuth();
  const qc = useQueryClient();
  const [tab, setTab] = useState<Tab>((sp.get('tab') as Tab) ?? 'run');
  const q = useQuery({ queryKey: ['agent', id], queryFn: () => api.get(`/agents/${id}`) });
  const update = useMutation({
    mutationFn: (v: AgentFormValues) => { const { system_prompt: _s, ...rest } = v; return api.patch(`/agents/${id}`, rest); },
    onSuccess: () => { toast.success('Agent saved'); qc.invalidateQueries({ queryKey: ['agent', id] }); qc.invalidateQueries({ queryKey: ['agents'] }); },
    onError: (e) => toast.error(errorMessage(e)),
  });
  const a = q.data;
  const changeTab = (t: Tab) => { setTab(t); router.replace(`/agents/${id}?tab=${t}`, { scroll: false }); };

  return (
    <>
      <Link href="/agents" className="mb-3 inline-flex items-center gap-1 text-[13px] text-ink-3 hover:text-ink"><ArrowLeft className="h-3.5 w-3.5" />Agents</Link>
      {q.isError ? <Card><ErrorState error={q.error} onRetry={() => q.refetch()} /></Card> : !a ? <Skeleton className="h-40 rounded-xl" /> : (
        <>
          <div className="mb-5 flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
            <div className="flex items-start gap-3">
              <div className="flex h-11 w-11 items-center justify-center rounded-xl border border-line bg-white"><Bot className="h-5 w-5 text-ink-2" /></div>
              <div>
                <h1 className="text-[20px] font-semibold tracking-tight">{a.name}</h1>
                <p className="text-[13.5px] text-ink-3">{a.description || 'No description'}</p>
                <div className="mt-2 flex flex-wrap gap-1.5">
                  <Badge tone={a.is_active ? 'green' : 'gray'} dot>{a.is_active ? 'Active' : 'Inactive'}</Badge>
                  <Badge tone="violet">Prompt v{a.prompt_version}</Badge>
                  <Badge><Cpu className="h-3 w-3" />{a.provider} / {a.model}</Badge>
                  <Badge><Clock className="h-3 w-3" />≤ {a.max_steps} steps</Badge>
                  <Badge><Coins className="h-3 w-3" />≤ {fmtNum(a.token_limit)} tokens</Badge>
                  {a.tools.map((t: any) => <Badge key={t.id} tone={t.requires_approval ? 'amber' : 'gray'}>{t.name}</Badge>)}
                </div>
              </div>
            </div>
          </div>
          <div className="mb-4">
            <Tabs value={tab} onChange={changeTab} items={[
              { value: 'run', label: 'Playground', icon: <Play className="h-3.5 w-3.5" /> },
              { value: 'config', label: 'Configuration', icon: <Settings2 className="h-3.5 w-3.5" /> },
              { value: 'prompts', label: 'Prompts', icon: <FileText className="h-3.5 w-3.5" /> },
              { value: 'runs', label: 'Runs', icon: <History className="h-3.5 w-3.5" />, count: a.execution_count },
            ]} />
          </div>
          {tab === 'run' && <Playground agent={a} />}
          {tab === 'config' && (can('agents:write') ? (
            <AgentForm key={a.updated_at} mode="edit" submitting={update.isPending} onSubmit={(v) => update.mutate(v)}
              initial={{ name: a.name, description: a.description, provider: a.provider, model: a.model, temperature: Number(a.temperature), max_steps: a.max_steps, token_limit: a.token_limit, is_active: a.is_active, tool_ids: a.tools.map((t: any) => t.id), document_ids: a.documents.map((d: any) => d.id) }} />
          ) : <Card><EmptyState title="Read-only" description="Your role can view but not edit agent configuration." /></Card>)}
          {tab === 'prompts' && <Prompts agent={a} />}
          {tab === 'runs' && <Runs agentId={a.id} />}
        </>
      )}
    </>
  );
}

export default function Page() {
  return <Suspense fallback={<Skeleton className="h-40 rounded-xl" />}><AgentDetail /></Suspense>;
}
