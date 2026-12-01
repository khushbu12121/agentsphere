'use client';
import Link from 'next/link';
import { useQuery } from '@tanstack/react-query';
import { Activity, ArrowRight, BookOpen, Bot, CheckCircle2, Coins, Cpu, ShieldCheck } from 'lucide-react';
import { api } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { fmtCompact, fmtNum, fmtUsd, timeAgo, truncate } from '@/lib/utils';
import { Button, Card, CardHeader, EmptyState, ErrorState, PageHeader, Skeleton, Stat, StatusBadge } from '@/components/ui';
import { StatusBars, TrendArea } from '@/components/charts';

const ACTION_LABEL: Record<string, string> = {
  'agent.created': 'created agent', 'agent.updated': 'updated agent', 'agent.deleted': 'deleted agent', 'agent.activated': 'activated agent', 'agent.deactivated': 'deactivated agent',
  'prompt.published': 'published a prompt version', 'prompt.rolled_back': 'rolled back a prompt', 'prompt.version_created': 'drafted a prompt version',
  'tool.enabled': 'enabled a tool', 'tool.disabled': 'disabled a tool', 'tool.config_updated': 'changed tool config',
  'document.uploaded': 'uploaded', 'document.deleted': 'deleted a document', 'document.reindexed': 're-indexed a document',
  'workflow.created': 'created workflow', 'workflow.updated': 'updated workflow', 'execution.started': 'started an execution',
  'approval.approved': 'approved an action', 'approval.rejected': 'rejected an action', 'organization.created': 'created the organization',
};

export default function DashboardPage() {
  const { me, can } = useAuth();
  const q = useQuery({ queryKey: ['dashboard'], queryFn: () => api.get('/dashboard/summary'), refetchInterval: 20000 });
  const s = q.data?.stats;

  return (
    <>
      <PageHeader title={`Good to see you, ${me?.user?.name?.split(' ')[0] ?? 'there'}`} description={`${me?.organization.name} · overview of agents, runs and spend`}
        actions={<><Link href="/executions"><Button variant="secondary">View executions</Button></Link>{can('agents:write') && <Link href="/agents/new"><Button>New agent</Button></Link>}</>} />

      {q.isError ? <Card><ErrorState error={q.error} onRetry={() => q.refetch()} /></Card> : (
        <>
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            {!s ? Array.from({ length: 8 }).map((_, i) => <Skeleton key={i} className="h-[98px] rounded-xl" />) : (
              <>
                <Stat label="Agents" value={fmtNum(s.total_agents)} sub={`${s.active_agents} active`} icon={<Bot className="h-4 w-4" />} />
                <Stat label="Executions" value={fmtNum(s.total_executions)} sub="all time" icon={<Activity className="h-4 w-4" />} />
                <Stat label="Success rate" value={`${s.success_rate}%`} sub={`${s.completed} completed of ${s.finished} finished`} icon={<CheckCircle2 className="h-4 w-4" />} />
                <Stat label="Pending approvals" value={s.pending_approvals} sub={s.pending_approvals ? <Link href="/approvals" className="text-amber-700 hover:underline">Review now →</Link> : 'All clear'} icon={<ShieldCheck className="h-4 w-4" />} tone={s.pending_approvals ? 'amber' : 'default'} />
                <Stat label="Tokens used" value={fmtCompact(s.total_tokens)} sub="all time" icon={<Cpu className="h-4 w-4" />} />
                <Stat label="Estimated AI cost" value={fmtUsd(s.total_cost, 2)} sub="simulated pricing" icon={<Coins className="h-4 w-4" />} />
                <Stat label="Knowledge documents" value={s.documents} sub={`${fmtNum(s.chunks)} indexed chunks`} icon={<BookOpen className="h-4 w-4" />} />
                <Stat label="Workflows" value={s.workflows} sub="structured automations" icon={<Activity className="h-4 w-4" />} />
              </>
            )}
          </div>

          <div className="mt-4 grid gap-4 lg:grid-cols-2">
            <Card>
              <CardHeader title="Token usage" description="Last 14 days" />
              <div className="px-3 pb-3 pt-2">{q.data ? <TrendArea data={q.data.series} x="label" y="tokens" name="Tokens" /> : <Skeleton className="m-2 h-[220px]" />}</div>
            </Card>
            <Card>
              <CardHeader title="Execution activity" description="Runs per day by outcome" />
              <div className="px-3 pb-3 pt-2">{q.data ? <StatusBars data={q.data.series} x="label" /> : <Skeleton className="m-2 h-[220px]" />}</div>
            </Card>
          </div>

          <div className="mt-4 grid gap-4 lg:grid-cols-[1.4fr_1fr]">
            <Card>
              <CardHeader title="Recent executions" action={<Link href="/executions" className="inline-flex items-center gap-1 text-[12.5px] text-ink-3 hover:text-ink">View all <ArrowRight className="h-3 w-3" /></Link>} />
              {!q.data ? <div className="space-y-2 p-4">{Array.from({ length: 5 }).map((_, i) => <Skeleton key={i} className="h-10" />)}</div> :
                q.data.recent_executions.length === 0 ? <EmptyState title="No executions yet" description="Run an agent to see traces here." /> : (
                  <ul className="divide-y divide-line">
                    {q.data.recent_executions.map((e: any) => (
                      <li key={e.id}>
                        <Link href={`/executions/${e.id}`} className="flex items-center gap-3 px-5 py-3 hover:bg-zinc-50">
                          <div className="min-w-0 flex-1">
                            <p className="truncate text-[13.5px] font-medium">{e.agent_name ?? e.workflow_name ?? 'Deleted'} <span className="font-normal text-ink-3">· {e.kind}</span></p>
                            <p className="truncate text-[12.5px] text-ink-3">{truncate(e.input, 90)}</p>
                          </div>
                          <div className="hidden text-right text-[12px] text-ink-3 sm:block"><p className="tabular">{fmtNum(e.total_tokens)} tok</p><p>{timeAgo(e.created_at)}</p></div>
                          <StatusBadge status={e.status} />
                        </Link>
                      </li>
                    ))}
                  </ul>
                )}
            </Card>
            <Card>
              <CardHeader title="Recent activity" description="From the audit log" />
              {!q.data ? <div className="space-y-2 p-4">{Array.from({ length: 6 }).map((_, i) => <Skeleton key={i} className="h-8" />)}</div> : (
                <ul className="space-y-0 px-5 py-2">
                  {q.data.activity.map((a: any) => (
                    <li key={a.id} className="flex gap-3 py-2">
                      <span className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-zinc-300" />
                      <div className="min-w-0 text-[13px]">
                        <p className="text-ink-2"><span className="font-medium text-ink">{a.actor_label.split('@')[0]}</span> {ACTION_LABEL[a.action] ?? a.action}{a.metadata?.name ? <> <span className="text-ink">{a.metadata.name}</span></> : a.metadata?.filename ? <> <span className="text-ink">{a.metadata.filename}</span></> : null}</p>
                        <p className="text-[12px] text-ink-3">{timeAgo(a.created_at)}</p>
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </Card>
          </div>
        </>
      )}
    </>
  );
}
