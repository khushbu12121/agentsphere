import { Router } from 'express';
import multer from 'multer';
import { z } from 'zod';
import { query, queryOne } from '../../db/pool';
import { ah, ok, parse, pageParams } from '../../lib/http';
import { badRequest, conflict, notFound } from '../../lib/errors';
import { requirePermission } from '../../middleware/auth';
import { audit } from '../../lib/audit';
import { config } from '../../config';
import { sha256 } from '../../lib/crypto';
import { processDocument, validateUpload } from './pipeline';
import { searchKnowledge } from './search';

export const knowledgeRouter = Router();
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: config.UPLOAD_MAX_BYTES, files: 1 } });

const LIST_COLS = `id, filename, mime_type, size_bytes, status, error, chunk_count, char_count, processing_ms, index_version, chunk_size, created_at, updated_at`;

knowledgeRouter.get(
  '/documents',
  requirePermission('knowledge:read'),
  ah(async (req, res) => {
    const { page, pageSize, offset } = pageParams(req.query);
    const search = typeof req.query.search === 'string' && req.query.search ? `%${req.query.search}%` : null;
    const status = typeof req.query.status === 'string' && req.query.status ? req.query.status : null;
    const p = [req.auth!.orgId, search, status];
    const rows = await query(
      `SELECT ${LIST_COLS} FROM knowledge_documents WHERE org_id=$1 AND ($2::text IS NULL OR filename ILIKE $2) AND ($3::text IS NULL OR status=$3)
        ORDER BY created_at DESC LIMIT ${pageSize} OFFSET ${offset}`,
      p,
    );
    const total = await queryOne(`SELECT count(*)::int n FROM knowledge_documents WHERE org_id=$1 AND ($2::text IS NULL OR filename ILIKE $2) AND ($3::text IS NULL OR status=$3)`, p);
    ok(res, rows, 200, { page, pageSize, total: total.n });
  }),
);

knowledgeRouter.post(
  '/documents',
  requirePermission('knowledge:write'),
  upload.single('file'),
  ah(async (req, res) => {
    if (!req.file) throw badRequest('Attach a file in the "file" field');
    const filename = req.file.originalname.replace(/[^\w.\- ()]/g, '_').slice(0, 200);
    const { mime } = validateUpload(filename, req.file.buffer);
    const chunkSize = parse(z.coerce.number().int().min(200).max(4000).default(800), req.body?.chunk_size);
    const orgId = req.auth!.orgId;
    const checksum = sha256(req.file.buffer.toString('base64'));
    const dup = await queryOne('SELECT id, filename FROM knowledge_documents WHERE org_id=$1 AND checksum=$2', [orgId, checksum]);
    if (dup) throw conflict(`This file was already uploaded as "${dup.filename}"`);
    const doc = await queryOne(
      `INSERT INTO knowledge_documents (org_id, filename, mime_type, size_bytes, checksum, status, file_data, chunk_size, uploaded_by)
       VALUES ($1,$2,$3,$4,$5,'queued',$6,$7,$8) RETURNING ${LIST_COLS}`,
      [orgId, filename, mime, req.file.size, checksum, req.file.buffer, chunkSize, req.auth!.userId],
    );
    await audit(req, orgId, 'document.uploaded', 'document', doc.id, { filename, size: req.file.size });
    if (req.query.wait === 'true') {
      await processDocument(doc.id, orgId);
      return ok(res, await queryOne(`SELECT ${LIST_COLS} FROM knowledge_documents WHERE id=$1`, [doc.id]), 201);
    }
    setImmediate(() => processDocument(doc.id, orgId));
    ok(res, doc, 202);
  }),
);

knowledgeRouter.get(
  '/documents/:id',
  requirePermission('knowledge:read'),
  ah(async (req, res) => {
    const id = parse(z.string().uuid(), req.params.id);
    const doc = await queryOne(`SELECT ${LIST_COLS} FROM knowledge_documents WHERE id=$1 AND org_id=$2`, [id, req.auth!.orgId]);
    if (!doc) throw notFound('Document');
    doc.chunks = await query(`SELECT id, position, content, token_count FROM knowledge_chunks WHERE document_id=$1 AND org_id=$2 ORDER BY position LIMIT 200`, [id, req.auth!.orgId]);
    doc.agents = await query(`SELECT a.id, a.name FROM agents a JOIN agent_knowledge ak ON ak.agent_id=a.id WHERE ak.document_id=$1 AND a.org_id=$2`, [id, req.auth!.orgId]);
    ok(res, doc);
  }),
);

knowledgeRouter.post(
  '/documents/:id/reindex',
  requirePermission('knowledge:write'),
  ah(async (req, res) => {
    const id = parse(z.string().uuid(), req.params.id);
    const chunkSize = req.body?.chunk_size ? parse(z.coerce.number().int().min(200).max(4000), req.body.chunk_size) : null;
    const doc = await queryOne(`UPDATE knowledge_documents SET status='queued', chunk_size=COALESCE($3, chunk_size) WHERE id=$1 AND org_id=$2 AND status <> 'processing' RETURNING id`, [id, req.auth!.orgId, chunkSize]);
    if (!doc) throw notFound('Document (or it is currently processing)');
    await audit(req, req.auth!.orgId, 'document.reindexed', 'document', id, { chunk_size: chunkSize });
    if (req.query.wait === 'true') await processDocument(id, req.auth!.orgId);
    else setImmediate(() => processDocument(id, req.auth!.orgId));
    ok(res, await queryOne(`SELECT ${LIST_COLS} FROM knowledge_documents WHERE id=$1`, [id]), 202);
  }),
);

knowledgeRouter.delete(
  '/documents/:id',
  requirePermission('knowledge:write'),
  ah(async (req, res) => {
    const id = parse(z.string().uuid(), req.params.id);
    const row = await queryOne('DELETE FROM knowledge_documents WHERE id=$1 AND org_id=$2 RETURNING filename', [id, req.auth!.orgId]);
    if (!row) throw notFound('Document');
    await audit(req, req.auth!.orgId, 'document.deleted', 'document', id, { filename: row.filename });
    ok(res, { deleted: true });
  }),
);

knowledgeRouter.get(
  '/search',
  requirePermission('knowledge:read'),
  ah(async (req, res) => {
    const q = parse(z.string().trim().min(1, 'Query is required').max(500), req.query.q);
    const limit = parse(z.coerce.number().int().min(1).max(20).default(8), req.query.limit);
    const t0 = Date.now();
    const results = await searchKnowledge(req.auth!.orgId, q, { limit });
    ok(res, results, 200, { query: q, took_ms: Date.now() - t0 });
  }),
);
