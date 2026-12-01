import { Router } from 'express';
import { z } from 'zod';
import { PoolClient } from 'pg';
import { query, queryOne, tx } from '../../db/pool';
import { ah, ok, parse, pageParams } from '../../lib/http';
import { badRequest, notFound } from '../../lib/errors';
import { requirePermission } from '../../middleware/auth';
import { audit } from '../../lib/audit';
import { sha256 } from '../../lib/crypto';
import { MODELS } from '../../providers/pricing';

export const agentsRouter = Router();

const uuid = z.string().uuid();
const agentFields = {
  name: z.string().trim().min(2).max(80),
  description: z.string().trim().max(500).default(''),
  provider: z.enum(['demo', 'gemini', 'openai']).default('demo'),
  model: z.string().trim().min(1).max(60).optional(),
  temperature: z.coerce.number().min(0).max(2).default(0.2),
  max_steps: z.coerce.number().int().min(1).max(20).default(6),
  token_limit: z.coerce.number().int().min(100).max(200000).default(4000),
  is_active: z.boolean().default(true),
  tool_ids: z.array(uuid).max(20).default([]),
  document_ids: z.array(uuid).max(100).default([]),
};
const createSchema = z.object({ ...agentFields, system_prompt: z.string().trim().min(10).max(20000) });
// Explicit optional fields (no defaults) so a PATCH never resets omitted values.
const updateSchema = z.object({
  name: agentFields.name.optional(),
  description: z.string().trim().max(500).optional(),
  provider: z.enum(['demo', 'gemini', 'openai']).optional(),
  model: z.string().trim().min(1).max(60).optional(),
  temperature: z.coerce.number().min(0).max(2).optional(),
  max_steps: z.coerce.number().int().min(1).max(20).optional(),
  token_limit: z.coerce.number().int().min(100).max(200000).optional(),
  is_active: z.boolean().optional(),
  tool_ids: z.array(uuid).max(20).optional(),
  document_ids: z.array(uuid).max(100).optional(),
});

function resolveModel(provider: string, model?: string) {
  const allowed = MODELS[provider];
  if (!model) return allowed[0];
  if (!allowed.includes(model)) throw badRequest(`Model "${model}" is not available for provider "${provider}"`, { allowed });
  return model;
}

/** Replace an agent's tool & knowledge links, verifying every id belongs to the same tenant. */
async function setLinks(c: PoolClient, orgId: string, agentId: string, toolIds?: string[], docIds?: string[]) {
  if (toolIds) {
    const found = await c.query('SELECT id FROM tools WHERE org_id=$1 AND id = ANY($2::uuid[])', [orgId, toolIds]);
    if (found.rowCount !== new Set(toolIds).size) throw badRequest('One or more tools do not exist in this organization');
    await c.query('DELETE FROM agent_tools WHERE agent_id=$1 AND org_id=$2', [agentId, orgId]);
    for (const id of new Set(toolIds)) await c.query('INSERT INTO agent_tools (agent_id, tool_id, org_id) VALUES ($1,$2,$3)', [agentId, id, orgId]);
  }
  if (docIds) {
    const found = await c.query('SELECT id FROM knowledge_documents WHERE org_id=$1 AND id = ANY($2::uuid[])', [orgId, docIds]);
    if (found.rowCount !== new Set(docIds).size) throw badRequest('One or more documents do not exist in this organization');
    await c.query('DELETE FROM agent_knowledge WHERE agent_id=$1 AND org_id=$2', [agentId, orgId]);
    for (const id of new Set(docIds)) await c.query('INSERT INTO agent_knowledge (agent_id, document_id, org_id) VALUES ($1,$2,$3)', [agentId, id, orgId]);
  }
}

async function loadAgent(orgId: string, id: string) {
  const agent = await queryOne(
    `SELECT a.*, pv.version AS prompt_version, pv.system_prompt,
            (SELECT count(*)::int FROM executions e WHERE e.agent_id=a.id) AS execution_count,
            (SELECT max(created_at) FROM executions e WHERE e.agent_id=a.id) AS last_run_at
       FROM agents a LEFT JOIN prompt_versions pv ON pv.id=a.active_prompt_version_id
      WHERE a.id=$1 AND a.org_id=$2`,
    [id, orgId],
  );
  if (!agent) throw notFound('Agent');
  agent.tools = await query(
    `SELECT t.id, t.key, t.name, t.enabled, t.requires_approval FROM tools t JOIN agent_tools at ON at.tool_id=t.id WHERE at.agent_id=$1 AND t.org_id=$2 ORDER BY t.name`,
    [id, orgId],
  );
  agent.documents = await query(
    `SELECT d.id, d.filename, d.status FROM knowledge_documents d JOIN agent_knowledge ak ON ak.document_id=d.id WHERE ak.agent_id=$1 AND d.org_id=$2 ORDER BY d.filename`,
    [id, orgId],
  );
  return agent;
}

