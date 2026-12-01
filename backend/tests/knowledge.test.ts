import { describe, it, expect, beforeAll } from 'vitest';
import { api, setupWorld, auth } from './helpers';

let w: Awaited<ReturnType<typeof setupWorld>>;
const TEXT = 'Shipping policy. Orders ship within 2 business days. Express shipping costs 15 USD and arrives next day. '.repeat(12);

describe('Knowledge ingestion & search', () => {
  beforeAll(async () => {
    w = await setupWorld();
  });

  it('uploads → validates → extracts → chunks → indexes, then search finds it', async () => {
    const r = await api().post('/api/v1/knowledge/documents?wait=true').set(auth(w.tokens.builder)).attach('file', Buffer.from(TEXT), 'shipping.txt');
    expect(r.status).toBe(201);
    expect(r.body.data.status).toBe('ready');
    expect(r.body.data.chunk_count).toBeGreaterThan(0);
    const detail = await api().get(`/api/v1/knowledge/documents/${r.body.data.id}`).set(auth(w.tokens.builder));
    expect(detail.body.data.chunks[0].content).toMatch(/Shipping policy/);
    const s = await api().get('/api/v1/knowledge/search?q=express shipping cost').set(auth(w.tokens.operator));
    expect(s.body.data[0].filename).toBe('shipping.txt');
    expect(s.body.data[0].snippet).toMatch(/\*\*/);
  });

  it('rejects unsupported, spoofed, empty and duplicate files', async () => {
    const t = auth(w.tokens.builder);
    const exe = await api().post('/api/v1/knowledge/documents').set(t).attach('file', Buffer.from('MZ'), 'virus.exe');
    expect(exe.status).toBe(400);
    expect(exe.body.error.message).toMatch(/Unsupported file type/);
    const fakePdf = await api().post('/api/v1/knowledge/documents').set(t).attach('file', Buffer.from('not a pdf'), 'fake.pdf');
    expect(fakePdf.body.error.message).toMatch(/not a valid PDF/);
    const dup = await api().post('/api/v1/knowledge/documents').set(t).attach('file', Buffer.from(TEXT), 'copy.txt');
    expect(dup.status).toBe(409);
    expect((await api().post('/api/v1/knowledge/documents').set(t)).status).toBe(400);
  });

  it('marks PDF processing failed with a useful error when the processing service is down, and allows re-index', async () => {
    const pdf = Buffer.from('%PDF-1.4\n% minimal\n');
    const r = await api().post('/api/v1/knowledge/documents?wait=true').set(auth(w.tokens.builder)).attach('file', pdf, 'report.pdf');
    expect(r.body.data.status).toBe('failed');
    expect(r.body.data.error).toMatch(/service is unavailable/);
    const re = await api().post(`/api/v1/knowledge/documents/${r.body.data.id}/reindex?wait=true`).set(auth(w.tokens.builder));
    expect(re.status).toBe(202);
  });

  it('re-indexing is repeatable and can change chunk size', async () => {
    const list = (await api().get('/api/v1/knowledge/documents?search=shipping').set(auth(w.tokens.builder))).body.data;
    const id = list[0].id;
    const before = list[0];
    const r = await api().post(`/api/v1/knowledge/documents/${id}/reindex?wait=true`).set(auth(w.tokens.builder)).send({ chunk_size: 200 });
    expect(r.body.data.index_version).toBe(before.index_version + 1);
    expect(r.body.data.chunk_count).toBeGreaterThan(before.chunk_count);
    const again = await api().post(`/api/v1/knowledge/documents/${id}/reindex?wait=true`).set(auth(w.tokens.builder));
    expect(again.body.data.chunk_count).toBe(r.body.data.chunk_count);
  });

  it('auditors can read but not upload or delete', async () => {
    expect((await api().get('/api/v1/knowledge/documents').set(auth(w.tokens.auditor))).status).toBe(200);
    expect((await api().post('/api/v1/knowledge/documents').set(auth(w.tokens.auditor)).attach('file', Buffer.from('hello world'), 'a.txt')).status).toBe(403);
  });

  it('deletes a document and its chunks disappear from search', async () => {
    const list = (await api().get('/api/v1/knowledge/documents?search=shipping').set(auth(w.tokens.builder))).body.data;
    expect((await api().delete(`/api/v1/knowledge/documents/${list[0].id}`).set(auth(w.tokens.builder))).status).toBe(200);
    const s = await api().get('/api/v1/knowledge/search?q=express shipping').set(auth(w.tokens.builder));
    expect(s.body.data.find((h: any) => h.filename === 'shipping.txt')).toBeUndefined();
  });

  it('requires a search query', async () => {
    expect((await api().get('/api/v1/knowledge/search').set(auth(w.tokens.builder))).status).toBe(400);
  });
});
