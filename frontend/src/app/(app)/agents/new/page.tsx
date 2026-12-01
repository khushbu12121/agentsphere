'use client';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { ArrowLeft } from 'lucide-react';
import { toast } from 'sonner';
import { api, errorMessage } from '@/lib/api';
import { AgentForm, AgentFormValues } from '@/components/agent-form';
import { PageHeader } from '@/components/ui';

export default function NewAgentPage() {
  const router = useRouter();
  const qc = useQueryClient();
  const create = useMutation({
    mutationFn: (v: AgentFormValues) => api.post('/agents', v),
    onSuccess: (a: any) => {
      toast.success(`${a.name} created`);
      qc.invalidateQueries({ queryKey: ['agents'] });
      router.push(`/agents/${a.id}?tab=run`);
    },
    onError: (e) => toast.error(errorMessage(e)),
  });
  return (
    <>
      <Link href="/agents" className="mb-3 inline-flex items-center gap-1 text-[13px] text-ink-3 hover:text-ink"><ArrowLeft className="h-3.5 w-3.5" />Agents</Link>
      <PageHeader title="New agent" description="Define the agent's behaviour, model, guardrails, tools and knowledge." />
      <AgentForm mode="create" onSubmit={(v) => create.mutate(v)} submitting={create.isPending} />
    </>
  );
}
