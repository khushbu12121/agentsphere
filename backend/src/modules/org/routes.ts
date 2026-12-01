import { Router } from 'express';
import bcrypt from 'bcryptjs';
import { z } from 'zod';
import { query, queryOne } from '../../db/pool';
import { ah, ok, parse, pageParams } from '../../lib/http';
import { badRequest, notFound } from '../../lib/errors';
import { requirePermission } from '../../middleware/auth';
import { audit } from '../../lib/audit';
import { encryptSecret, hint, randomToken, sha256 } from '../../lib/crypto';
import { API_KEY_SCOPES, ROLE_LABELS, ROLE_PERMISSIONS } from '../../lib/rbac';
import { aiServiceHealth } from '../../providers/gateway';
import { MODELS } from '../../providers/pricing';

export const orgRouter = Router();
export const auditRouter = Router();

orgRouter.get('/', ah(async (req, res) => ok(res, await queryOne('SELECT id, name, slug, default_provider, created_at FROM organizations WHERE id=$1', [req.auth!.orgId]))));

orgRouter.patch(
  '/',
  requirePermission('org:manage'),
  ah(async (req, res) => {
    const b = parse(z.object({ name: z.string().trim().min(2).max(120).optional(), default_provider: z.enum(['demo', 'gemini', 'openai']).optional() }), req.body);
    const row = await queryOne(
      `UPDATE organizations SET name=COALESCE($2,name), default_provider=COALESCE($3,default_provider) WHERE id=$1 RETURNING id, name, slug, default_provider`,
      [req.auth!.orgId, b.name ?? null, b.default_provider ?? null],
    );
    await audit(req, req.auth!.orgId, 'organization.updated', 'organization', req.auth!.orgId, b);
    ok(res, row);
  }),
);

orgRouter.get('/roles', ah(async (_req, res) => ok(res, Object.entries(ROLE_PERMISSIONS).map(([key, perms]) => ({ key, label: ROLE_LABELS[key as keyof typeof ROLE_LABELS], permissions: perms })))));

/* -------- Members -------- */
orgRouter.get(
  '/members',
  ah(async (req, res) => {
    ok(res, await query(
      `SELECT u.id, u.name, u.email, m.role, m.created_at FROM memberships m JOIN users u ON u.id=m.user_id WHERE m.org_id=$1 ORDER BY m.created_at`,
      [req.auth!.orgId],
    ));
  }),
);

const roleEnum = z.enum(['owner', 'builder', 'operator', 'auditor']);

orgRouter.post(
  '/members',
  requirePermission('members:manage'),
  ah(async (req, res) => {
    const b = parse(z.object({ email: z.string().trim().toLowerCase().email(), name: z.string().trim().min(2).max(80), role: roleEnum, password: z.string().min(8).max(128) }), req.body);
    let user = await queryOne('SELECT id FROM users WHERE email=$1', [b.email]);
    if (!user) user = await queryOne('INSERT INTO users (email, name, password_hash) VALUES ($1,$2,$3) RETURNING id', [b.email, b.name, await bcrypt.hash(b.password, 10)]);
    const exists = await queryOne('SELECT 1 FROM memberships WHERE org_id=$1 AND user_id=$2', [req.auth!.orgId, user.id]);
    if (exists) throw badRequest('User is already a member of this organization');
    await query('INSERT INTO memberships (org_id, user_id, role) VALUES ($1,$2,$3)', [req.auth!.orgId, user.id, b.role]);
    await audit(req, req.auth!.orgId, 'member.added', 'user', user.id, { email: b.email, role: b.role });
    ok(res, { id: user.id, email: b.email, name: b.name, role: b.role }, 201);
  }),
);

async function ownerCount(orgId: string) {
  return (await queryOne(`SELECT count(*)::int n FROM memberships WHERE org_id=$1 AND role='owner'`, [orgId])).n as number;
}

orgRouter.patch(
  '/members/:userId',
  requirePermission('members:manage'),
  ah(async (req, res) => {
    const userId = parse(z.string().uuid(), req.params.userId);
    const { role } = parse(z.object({ role: roleEnum }), req.body);
    const m = await queryOne('SELECT role FROM memberships WHERE org_id=$1 AND user_id=$2', [req.auth!.orgId, userId]);
    if (!m) throw notFound('Member');
    if (m.role === 'owner' && role !== 'owner' && (await ownerCount(req.auth!.orgId)) <= 1) throw badRequest('An organization must keep at least one owner');
    await query('UPDATE memberships SET role=$3 WHERE org_id=$1 AND user_id=$2', [req.auth!.orgId, userId, role]);
    await audit(req, req.auth!.orgId, 'member.role_changed', 'user', userId, { from: m.role, to: role });
    ok(res, { userId, role });
  }),
);

orgRouter.delete(
  '/members/:userId',
  requirePermission('members:manage'),
  ah(async (req, res) => {
    const userId = parse(z.string().uuid(), req.params.userId);
    const m = await queryOne('SELECT role FROM memberships WHERE org_id=$1 AND user_id=$2', [req.auth!.orgId, userId]);
    if (!m) throw notFound('Member');
    if (m.role === 'owner' && (await ownerCount(req.auth!.orgId)) <= 1) throw badRequest('Cannot remove the last owner');
    await query('DELETE FROM memberships WHERE org_id=$1 AND user_id=$2', [req.auth!.orgId, userId]);
    await query('UPDATE refresh_tokens SET revoked_at=now() WHERE user_id=$1 AND org_id=$2 AND revoked_at IS NULL', [userId, req.auth!.orgId]);
    await audit(req, req.auth!.orgId, 'member.removed', 'user', userId, {});
    ok(res, { removed: true });
  }),
);

