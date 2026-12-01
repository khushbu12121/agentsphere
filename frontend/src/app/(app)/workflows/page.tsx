'use client';
import Link from 'next/link';
import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ChevronRight, Plus, Trash2, Workflow } from 'lucide-react';
import { toast } from 'sonner';
import { api, errorMessage } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { cn, timeAgo } from '@/lib/utils';
import { STEP_META } from '@/components/workflow-editor';
import { Badge, Button, Card, ConfirmDialog, EmptyState, ErrorState, PageHeader, Skeleton, StatusBadge } from '@/components/ui';

export default function WorkflowsPage() {
  const { can } = useAuth();
  const qc = useQueryClient();
  const [toDelete, setToDelete] = useState<any>(null);
  const q = useQuery({ queryKey: ['workflows'], queryFn: () => api.get<any[]>('/workflows') });
  const del = useMutation({
    mutationFn: (id: string) => api.del(`/workflows/${id}`),
    onSuccess: () => { toast.success('Workflow deleted'); setToDelete(null); qc.invalidateQueries({ queryKey: ['workflows'] }); },
    onError: (e) => toast.error(errorMessage(e)),
  });
  return (
    <>
      <PageHeader title="Workflows" description="Chain agents, tools, conditions and human approvals into repeatable automations." icon={<Workflow className="h-4 w-4" />}
        actions={can('workflows:write') && <Link href="/workflows/new"><Button><Plus className="h-4 w-4" />New workflow</Button></Link>} />
      {q.isError ? <Card><ErrorState error={q.error} onRetry={() => q.refetch()} /></Card> : q.isLoading ? <div className="space-y-3">{Array.from({ length: 3 }).map((_, i) => <Skeleton key={i} className="h-28 rounded-xl" />)}</div> :
        q.data!.length === 0 ? <Card><EmptyState icon={<Workflow className="h-5 w-5" />} title="No workflows yet" description="Start with Start → Agent → End and grow from there." action={can('workflows:write') && <Link href="/workflows/new"><Button>Create workflow</Button></Link>} /></Card> : (
          <div className="space-y-3">
            {q.data!.map((w) => (
              <Card key={w.id} className="p-4 transition-shadow hover:shadow-md">
                <div className="flex flex-col gap-3 md:flex-row md:items-center">
                  <Link href={`/workflows/${w.id}`} className="min-w-0 flex-1">
                    <div className="flex items-center gap-2"><p className="text-[14.5px] font-semibold hover:underline">{w.name}</p><Badge>v{w.version}</Badge>{w.last_status && <StatusBadge status={w.last_status} />}</div>
                    <p className="mt-0.5 text-[13px] text-ink-3">{w.description || 'No description'}</p>
                    <div className="mt-3 flex flex-wrap items-center gap-1">
                      {(w.step_types ?? []).map((t: string, i: number) => {
                        const M = STEP_META[t as keyof typeof STEP_META];
                        return (
                          <span key={i} className="flex items-center gap-1">
                            {i > 0 && <ChevronRight className="h-3 w-3 text-ink-3" />}
                            <span className={cn('inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[11.5px] font-medium', M.color)}><M.icon className="h-3 w-3" />{M.label}</span>
                          </span>
                        );
                      })}
                    </div>
                  </Link>
                  <div className="flex items-center gap-4 text-[12.5px] text-ink-3">
                    <span className="tabular">{w.run_count} runs</span>
                    <span>updated {timeAgo(w.updated_at)}</span>
                    {can('workflows:write') && <Button size="icon" variant="ghost" onClick={() => setToDelete(w)} aria-label="Delete workflow"><Trash2 className="h-3.5 w-3.5 text-red-600" /></Button>}
                  </div>
                </div>
              </Card>
            ))}
          </div>
        )}
      <ConfirmDialog open={!!toDelete} onOpenChange={(o) => !o && setToDelete(null)} title={`Delete ${toDelete?.name}?`} destructive confirmLabel="Delete" loading={del.isPending}
        description="The workflow definition is removed. Past runs remain in the execution log." onConfirm={() => del.mutate(toDelete.id)} />
    </>
  );
}
