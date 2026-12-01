'use client';
import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { ScrollText } from 'lucide-react';
import { apiFetch } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { fmtDate } from '@/lib/utils';
import { Badge, Card, EmptyState, ErrorState, PageHeader, Pagination, Select, Skeleton, Table, Td, Th } from '@/components/ui';

const GROUPS = ['agent', 'prompt', 'tool', 'document', 'workflow', 'execution', 'approval', 'member', 'api_key', 'provider', 'billing', 'organization'];

export default function AuditPage() {
  const { can } = useAuth();
  const [page, setPage] = useState(1);
  const [action, setAction] = useState('');
  const q = useQuery({ queryKey: ['audit', page, action], queryFn: () => apiFetch<any[]>(`/audit-logs?page=${page}&pageSize=25&action=${action}`), enabled: can('audit:read') });
  if (!can('audit:read')) return <Card><EmptyState title="Restricted" description="Only owners and auditors can view the audit log." /></Card>;
  return (
    <>
      <PageHeader title="Audit log" description="Immutable record of important changes and decisions, with actor and request id." icon={<ScrollText className="h-4 w-4" />}
        actions={<Select className="w-48" value={action} onChange={(e) => { setAction(e.target.value); setPage(1); }} aria-label="Filter action"><option value="">All events</option>{GROUPS.map((g) => <option key={g} value={`${g}.`}>{g.replace('_', ' ')} events</option>)}</Select>} />
      <Card>
        {q.isError ? <ErrorState error={q.error} onRetry={() => q.refetch()} /> : q.isLoading ? <div className="space-y-2 p-4">{Array.from({ length: 10 }).map((_, i) => <Skeleton key={i} className="h-9" />)}</div> :
          q.data!.data.length === 0 ? <EmptyState title="No events" /> : (
            <>
              <Table>
                <thead><tr><Th>When</Th><Th>Actor</Th><Th>Action</Th><Th>Entity</Th><Th>Details</Th></tr></thead>
                <tbody>
                  {q.data!.data.map((r) => (
                    <tr key={r.id} className="align-top">
                      <Td className="whitespace-nowrap text-ink-3">{fmtDate(r.created_at)}</Td>
                      <Td className="whitespace-nowrap">{r.actor_label}</Td>
                      <Td><Badge tone={r.action.includes('rejected') || r.action.includes('deleted') || r.action.includes('revoked') ? 'red' : r.action.includes('approved') || r.action.includes('created') ? 'green' : r.action.includes('rolled_back') ? 'amber' : 'gray'}>{r.action}</Badge></Td>
                      <Td className="whitespace-nowrap text-ink-2">{r.entity_type}<p className="font-mono text-[11px] text-ink-3">{String(r.entity_id ?? '').slice(0, 13)}</p></Td>
                      <Td><code className="block max-w-[420px] whitespace-pre-wrap break-all font-mono text-[11.5px] text-ink-2">{Object.keys(r.metadata ?? {}).length ? JSON.stringify(r.metadata) : '—'}</code>{r.request_id && <p className="mt-0.5 font-mono text-[10.5px] text-ink-3">req {r.request_id.slice(0, 8)}</p>}</Td>
                    </tr>
                  ))}
                </tbody>
              </Table>
              <Pagination page={page} pageSize={25} total={q.data!.meta.total} onPage={setPage} />
            </>
          )}
      </Card>
    </>
  );
}
