/* Generates a Postman v2.1 collection from the OpenAPI spec: npm run postman */
import fs from 'fs';
import path from 'path';
import { openapi } from '../openapi';

const items: Record<string, any[]> = {};
for (const [p, ops] of Object.entries<any>(openapi.paths)) {
  for (const [method, op] of Object.entries<any>(ops)) {
    const tag = op.tags?.[0] ?? 'Other';
    const rawPath = p.replace(/\{(\w+)\}/g, ':$1');
    const example = op.requestBody?.content?.['application/json']?.schema;
    let body: any;
    if (example?.$ref?.endsWith('LoginRequest')) body = { email: 'owner@acme.test', password: 'Password123!' };
    else if (p === '/executions' && method === 'post') body = { agentId: '{{agentId}}', input: 'What is 18% of 2450?', sync: true };
    else if (example?.properties) body = Object.fromEntries(Object.entries<any>(example.properties).map(([k, v]) => [k, v.example ?? (v.type === 'boolean' ? false : v.type === 'integer' || v.type === 'number' ? 0 : v.type === 'array' ? [] : v.type === 'object' ? {} : '')]));
    (items[tag] ??= []).push({
      name: op.summary,
      request: {
        method: method.toUpperCase(),
        header: body ? [{ key: 'Content-Type', value: 'application/json' }] : [],
        url: { raw: `{{baseUrl}}${rawPath}`, host: ['{{baseUrl}}'], path: rawPath.split('/').filter(Boolean) },
        ...(body ? { body: { mode: 'raw', raw: JSON.stringify(body, null, 2) } } : {}),
        ...(op.security && op.security.length === 0 ? { auth: { type: 'noauth' } } : {}),
      },
      ...(p === '/auth/login' ? { event: [{ listen: 'test', script: { exec: ["pm.collectionVariables.set('token', pm.response.json().data.accessToken);"] } }] } : {}),
    });
  }
}
const collection = {
  info: { name: 'AgentSphere API', schema: 'https://schema.getpostman.com/json/collection/v2.1.0/collection.json', description: 'Run "Log in" first; it stores the access token.' },
  auth: { type: 'bearer', bearer: [{ key: 'token', value: '{{token}}', type: 'string' }] },
  variable: [{ key: 'baseUrl', value: 'http://localhost:4000/api/v1' }, { key: 'token', value: '' }, { key: 'agentId', value: '' }],
  item: Object.entries(items).map(([name, item]) => ({ name, item })),
};
const out = path.resolve(__dirname, '../../../docs/api');
fs.mkdirSync(out, { recursive: true });
fs.writeFileSync(path.join(out, 'agentsphere.postman_collection.json'), JSON.stringify(collection, null, 2));
fs.writeFileSync(path.join(out, 'openapi.json'), JSON.stringify(openapi, null, 2));
console.log(`wrote ${Object.values(items).flat().length} requests to docs/api`);
