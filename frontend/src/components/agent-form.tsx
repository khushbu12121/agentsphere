'use client';
import { useForm, Controller } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { useQuery } from '@tanstack/react-query';
import { AlertTriangle, BookOpen, Check, Lock } from 'lucide-react';
import { api } from '@/lib/api';
import { cn } from '@/lib/utils';
import { Badge, Button, Card, CardHeader, FieldError, Input, Label, Select, Switch, Textarea } from './ui';

export const MODELS: Record<string, string[]> = { demo: ['demo-1'], gemini: ['gemini-2.0-flash'], openai: ['gpt-4o-mini'] };

const schema = z.object({
  name: z.string().trim().min(2, 'At least 2 characters').max(80),
  description: z.string().max(500),
  provider: z.enum(['demo', 'gemini', 'openai']),
  model: z.string().min(1),
  temperature: z.number().min(0).max(2),
  max_steps: z.number().int().min(1, 'Min 1').max(20, 'Max 20'),
  token_limit: z.number().int().min(100, 'Min 100').max(200000),
  is_active: z.boolean(),
  system_prompt: z.string().trim().min(10, 'System prompt needs at least 10 characters').max(20000).optional(),
  tool_ids: z.array(z.string()),
  document_ids: z.array(z.string()),
});
export type AgentFormValues = z.infer<typeof schema>;

