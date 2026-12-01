import { Request, Response, NextFunction } from 'express';
import jwt from 'jsonwebtoken';
import { config } from '../config';
import { queryOne, query } from '../db/pool';
import { forbidden, unauthorized } from '../lib/errors';
import { can, Permission, Role } from '../lib/rbac';
import { sha256 } from '../lib/crypto';

export interface AuthContext {
  userId: string | null;
  email: string;
  orgId: string;
  role: Role;
  apiKeyId?: string;
  apiKeyName?: string;
  scopes?: Permission[];
}

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request {
      auth?: AuthContext;
    }
  }
}

export function signAccessToken(p: { userId: string; email: string; orgId: string; role: Role }) {
  return jwt.sign({ sub: p.userId, email: p.email, org: p.orgId, role: p.role }, config.JWT_SECRET, {
    expiresIn: config.ACCESS_TOKEN_TTL as any,
    issuer: 'agentsphere',
  });
}

/**
 * Accepts either a JWT access token or a scoped API key (prefix "as_").
 * Membership/role is re-checked against the DB on every request so that
 * removed members or role changes take effect immediately.
 */
export async function authenticate(req: Request, _res: Response, next: NextFunction) {
  try {
    const header = req.headers.authorization ?? '';
    const token = header.startsWith('Bearer ') ? header.slice(7).trim() : '';
    if (!token) throw unauthorized();

    if (token.startsWith('as_')) {
      const key = await queryOne(
        `SELECT id, org_id, name, scopes FROM api_keys WHERE key_hash=$1 AND revoked_at IS NULL`,
        [sha256(token)],
      );
      if (!key) throw unauthorized('Invalid API key');
      query('UPDATE api_keys SET last_used_at=now() WHERE id=$1', [key.id]).catch(() => undefined);
      req.auth = {
        userId: null, email: `api-key:${key.name}`, orgId: key.org_id, role: 'operator',
        apiKeyId: key.id, apiKeyName: key.name, scopes: key.scopes,
      };
      return next();
    }

    let payload: any;
    try {
      payload = jwt.verify(token, config.JWT_SECRET, { issuer: 'agentsphere' });
    } catch {
      throw unauthorized('Invalid or expired token');
    }
    const m = await queryOne<{ role: Role }>(
      'SELECT role FROM memberships WHERE user_id=$1 AND org_id=$2',
      [payload.sub, payload.org],
    );
    if (!m) throw unauthorized('Membership no longer valid');
    req.auth = { userId: payload.sub, email: payload.email, orgId: payload.org, role: m.role };
    next();
  } catch (e) {
    next(e);
  }
}

/** Server-side RBAC. API keys are additionally limited to their scopes. */
export const requirePermission = (p: Permission) => (req: Request, _res: Response, next: NextFunction) => {
  const a = req.auth;
  if (!a) return next(unauthorized());
  if (a.apiKeyId) {
    return a.scopes?.includes(p) ? next() : next(forbidden(`API key lacks scope ${p}`));
  }
  return can(a.role, p) ? next() : next(forbidden());
};
