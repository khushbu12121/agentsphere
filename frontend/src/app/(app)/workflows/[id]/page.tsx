'use client';
import Link from 'next/link';
import { useEffect, useState } from 'react';
import { useParams, useRouter } from 'next/navigation';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, ExternalLink, Play, Save, Sparkles } from 'lucide-react';
import { toast } from 'sonner';
import { api, errorMessage } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { useExecution } from '@/lib/hooks';
import { fmtNum, fmtUsd, timeAgo } from '@/lib/utils';
import { Step, WorkflowEditor } from '@/components/workflow-editor';
import { OutputBox, Timeline } from '@/components/trace';
import { Badge, Button, Card, CardHeader, EmptyState, ErrorState, Input, Label, Skeleton, StatusBadge, Textarea } from '@/components/ui';

const NEW_STEPS: Step[] = [
  { type: 'start', name: 'Start', config: {} },
  { type: 'agent', name: 'Agent', config: { agentId: '', inputTemplate: '{{input}}' } },
  { type: 'end', name: 'End', config: {} },
];

function RunPanel({ workflowId, recent }: { workflowId: string; recent: any[] }) {
  const { can } = useAuth();
  const qc = useQueryClient();
  const [input, setInput] = useState('');
  const [execId, setExecId] = useState<string | null>(null);
  const exec = useExecution(execId);
  const run = useMutation({
    mutationFn: () => api.post(`/workflows/${workflowId}/run`, { input }, { 'Idempotency-Key': `ui-${crypto.randomUUID()}` }),
    onSuccess: (e: any) => { setExecId(e.id); qc.invalidateQueries({ queryKey: ['workflow', workflowId] }); },
    onError: (e) => toast.error(errorMessage(e)),
  });
  const e = exec.data;
  return (
    <div className="space-y-4">
      <Card>
        <CardHeader title="Run workflow" />
        <div className="space-y-3 p-4">
          <Textarea rows={3} value={input} onChange={(ev) => setInput(ev.target.value)} placeholder="Workflow input…" aria-label="Workflow input" />
          <Button className="w-full" onClick={() => run.mutate()} loading={run.isPending} disabled={!input.trim() || !can('executions:run')}><Play className="h-3.5 w-3.5" />Run</Button>
        </div>
      </Card>
      <Card>
        <CardHeader title="Latest run" action={e && <StatusBadge status={e.status} />} description={e ? <Link className="inline-flex items-center gap-1 font-mono hover:underline" href={`/executions/${e.id}`}>{e.id.slice(0, 8)} <ExternalLink className="h-3 w-3" /></Link> : undefined} />
        {!e ? <EmptyState icon={<Sparkles className="h-5 w-5" />} title="Nothing run yet" description="Step-by-step results appear here." /> : (
          <div className="space-y-3 p-4">
            <div className="rounded-lg border border-line bg-zinc-50/60 p-3"><OutputBox exec={e} /></div>
            {e.status === 'waiting_approval' && <Link href="/approvals"><Button size="sm" variant="secondary">Review approval</Button></Link>}
            <p className="text-[12px] text-ink-3 tabular">{fmtNum(e.total_tokens)} tokens · {fmtUsd(e.cost_usd, 5)}</p>
            <Timeline steps={e.steps} />
          </div>
        )}
      </Card>
      {recent?.length > 0 && (
        <Card>
          <CardHeader title="Recent runs" />
          <ul className="divide-y divide-line">
            {recent.map((r) => (
              <li key={r.id}><Link href={`/executions/${r.id}`} className="flex items-center justify-between px-4 py-2.5 text-[13px] hover:bg-zinc-50"><span className="font-mono text-ink-2">{r.id.slice(0, 8)}</span><span className="text-ink-3">{timeAgo(r.created_at)}</span><StatusBadge status={r.status} /></Link></li>
            ))}
          </ul>
        </Card>
      )}
    </div>
  );
}

export default function WorkflowPage() {
  const { id } = useParams<{ id: string }>();
  const isNew = id === 'new';
  const router = useRouter();
  const qc = useQueryClient();
  const { can } = useAuth();
  const q = useQuery({ queryKey: ['workflow', id], queryFn: () => api.get(`/workflows/${id}`), enabled: !isNew });
  const [name, setName] = useState(isNew ? 'Untitled workflow' : '');
  const [description, setDescription] = useState('');
  const [steps, setSteps] = useState<Step[]>(isNew ? NEW_STEPS : []);
  const [dirty, setDirty] = useState(false);

  useEffect(() => {
    if (q.data && !dirty) {
      setName(q.data.name);
      setDescription(q.data.description);
      setSteps(q.data.steps.map((s: any) => ({ type: s.type, name: s.name, config: s.config })));
    }
  }, [q.data, dirty]);

  const save = useMutation({
    mutationFn: () => (isNew ? api.post('/workflows', { name, description, steps }) : api.put(`/workflows/${id}`, { name, description, steps })),
    onSuccess: (w: any) => {
      toast.success(isNew ? 'Workflow created' : `Saved as v${w.version}`);
      setDirty(false);
      qc.invalidateQueries({ queryKey: ['workflows'] });
      qc.setQueryData(['workflow', w.id], w);
      if (isNew) router.replace(`/workflows/${w.id}`);
    },
    onError: (e) => toast.error(errorMessage(e)),
  });
  const readOnly = !can('workflows:write');
  const edit = (fn: () => void) => { fn(); setDirty(true); };

  if (!isNew && q.isError) return <Card><ErrorState error={q.error} onRetry={() => q.refetch()} /></Card>;
  if (!isNew && !q.data) return <Skeleton className="h-96 rounded-xl" />;

  return (
    <>
      <Link href="/workflows" className="mb-3 inline-flex items-center gap-1 text-[13px] text-ink-3 hover:text-ink"><ArrowLeft className="h-3.5 w-3.5" />Workflows</Link>
      <div className="grid gap-6 xl:grid-cols-[1.5fr_1fr]">
        <div>
          <Card className="mb-4 p-4">
            <div className="grid gap-3 sm:grid-cols-[1fr_1.4fr]">
              <div><Label>Name</Label><Input value={name} disabled={readOnly} onChange={(e) => edit(() => setName(e.target.value))} /></div>
              <div><Label hint="optional">Description</Label><Input value={description} disabled={readOnly} onChange={(e) => edit(() => setDescription(e.target.value))} /></div>
            </div>
            <div className="mt-3 flex items-center justify-between">
              <div className="flex gap-1.5">{!isNew && <Badge>v{q.data.version}</Badge>}{dirty && <Badge tone="amber">Unsaved changes</Badge>}</div>
              {!readOnly && <Button onClick={() => save.mutate()} loading={save.isPending} disabled={!isNew && !dirty}><Save className="h-3.5 w-3.5" />{isNew ? 'Create workflow' : 'Save'}</Button>}
            </div>
          </Card>
          <WorkflowEditor steps={steps} readOnly={readOnly} onChange={(s) => edit(() => setSteps(s))} />
        </div>
        <div>{isNew ? <Card><EmptyState title="Save to run" description="Create the workflow first, then run it from here." /></Card> : <RunPanel workflowId={id} recent={q.data.recent_runs} />}</div>
      </div>
    </>
  );
}