/* -------- Scoped API keys -------- */
orgRouter.get(
  '/api-keys',
  requirePermission('secrets:manage'),
  ah(async (req, res) => {
    ok(res, await query(`SELECT id, name, prefix, scopes, last_used_at, revoked_at, created_at FROM api_keys WHERE org_id=$1 ORDER BY created_at DESC`, [req.auth!.orgId]));
  }),
);

orgRouter.post(
  '/api-keys',
  requirePermission('secrets:manage'),
  ah(async (req, res) => {
    const b = parse(z.object({ name: z.string().trim().min(2).max(60), scopes: z.array(z.enum(API_KEY_SCOPES as [string, ...string[]])).min(1) }), req.body);
    const raw = `as_${randomToken(24)}`;
    const row = await queryOne(
      `INSERT INTO api_keys (org_id, name, prefix, key_hash, scopes, created_by) VALUES ($1,$2,$3,$4,$5,$6) RETURNING id, name, prefix, scopes, created_at`,
      [req.auth!.orgId, b.name, raw.slice(0, 10), sha256(raw), b.scopes, req.auth!.userId],
    );
    await audit(req, req.auth!.orgId, 'api_key.created', 'api_key', row.id, { name: b.name, scopes: b.scopes });
    ok(res, { ...row, key: raw, warning: 'Store this key now — it will not be shown again.' }, 201);
  }),
);

orgRouter.delete(
  '/api-keys/:id',
  requirePermission('secrets:manage'),
  ah(async (req, res) => {
    const id = parse(z.string().uuid(), req.params.id);
    const row = await queryOne(`UPDATE api_keys SET revoked_at=now() WHERE id=$1 AND org_id=$2 AND revoked_at IS NULL RETURNING id`, [id, req.auth!.orgId]);
    if (!row) throw notFound('API key');
    await audit(req, req.auth!.orgId, 'api_key.revoked', 'api_key', id, {});
    ok(res, { revoked: true });
  }),
);

/* -------- Provider credentials (encrypted at rest) -------- */
orgRouter.get(
  '/providers',
  ah(async (req, res) => {
    const creds = await query(`SELECT provider, key_hint, updated_at FROM provider_credentials WHERE org_id=$1`, [req.auth!.orgId]);
    const health = await aiServiceHealth();
    const list = Object.entries(MODELS).map(([provider, models]) => {
      const c = creds.find((x) => x.provider === provider);
      return {
        provider,
        models,
        requires_key: provider !== 'demo',
        configured: provider === 'demo' ? true : !!c,
        env_configured: health?.providers?.[provider]?.env_key ?? false,
        key_hint: c?.key_hint ?? null,
        updated_at: c?.updated_at ?? null,
        status: health?.providers?.[provider]?.status ?? (health.reachable ? 'unknown' : 'gateway_unreachable'),
      };
    });
    ok(res, { gateway: { reachable: health.reachable, url_configured: true }, providers: list });
  }),
);

orgRouter.put(
  '/providers/:provider',
  requirePermission('secrets:manage'),
  ah(async (req, res) => {
    const provider = parse(z.enum(['gemini', 'openai']), req.params.provider);
    const { apiKey } = parse(z.object({ apiKey: z.string().trim().min(10).max(500) }), req.body);
    await query(
      `INSERT INTO provider_credentials (org_id, provider, encrypted_key, key_hint) VALUES ($1,$2,$3,$4)
       ON CONFLICT (org_id, provider) DO UPDATE SET encrypted_key=EXCLUDED.encrypted_key, key_hint=EXCLUDED.key_hint, updated_at=now()`,
      [req.auth!.orgId, provider, encryptSecret(apiKey), hint(apiKey)],
    );
    await audit(req, req.auth!.orgId, 'provider.credential_saved', 'provider', provider, { key_hint: hint(apiKey) });
    ok(res, { provider, configured: true, key_hint: hint(apiKey) });
  }),
);

orgRouter.delete(
  '/providers/:provider',
  requirePermission('secrets:manage'),
  ah(async (req, res) => {
    const provider = parse(z.enum(['gemini', 'openai']), req.params.provider);
    await query('DELETE FROM provider_credentials WHERE org_id=$1 AND provider=$2', [req.auth!.orgId, provider]);
    await audit(req, req.auth!.orgId, 'provider.credential_removed', 'provider', provider, {});
    ok(res, { removed: true });
  }),
);

/* -------- Audit log -------- */
auditRouter.get(
  '/',
  requirePermission('audit:read'),
  ah(async (req, res) => {
    const { page, pageSize, offset } = pageParams(req.query);
    const s = (v: unknown) => (typeof v === 'string' && v ? v : null);
    const p = [req.auth!.orgId, s(req.query.action) ? `${req.query.action}%` : null, s(req.query.entityType)];
    const where = `org_id=$1 AND ($2::text IS NULL OR action LIKE $2) AND ($3::text IS NULL OR entity_type=$3)`;
    const rows = await query(`SELECT * FROM audit_logs WHERE ${where} ORDER BY created_at DESC LIMIT ${pageSize} OFFSET ${offset}`, p);
    const total = await queryOne(`SELECT count(*)::int n FROM audit_logs WHERE ${where}`, p);
    ok(res, rows, 200, { page, pageSize, total: total.n });
  }),
);