agentsRouter.get(
  '/',
  requirePermission('agents:read'),
  ah(async (req, res) => {
    const { page, pageSize, offset } = pageParams(req.query);
    const search = typeof req.query.search === 'string' ? `%${req.query.search}%` : null;
    const status = req.query.status === 'active' ? true : req.query.status === 'inactive' ? false : null;
    const params = [req.auth!.orgId, search, status];
    const rows = await query(
      `SELECT a.id, a.name, a.description, a.provider, a.model, a.is_active, a.max_steps, a.token_limit, a.temperature, a.created_at, a.updated_at,
              pv.version AS prompt_version,
              (SELECT count(*)::int FROM agent_tools at WHERE at.agent_id=a.id) AS tool_count,
              (SELECT count(*)::int FROM executions e WHERE e.agent_id=a.id) AS execution_count,
              (SELECT max(created_at) FROM executions e WHERE e.agent_id=a.id) AS last_run_at
         FROM agents a LEFT JOIN prompt_versions pv ON pv.id=a.active_prompt_version_id
        WHERE a.org_id=$1 AND ($2::text IS NULL OR a.name ILIKE $2 OR a.description ILIKE $2) AND ($3::bool IS NULL OR a.is_active=$3)
        ORDER BY a.created_at DESC LIMIT ${pageSize} OFFSET ${offset}`,
      params,
    );
    const total = await queryOne(
      `SELECT count(*)::int AS n FROM agents a WHERE a.org_id=$1 AND ($2::text IS NULL OR a.name ILIKE $2 OR a.description ILIKE $2) AND ($3::bool IS NULL OR a.is_active=$3)`,
      params,
    );
    ok(res, rows, 200, { page, pageSize, total: total.n });
  }),
);

agentsRouter.get('/:id', requirePermission('agents:read'), ah(async (req, res) => ok(res, await loadAgent(req.auth!.orgId, parse(uuid, req.params.id)))));

agentsRouter.post(
  '/',
  requirePermission('agents:write'),
  ah(async (req, res) => {
    const b = parse(createSchema, req.body);
    const orgId = req.auth!.orgId;
    const model = resolveModel(b.provider, b.model);
    const id = await tx(async (c) => {
      const a = (
        await c.query(
          `INSERT INTO agents (org_id, name, description, provider, model, temperature, max_steps, token_limit, is_active, created_by)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING id`,
          [orgId, b.name, b.description, b.provider, model, b.temperature, b.max_steps, b.token_limit, b.is_active, req.auth!.userId],
        )
      ).rows[0];
      const pv = (
        await c.query(
          `INSERT INTO prompt_versions (org_id, agent_id, version, system_prompt, change_note, status, content_hash, created_by, published_at)
           VALUES ($1,$2,1,$3,'Initial version','published',$4,$5,now()) RETURNING id`,
          [orgId, a.id, b.system_prompt, sha256(b.system_prompt), req.auth!.userId],
        )
      ).rows[0];
      await c.query('UPDATE agents SET active_prompt_version_id=$1 WHERE id=$2', [pv.id, a.id]);
      await setLinks(c, orgId, a.id, b.tool_ids, b.document_ids);
      return a.id;
    });
    await audit(req, orgId, 'agent.created', 'agent', id, { name: b.name, provider: b.provider, tools: b.tool_ids.length });
    ok(res, await loadAgent(orgId, id), 201);
  }),
);

agentsRouter.patch(
  '/:id',
  requirePermission('agents:write'),
  ah(async (req, res) => {
    const id = parse(uuid, req.params.id);
    const b = parse(updateSchema, req.body);
    const orgId = req.auth!.orgId;
    const current = await queryOne('SELECT * FROM agents WHERE id=$1 AND org_id=$2', [id, orgId]);
    if (!current) throw notFound('Agent');
    const provider = b.provider ?? current.provider;
    const model = b.provider || b.model ? resolveModel(provider, b.model ?? (b.provider ? undefined : current.model)) : current.model;
    await tx(async (c) => {
      await c.query(
        `UPDATE agents SET name=$3, description=$4, provider=$5, model=$6, temperature=$7, max_steps=$8, token_limit=$9, is_active=$10, updated_at=now()
          WHERE id=$1 AND org_id=$2`,
        [id, orgId, b.name ?? current.name, b.description ?? current.description, provider, model, b.temperature ?? current.temperature,
          b.max_steps ?? current.max_steps, b.token_limit ?? current.token_limit, b.is_active ?? current.is_active],
      );
      await setLinks(c, orgId, id, b.tool_ids, b.document_ids);
    });
    const changed = Object.keys(req.body ?? {});
    const action = changed.length === 1 && changed[0] === 'is_active' ? (b.is_active ? 'agent.activated' : 'agent.deactivated') : 'agent.updated';
    await audit(req, orgId, action, 'agent', id, { fields: changed });
    ok(res, await loadAgent(orgId, id));
  }),
);

