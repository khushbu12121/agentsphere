'use client';
import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Check, Copy, Gauge, KeyRound, Plus, Server, Settings, Shield, Trash2, Users } from 'lucide-react';
import { toast } from 'sonner';
import { api, errorMessage } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { fmtDate, timeAgo } from '@/lib/utils';
import { Badge, Button, Card, CardHeader, ConfirmDialog, Dialog, EmptyState, Input, Label, PageHeader, Select, Skeleton, Table, Tabs, Td, Th } from '@/components/ui';

type Tab = 'general' | 'members' | 'roles' | 'providers' | 'keys' | 'limits';
const ROLE_LABEL: Record<string, string> = { owner: 'Owner', builder: 'AI Builder', operator: 'Operator', auditor: 'Auditor' };

function General() {
  const { me, can, reload } = useAuth();
  const [name, setName] = useState(me!.organization.name);
  const [provider, setProvider] = useState(me!.organization.default_provider);
  const m = useMutation({ mutationFn: () => api.patch('/org', { name, default_provider: provider }), onSuccess: () => { toast.success('Organization updated'); reload(); }, onError: (e) => toast.error(errorMessage(e)) });
  return (
    <Card className="max-w-2xl">
      <CardHeader title="Organization" description="Every record in AgentSphere belongs to exactly one organization (tenant)." />
      <div className="space-y-4 p-5">
        <div><Label>Name</Label><Input value={name} onChange={(e) => setName(e.target.value)} disabled={!can('org:manage')} /></div>
        <div className="grid grid-cols-2 gap-3">
          <div><Label>Slug</Label><Input value={me!.organization.slug} disabled /></div>
          <div><Label>Default provider</Label><Select value={provider} onChange={(e) => setProvider(e.target.value)} disabled={!can('org:manage')}><option value="demo">Demo</option><option value="gemini">Gemini</option><option value="openai">OpenAI</option></Select></div>
        </div>
        <div><Label>Tenant ID</Label><Input value={me!.organization.id} disabled className="font-mono text-[12px]" /></div>
        {can('org:manage') && <div className="flex justify-end"><Button onClick={() => m.mutate()} loading={m.isPending}>Save</Button></div>}
      </div>
    </Card>
  );
}

