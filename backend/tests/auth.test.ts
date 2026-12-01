import { describe, it, expect, beforeAll } from 'vitest';
import { api, setupWorld, auth } from './helpers';

describe('Authentication', () => {
  beforeAll(async () => {
    await setupWorld();
  });

  it('registers a new organization with an owner and default tools', async () => {
    const r = await api().post('/api/v1/auth/register').send({ orgName: 'Initech', name: 'Bill L', email: 'bill@initech.test', password: 'Sup3rSecret!' });
    expect(r.status).toBe(201);
    expect(r.body.data.role).toBe('owner');
    const tools = await api().get('/api/v1/tools').set(auth(r.body.data.accessToken));
    expect(tools.body.data.length).toBe(6);
  });

  it('rejects duplicate email and weak passwords', async () => {
    const dup = await api().post('/api/v1/auth/register').send({ orgName: 'X Org', name: 'Dup', email: 'owner@acme.test', password: 'Password123!' });
    expect(dup.status).toBe(409);
    const weak = await api().post('/api/v1/auth/register').send({ orgName: 'X Org', name: 'Weak', email: 'weak@x.test', password: '123' });
    expect(weak.status).toBe(400);
    expect(weak.body.error.code).toBe('BAD_REQUEST');
  });

  it('logs in and returns /me with role permissions', async () => {
    const r = await api().post('/api/v1/auth/login').send({ email: 'OWNER@acme.test', password: 'Password123!' });
    expect(r.status).toBe(200);
    const me = await api().get('/api/v1/auth/me').set(auth(r.body.data.accessToken));
    expect(me.body.data.organization.name).toBe('Acme Corp');
    expect(me.body.data.permissions).toContain('members:manage');
  });

  it('rejects wrong password without revealing which field was wrong', async () => {
    const r = await api().post('/api/v1/auth/login').send({ email: 'owner@acme.test', password: 'nope-nope' });
    expect(r.status).toBe(401);
    expect(r.body.error.message).toBe('Invalid email or password');
  });

  it('requires a valid token on protected routes', async () => {
    expect((await api().get('/api/v1/agents')).status).toBe(401);
    expect((await api().get('/api/v1/agents').set(auth('garbage.token.value'))).status).toBe(401);
  });

  it('rotates refresh tokens and rejects reuse; logout revokes', async () => {
    const l = (await api().post('/api/v1/auth/login').send({ email: 'builder@acme.test', password: 'Password123!' })).body.data;
    const r1 = await api().post('/api/v1/auth/refresh').send({ refreshToken: l.refreshToken });
    expect(r1.status).toBe(200);
    const reuse = await api().post('/api/v1/auth/refresh').send({ refreshToken: l.refreshToken });
    expect(reuse.status).toBe(401);
    await api().post('/api/v1/auth/logout').send({ refreshToken: r1.body.data.refreshToken });
    expect((await api().post('/api/v1/auth/refresh').send({ refreshToken: r1.body.data.refreshToken })).status).toBe(401);
  });

  it('returns consistent error envelope with request id for malformed JSON', async () => {
    const r = await api().post('/api/v1/auth/login').set('content-type', 'application/json').send('{bad json');
    expect(r.status).toBe(400);
    expect(r.body.error.requestId).toBeTruthy();
    expect(r.headers['x-request-id']).toBeTruthy();
  });
});
