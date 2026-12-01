'use client';
import Link from 'next/link';
import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Bot, MoreHorizontal, Play, Plus, Search, Trash2 } from 'lucide-react';
import { toast } from 'sonner';
import { api, errorMessage } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { fmtNum, timeAgo } from '@/lib/utils';
import { Badge, Button, Card, ConfirmDialog, EmptyState, ErrorState, Input, PageHeader, Select, Skeleton, Switch } from '@/components/ui';

export default function AgentsPage() {
  const { can } = useAuth();
  const qc = useQueryClient();
  const [search, setSearch] = useState('');
  const [status, setStatus] = useState('');
  const [toDelete, setToDelete] = useState<any>(null);
  const [menu, setMenu] = useState<string | null>(null);
  const q = useQuery({
    queryKey: ['agents', search, status],
    queryFn: () => api.get<any[]>(`/agents?pageSize=100&search=${encodeURIComponent(search)}&status=${status}`),
  });
  const toggle = useMutation({
    mutationFn: (a: any) => api.patch(`/agents/${a.id}`, { is_active: !a.is_active }),
    onSuccess: (a: any) => { toast.success(`${a.name} ${a.is_active ? 'activated' : 'deactivated'}`); qc.invalidateQueries({ queryKey: ['agents'] }); },
    onError: (e) => toast.error(errorMessage(e)),
  });
  const del = useMutation({
    mutationFn: (id: string) => api.del(`/agents/${id}`),
    onSuccess: () => { toast.success('Agent deleted'); setToDelete(null); qc.invalidateQueries({ queryKey: ['agents'] }); },
    onError: (e) => toast.error(errorMessage(e)),
  });
  const canWrite = can('agents:write');

  return (
    <>
      <PageHeader title="Agents" description="Configure prompts, models, tools and knowledge for each agent." icon={<Bot className="h-4 w-4" />}
        actions={canWrite && <Link href="/agents/new"><Button><Plus className="h-4 w-4" />New agent</Button></Link>} />
      <div className="mb-4 flex flex-col gap-2 sm:flex-row">
        <div className="relative flex-1 sm:max-w-xs">
          <Search className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-ink-3" />
          <Input className="pl-9" placeholder="Search agents…" value={search} onChange={(e) => setSearch(e.target.value)} aria-label="Search agents" />
        </div>
        <Select className="sm:w-40" value={status} onChange={(e) => setStatus(e.target.value)} aria-label="Filter by status">
          <option value="">All statuses</option><option value="active">Active</option><option value="inactive">Inactive</option>
        </Select>
      </div>

      {q.isError ? <Card><ErrorState error={q.error} onRetry={() => q.refetch()} /></Card> : q.isLoading ? (
        <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">{Array.from({ length: 6 }).map((_, i) => <Skeleton key={i} className="h-44 rounded-xl" />)}</div>
      ) : q.data!.length === 0 ? (
        <Card><EmptyState icon={<Bot className="h-5 w-5" />} title={search || status ? 'No agents match your filters' : 'No agents yet'} description="Agents combine a system prompt, a model, allowlisted tools and knowledge." action={canWrite && !search && <Link href="/agents/new"><Button>Create your first agent</Button></Link>} /></Card>
      ) : (
        <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
          {q.data!.map((a) => (
            <Card key={a.id} className="group relative flex flex-col p-4 transition-shadow hover:shadow-md">
              <div className="flex items-start justify-between gap-2">
                <Link href={`/agents/${a.id}`} className="flex min-w-0 items-center gap-2.5">
                  <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-line bg-zinc-50"><Bot className="h-4 w-4 text-ink-2" /></div>
                  <div className="min-w-0">
                    <p className="truncate text-[14px] font-semibold group-hover:underline">{a.name}</p>
                    <p className="text-[12px] text-ink-3">{a.provider} · {a.model}</p>
                  </div>
                </Link>
                <div className="flex items-center gap-1">
                  <Switch checked={a.is_active} onChange={() => toggle.mutate(a)} disabled={!canWrite || toggle.isPending} label={`Toggle ${a.name}`} />
                  {canWrite && (
                    <div className="relative">
                      <button onClick={() => setMenu(menu === a.id ? null : a.id)} className="rounded-md p-1 text-ink-3 hover:bg-zinc-100" aria-label="More actions"><MoreHorizontal className="h-4 w-4" /></button>
                      {menu === a.id && (
                        <div className="absolute right-0 z-10 mt-1 w-36 rounded-lg border border-line bg-white p-1 shadow-lg" onMouseLeave={() => setMenu(null)}>
                          <Link href={`/agents/${a.id}`} className="block rounded-md px-2 py-1.5 text-[13px] hover:bg-zinc-50">Edit</Link>
                          <button onClick={() => { setToDelete(a); setMenu(null); }} className="flex w-full items-center gap-1.5 rounded-md px-2 py-1.5 text-left text-[13px] text-red-600 hover:bg-red-50"><Trash2 className="h-3.5 w-3.5" />Delete</button>
                        </div>
                      )}
                    </div>
                  )}
                </div>
              </div>
              <p className="mt-3 line-clamp-2 min-h-[38px] text-[13px] text-ink-2">{a.description || <span className="text-ink-3">No description</span>}</p>
              <div className="mt-3 flex flex-wrap gap-1.5">
                <Badge tone={a.is_active ? 'green' : 'gray'} dot>{a.is_active ? 'Active' : 'Inactive'}</Badge>
                <Badge tone="violet">Prompt v{a.prompt_version}</Badge>
                <Badge>{a.tool_count} tools</Badge>
                <Badge>≤ {a.max_steps} steps</Badge>
              </div>
              <div className="mt-4 flex items-center justify-between border-t border-line pt-3 text-[12px] text-ink-3">
                <span className="tabular">{fmtNum(a.execution_count)} runs · last {timeAgo(a.last_run_at)}</span>
                <Link href={`/agents/${a.id}?tab=run`} className="inline-flex items-center gap-1 font-medium text-ink hover:underline"><Play className="h-3 w-3" />Run</Link>
              </div>
            </Card>
          ))}
        </div>
      )}
      <ConfirmDialog open={!!toDelete} onOpenChange={(o) => !o && setToDelete(null)} title={`Delete ${toDelete?.name}?`} destructive confirmLabel="Delete agent" loading={del.isPending}
        description="The agent, its prompt versions and tool assignments will be permanently removed. Past executions stay in the log." onConfirm={() => del.mutate(toDelete.id)} />
    </>
  );
}
