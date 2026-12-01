'use client';
import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Beaker, Calculator, FileSearch, Globe, Lock, Mail, Network, Settings2, ShieldCheck, Sigma, Wrench } from 'lucide-react';
import { toast } from 'sonner';
import { api, errorMessage } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { fmtNum } from '@/lib/utils';
import { Badge, Button, Card, Dialog, ErrorState, Kbd, Label, PageHeader, Skeleton, Switch, Textarea } from '@/components/ui';

const ICONS: Record<string, any> = { calculator: Calculator, knowledge_search: FileSearch, data_analyzer: Sigma, email_draft: Mail, web_search: Globe, http_request: Network };
const SAMPLE_ARGS: Record<string, unknown> = {
  calculator: { expression: '(1299 * 12) * 0.85' },
  knowledge_search: { query: 'refund policy annual plans' },
  data_analyzer: { values: [120, 135, 128, 150, 162, 171, 158] },
  email_draft: { to: 'customer@example.com', subject: 'Hello', body: 'Test message' },
  web_search: { query: 'LLM cost controls' },
  http_request: { url: 'https://api.example.com/status', method: 'GET' },
};

function ToolDialog({ tool, onClose }: { tool: any; onClose: () => void }) {
  const { can } = useAuth();
  const qc = useQueryClient();
  const [config, setConfig] = useState(JSON.stringify(tool.config, null, 2));
  const [args, setArgs] = useState(JSON.stringify(SAMPLE_ARGS[tool.key] ?? {}, null, 2));
  const [result, setResult] = useState<any>(null);
  const save = useMutation({
    mutationFn: () => api.patch(`/tools/${tool.id}`, { config: JSON.parse(config) }),
    onSuccess: (t: any) => { toast.success(`Config saved · schema v${t.schema_version}`); qc.invalidateQueries({ queryKey: ['tools'] }); onClose(); },
    onError: (e) => toast.error(e instanceof SyntaxError ? 'Config must be valid JSON' : errorMessage(e)),
  });
  const test = useMutation({
    mutationFn: () => api.post(`/tools/${tool.id}/test`, { arguments: JSON.parse(args) }),
    onSuccess: setResult,
    onError: (e) => toast.error(e instanceof SyntaxError ? 'Arguments must be valid JSON' : errorMessage(e)),
  });
  const canWrite = can('tools:write');
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()} title={tool.name} description={tool.description} size="lg"
      footer={<><Button variant="secondary" onClick={onClose}>Close</Button>{canWrite && <Button onClick={() => save.mutate()} loading={save.isPending}>Save configuration</Button>}</>}>
      <div className="grid gap-4 md:grid-cols-2">
        <div className="space-y-3">
          <div><Label hint={`schema v${tool.schema_version}`}>Configuration</Label><Textarea rows={7} className="font-mono text-[12px]" value={config} onChange={(e) => setConfig(e.target.value)} readOnly={!canWrite} /></div>
          <div><Label>Input schema</Label><pre className="max-h-44 overflow-auto rounded-lg border border-line bg-zinc-50 p-3 font-mono text-[11.5px] text-ink-2">{JSON.stringify(tool.input_schema, null, 2)}</pre></div>
        </div>
        <div className="space-y-3">
          <div><Label>Test arguments</Label><Textarea rows={7} className="font-mono text-[12px]" value={args} onChange={(e) => setArgs(e.target.value)} /></div>
          <Button variant="secondary" onClick={() => test.mutate()} loading={test.isPending} disabled={!canWrite || !tool.enabled}><Beaker className="h-3.5 w-3.5" />Run test</Button>
          {tool.requires_approval && <p className="text-[12px] text-ink-3">Approval-gated tools are validated only (dry run) — they execute only inside an approved execution.</p>}
          {result && <pre className={`max-h-56 overflow-auto rounded-lg border p-3 font-mono text-[11.5px] ${result.ok ? 'border-emerald-200 bg-emerald-50/50' : 'border-red-200 bg-red-50/50 text-red-700'}`}>{JSON.stringify(result, null, 2)}</pre>}
        </div>
      </div>
    </Dialog>
  );
}