export function AgentForm({ initial, mode, onSubmit, submitting }: { initial?: Partial<AgentFormValues>; mode: 'create' | 'edit'; onSubmit: (v: AgentFormValues) => void; submitting?: boolean }) {
  const tools = useQuery({ queryKey: ['tools'], queryFn: () => api.get<any[]>('/tools') });
  const docs = useQuery({ queryKey: ['documents', 'all'], queryFn: () => api.get<any[]>('/knowledge/documents?pageSize=100') });
  const { register, control, handleSubmit, watch, setValue, formState: { errors, isDirty } } = useForm<AgentFormValues>({
    resolver: zodResolver(mode === 'create' ? schema.required({ system_prompt: true }) : schema),
    defaultValues: {
      name: '', description: '', provider: 'demo', model: 'demo-1', temperature: 0.2, max_steps: 6, token_limit: 4000, is_active: true,
      system_prompt: '', tool_ids: [], document_ids: [], ...initial,
    },
  });
  const provider = watch('provider');
  const temperature = watch('temperature');
  const toolIds = watch('tool_ids');
  const docIds = watch('document_ids');
  const toggle = (field: 'tool_ids' | 'document_ids', id: string) => {
    const cur = field === 'tool_ids' ? toolIds : docIds;
    setValue(field, cur.includes(id) ? cur.filter((x) => x !== id) : [...cur, id], { shouldDirty: true });
  };

  return (
    <form onSubmit={handleSubmit(onSubmit)} className="grid gap-4 lg:grid-cols-[1.35fr_1fr]" noValidate>
      <div className="space-y-4">
        <Card>
          <CardHeader title="Identity" description="How this agent appears to your team" />
          <div className="space-y-4 p-5">
            <div><Label htmlFor="name">Name</Label><Input id="name" placeholder="e.g. Customer Support Assistant" {...register('name')} /><FieldError msg={errors.name?.message} /></div>
            <div><Label htmlFor="description" hint="optional">Description</Label><Textarea id="description" rows={2} placeholder="What does this agent do?" {...register('description')} /></div>
            <div className="flex items-center justify-between rounded-lg border border-line px-3 py-2.5">
              <div><p className="text-[13px] font-medium">Active</p><p className="text-[12px] text-ink-3">Inactive agents cannot be executed.</p></div>
              <Controller control={control} name="is_active" render={({ field }) => <Switch checked={field.value} onChange={field.onChange} label="Active" />} />
            </div>
          </div>
        </Card>
        {mode === 'create' && (
          <Card>
            <CardHeader title="System prompt" description="Saved as version 1 and published. Later edits create new versions." />
            <div className="p-5">
              <Textarea rows={9} className="font-mono text-[12.5px]" placeholder="You are a helpful assistant that…" {...register('system_prompt')} />
              <FieldError msg={errors.system_prompt?.message} />
            </div>
          </Card>
        )}
        <Card>
          <CardHeader title="Tools" description="Allowlist — the agent can only call tools selected here (and enabled in the registry)." />
          <div className="grid gap-2 p-4 sm:grid-cols-2">
            {tools.data?.map((t) => {
              const on = toolIds.includes(t.id);
              return (
                <button type="button" key={t.id} onClick={() => toggle('tool_ids', t.id)}
                  className={cn('flex items-start gap-3 rounded-lg border p-3 text-left transition-colors', on ? 'border-brand/50 bg-brand-50/50 ring-1 ring-brand/20' : 'border-line hover:bg-zinc-50', !t.enabled && 'opacity-60')}>
                  <span className={cn('mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center rounded border', on ? 'border-brand bg-brand text-white' : 'border-line-strong bg-white')}>{on && <Check className="h-3 w-3" />}</span>
                  <span className="min-w-0">
                    <span className="flex flex-wrap items-center gap-1.5 text-[13px] font-medium">{t.name}
                      {t.requires_approval && <Badge tone="amber"><Lock className="h-2.5 w-2.5" />Approval</Badge>}
                      {!t.enabled && <Badge>Disabled</Badge>}
                    </span>
                    <span className="mt-0.5 line-clamp-2 block text-[12px] text-ink-3">{t.description}</span>
                  </span>
                </button>
              );
            })}
          </div>
        </Card>
      </div>

      <div className="space-y-4">
        <Card>
          <CardHeader title="Model" />
          <div className="space-y-4 p-5">
            <div className="grid grid-cols-2 gap-3">
              <div>
                <Label htmlFor="provider">Provider</Label>
                <Select id="provider" {...register('provider', { onChange: (e) => setValue('model', MODELS[e.target.value][0]) })}>
                  <option value="demo">Demo (no key)</option><option value="gemini">Google Gemini</option><option value="openai">OpenAI</option>
                </Select>
              </div>
              <div>
                <Label htmlFor="model">Model</Label>
                <Select id="model" {...register('model')}>{MODELS[provider].map((m) => <option key={m}>{m}</option>)}</Select>
              </div>
            </div>
            {provider !== 'demo' && (
              <p className="flex gap-2 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-[12px] text-amber-800"><AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />Needs an API key in Settings → Providers. Without one, runs fall back to the Demo provider automatically.</p>
            )}
            <div>
              <Label hint={<span className="tabular">{Number(temperature).toFixed(2)}</span>}>Temperature</Label>
              <Controller control={control} name="temperature" render={({ field }) => (
                <input type="range" min={0} max={2} step={0.05} value={field.value} onChange={(e) => field.onChange(Number(e.target.value))} className="w-full accent-[#4f46e5]" aria-label="Temperature" />
              )} />
              <div className="flex justify-between text-[11px] text-ink-3"><span>Precise</span><span>Creative</span></div>
            </div>
          </div>
        </Card>
        <Card>
          <CardHeader title="Guardrails" description="Hard limits enforced by the execution engine" />
          <div className="grid grid-cols-2 gap-3 p-5">
            <div><Label htmlFor="max_steps" hint="1–20">Max steps</Label><Input id="max_steps" type="number" {...register('max_steps', { valueAsNumber: true })} /><FieldError msg={errors.max_steps?.message} /></div>
            <div><Label htmlFor="token_limit">Token limit</Label><Input id="token_limit" type="number" {...register('token_limit', { valueAsNumber: true })} /><FieldError msg={errors.token_limit?.message} /></div>
          </div>
        </Card>
        <Card>
          <CardHeader title="Knowledge sources" description={docIds.length ? `${docIds.length} selected — retrieval is limited to these` : 'None selected — searches all organization documents'} />
          <div className="max-h-64 space-y-1 overflow-y-auto p-3">
            {docs.data?.length === 0 && <p className="px-2 py-3 text-[12.5px] text-ink-3">No documents uploaded yet.</p>}
            {docs.data?.map((d) => (
              <label key={d.id} className="flex cursor-pointer items-center gap-2.5 rounded-md px-2 py-1.5 hover:bg-zinc-50">
                <input type="checkbox" checked={docIds.includes(d.id)} onChange={() => toggle('document_ids', d.id)} className="h-3.5 w-3.5 accent-[#4f46e5]" />
                <BookOpen className="h-3.5 w-3.5 text-ink-3" />
                <span className="flex-1 truncate text-[13px]">{d.filename}</span>
                <span className="text-[11.5px] text-ink-3">{d.chunk_count} chunks</span>
              </label>
            ))}
          </div>
        </Card>
        <div className="flex justify-end gap-2">
          <Button type="submit" loading={submitting} disabled={mode === 'edit' && !isDirty}>{mode === 'create' ? 'Create agent' : 'Save changes'}</Button>
        </div>
      </div>
    </form>
  );
}