agentsRouter.delete(
  '/:id',
  requirePermission('agents:write'),
  ah(async (req, res) => {
    const id = parse(uuid, req.params.id);
    const row = await queryOne('DELETE FROM agents WHERE id=$1 AND org_id=$2 RETURNING name', [id, req.auth!.orgId]);
    if (!row) throw notFound('Agent');
    await audit(req, req.auth!.orgId, 'agent.deleted', 'agent', id, { name: row.name });
    ok(res, { deleted: true });
  }),
);

/* ---------------- Prompt versions ---------------- */

agentsRouter.get(
  '/:id/prompts',
  requirePermission('agents:read'),
  ah(async (req, res) => {
    const id = parse(uuid, req.params.id);
    const agent = await queryOne('SELECT active_prompt_version_id FROM agents WHERE id=$1 AND org_id=$2', [id, req.auth!.orgId]);
    if (!agent) throw notFound('Agent');
    const rows = await query(
      `SELECT pv.*, u.name AS author FROM prompt_versions pv LEFT JOIN users u ON u.id=pv.created_by
        WHERE pv.agent_id=$1 AND pv.org_id=$2 ORDER BY pv.version DESC`,
      [id, req.auth!.orgId],
    );
    ok(res, rows.map((r) => ({ ...r, is_active: r.id === agent.active_prompt_version_id })));
  }),
);

agentsRouter.post(
  '/:id/prompts',
  requirePermission('prompts:write'),
  ah(async (req, res) => {
    const id = parse(uuid, req.params.id);
    const b = parse(z.object({ system_prompt: z.string().trim().min(10).max(20000), change_note: z.string().trim().max(300).default(''), publish: z.boolean().default(false) }), req.body);
    const orgId = req.auth!.orgId;
    const agent = await queryOne('SELECT id FROM agents WHERE id=$1 AND org_id=$2', [id, orgId]);
    if (!agent) throw notFound('Agent');
    const hash = sha256(b.system_prompt);
    const dup = await queryOne('SELECT version FROM prompt_versions WHERE agent_id=$1 AND content_hash=$2', [id, hash]);
    if (dup) throw badRequest(`This prompt is identical to version ${dup.version}`);
    const pv = await tx(async (c) => {
      // lock the agent row so concurrent saves get sequential version numbers
      await c.query('SELECT id FROM agents WHERE id=$1 FOR UPDATE', [id]);
      const next = (await c.query('SELECT COALESCE(max(version),0)+1 AS v FROM prompt_versions WHERE agent_id=$1', [id])).rows[0].v;
      const row = (
        await c.query(
          `INSERT INTO prompt_versions (org_id, agent_id, version, system_prompt, change_note, status, content_hash, created_by, published_at)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING *`,
          [orgId, id, next, b.system_prompt, b.change_note, b.publish ? 'published' : 'draft', hash, req.auth!.userId, b.publish ? new Date() : null],
        )
      ).rows[0];
      if (b.publish) {
        await c.query(`UPDATE prompt_versions SET status='archived' WHERE agent_id=$1 AND status='published' AND id<>$2`, [id, row.id]);
        await c.query('UPDATE agents SET active_prompt_version_id=$1, updated_at=now() WHERE id=$2', [row.id, id]);
      }
      return row;
    });
    await audit(req, orgId, b.publish ? 'prompt.published' : 'prompt.version_created', 'prompt_version', pv.id, { agent_id: id, version: pv.version, note: b.change_note });
    ok(res, pv, 201);
  }),
);

/** Publish a version. Publishing an older version is a rollback. */
agentsRouter.post(
  '/:id/prompts/:versionId/publish',
  requirePermission('prompts:publish'),
  ah(async (req, res) => {
    const id = parse(uuid, req.params.id);
    const versionId = parse(uuid, req.params.versionId);
    const orgId = req.auth!.orgId;
    const result = await tx(async (c) => {
      const agent = (await c.query('SELECT a.*, pv.version AS active_version FROM agents a LEFT JOIN prompt_versions pv ON pv.id=a.active_prompt_version_id WHERE a.id=$1 AND a.org_id=$2 FOR UPDATE OF a', [id, orgId])).rows[0];
      if (!agent) throw notFound('Agent');
      const pv = (await c.query('SELECT * FROM prompt_versions WHERE id=$1 AND agent_id=$2 AND org_id=$3', [versionId, id, orgId])).rows[0];
      if (!pv) throw notFound('Prompt version');
      await c.query(`UPDATE prompt_versions SET status='archived' WHERE agent_id=$1 AND status='published' AND id<>$2`, [id, versionId]);
      await c.query(`UPDATE prompt_versions SET status='published', published_at=now() WHERE id=$1`, [versionId]);
      await c.query('UPDATE agents SET active_prompt_version_id=$1, updated_at=now() WHERE id=$2', [versionId, id]);
      return { pv, rollback: agent.active_version != null && pv.version < agent.active_version, from: agent.active_version };
    });
    await audit(req, orgId, result.rollback ? 'prompt.rolled_back' : 'prompt.published', 'prompt_version', versionId, { agent_id: id, version: result.pv.version, from_version: result.from });
    ok(res, { published: result.pv.version, rollback: result.rollback });
  }),
);
