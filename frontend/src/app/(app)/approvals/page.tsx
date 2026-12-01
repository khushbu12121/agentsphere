'use client';
import Link from 'next/link';
import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Check, Hand, ShieldCheck, X } from 'lucide-react';
import { toast } from 'sonner';
import { api, errorMessage } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { fmtDate, timeAgo, truncate } from '@/lib/utils';
import { Button, Card, Dialog, EmptyState, ErrorState, Label, PageHeader, Skeleton, StatusBadge, Tabs, Textarea } from '@/components/ui';

export default function ApprovalsPage() {
  const { can } = useAuth();
  const qc = useQueryClient();
  const [tab, setTab] = useState<'pending' | 'all'>('pending');
  const [decide, setDecide] = useState<{ a: any; decision: 'approve' | 'reject' } | null>(null);
  const [note, setNote] = useState('');
  const q = useQuery({ queryKey: ['approvals', tab], queryFn: () => api.get<any[]>(`/approvals?status=${tab}`), refetchInterval: 10000 });
  const m = useMutation({
    mutationFn: () => api.post(`/approvals/${decide!.a.id}/decision`, { decision: decide!.decision, note: note || undefined }),
    onSuccess: (r: any) => {
      toast.success(decide!.decision === 'approve' ? `Approved — execution is now ${r.execution.status.replace('_', ' ')}` : 'Rejected — execution terminated');
      setDecide(null); setNote('');
      qc.invalidateQueries({ queryKey: ['approvals'] });
      qc.invalidateQueries({ queryKey: ['dashboard'] });
    },
    onError: (e) => { toast.error(errorMessage(e)); qc.invalidateQueries({ queryKey: ['approvals'] }); },
  });

  return (
    <>
      <PageHeader title="Approvals" description="Sensitive actions pause here until a human approves or rejects them." icon={<ShieldCheck className="h-4 w-4" />} />
      <div className="mb-4"><Tabs value={tab} onChange={setTab} items={[{ value: 'pending', label: 'Pending' }, { value: 'all', label: 'History' }]} /></div>
      {q.isError ? <Card><ErrorState error={q.error} onRetry={() => q.refetch()} /></Card> : q.isLoading ? <div className="space-y-3">{Array.from({ length: 3 }).map((_, i) => <Skeleton key={i} className="h-36 rounded-xl" />)}</div> :
        q.data!.length === 0 ? <Card><EmptyState icon={<Hand className="h-5 w-5" />} title={tab === 'pending' ? 'Nothing waiting for approval' : 'No approval history yet'} description="Ask the Customer Support Assistant to email a customer to see this in action." /></Card> : (
          <div className="space-y-3">
            {q.data!.map((a) => (
              <Card key={a.id} className={a.status === 'pending' ? 'border-amber-200' : ''}>
                <div className="flex flex-col gap-4 p-5 md:flex-row">
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2"><p className="text-[14.5px] font-semibold">{a.title}</p><StatusBadge status={a.status} /></div>
                    <p className="mt-1 text-[13px] text-ink-2">{a.reason}</p>
                    <p className="mt-2 text-[12.5px] text-ink-3">
                      {a.kind === 'agent' ? 'Agent' : 'Workflow'} <b className="font-medium text-ink-2">{a.agent_name ?? a.workflow_name}</b> · requested {timeAgo(a.created_at)} ·{' '}
                      <Link href={`/executions/${a.execution_id}`} className="underline-offset-2 hover:underline">view trace</Link>
                    </p>
                    <p className="mt-1 text-[12.5px] text-ink-3">Request: “{truncate(a.execution_input, 140)}”</p>
                    {a.status !== 'pending' && <p className="mt-2 text-[12.5px] text-ink-2">{a.status} by {a.decided_by_name ?? 'system'} · {fmtDate(a.decided_at)}{a.decision_note && <> — “{a.decision_note}”</>}</p>}
                  </div>
                  <div className="md:w-[340px]">
                    <p className="mb-1 text-[11.5px] font-medium uppercase tracking-wide text-ink-3">Action payload</p>
                    <pre className="max-h-40 overflow-auto rounded-lg border border-line bg-zinc-50 p-3 font-mono text-[11.5px] text-ink-2">{JSON.stringify(a.payload, null, 2)}</pre>
                    {a.status === 'pending' && can('approvals:decide') && (
                      <div className="mt-3 flex justify-end gap-2">
                        <Button variant="secondary" onClick={() => setDecide({ a, decision: 'reject' })}><X className="h-3.5 w-3.5" />Reject</Button>
                        <Button onClick={() => setDecide({ a, decision: 'approve' })}><Check className="h-3.5 w-3.5" />Approve</Button>
                      </div>
                    )}
                    {a.status === 'pending' && !can('approvals:decide') && <p className="mt-2 text-[12px] text-ink-3">Your role cannot decide approvals.</p>}
                  </div>
                </div>
              </Card>
            ))}
          </div>
        )}
      <Dialog open={!!decide} onOpenChange={(o) => !o && setDecide(null)} title={decide?.decision === 'approve' ? 'Approve this action?' : 'Reject this action?'}
        description={decide?.decision === 'approve' ? 'The execution resumes and the action runs (sandboxed).' : 'The execution is terminated and the action never runs.'} size="sm"
        footer={<><Button variant="secondary" onClick={() => setDecide(null)}>Cancel</Button><Button variant={decide?.decision === 'reject' ? 'danger' : 'primary'} loading={m.isPending} onClick={() => m.mutate()}>{decide?.decision === 'approve' ? 'Approve' : 'Reject'}</Button></>}>
        <Label htmlFor="note" hint="optional">Note for the audit log</Label>
        <Textarea id="note" rows={3} value={note} onChange={(e) => setNote(e.target.value)} />
      </Dialog>
    </>
  );
}
