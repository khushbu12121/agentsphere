export type Role = 'owner' | 'builder' | 'operator' | 'auditor';

export type Permission =
  | 'agents:read' | 'agents:write'
  | 'prompts:write' | 'prompts:publish'
  | 'tools:read' | 'tools:write'
  | 'knowledge:read' | 'knowledge:write'
  | 'workflows:read' | 'workflows:write'
  | 'executions:read' | 'executions:run'
  | 'approvals:decide'
  | 'usage:read' | 'billing:write'
  | 'audit:read'
  | 'org:manage' | 'members:manage' | 'secrets:manage';

const READ: Permission[] = [
  'agents:read', 'tools:read', 'knowledge:read', 'workflows:read', 'executions:read', 'usage:read',
];

export const ROLE_PERMISSIONS: Record<Role, Permission[]> = {
  owner: [
    ...READ, 'agents:write', 'prompts:write', 'prompts:publish', 'tools:write', 'knowledge:write',
    'workflows:write', 'executions:run', 'approvals:decide', 'billing:write', 'audit:read',
    'org:manage', 'members:manage', 'secrets:manage',
  ],
  builder: [...READ, 'agents:write', 'prompts:write', 'prompts:publish', 'tools:write', 'knowledge:write', 'workflows:write', 'executions:run'],
  operator: [...READ, 'executions:run', 'approvals:decide'],
  auditor: [...READ, 'audit:read'],
};

export const ROLE_LABELS: Record<Role, string> = {
  owner: 'Owner',
  builder: 'AI Builder',
  operator: 'Operator',
  auditor: 'Auditor',
};

/** Scopes an API key may carry. A key can never exceed what an owner could do. */
export const API_KEY_SCOPES: Permission[] = ['agents:read', 'executions:run', 'executions:read', 'knowledge:read', 'usage:read'];

export const can = (role: Role, p: Permission) => ROLE_PERMISSIONS[role]?.includes(p) ?? false;
