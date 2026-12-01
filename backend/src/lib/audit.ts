import { Request } from 'express';
import { query } from '../db/pool';

export async function audit(
  req: Request | null,
  orgId: string,
  action: string,
  entityType: string,
  entityId: string | null,
  metadata: Record<string, unknown> = {},
) {
  const actorId = req?.auth?.userId ?? null;
  const label = req?.auth ? (req.auth.apiKeyId ? `api-key:${req.auth.apiKeyName}` : req.auth.email) : 'system';
  await query(
    `INSERT INTO audit_logs (org_id, actor_id, actor_label, action, entity_type, entity_id, metadata, request_id)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
    [orgId, actorId, label, action, entityType, entityId, metadata, (req as any)?.id ?? null],
  );
}
