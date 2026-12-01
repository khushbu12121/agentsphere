'use client';
import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { AlertTriangle, BarChart3, Check, CreditCard } from 'lucide-react';
import { toast } from 'sonner';
import { api, errorMessage } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { cn, fmtCompact, fmtNum, fmtUsd } from '@/lib/utils';
import { HBars, TrendArea } from '@/components/charts';
import { Badge, Button, Card, CardHeader, ConfirmDialog, ErrorState, PageHeader, Progress, Select, Skeleton, Table, Td, Th } from '@/components/ui';

export default function UsagePage() {
  const { can } = useAuth();
  const qc = useQueryClient();
  const [days, setDays] = useState(30);
  const [metric, setMetric] = useState<'tokens' | 'cost_usd' | 'executions'>('tokens');
  const [plan, setPlan] = useState<string | null>(null);
  const summary = useQuery({ queryKey: ['usage', 'summary'], queryFn: () => api.get('/usage/summary') });
  const series = useQuery({ queryKey: ['usage', 'ts', days], queryFn: () => api.get<any[]>(`/usage/timeseries?days=${days}`) });
  const byAgent = useQuery({ queryKey: ['usage', 'agents'], queryFn: () => api.get<any[]>('/usage/by-agent') });
  const plans = useQuery({ queryKey: ['plans'], queryFn: () => api.get<any[]>('/billing/plans') });
  const invoices = useQuery({ queryKey: ['invoices'], queryFn: () => api.get<any[]>('/billing/invoices') });
  const change = useMutation({
    mutationFn: (p: string) => api.post('/billing/plan', { plan: p }),
    onSuccess: () => { toast.success('Plan changed (simulated — no payment taken)'); setPlan(null); qc.invalidateQueries({ queryKey: ['usage'] }); qc.invalidateQueries({ queryKey: ['invoices'] }); },
    onError: (e) => toast.error(errorMessage(e)),
  });
  const s = summary.data;
  const fmtMetric = metric === 'cost_usd' ? (v: number) => fmtUsd(v, 3) : (v: number) => fmtCompact(v);

  return (
    <>
      <PageHeader title="Usage & billing" description="Token usage, estimated cost and quotas. Billing is simulated — no real payments." icon={<BarChart3 className="h-4 w-4" />} />
      {summary.isError ? <Card><ErrorState error={summary.error} onRetry={() => summary.refetch()} /></Card> : !s ? <Skeleton className="h-40 rounded-xl" /> : (
        <>
          {s.limit_status !== 'ok' && (
            <div className={cn('mb-4 flex items-start gap-2 rounded-xl border px-4 py-3 text-[13px]', s.limit_status === 'exceeded' ? 'border-red-200 bg-red-50 text-red-800' : 'border-amber-200 bg-amber-50 text-amber-800')}>
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
              {s.limit_status === 'exceeded' ? 'A monthly limit has been reached — new executions are blocked by the API until the limit is raised or the month resets.' : 'You have used more than 80% of a monthly limit.'}
            </div>
          )}
          <div className="grid gap-4 lg:grid-cols-[1fr_1.6fr]">
            <Card>
              <CardHeader title={<span className="flex items-center gap-2">{s.plan.label} plan <Badge tone="violet">{fmtUsd(s.plan.price_usd, 0)}/mo</Badge></span>} description={`Period started ${new Date(s.plan.period_start).toLocaleDateString()}`} />
              <div className="space-y-4 p-5">
                {[['Executions', s.quota.executions, fmtNum], ['Tokens', s.quota.tokens, fmtCompact], ['Spend', s.quota.cost, (v: number) => fmtUsd(v, 2)]].map(([label, qd, f]: any) => (
                  <div key={label}>
                    <div className="mb-1.5 flex justify-between text-[13px]"><span className="font-medium">{label}</span><span className="tabular text-ink-3">{f(qd.used)} / {f(qd.limit)} <span className="text-ink-2">({qd.pct}%)</span></span></div>
                    <Progress value={qd.pct} />
                  </div>
                ))}
                <p className="text-[12px] text-ink-3">Limits are enforced server-side before an execution is created (HTTP 429 when exceeded). Each agent also has its own step and token limits.</p>
              </div>
            </Card>
            <Card>
              <CardHeader title="Usage over time" action={
                <div className="flex gap-2">
                  <Select className="h-8 w-32" value={metric} onChange={(e) => setMetric(e.target.value as any)} aria-label="Metric"><option value="tokens">Tokens</option><option value="cost_usd">Cost</option><option value="executions">Executions</option></Select>
                  <Select className="h-8 w-28" value={days} onChange={(e) => setDays(Number(e.target.value))} aria-label="Range"><option value={7}>7 days</option><option value={30}>30 days</option><option value={90}>90 days</option></Select>
                </div>} />
              <div className="px-3 pb-3 pt-2">{series.data ? <TrendArea data={series.data.map((d) => ({ ...d, label: d.date.slice(5) }))} x="label" y={metric} name={metric === 'cost_usd' ? 'Cost' : metric === 'tokens' ? 'Tokens' : 'Executions'} fmt={fmtMetric} height={240} /> : <Skeleton className="h-[240px]" />}</div>
            </Card>
          </div>

          <div className="mt-4 grid gap-4 lg:grid-cols-2">
            <Card>
              <CardHeader title="Usage by agent" description="Tokens this month" />
              <div className="p-5">{byAgent.data ? <HBars data={byAgent.data.filter((a) => a.tokens > 0)} label="name" value="tokens" /> : <Skeleton className="h-40" />}</div>
              {byAgent.data && (
                <Table>
                  <thead><tr><Th>Agent</Th><Th className="text-right">Runs</Th><Th className="text-right">Tokens</Th><Th className="text-right">Cost</Th></tr></thead>
                  <tbody>{byAgent.data.map((a) => <tr key={a.id}><Td>{a.name}</Td><Td className="tabular text-right">{a.executions}</Td><Td className="tabular text-right">{fmtNum(a.tokens)}</Td><Td className="tabular text-right">{fmtUsd(a.cost_usd, 4)}</Td></tr>)}</tbody>
                </Table>
              )}
            </Card>
            <div className="space-y-4">
              <Card>
                <CardHeader title="Plans" description="Switching is simulated and takes effect immediately" />
                <div className="grid gap-3 p-4 sm:grid-cols-3">
                  {plans.data?.map((p) => {
                    const current = p.key === s.plan.key;
                    return (
                      <div key={p.key} className={cn('flex flex-col rounded-xl border p-3.5', current ? 'border-ink ring-1 ring-ink' : 'border-line')}>
                        <p className="text-[13.5px] font-semibold">{p.label}</p>
                        <p className="tabular text-[20px] font-semibold">{fmtUsd(p.price_usd, 0)}<span className="text-[12px] font-normal text-ink-3">/mo</span></p>
                        <ul className="mt-2 flex-1 space-y-1 text-[12px] text-ink-2">
                          <li>{fmtCompact(p.monthly_execution_quota)} executions</li><li>{fmtCompact(p.monthly_token_quota)} tokens</li><li>{fmtUsd(p.monthly_cost_limit_usd, 0)} spend cap</li>
                        </ul>
                        <Button size="sm" className="mt-3" variant={current ? 'secondary' : 'primary'} disabled={current || !can('billing:write')} onClick={() => setPlan(p.key)}>{current ? <><Check className="h-3.5 w-3.5" />Current</> : 'Switch'}</Button>
                      </div>
                    );
                  })}
                </div>
              </Card>
              <Card>
                <CardHeader title="Invoices" description="Simulated — plan fee + metered usage" />
                <Table>
                  <thead><tr><Th>Period</Th><Th className="text-right">Tokens</Th><Th className="text-right">Usage</Th><Th className="text-right">Total</Th><Th>Status</Th></tr></thead>
                  <tbody>{invoices.data?.map((i) => (
                    <tr key={i.period}><Td><span className="flex items-center gap-2"><CreditCard className="h-3.5 w-3.5 text-ink-3" />{i.period}</span></Td><Td className="tabular text-right">{fmtCompact(i.tokens)}</Td><Td className="tabular text-right">{fmtUsd(i.usage_cost, 2)}</Td><Td className="tabular text-right font-medium">{fmtUsd(i.total, 2)}</Td><Td><Badge tone={i.status === 'open' ? 'blue' : 'green'}>{i.status}</Badge></Td></tr>
                  ))}</tbody>
                </Table>
              </Card>
            </div>
          </div>
        </>
      )}
      <ConfirmDialog open={!!plan} onOpenChange={(o) => !o && setPlan(null)} title={`Switch to ${plan}?`} description="Quotas update immediately. This is a simulation — no payment provider is called." confirmLabel="Switch plan" loading={change.isPending} onConfirm={() => change.mutate(plan!)} />
    </>
  );
}
