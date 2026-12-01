'use client';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useMutation } from '@tanstack/react-query';
import { ArrowLeft, Bot, Square, Workflow } from 'lucide-react';
import { toast } from 'sonner';
import { api, errorMessage } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { useExecution } from '@/lib/hooks';
import { fmtDate, fmtMs, fmtNum, fmtUsd } from '@/lib/utils';
import { OutputBox, SecurityFlags, Timeline } from '@/components/trace';
import { Badge, Button, Card, CardHeader, ErrorState, Skeleton, StatusBadge, Table, Td, Th } from '@/components/ui';

function Meta({ label, children }: { label: string; children: React.ReactNode }) {
  return <div className="flex justify-between gap-3 py-1.5 text-[13px]"><span className="text-ink-3">{label}</span><span className="text-right font-medium">{children}</span></div>;
}

export default function ExecutionDetail() {
  const { id } = useParams<{ id: string }>();
  const { can } = useAuth();
  const q = useExecution(id);
  const cancel = useMutation({
    mutationFn: () => api.post(`/executions/${id}/cancel`),
    onSuccess: () => { toast.success('Cancelled'); q.refetch(); },
    onError: (e) => toast.error(errorMessage(e)),
  });
  const e = q.data;
  if (q.isError) return <Card><ErrorState error={q.error} onRetry={() => q.refetch()} /></Card>;
  if (!e) return <Skeleton className="h-96 rounded-xl" />;
  const snap = e.config_snapshot ?? {};
  const live = ['queued', 'running', 'waiting_approval'].includes(e.status);

  return (
    <>
      <Link href="/executions" className="mb-3 inline-flex items-center gap-1 text-[13px] text-ink-3 hover:text-ink"><ArrowLeft className="h-3.5 w-3.5" />Executions</Link>
      <div className="mb-5 flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div>
          <div className="flex items-center gap-2">
            {e.kind === 'agent' ? <Bot className="h-5 w-5 text-ink-3" /> : <Workflow className="h-5 w-5 text-ink-3" />}
            <h1 className="text-[20px] font-semibold tracking-tight">{e.agent_name ?? e.workflow_name ?? 'Execution'}</h1>
            <StatusBadge status={e.status} />
          </div>
          <p className="mt-1 font-mono text-[12px] text-ink-3">{e.id}</p>
        </div>
        <div className="flex gap-2">
          {e.status === 'waiting_approval' && <Link href="/approvals"><Button variant="secondary">Review approval</Button></Link>}
          {live && can('executions:run') && <Button variant="secondary" onClick={() => cancel.mutate()} loading={cancel.isPending}><Square className="h-3.5 w-3.5" />Cancel</Button>}
        </div>
      </div>

      <div className="grid gap-4 lg:grid-cols-[1.6fr_1fr]">
        <div className="space-y-4">
          <Card>
            <CardHeader title="User input" />
            <p className="whitespace-pre-wrap p-5 text-[13.5px]">{e.input}</p>
          </Card>
          <Card>
            <CardHeader title="Result" />
            <div className="p-5"><OutputBox exec={e} /></div>
          </Card>
          <Card>
            <CardHeader title="Step-by-step trace" description={`${e.steps.length} steps recorded`} />
            <div className="p-5"><Timeline steps={e.steps} /></div>
          </Card>
          {e.tool_calls.length > 0 && (
            <Card>
              <CardHeader title="Tool calls" description="Each call has an idempotency key, so retries never execute twice" />
              <Table>
                <thead><tr><Th>Tool</Th><Th>Arguments</Th><Th>Status</Th><Th className="text-right">Duration</Th></tr></thead>
                <tbody>
                  {e.tool_calls.map((t: any) => (
                    <tr key={t.id}>
                      <Td className="font-medium">{t.tool_key}</Td>
                      <Td><code className="block max-w-[340px] truncate font-mono text-[11.5px] text-ink-2">{JSON.stringify(t.arguments)}</code>{t.error && <p className="mt-0.5 text-[12px] text-red-600">{t.error}</p>}</Td>
                      <Td><StatusBadge status={t.status} /></Td>
                      <Td className="tabular text-right">{fmtMs(t.duration_ms)}</Td>
                    </tr>
                  ))}
                </tbody>
              </Table>
            </Card>
          )}
        </div>
        <div className="space-y-4">
          <Card>
            <CardHeader title="Usage" />
            <div className="grid grid-cols-2 gap-px bg-line">
              {[['Total tokens', fmtNum(e.total_tokens)], ['Est. cost', fmtUsd(e.cost_usd, 6)], ['Prompt / completion', `${fmtNum(e.prompt_tokens)} / ${fmtNum(e.completion_tokens)}`], ['Duration', fmtMs(e.duration_ms)]].map(([l, v]) => (
                <div key={l} className="bg-white p-4"><p className="text-[12px] text-ink-3">{l}</p><p className="tabular mt-0.5 text-[16px] font-semibold">{v}</p></div>
              ))}
            </div>
          </Card>
          <Card>
            <CardHeader title="Configuration snapshot" description="Captured when the run started" />
            <div className="divide-y divide-line px-5 py-2">
              <Meta label="Kind">{e.kind}</Meta>
              {e.kind === 'agent' && <>
                <Meta label="Agent">{e.agent_id ? <Link className="hover:underline" href={`/agents/${e.agent_id}`}>{e.agent_name}</Link> : 'deleted'}</Meta>
                <Meta label="Prompt version"><Badge tone="violet">v{e.prompt_version ?? snap.prompt_version}</Badge></Meta>
                <Meta label="Provider / model">{e.provider} / {e.model}</Meta>
                <Meta label="Temperature">{snap.agent?.temperature}</Meta>
                <Meta label="Steps used">{e.steps_used} / {snap.agent?.max_steps}</Meta>
                <Meta label="Token limit">{fmtNum(snap.agent?.token_limit)}</Meta>
              </>}
              {e.kind === 'workflow' && <Meta label="Workflow">{e.workflow_name} (v{snap.workflow?.version})</Meta>}
              <Meta label="Triggered by">{e.triggered_by_name ?? 'API'}</Meta>
              <Meta label="Started">{fmtDate(e.started_at ?? e.created_at)}</Meta>
              <Meta label="Finished">{fmtDate(e.finished_at)}</Meta>
            </div>
          </Card>
          {e.security_flags?.length > 0 && (
            <Card><CardHeader title="Security & reliability flags" /><div className="p-4"><SecurityFlags flags={e.security_flags} /></div></Card>
          )}
          <Card>
            <CardHeader title="Approval events" />
            {e.approvals.length === 0 ? <p className="px-5 py-4 text-[13px] text-ink-3">No approvals were required.</p> : (
              <ul className="divide-y divide-line">
                {e.approvals.map((a: any) => (
                  <li key={a.id} className="px-5 py-3">
                    <div className="flex items-center justify-between gap-2"><p className="text-[13px] font-medium">{a.title}</p><StatusBadge status={a.status} /></div>
                    <p className="mt-0.5 text-[12px] text-ink-3">{a.decided_by_name ? `${a.status} by ${a.decided_by_name} · ${fmtDate(a.decided_at)}` : `requested ${fmtDate(a.created_at)}`}</p>
                    {a.decision_note && <p className="mt-1 text-[12.5px] italic text-ink-2">“{a.decision_note}”</p>}
                  </li>
                ))}
              </ul>
            )}
          </Card>
          {e.kind === 'agent' && e.system_prompt && (
            <Card><CardHeader title={`System prompt (v${e.prompt_version})`} /><pre className="max-h-64 overflow-auto whitespace-pre-wrap p-4 font-mono text-[11.5px] text-ink-2">{e.system_prompt}</pre></Card>
          )}
          {e.children?.length > 0 && (
            <Card><CardHeader title="Child agent runs" />
              <ul className="divide-y divide-line">{e.children.map((c: any) => <li key={c.id}><Link href={`/executions/${c.id}`} className="flex justify-between px-5 py-2.5 text-[13px] hover:bg-zinc-50"><span className="font-mono">{c.id.slice(0, 8)}</span><StatusBadge status={c.status} /></Link></li>)}</ul>
            </Card>
          )}
        </div>
      </div>
    </>
  );
}
