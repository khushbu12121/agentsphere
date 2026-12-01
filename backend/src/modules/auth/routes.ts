import { Router } from 'express';
import bcrypt from 'bcryptjs';
import { z } from 'zod';
import { query, queryOne, tx } from '../../db/pool';
import { ah, ok, parse } from '../../lib/http';
import { conflict, unauthorized } from '../../lib/errors';
import { authenticate, signAccessToken } from '../../middleware/auth';
import { config } from '../../config';
import { randomToken, sha256 } from '../../lib/crypto';
import { ROLE_PERMISSIONS, ROLE_LABELS, Role } from '../../lib/rbac';
import { provisionOrg } from './provision';
import { audit } from '../../lib/audit';

export const authRouter = Router();

const password = z.string().min(8, 'Password must be at least 8 characters').max(128);

async function issueTokens(user: { id: string; email: string }, orgId: string, role: Role) {
  const accessToken = signAccessToken({ userId: user.id, email: user.email, orgId, role });
  const refreshToken = randomToken(32);
  await query(
    `INSERT INTO refresh_tokens (user_id, org_id, token_hash, expires_at) VALUES ($1,$2,$3, now() + ($4 || ' days')::interval)`,
    [user.id, orgId, sha256(refreshToken), String(config.REFRESH_TOKEN_DAYS)],
  );
  return { accessToken, refreshToken };
}

authRouter.post(
  '/register',
  ah(async (req, res) => {
    const body = parse(
      z.object({
        orgName: z.string().trim().min(2).max(120),
        name: z.string().trim().min(2).max(80),
        email: z.string().trim().toLowerCase().email(),
        password,
      }),
      req.body,
    );
    const exists = await queryOne('SELECT 1 FROM users WHERE email=$1', [body.email]);
    if (exists) throw conflict('An account with this email already exists');
    const hash = await bcrypt.hash(body.password, 10);
    const { user, org } = await tx(async (c) => {
      const user = (await c.query(`INSERT INTO users (email, name, password_hash) VALUES ($1,$2,$3) RETURNING id, email, name`, [body.email, body.name, hash])).rows[0];
      const org = await provisionOrg(c, body.orgName);
      await c.query(`INSERT INTO memberships (org_id, user_id, role) VALUES ($1,$2,'owner')`, [org.id, user.id]);
      return { user, org };
    });
    await audit(null, org.id, 'organization.created', 'organization', org.id, { by: user.email });
    const tokens = await issueTokens(user, org.id, 'owner');
    ok(res, { user, organization: { id: org.id, name: org.name, slug: org.slug }, role: 'owner', ...tokens }, 201);
  }),
);

authRouter.post(
  '/login',
  ah(async (req, res) => {
    const body = parse(z.object({ email: z.string().trim().toLowerCase().email(), password: z.string().min(1), orgId: z.string().uuid().optional() }), req.body);
    const user = await queryOne('SELECT * FROM users WHERE email=$1', [body.email]);
    // constant-ish work even if user doesn't exist
    const valid = await bcrypt.compare(body.password, user?.password_hash ?? '$2a$10$invalidinvalidinvalidinvalidinvalidinvalidinvalidinv');
    if (!user || !valid) throw unauthorized('Invalid email or password');
    const m = await queryOne(
      `SELECT m.org_id, m.role, o.name, o.slug FROM memberships m JOIN organizations o ON o.id=m.org_id
        WHERE m.user_id=$1 AND ($2::uuid IS NULL OR m.org_id=$2) ORDER BY m.created_at LIMIT 1`,
      [user.id, body.orgId ?? null],
    );
    if (!m) throw unauthorized('No organization membership');
    const tokens = await issueTokens(user, m.org_id, m.role);
    ok(res, { user: { id: user.id, email: user.email, name: user.name }, organization: { id: m.org_id, name: m.name, slug: m.slug }, role: m.role, ...tokens });
  }),
);

/** Refresh-token rotation: the presented token is revoked and a new pair is issued. */
authRouter.post(
  '/refresh',
  ah(async (req, res) => {
    const { refreshToken } = parse(z.object({ refreshToken: z.string().min(10) }), req.body);
    const row = await queryOne(
      `UPDATE refresh_tokens SET revoked_at=now() WHERE token_hash=$1 AND revoked_at IS NULL AND expires_at > now() RETURNING user_id, org_id`,
      [sha256(refreshToken)],
    );
    if (!row) throw unauthorized('Refresh token is invalid, expired or revoked');
    const user = await queryOne('SELECT id, email, name FROM users WHERE id=$1', [row.user_id]);
    const m = await queryOne('SELECT role FROM memberships WHERE user_id=$1 AND org_id=$2', [row.user_id, row.org_id]);
    if (!user || !m) throw unauthorized('Membership no longer valid');
    ok(res, await issueTokens(user, row.org_id, m.role));
  }),
);

authRouter.post(
  '/logout',
  ah(async (req, res) => {
    const { refreshToken } = parse(z.object({ refreshToken: z.string().min(10) }), req.body);
    await query(`UPDATE refresh_tokens SET revoked_at=now() WHERE token_hash=$1 AND revoked_at IS NULL`, [sha256(refreshToken)]);
    ok(res, { loggedOut: true });
  }),
);

authRouter.get(
  '/me',
  authenticate,
  ah(async (req, res) => {
    const a = req.auth!;
    const org = await queryOne('SELECT id, name, slug, default_provider FROM organizations WHERE id=$1', [a.orgId]);
    const user = a.userId ? await queryOne('SELECT id, email, name FROM users WHERE id=$1', [a.userId]) : null;
    ok(res, {
      user,
      organization: org,
      role: a.role,
      roleLabel: ROLE_LABELS[a.role],
      permissions: a.apiKeyId ? a.scopes : ROLE_PERMISSIONS[a.role],
    });
  }),
);