function Members() {
  const { can, me } = useAuth();
  const qc = useQueryClient();
  const [open, setOpen] = useState(false);
  const [form, setForm] = useState({ name: '', email: '', role: 'operator', password: '' });
  const [remove, setRemove] = useState<any>(null);
  const q = useQuery({ queryKey: ['members'], queryFn: () => api.get<any[]>('/org/members') });
  const add = useMutation({ mutationFn: () => api.post('/org/members', form), onSuccess: () => { toast.success('Member added'); setOpen(false); setForm({ name: '', email: '', role: 'operator', password: '' }); qc.invalidateQueries({ queryKey: ['members'] }); }, onError: (e) => toast.error(errorMessage(e)) });
  const role = useMutation({ mutationFn: ({ id, r }: any) => api.patch(`/org/members/${id}`, { role: r }), onSuccess: () => { toast.success('Role updated'); qc.invalidateQueries({ queryKey: ['members'] }); }, onError: (e) => { toast.error(errorMessage(e)); qc.invalidateQueries({ queryKey: ['members'] }); } });
  const del = useMutation({ mutationFn: (id: string) => api.del(`/org/members/${id}`), onSuccess: () => { toast.success('Member removed'); setRemove(null); qc.invalidateQueries({ queryKey: ['members'] }); }, onError: (e) => toast.error(errorMessage(e)) });
  const manage = can('members:manage');
  return (
    <Card>
      <CardHeader title="Members" description="Roles are checked on the server for every request" action={manage && <Button size="sm" onClick={() => setOpen(true)}><Plus className="h-3.5 w-3.5" />Add member</Button>} />
      {!q.data ? <Skeleton className="m-4 h-40" /> : (
        <Table>
          <thead><tr><Th>Name</Th><Th>Email</Th><Th>Role</Th><Th>Joined</Th><Th /></tr></thead>
          <tbody>{q.data.map((u) => (
            <tr key={u.id}>
              <Td className="font-medium">{u.name}{u.id === me?.user?.id && <Badge className="ml-2">You</Badge>}</Td>
              <Td className="text-ink-2">{u.email}</Td>
              <Td>{manage ? <Select className="h-8 w-36" value={u.role} onChange={(e) => role.mutate({ id: u.id, r: e.target.value })} aria-label="Role">{Object.entries(ROLE_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</Select> : <Badge>{ROLE_LABEL[u.role]}</Badge>}</Td>
              <Td className="text-ink-3">{timeAgo(u.created_at)}</Td>
              <Td className="text-right">{manage && u.id !== me?.user?.id && <Button size="icon" variant="ghost" onClick={() => setRemove(u)} aria-label="Remove member"><Trash2 className="h-3.5 w-3.5 text-red-600" /></Button>}</Td>
            </tr>
          ))}</tbody>
        </Table>
      )}
      <Dialog open={open} onOpenChange={setOpen} title="Add member" description="Creates the user if needed and adds them to this organization." size="sm"
        footer={<><Button variant="secondary" onClick={() => setOpen(false)}>Cancel</Button><Button onClick={() => add.mutate()} loading={add.isPending}>Add member</Button></>}>
        <div className="space-y-3">
          <div><Label>Name</Label><Input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} /></div>
          <div><Label>Email</Label><Input type="email" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} /></div>
          <div><Label>Role</Label><Select value={form.role} onChange={(e) => setForm({ ...form, role: e.target.value })}>{Object.entries(ROLE_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</Select></div>
          <div><Label hint="min 8 chars">Temporary password</Label><Input type="password" value={form.password} onChange={(e) => setForm({ ...form, password: e.target.value })} /></div>
        </div>
      </Dialog>
      <ConfirmDialog open={!!remove} onOpenChange={(o) => !o && setRemove(null)} title={`Remove ${remove?.name}?`} destructive confirmLabel="Remove" loading={del.isPending} description="They lose access immediately and their refresh tokens are revoked." onConfirm={() => del.mutate(remove.id)} />
    </Card>
  );
}

function Roles() {
  const q = useQuery({ queryKey: ['roles'], queryFn: () => api.get<any[]>('/org/roles') });
  if (!q.data) return <Skeleton className="h-64" />;
  const perms = Array.from(new Set(q.data.flatMap((r) => r.permissions))).sort();
  return (
    <Card>
      <CardHeader title="Role permissions" description="Enforced by requirePermission() middleware on every API route" />
      <Table>
        <thead><tr><Th>Permission</Th>{q.data.map((r) => <Th key={r.key} className="text-center">{r.label}</Th>)}</tr></thead>
        <tbody>{perms.map((p) => (
          <tr key={p}><Td className="font-mono text-[12px]">{p}</Td>{q.data.map((r) => <Td key={r.key} className="text-center">{r.permissions.includes(p) ? <Check className="mx-auto h-4 w-4 text-emerald-600" /> : <span className="text-ink-3">—</span>}</Td>)}</tr>
        ))}</tbody>
      </Table>
    </Card>
  );
}

function Providers() {
  const { can } = useAuth();
  const qc = useQueryClient();
  const [keys, setKeys] = useState<Record<string, string>>({});
  const q = useQuery({ queryKey: ['providers'], queryFn: () => api.get('/org/providers') });
  const save = useMutation({ mutationFn: (p: string) => api.put(`/org/providers/${p}`, { apiKey: keys[p] }), onSuccess: () => { toast.success('Key encrypted and saved'); setKeys({}); qc.invalidateQueries({ queryKey: ['providers'] }); }, onError: (e) => toast.error(errorMessage(e)) });
  const del = useMutation({ mutationFn: (p: string) => api.del(`/org/providers/${p}`), onSuccess: () => { toast.success('Key removed'); qc.invalidateQueries({ queryKey: ['providers'] }); } });
  if (!q.data) return <Skeleton className="h-64" />;
  return (
    <div className="space-y-4">
      <Card className="flex items-center gap-3 px-5 py-3 text-[13px]">
        <Server className="h-4 w-4 text-ink-3" />
        <span>Model gateway (FastAPI):</span>
        {q.data.gateway.reachable ? <Badge tone="green" dot>Reachable</Badge> : <Badge tone="amber" dot>Unreachable — in-process demo fallback active</Badge>}
      </Card>
      <div className="grid gap-3 md:grid-cols-3">
        {q.data.providers.map((p: any) => (
          <Card key={p.provider} className="p-4">
            <div className="flex items-center justify-between"><p className="text-[14px] font-semibold capitalize">{p.provider}</p>{p.configured || p.env_configured ? <Badge tone="green" dot>Configured</Badge> : <Badge>Not configured</Badge>}</div>
            <p className="mt-1 text-[12.5px] text-ink-3">Models: {p.models.join(', ')}</p>
            {p.provider === 'demo' ? <p className="mt-3 text-[12.5px] text-ink-2">Works without keys. Plans tool calls and writes grounded answers deterministically.</p> : (
              <div className="mt-3 space-y-2">
                {p.key_hint && <p className="text-[12.5px] text-ink-2">Stored key <code className="font-mono">{p.key_hint}</code> · {fmtDate(p.updated_at)}</p>}
                {p.env_configured && !p.key_hint && <p className="text-[12.5px] text-ink-2">Using key from AI service environment.</p>}
                {can('secrets:manage') && <>
                  <Input type="password" placeholder={p.key_hint ? 'Replace key…' : 'Paste API key…'} value={keys[p.provider] ?? ''} onChange={(e) => setKeys({ ...keys, [p.provider]: e.target.value })} autoComplete="off" />
                  <div className="flex gap-2"><Button size="sm" disabled={!keys[p.provider]} loading={save.isPending} onClick={() => save.mutate(p.provider)}>Save key</Button>{p.key_hint && <Button size="sm" variant="ghost" onClick={() => del.mutate(p.provider)}>Remove</Button>}</div>
                </>}
                <p className="text-[11.5px] text-ink-3">Encrypted with AES-256-GCM; never returned by the API. Without a key, runs fall back to Demo.</p>
              </div>
            )}
          </Card>
        ))}
      </div>
    </div>
  );
}

function ApiKeys() {
  const qc = useQueryClient();
  const [open, setOpen] = useState(false);
  const [name, setName] = useState('');
  const [scopes, setScopes] = useState<string[]>(['executions:run', 'agents:read']);
  const [created, setCreated] = useState<string | null>(null);
  const q = useQuery({ queryKey: ['apikeys'], queryFn: () => api.get<any[]>('/org/api-keys') });
  const add = useMutation({ mutationFn: () => api.post('/org/api-keys', { name, scopes }), onSuccess: (k: any) => { setCreated(k.key); setOpen(false); setName(''); qc.invalidateQueries({ queryKey: ['apikeys'] }); }, onError: (e) => toast.error(errorMessage(e)) });
  const revoke = useMutation({ mutationFn: (id: string) => api.del(`/org/api-keys/${id}`), onSuccess: () => { toast.success('Key revoked'); qc.invalidateQueries({ queryKey: ['apikeys'] }); } });
  const ALL = ['agents:read', 'executions:run', 'executions:read', 'knowledge:read', 'usage:read'];
  return (
    <Card>
      <CardHeader title="Scoped API keys" description="For server-to-server calls. Only a SHA-256 hash is stored." action={<Button size="sm" onClick={() => setOpen(true)}><Plus className="h-3.5 w-3.5" />Create key</Button>} />
      {created && (
        <div className="m-4 rounded-lg border border-emerald-200 bg-emerald-50 p-3">
          <p className="text-[12.5px] font-medium text-emerald-800">Copy this key now — it won&apos;t be shown again.</p>
          <div className="mt-2 flex gap-2"><code className="flex-1 truncate rounded border border-emerald-200 bg-white px-2 py-1.5 font-mono text-[12px]">{created}</code><Button size="sm" variant="secondary" onClick={() => { navigator.clipboard.writeText(created); toast.success('Copied'); }}><Copy className="h-3.5 w-3.5" /></Button><Button size="sm" variant="ghost" onClick={() => setCreated(null)}>Done</Button></div>
        </div>
      )}
      {!q.data ? <Skeleton className="m-4 h-24" /> : q.data.length === 0 ? <EmptyState icon={<KeyRound className="h-5 w-5" />} title="No API keys" /> : (
        <Table>
          <thead><tr><Th>Name</Th><Th>Prefix</Th><Th>Scopes</Th><Th>Last used</Th><Th>Status</Th><Th /></tr></thead>
          <tbody>{q.data.map((k) => (
            <tr key={k.id}>
              <Td className="font-medium">{k.name}</Td><Td className="font-mono text-[12px]">{k.prefix}…</Td>
              <Td><div className="flex flex-wrap gap-1">{k.scopes.map((s: string) => <Badge key={s}>{s}</Badge>)}</div></Td>
              <Td className="text-ink-3">{timeAgo(k.last_used_at)}</Td>
              <Td>{k.revoked_at ? <Badge tone="red">Revoked</Badge> : <Badge tone="green">Active</Badge>}</Td>
              <Td className="text-right">{!k.revoked_at && <Button size="sm" variant="ghost" onClick={() => revoke.mutate(k.id)}>Revoke</Button>}</Td>
            </tr>
          ))}</tbody>
        </Table>
      )}
      <Dialog open={open} onOpenChange={setOpen} title="Create API key" size="sm" footer={<><Button variant="secondary" onClick={() => setOpen(false)}>Cancel</Button><Button onClick={() => add.mutate()} loading={add.isPending} disabled={name.length < 2 || !scopes.length}>Create</Button></>}>
        <div className="space-y-3">
          <div><Label>Name</Label><Input value={name} onChange={(e) => setName(e.target.value)} placeholder="CI pipeline" /></div>
          <div><Label>Scopes</Label>{ALL.map((s) => <label key={s} className="flex items-center gap-2 py-1 text-[13px]"><input type="checkbox" className="accent-[#4f46e5]" checked={scopes.includes(s)} onChange={() => setScopes(scopes.includes(s) ? scopes.filter((x) => x !== s) : [...scopes, s])} /><code className="font-mono">{s}</code></label>)}</div>
        </div>
      </Dialog>
    </Card>
  );
}

function Limits() {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ['usage', 'summary'], queryFn: () => api.get('/usage/summary') });
  const [v, setV] = useState<any>(null);
  const cur = v ?? (q.data ? { monthly_execution_quota: q.data.quota.executions.limit, monthly_token_quota: q.data.quota.tokens.limit, monthly_cost_limit_usd: q.data.quota.cost.limit } : null);
  const m = useMutation({ mutationFn: () => api.patch('/billing/limits', { monthly_execution_quota: Number(cur.monthly_execution_quota), monthly_token_quota: Number(cur.monthly_token_quota), monthly_cost_limit_usd: Number(cur.monthly_cost_limit_usd) }), onSuccess: () => { toast.success('Limits saved'); setV(null); qc.invalidateQueries({ queryKey: ['usage'] }); }, onError: (e) => toast.error(errorMessage(e)) });
  if (!cur) return <Skeleton className="h-48" />;
  return (
    <Card className="max-w-2xl">
      <CardHeader title="Monthly usage limits" description="Override plan defaults. Set a low value to demo quota enforcement (HTTP 429)." />
      <div className="grid gap-3 p-5 sm:grid-cols-3">
        <div><Label>Executions</Label><Input type="number" value={cur.monthly_execution_quota} onChange={(e) => setV({ ...cur, monthly_execution_quota: e.target.value })} /></div>
        <div><Label>Tokens</Label><Input type="number" value={cur.monthly_token_quota} onChange={(e) => setV({ ...cur, monthly_token_quota: e.target.value })} /></div>
        <div><Label>Spend cap (USD)</Label><Input type="number" step="0.01" value={cur.monthly_cost_limit_usd} onChange={(e) => setV({ ...cur, monthly_cost_limit_usd: e.target.value })} /></div>
      </div>
      <div className="flex justify-end border-t border-line px-5 py-3"><Button onClick={() => m.mutate()} loading={m.isPending} disabled={!v}>Save limits</Button></div>
    </Card>
  );
}

