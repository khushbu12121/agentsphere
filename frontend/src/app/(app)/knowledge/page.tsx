'use client';
import { useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { BookOpen, FileText, RefreshCw, Search, Trash2, UploadCloud } from 'lucide-react';
import { toast } from 'sonner';
import { api, apiFetch, errorMessage } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { cn, fmtBytes, fmtDate, fmtMs } from '@/lib/utils';
import { Badge, Button, Card, CardHeader, ConfirmDialog, Dialog, EmptyState, ErrorState, Input, PageHeader, Select, Skeleton, StatusBadge, Table, Td, Th } from '@/components/ui';

function DocDialog({ id, onClose }: { id: string; onClose: () => void }) {
  const q = useQuery({ queryKey: ['document', id], queryFn: () => api.get(`/knowledge/documents/${id}`) });
  const d = q.data;
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()} title={d?.filename ?? 'Document'} description={d ? `${d.chunk_count} chunks · ${fmtBytes(d.size_bytes)} · index v${d.index_version} · chunk size ${d.chunk_size}` : undefined} size="lg">
      {!d ? <Skeleton className="h-60" /> : (
        <div className="space-y-3">
          {d.error && <p className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-[13px] text-red-700">{d.error}</p>}
          {d.agents.length > 0 && <p className="text-[12.5px] text-ink-3">Linked to: {d.agents.map((a: any) => a.name).join(', ')}</p>}
          {d.chunks.map((c: any) => (
            <div key={c.id} className="rounded-lg border border-line">
              <div className="flex justify-between border-b border-line bg-zinc-50/70 px-3 py-1.5 text-[11.5px] text-ink-3"><span>Chunk #{c.position}</span><span>{c.token_count} tokens</span></div>
              <p className="whitespace-pre-wrap p-3 text-[12.5px] leading-relaxed text-ink-2">{c.content}</p>
            </div>
          ))}
          {d.chunks.length === 0 && <EmptyState title="No chunks" description="This document has no indexed text yet." />}
        </div>
      )}
    </Dialog>
  );
}

