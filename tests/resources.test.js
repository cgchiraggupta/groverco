import { test } from 'node:test';
import assert from 'node:assert/strict';
import adminHandler from '../api/admin-resources.js';
import publicHandler from '../api/public-resources.js';

const makeRes = () => ({ setHeader() {}, status(n) { this.code = n; return this; }, json(value) { this.body = value; return this; } });
const vars = ['SUPABASE_URL', 'SUPABASE_ANON_KEY', 'SUPABASE_SERVICE_ROLE_KEY', 'ADMIN_EMAIL'];
const withEnv = () => {
  const old = Object.fromEntries(vars.map(k => [k, process.env[k]]));
  Object.assign(process.env, { SUPABASE_URL: 'https://db.example', SUPABASE_ANON_KEY: 'public', SUPABASE_SERVICE_ROLE_KEY: 'secret', ADMIN_EMAIL: 'admin@example.com' });
  return () => { for (const key of vars) { if (old[key] === undefined) delete process.env[key]; else process.env[key] = old[key]; } };
};

test('resource APIs require an administrator session', async () => {
  const restore = withEnv();
  try {
    const res = makeRes();
    await adminHandler({ method: 'GET', headers: {} }, res);
    assert.equal(res.code, 401);
  } finally { restore(); }
});

test('public resources only expose active guides', async () => {
  const restore = withEnv();
  const originalFetch = globalThis.fetch;
  try {
    globalThis.fetch = async () => ({
      ok: true,
      json: async () => ([
        { id: 'a', title: 'Live guide', summary: 'Ready', path: 'resources/a.pdf', isActive: true },
        { id: 'b', title: 'Hidden guide', summary: 'Draft', path: 'resources/b.pdf', isActive: false }
      ])
    });
    const res = makeRes();
    await publicHandler({ method: 'GET', headers: {} }, res);
    assert.equal(res.code, 200);
    assert.equal(res.body.resources.length, 1);
    assert.equal(res.body.resources[0].title, 'Live guide');
    assert.equal(res.body.resources[0].url, 'https://db.example/storage/v1/object/public/grover-resources/resources/a.pdf');
    assert.equal(res.body.resources[0].path, undefined);
  } finally { globalThis.fetch = originalFetch; restore(); }
});

test('public resources return an empty list before the first upload', async () => {
  const restore = withEnv();
  const originalFetch = globalThis.fetch;
  try {
    globalThis.fetch = async () => ({ ok: false, status: 404, json: async () => ({}), text: async () => '' });
    const res = makeRes();
    await publicHandler({ method: 'GET', headers: {} }, res);
    assert.equal(res.code, 200);
    assert.deepEqual(res.body, { resources: [] });
  } finally { globalThis.fetch = originalFetch; restore(); }
});

test('an administrator can publish a guide and receive an upload token', async () => {
  const restore = withEnv();
  const originalFetch = globalThis.fetch;
  const writes = [];
  try {
    globalThis.fetch = async (url, options = {}) => {
      const target = String(url);
      if (target.endsWith('/auth/v1/user')) return { ok: true, json: async () => ({ email: 'admin@example.com', email_confirmed_at: '2026-01-01' }) };
      if (target.endsWith('/storage/v1/bucket')) return { ok: true, json: async () => ({}) };
      if (target.includes('/object/upload/sign/')) return { ok: true, json: async () => ({ token: 'signed-token' }) };
      if (target.endsWith('/object/grover-resources/index.json') && options.method === 'POST') { writes.push(JSON.parse(options.body)); return { ok: true, json: async () => ({}) }; }
      if (target.endsWith('/object/grover-resources/index.json')) return { ok: false, status: 404, json: async () => ({}), text: async () => '' };
      return { ok: true, json: async () => ({}) };
    };
    const res = makeRes();
    await adminHandler({ method: 'POST', headers: { authorization: 'Bearer token', 'content-type': 'application/json' }, body: { title: 'Brand launch checklist', summary: 'Ten steps before launch', fileName: 'launch.pdf', size: 102400 } }, res);
    assert.equal(res.code, 201);
    assert.equal(res.body.upload.token, 'signed-token');
    assert.equal(res.body.upload.path.endsWith('.pdf'), true);
    assert.equal(writes.length, 1);
    assert.equal(writes[0][0].title, 'Brand launch checklist');
    assert.equal(writes[0][0].isActive, true);
  } finally { globalThis.fetch = originalFetch; restore(); }
});