export default function SettingsPage() {
  const { can } = useAuth();
  const [tab, setTab] = useState<Tab>('general');
  const items: { value: Tab; label: string; icon: React.ReactNode }[] = [
    { value: 'general', label: 'General', icon: <Settings className="h-3.5 w-3.5" /> },
    { value: 'members', label: 'Members', icon: <Users className="h-3.5 w-3.5" /> },
    { value: 'roles', label: 'Roles', icon: <Shield className="h-3.5 w-3.5" /> },
    { value: 'providers', label: 'Providers', icon: <Server className="h-3.5 w-3.5" /> },
    ...(can('secrets:manage') ? [{ value: 'keys' as Tab, label: 'API keys', icon: <KeyRound className="h-3.5 w-3.5" /> }] : []),
    ...(can('billing:write') ? [{ value: 'limits' as Tab, label: 'Usage limits', icon: <Gauge className="h-3.5 w-3.5" /> }] : []),
  ];
  return (
    <>
      <PageHeader title="Settings" description="Organization, people, roles, model providers, API keys and limits." icon={<Settings className="h-4 w-4" />} />
      <div className="mb-5"><Tabs value={tab} onChange={setTab} items={items} /></div>
      {tab === 'general' && <General />}
      {tab === 'members' && <Members />}
      {tab === 'roles' && <Roles />}
      {tab === 'providers' && <Providers />}
      {tab === 'keys' && <ApiKeys />}
      {tab === 'limits' && <Limits />}
    </>
  );
}