export default function KnowledgePage() {
  const { can } = useAuth();
  const qc = useQueryClient();
  const fileRef = useRef<HTMLInputElement>(null);
  const [drag, setDrag] = useState(false);
  const [filter, setFilter] = useState('');
  const [status, setStatus] = useState('');
  const [q, setQ] = useState('');
  const [searchTerm, setSearchTerm] = useState('');
  const [view, setView] = useState<string | null>(null);
  const [toDelete, setToDelete] = useState<any>(null);

  const docs = useQuery({
    queryKey: ['documents', filter, status],
    queryFn: () => api.get<any[]>(`/knowledge/documents?pageSize=100&search=${encodeURIComponent(filter)}&status=${status}`),
    refetchInterval: (query) => ((query.state.data as any[])?.some((d) => ['queued', 'processing'].includes(d.status)) ? 1500 : false),
  });
  const search = useQuery({
    queryKey: ['ksearch', searchTerm],
    queryFn: () => apiFetch<any[]>(`/knowledge/search?q=${encodeURIComponent(searchTerm)}&limit=8`),
    enabled: !!searchTerm,
  });
  const upload = useMutation({
    mutationFn: async (files: File[]) => {
      for (const f of files) {
        const fd = new FormData();
        fd.append('file', f);
        try {
          await apiFetch('/knowledge/documents', { method: 'POST', body: fd });
          toast.success(`${f.name} uploaded — processing`);
        } catch (e) {
          toast.error(`${f.name}: ${errorMessage(e)}`);
        }
      }
    },
    onSettled: () => qc.invalidateQueries({ queryKey: ['documents'] }),
  });
  const reindex = useMutation({
    mutationFn: (id: string) => api.post(`/knowledge/documents/${id}/reindex`),
    onSuccess: () => { toast.success('Re-indexing started'); qc.invalidateQueries({ queryKey: ['documents'] }); },
    onError: (e) => toast.error(errorMessage(e)),
  });
  const del = useMutation({
    mutationFn: (id: string) => api.del(`/knowledge/documents/${id}`),
    onSuccess: () => { toast.success('Document deleted'); setToDelete(null); qc.invalidateQueries({ queryKey: ['documents'] }); },
    onError: (e) => toast.error(errorMessage(e)),
  });
  const canWrite = can('knowledge:write');
  const onFiles = (list: FileList | null) => list && list.length && upload.mutate(Array.from(list));

  return (
    <>
      <PageHeader title="Knowledge" description="Upload → validate → extract → chunk → index → search. Retrieval is always scoped to your organization." icon={<BookOpen className="h-4 w-4" />} />

      <div className="grid gap-4 lg:grid-cols-[1fr_1.1fr]">
        {canWrite && (
          <Card
            onDragOver={(e) => { e.preventDefault(); setDrag(true); }} onDragLeave={() => setDrag(false)}
            onDrop={(e) => { e.preventDefault(); setDrag(false); onFiles(e.dataTransfer.files); }}
            className={cn('flex flex-col items-center justify-center border-dashed px-6 py-8 text-center transition-colors', drag && 'border-brand bg-brand-50/40')}>
            <UploadCloud className="mb-2 h-7 w-7 text-ink-3" />
            <p className="text-[14px] font-medium">Drop files here or <button className="text-brand-600 underline-offset-2 hover:underline" onClick={() => fileRef.current?.click()}>browse</button></p>
            <p className="mt-1 text-[12.5px] text-ink-3">TXT, MD, PDF, DOCX · up to 5 MB · duplicates are detected by checksum</p>
            <input ref={fileRef} type="file" multiple accept=".txt,.md,.pdf,.docx" className="hidden" onChange={(e) => { onFiles(e.target.files); e.target.value = ''; }} />
            {upload.isPending && <p className="mt-3 text-[12.5px] text-ink-3">Uploading…</p>}
          </Card>
        )}
        <Card className={canWrite ? '' : 'lg:col-span-2'}>
          <CardHeader title="Search the knowledge base" description="PostgreSQL full-text search with ranking — the same retrieval agents use" />
          <form className="flex gap-2 p-4 pb-2" onSubmit={(e) => { e.preventDefault(); setSearchTerm(q.trim()); }}>
            <div className="relative flex-1"><Search className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-ink-3" /><Input className="pl-9" value={q} onChange={(e) => setQ(e.target.value)} placeholder="e.g. how long do refunds take?" aria-label="Search knowledge" /></div>
            <Button type="submit" variant="secondary" disabled={!q.trim()}>Search</Button>
          </form>
          <div className="max-h-[230px] overflow-y-auto px-4 pb-4">
            {search.isFetching ? <Skeleton className="h-20" /> : search.data ? (
              search.data.data.length === 0 ? <p className="py-6 text-center text-[13px] text-ink-3">No matches for “{searchTerm}”.</p> : (
                <div className="space-y-2">
                  <p className="text-[11.5px] text-ink-3">{search.data.data.length} results in {search.data.meta?.took_ms} ms</p>
                  {search.data.data.map((h: any) => (
                    <button key={h.chunk_id} onClick={() => setView(h.document_id)} className="block w-full rounded-lg border border-line p-2.5 text-left hover:bg-zinc-50">
                      <div className="flex justify-between text-[12px]"><span className="font-medium">{h.filename} · #{h.position}</span><span className="tabular text-ink-3">score {h.score}</span></div>
                      <p className="mt-1 text-[12.5px] text-ink-2" dangerouslySetInnerHTML={{ __html: h.snippet.replace(/</g, '&lt;').replace(/\*\*(.+?)\*\*/g, '<mark class="bg-yellow-100 rounded px-0.5">$1</mark>') }} />
                    </button>
                  ))}
                </div>
              )
            ) : <p className="py-6 text-center text-[13px] text-ink-3">Results show the matched chunk with highlighted terms.</p>}
          </div>
        </Card>
      </div>

      <Card className="mt-4">
        <div className="flex flex-col gap-2 border-b border-line px-5 py-3 sm:flex-row sm:items-center sm:justify-between">
          <h3 className="text-[14px] font-semibold">Documents</h3>
          <div className="flex gap-2">
            <Input className="h-8 sm:w-52" placeholder="Filter by name…" value={filter} onChange={(e) => setFilter(e.target.value)} aria-label="Filter documents" />
            <Select className="h-8 sm:w-36" value={status} onChange={(e) => setStatus(e.target.value)} aria-label="Status filter">
              <option value="">All statuses</option><option value="ready">Ready</option><option value="processing">Processing</option><option value="queued">Queued</option><option value="failed">Failed</option>
            </Select>
          </div>
        </div>
        {docs.isError ? <ErrorState error={docs.error} onRetry={() => docs.refetch()} /> : docs.isLoading ? <div className="space-y-2 p-4">{Array.from({ length: 4 }).map((_, i) => <Skeleton key={i} className="h-10" />)}</div> :
          docs.data!.length === 0 ? <EmptyState icon={<FileText className="h-5 w-5" />} title="No documents" description="Upload policies, FAQs or guides so agents can ground their answers." /> : (
            <Table>
              <thead><tr><Th>Document</Th><Th>Status</Th><Th className="text-right">Chunks</Th><Th className="text-right">Size</Th><Th className="text-right">Processing</Th><Th>Uploaded</Th><Th /></tr></thead>
              <tbody>
                {docs.data!.map((d) => (
                  <tr key={d.id} className="hover:bg-zinc-50">
                    <Td>
                      <button onClick={() => setView(d.id)} className="flex items-center gap-2 text-left font-medium hover:underline"><FileText className="h-4 w-4 text-ink-3" />{d.filename}</button>
                      {d.error && <p className="mt-0.5 max-w-md text-[12px] text-red-600">{d.error}</p>}
                    </Td>
                    <Td><StatusBadge status={d.status} /></Td>
                    <Td className="tabular text-right">{d.chunk_count}</Td>
                    <Td className="tabular text-right">{fmtBytes(d.size_bytes)}</Td>
                    <Td className="tabular text-right text-ink-3">{d.processing_ms ? fmtMs(d.processing_ms) : '—'}</Td>
                    <Td className="text-ink-3">{fmtDate(d.created_at)} <Badge className="ml-1">v{d.index_version}</Badge></Td>
                    <Td className="text-right">
                      {canWrite && (
                        <div className="flex justify-end gap-1">
                          <Button size="icon" variant="ghost" title="Re-index" aria-label="Re-index" onClick={() => reindex.mutate(d.id)} disabled={d.status === 'processing'}><RefreshCw className="h-3.5 w-3.5" /></Button>
                          <Button size="icon" variant="ghost" title="Delete" aria-label="Delete" onClick={() => setToDelete(d)}><Trash2 className="h-3.5 w-3.5 text-red-600" /></Button>
                        </div>
                      )}
                    </Td>
                  </tr>
                ))}
              </tbody>
            </Table>
          )}
      </Card>
      {view && <DocDialog id={view} onClose={() => setView(null)} />}
      <ConfirmDialog open={!!toDelete} onOpenChange={(o) => !o && setToDelete(null)} title={`Delete ${toDelete?.filename}?`} destructive confirmLabel="Delete" loading={del.isPending}
        description="The document and all its chunks are removed. Agents will no longer retrieve it." onConfirm={() => del.mutate(toDelete.id)} />
    </>
  );
}
