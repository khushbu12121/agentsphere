'use client';
import Link from 'next/link';
import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Activity, Search, ShieldAlert } from 'lucide-react';
import { api, apiFetch } from '@/lib/api';
import { fmtDate, fmtMs, fmtNum, fmtUsd, truncate } from '@/lib/utils';
import { Badge, Card, EmptyState, ErrorState, Input, PageHeader, Pagination, Select, Skeleton, StatusBadge, Table, Td, Th } from '@/components/ui';

export default function ExecutionsPage() {
  const [page, setPage] = useState(1);
  const [status, setStatus] = useState('');
  const [kind, setKind] = useState('');
  const [agentId, setAgentId] = useState('');
  const [search, setSearch] = useState('');
  const agents = useQuery({ queryKey: ['agents', 'all'], queryFn: () => api.get<any[]>('/agents?pageSize=100') });
  const q = useQuery({
    queryKey: ['executions', page, status, kind, agentId, search],
    queryFn: () => apiFetch<any[]>(`/executions?page=${page}&pageSize=20&status=${status}&kind=${kind}&agentId=${agentId}&search=${encodeURIComponent(search)}`),
    refetchInterval: (query) => ((query.state.data as any)?.data?.some((e: any) => ['queued', 'running'].includes(e.status)) ? 2000 : false),
  });
  const reset = (fn: () => void) => { fn(); setPage(1); };

  return (
    <>
      <PageHeader title="Executions" description="Every agent and workflow run with its trace, tokens, cost and security flags." icon={<Activity className="h-4 w-4" />} />
      <Card>
        <div className="flex flex-col gap-2 border-b border-line p-3 md:flex-row">
          <div className="relative md:w-64"><Search className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-ink-3" /><Input className="pl-9" placeholder="Search input…" value={search} onChange={(e) => reset(() => setSearch(e.target.value))} aria-label="Search executions" /></div>
          <Select className="md:w-48" value={status} onChange={(e) => reset(() => setStatus(e.target.value))} aria-label="Status">
            <option value="">All statuses</option>{['queued', 'running', 'completed', 'failed', 'cancelled', 'waiting_approval'].map((s) => <option key={s} value={s}>{s.replace('_', ' ')}</option>)}
          </Select>
          <Select className="md:w-36" value={kind} onChange={(e) => reset(() => setKind(e.target.value))} aria-label="Kind"><option value="">Agents & workflows</option><option value="agent">Agent runs</option><option value="workflow">Workflow runs</option></Select>
          <Select className="md:w-56" value={agentId} onChange={(e) => reset(() => setAgentId(e.target.value))} aria-label="Agent"><option value="">All agents</option>{agents.data?.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}</Select>
        </div>
        {q.isError ? <ErrorState error={q.error} onRetry={() => q.refetch()} /> : q.isLoading ? <div className="space-y-2 p-4">{Array.from({ length: 8 }).map((_, i) => <Skeleton key={i} className="h-10" />)}</div> :
          q.data!.data.length === 0 ? <EmptyState title="No executions match" description="Try clearing filters, or run an agent from its Playground." /> : (
            <>
              <Table>
                <thead><tr><Th>Run</Th><Th>Input</Th><Th>Status</Th><Th className="text-right">Tokens</Th><Th className="text-right">Cost</Th><Th className="text-right">Duration</Th><Th>Started</Th></tr></thead>
                <tbody>
                  {q.data!.data.map((e) => (
                    <tr key={e.id} className="cursor-pointer hover:bg-zinc-50">
                      <Td>
                        <Link href={`/executions/${e.id}`} className="block">
                          <p className="font-medium hover:underline">{e.agent_name ?? e.workflow_name ?? 'Deleted'}</p>
                          <p className="font-mono text-[11.5px] text-ink-3">{e.kind} · {e.id.slice(0, 8)}</p>
                        </Link>
                      </Td>
                      <Td className="max-w-[320px]"><Link href={`/executions/${e.id}`} className="block truncate text-ink-2">{truncate(e.input, 80)}</Link>
                        {e.security_flags?.filter((f: string) => f !== 'provider_fallback').length > 0 && <Badge tone="amber" className="mt-1"><ShieldAlert className="h-3 w-3" />{e.security_flags.filter((f: string) => f !== 'provider_fallback').length} security flag(s)</Badge>}
                      </Td>
                      <Td><StatusBadge status={e.status} /></Td>
                      <Td className="tabular text-right">{fmtNum(e.total_tokens)}</Td>
                      <Td className="tabular text-right">{fmtUsd(e.cost_usd, 5)}</Td>
                      <Td className="tabular text-right">{fmtMs(e.duration_ms)}</Td>
                      <Td className="whitespace-nowrap text-ink-3">{fmtDate(e.created_at)}</Td>
                    </tr>
                  ))}
                </tbody>
              </Table>
              <Pagination page={page} pageSize={20} total={q.data!.meta.total} onPage={setPage} />
            </>
          )}
      </Card>
    </>
  );
}
