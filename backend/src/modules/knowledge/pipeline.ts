import path from 'path';
import { query, queryOne, tx } from '../../db/pool';
import { config } from '../../config';
import { badRequest } from '../../lib/errors';
import { logger } from '../../lib/logger';
import { estimateTokens } from '../../providers/pricing';

export const ALLOWED: Record<string, string[]> = {
  '.txt': ['text/plain'],
  '.md': ['text/markdown', 'text/plain', 'text/x-markdown'],
  '.pdf': ['application/pdf'],
  '.docx': ['application/vnd.openxmlformats-officedocument.wordprocessingml.document'],
};

/** Validate extension, size and magic bytes before anything is stored. */
export function validateUpload(filename: string, buf: Buffer) {
  const ext = path.extname(filename).toLowerCase();
  if (!ALLOWED[ext]) throw badRequest(`Unsupported file type "${ext || 'none'}". Allowed: TXT, MD, PDF, DOCX`);
  if (buf.length === 0) throw badRequest('File is empty');
  if (buf.length > config.UPLOAD_MAX_BYTES) throw badRequest(`File exceeds ${Math.round(config.UPLOAD_MAX_BYTES / 1024 / 1024)} MB limit`);
  if (ext === '.pdf' && buf.subarray(0, 5).toString('latin1') !== '%PDF-') throw badRequest('File content is not a valid PDF');
  if (ext === '.docx' && !(buf[0] === 0x50 && buf[1] === 0x4b)) throw badRequest('File content is not a valid DOCX');
  if ((ext === '.txt' || ext === '.md') && buf.includes(0)) throw badRequest('Text file contains binary data');
  return { ext, mime: ALLOWED[ext][0] };
}

interface Processed {
  chunks: { position: number; content: string; token_count: number }[];
  text: string;
  processing_ms: number;
  engine: string;
}

async function processRemote(filename: string, buf: Buffer, chunkSize: number): Promise<Processed> {
  const form = new FormData();
  form.append('file', new Blob([new Uint8Array(buf)]), filename);
  form.append('chunk_size', String(chunkSize));
  form.append('overlap', String(Math.round(chunkSize * 0.12)));
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), 30000);
  try {
    const res = await fetch(`${config.AI_SERVICE_URL}/documents/process`, { method: 'POST', body: form, signal: ctrl.signal });
    const body: any = await res.json().catch(() => ({}));
    if (!res.ok) {
      const err: any = new Error(body?.detail?.message ?? body?.detail ?? `Processing service error ${res.status}`);
      err.fromService = true;
      throw err;
    }
    return { chunks: body.chunks, text: body.text, processing_ms: body.processing_ms, engine: 'ai-service' };
  } finally {
    clearTimeout(t);
  }
}

/** Minimal local chunker for plain text, used only when the AI service is unreachable. */
export function chunkText(text: string, size = 800, overlap = 100) {
  const clean = text.replace(/\r/g, '').replace(/[ \t]+/g, ' ').replace(/\n{3,}/g, '\n\n').trim();
  const chunks: { position: number; content: string; token_count: number }[] = [];
  let i = 0;
  while (i < clean.length) {
    let end = Math.min(clean.length, i + size);
    if (end < clean.length) {
      const brk = Math.max(clean.lastIndexOf('\n\n', end), clean.lastIndexOf('. ', end));
      if (brk > i + size * 0.5) end = brk + 1;
    }
    const content = clean.slice(i, end).trim();
    if (content) chunks.push({ position: chunks.length, content, token_count: estimateTokens(content) });
    if (end >= clean.length) break;
    i = Math.max(end - overlap, i + 1);
  }
  return chunks;
}

/** Upload → validate → extract → chunk → store → index (tsvector is a generated column). Idempotent per run. */
export async function processDocument(docId: string, orgId: string) {
  const doc = await queryOne(`UPDATE knowledge_documents SET status='processing', error=NULL, updated_at=now() WHERE id=$1 AND org_id=$2 RETURNING *`, [docId, orgId]);
  if (!doc) return;
  const t0 = Date.now();
  try {
    let processed: Processed;
    try {
      processed = await processRemote(doc.filename, doc.file_data, doc.chunk_size);
    } catch (e: any) {
      if (!doc.mime_type.startsWith('text/')) {
        throw new Error('Document processing service is unavailable. Retry with "Re-index" once it is running.');
      }

      const text = Buffer.from(doc.file_data).toString('utf8');
      processed = {
        text,
        chunks: chunkText(text, doc.chunk_size),
        processing_ms: Date.now() - t0,
        engine: 'local-fallback',
      };
    }
    if (!processed.chunks.length) throw new Error('No extractable text found in document');
    await tx(async (c) => {
      await c.query('DELETE FROM knowledge_chunks WHERE document_id=$1 AND org_id=$2', [docId, orgId]);
      for (const ch of processed.chunks) {
        await c.query(`INSERT INTO knowledge_chunks (org_id, document_id, position, content, token_count) VALUES ($1,$2,$3,$4,$5)`, [orgId, docId, ch.position, ch.content, ch.token_count]);
      }
      await c.query(
        `UPDATE knowledge_documents SET status='ready', chunk_count=$3, char_count=$4, processing_ms=$5, extracted_text=$6,
                index_version=index_version+1, updated_at=now() WHERE id=$1 AND org_id=$2`,
        [docId, orgId, processed.chunks.length, processed.text.length, Date.now() - t0, processed.text.slice(0, 2_000_000)],
      );
    });
  } catch (e: any) {
    logger.warn({ docId, err: e.message }, 'document processing failed');
    await query(`UPDATE knowledge_documents SET status='failed', error=$3, processing_ms=$4, updated_at=now() WHERE id=$1 AND org_id=$2`, [docId, orgId, String(e.message).slice(0, 500), Date.now() - t0]);
  }
}
