import { Router } from 'express';
import { z } from 'zod';
import { query, queryOne } from '../../db/pool';
import { ah, ok, parse } from '../../lib/http';
import { badRequest, notFound } from '../../lib/errors';
import { requirePermission } from '../../middleware/auth';
import { audit } from '../../lib/audit';
import { runToolWithTimeout, validateToolArgs } from '../../tools/executor';

export const toolsRouter = Router();

const hostRe = /^[a-z0-9.-]+\.[a-z]{2,}$/i;
const configSchemas: Record<string, z.ZodTypeAny> = {
  calculator: z.object({ precision: z.number().int().min(0).max(12) }),
  knowledge_search: z.object({ top_k: z.number().int().min(1).max(10) }),
  data_analyzer: z.object({ max_values: z.number().int().min(1).max(1000) }),
  email_draft: z.object({ allowed_domains: z.array(z.string().regex(hostRe)).max(20), sender: z.string().email() }),
  web_search: z.object({ max_results: z.number().int().min(1).max(5) }),
  http_request: z.object({ allowed_hosts: z.array(z.string().regex(hostRe)).max(20), method: z.enum(['GET', 'POST']) }),
};

toolsRouter.get(
  '/',
  requirePermission('tools:read'),
  ah(async (req, res) => {
    const rows = await query(
      `SELECT t.*, (SELECT count(*)::int FROM agent_tools at WHERE at.tool_id=t.id) AS agent_count,
              (SELECT count(*)::int FROM tool_calls tc WHERE tc.org_id=t.org_id AND tc.tool_key=t.key) AS call_count
         FROM tools t WHERE t.org_id=$1 ORDER BY t.category, t.name`,
      [req.auth!.orgId],
    );
    ok(res, rows);
  }),
);

toolsRouter.patch(
  '/:id',
  requirePermission('tools:write'),
  ah(async (req, res) => {
    const id = parse(z.string().uuid(), req.params.id);
    const b = parse(z.object({ enabled: z.boolean().optional(), requires_approval: z.boolean().optional(), config: z.record(z.string(), z.any()).optional() }), req.body);
    const orgId = req.auth!.orgId;
    const tool = await queryOne('SELECT * FROM tools WHERE id=$1 AND org_id=$2', [id, orgId]);
    if (!tool) throw notFound('Tool');
    if (b.requires_approval === false && tool.risk_level === 'high') {
      throw badRequest('High-risk tools must always require human approval');
    }
    let cfg = tool.config;
    if (b.config) cfg = parse(configSchemas[tool.key] ?? z.record(z.string(), z.any()), { ...tool.config, ...b.config });
    const configChanged = b.config && JSON.stringify(cfg) !== JSON.stringify(tool.config);
    const row = await queryOne(
      `UPDATE tools SET enabled=$3, requires_approval=$4, config=$5, schema_version = schema_version + $6, updated_at=now()
        WHERE id=$1 AND org_id=$2 RETURNING *`,
      [id, orgId, b.enabled ?? tool.enabled, b.requires_approval ?? tool.requires_approval, cfg, configChanged ? 1 : 0],
    );
    if (b.enabled !== undefined && b.enabled !== tool.enabled) {
      await audit(req, orgId, b.enabled ? 'tool.enabled' : 'tool.disabled', 'tool', id, { key: tool.key });
    }
    if (configChanged || (b.requires_approval !== undefined && b.requires_approval !== tool.requires_approval)) {
      await audit(req, orgId, 'tool.config_updated', 'tool', id, { key: tool.key, schema_version: row.schema_version, before: tool.config, after: cfg, requires_approval: row.requires_approval });
    }
    ok(res, row);
  }),
);

/** Test console. Approval-gated tools are only validated (dry run) — never executed from here. */
toolsRouter.post(
  '/:id/test',
  requirePermission('tools:write'),
  ah(async (req, res) => {
    const id = parse(z.string().uuid(), req.params.id);
    const { arguments: args } = parse(z.object({ arguments: z.record(z.string(), z.any()) }), req.body);
    const tool = await queryOne('SELECT * FROM tools WHERE id=$1 AND org_id=$2', [id, req.auth!.orgId]);
    if (!tool) throw notFound('Tool');
    if (!tool.enabled) throw badRequest('Tool is disabled');
    try {
      if (tool.requires_approval) {
        const validated = validateToolArgs(tool.key, args);
        return ok(res, { ok: true, dryRun: true, message: 'Arguments are valid. This tool requires approval, so it only runs inside an execution.', arguments: validated });
      }
      const t0 = Date.now();
      const result = await runToolWithTimeout(tool, args, { orgId: req.auth!.orgId });
      ok(res, { ok: true, result, duration_ms: Date.now() - t0 });
    } catch (e: any) {
      ok(res, { ok: false, error: e.message });
    }
  }),
);