export default function ToolsPage() {
  const { can } = useAuth();
  const qc = useQueryClient();
  const [open, setOpen] = useState<any>(null);
  const q = useQuery({ queryKey: ['tools'], queryFn: () => api.get<any[]>('/tools') });
  const patch = useMutation({
    mutationFn: ({ id, body }: { id: string; body: any }) => api.patch(`/tools/${id}`, body),
    onSuccess: (t: any) => { toast.success(`${t.name} updated`); qc.invalidateQueries({ queryKey: ['tools'] }); },
    onError: (e) => toast.error(errorMessage(e)),
  });
  const canWrite = can('tools:write');

  return (
    <>
      <PageHeader title="Tool registry" description="Tools agents may call. Agents only see tools that are enabled here and assigned to them." icon={<Wrench className="h-4 w-4" />} />
      <Card className="mb-4 flex flex-wrap items-center gap-x-6 gap-y-2 px-5 py-3 text-[12.5px] text-ink-2">
        <span className="flex items-center gap-1.5"><ShieldCheck className="h-3.5 w-3.5 text-emerald-600" /><b className="font-medium text-ink">Real</b> — runs inside AgentSphere (no external calls)</span>
        <span className="flex items-center gap-1.5"><Beaker className="h-3.5 w-3.5 text-sky-600" /><b className="font-medium text-ink">Sandbox</b> — simulated, never touches external systems</span>
        <span className="flex items-center gap-1.5"><Lock className="h-3.5 w-3.5 text-amber-600" /><b className="font-medium text-ink">Approval</b> — execution pauses for a human decision</span>
      </Card>
      {q.isError ? <Card><ErrorState error={q.error} onRetry={() => q.refetch()} /></Card> : (
        <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
          {q.isLoading ? Array.from({ length: 6 }).map((_, i) => <Skeleton key={i} className="h-52 rounded-xl" />) : q.data!.map((t) => {
            const Icon = ICONS[t.key] ?? Wrench;
            return (
              <Card key={t.id} className={`flex flex-col p-4 ${!t.enabled ? 'bg-zinc-50/60' : ''}`}>
                <div className="flex items-start justify-between">
                  <div className="flex items-center gap-2.5">
                    <div className="flex h-9 w-9 items-center justify-center rounded-lg border border-line bg-white"><Icon className="h-4 w-4 text-ink-2" /></div>
                    <div><p className="text-[14px] font-semibold">{t.name}</p><Kbd>{t.key}</Kbd></div>
                  </div>
                  <Switch checked={t.enabled} disabled={!canWrite || patch.isPending} onChange={(v) => patch.mutate({ id: t.id, body: { enabled: v } })} label={`Enable ${t.name}`} />
                </div>
                <p className="mt-3 flex-1 text-[13px] text-ink-2">{t.description}</p>
                <div className="mt-3 flex flex-wrap gap-1.5">
                  <Badge tone={t.implementation === 'real' ? 'green' : 'blue'}>{t.implementation === 'real' ? 'Real' : 'Sandbox'}</Badge>
                  <Badge tone={t.risk_level === 'high' ? 'red' : t.risk_level === 'medium' ? 'amber' : 'gray'}>{t.risk_level} risk</Badge>
                  <Badge>{t.category}</Badge>
                </div>
                <div className="mt-3 flex items-center justify-between rounded-lg border border-line px-3 py-2">
                  <span className="flex items-center gap-1.5 text-[12.5px]"><Lock className="h-3.5 w-3.5 text-ink-3" />Requires approval</span>
                  <Switch checked={t.requires_approval} disabled={!canWrite || t.risk_level === 'high' || patch.isPending} onChange={(v) => patch.mutate({ id: t.id, body: { requires_approval: v } })} label="Requires approval" />
                </div>
                <div className="mt-3 flex items-center justify-between border-t border-line pt-3 text-[12px] text-ink-3">
                  <span className="tabular">{t.agent_count} agents · {fmtNum(t.call_count)} calls</span>
                  <Button size="sm" variant="ghost" onClick={() => setOpen(t)}><Settings2 className="h-3.5 w-3.5" />Configure & test</Button>
                </div>
              </Card>
            );
          })}
        </div>
      )}
      {open && <ToolDialog tool={open} onClose={() => setOpen(null)} />}
    </>
  );
}
