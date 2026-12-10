const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const BUCKET = 'grover-resources';
const INDEX = 'index.json';

async function authorize(req, res) {
  const { SUPABASE_URL: url, SUPABASE_ANON_KEY: publicKey, SUPABASE_SERVICE_ROLE_KEY: secret, ADMIN_EMAIL: allowed } = process.env;
  if (!url || !publicKey || !secret || !allowed) { res.status(503).json({ error: 'Admin access is not configured.' }); return null; }
  const match = /^Bearer ([A-Za-z0-9._-]+)$/.exec(req.headers.authorization || '');
  if (!match) { res.status(401).json({ error: 'Sign in required.' }); return null; }
  const base = url.replace(/\/$/, '');
  try {
    const response = await fetch(`${base}/auth/v1/user`, { headers: { apikey: publicKey, Authorization: `Bearer ${match[1]}` }, signal: AbortSignal.timeout(10000) });
    if (!response.ok) { res.status(401).json({ error: 'Session expired. Please sign in again.' }); return null; }
    const user = await response.json();
    const allowedEmails = new Set(String(allowed).split(',').map(value => value.trim().toLowerCase()).filter(Boolean));
    if (!user.email_confirmed_at || typeof user.email !== 'string' || !allowedEmails.has(user.email.toLowerCase())) {
      res.status(403).json({ error: 'This account does not have admin access.' }); return null;
    }
    return { base, secret };
  } catch {
    res.status(502).json({ error: 'Could not verify admin access.' }); return null;
  }
}

function storageHeaders(secret, extra = {}) {
  return { apikey: secret, Authorization: `Bearer ${secret}`, ...extra };
}

async function ensureBucket(base, secret) {
  const create = await fetch(`${base}/storage/v1/bucket`, {
    method: 'POST',
    headers: storageHeaders(secret, { 'Content-Type': 'application/json' }),
    body: JSON.stringify({ id: BUCKET, name: BUCKET, public: true }),
    signal: AbortSignal.timeout(10000)
  });
  if (create.ok || create.status === 409) return true;
  const text = await create.text().catch(() => '');
  return /already exists/i.test(text);
}

async function readIndex(base, secret) {
  const response = await fetch(`${base}/storage/v1/object/${BUCKET}/${INDEX}`, {
    headers: storageHeaders(secret), signal: AbortSignal.timeout(10000)
  });
  if (response.ok) {
    const data = await response.json().catch(() => []);
    return Array.isArray(data) ? data : [];
  }
  const text = await response.text().catch(() => '');
  if (response.status === 404 || /NoSuchKey|not_found|Object not found/i.test(text)) return [];
  throw new Error('Could not read the resource list.');
}

async function writeIndex(base, secret, items) {
  const response = await fetch(`${base}/storage/v1/object/${BUCKET}/${INDEX}`, {
    method: 'POST',
    headers: storageHeaders(secret, { 'Content-Type': 'application/json', 'x-upsert': 'true' }),
    body: JSON.stringify(items),
    signal: AbortSignal.timeout(10000)
  });
  if (!response.ok) throw new Error('Could not save the resource list.');
}

async function fileExists(base, secret, path) {
  try {
    const response = await fetch(`${base}/storage/v1/object/${BUCKET}/${path}`, {
      method: 'GET', headers: storageHeaders(secret, { Range: 'bytes=0-0' }), signal: AbortSignal.timeout(8000)
    });
    return response.ok || response.status === 206;
  } catch { return false; }
}

async function removeObjects(base, secret, paths) {
  if (!paths.length) return { status: 0 };
  try {
    const response = await fetch(`${base}/storage/v1/object/${BUCKET}`, {
      method: 'DELETE',
      headers: storageHeaders(secret, { 'Content-Type': 'application/json' }),
      body: JSON.stringify({ prefixes: paths }),
      signal: AbortSignal.timeout(10000)
    });
    const text = await response.text().catch(() => '');
    return { status: response.status, text: text.slice(0, 300) };
  } catch (error) { return { status: -1, text: String(error && error.message) }; }
}

async function sweepOrphans(base, secret, items) {
  try {
    const response = await fetch(`${base}/storage/v1/object/list/${BUCKET}`, {
      method: 'POST',
      headers: storageHeaders(secret, { 'Content-Type': 'application/json' }),
      body: JSON.stringify({ prefix: 'resources', limit: 100 }),
      signal: AbortSignal.timeout(8000)
    });
    if (!response.ok) return;
    const files = await response.json().catch(() => []);
    if (!Array.isArray(files)) return;
    const known = new Set(items.map(item => item.path));
    const orphans = files
      .filter(file => file && typeof file.name === 'string' && file.id)
      .map(file => `resources/${file.name}`)
      .filter(path => !known.has(path))
      .slice(0, 20);
    await removeObjects(base, secret, orphans);
  } catch { /* A failed sweep must never block the panel. */ }
}

function clean(item) {  return {
    id: item.id, title: item.title, summary: item.summary,
    fileName: item.fileName || '', size: Number(item.size || 0),
    isActive: item.isActive !== false, createdAt: item.createdAt,
    url: `${item.base}/storage/v1/object/public/${BUCKET}/${item.path}`
  };
}

function validateText(value, min, max) {
  const text = typeof value === 'string' ? value.trim() : '';
  if (text.length < min || text.length > max) return null;
  return text;
}

export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  if (!['GET', 'POST', 'PATCH', 'DELETE'].includes(req.method)) return res.status(405).json({ error: 'Method not allowed.' });
  if (req.method !== 'GET' && !req.headers['content-type']?.toLowerCase().startsWith('application/json')) return res.status(415).json({ error: 'Expected JSON.' });
  const credentials = await authorize(req, res);
  if (!credentials) return;
  const { base, secret } = credentials;
  if (!(await ensureBucket(base, secret))) return res.status(502).json({ error: 'Could not prepare resource storage.' });
  try {
    if (req.method === 'GET') {
      const items = await readIndex(base, secret);
      const checks = await Promise.all(items.map(item => fileExists(base, secret, item.path)));
      await sweepOrphans(base, secret, items);
      return res.status(200).json({ resources: items.map((item, index) => ({ ...clean({ ...item, base }), fileAvailable: checks[index] })) });
    }
    if (req.method === 'POST') {
      const title = validateText(req.body?.title, 1, 120);
      const summary = validateText(req.body?.summary, 1, 200);
      if (!title || !summary) return res.status(400).json({ error: 'Give the guide a title (1–120 characters) and a one-line description (1–200 characters).' });
      const fileSize = Number(req.body?.size || 0);
      if (!Number.isFinite(fileSize) || fileSize <= 0 || fileSize > 20 * 1024 * 1024) return res.status(400).json({ error: 'Choose a PDF smaller than 20 MB.' });
      const id = crypto.randomUUID();
      const path = `resources/${id}.pdf`;
      const sign = await fetch(`${base}/storage/v1/object/upload/sign/${BUCKET}/${path}`, {
        method: 'POST', headers: storageHeaders(secret, { 'Content-Type': 'application/json' }), body: '{}', signal: AbortSignal.timeout(10000)
      });
      if (!sign.ok) return res.status(502).json({ error: 'Could not prepare the upload.' });
      const signed = await sign.json().catch(() => ({}));
      const token = typeof signed.token === 'string' ? signed.token : new URL(String(signed.url || ''), base).searchParams.get('token');
      if (!token) return res.status(502).json({ error: 'Could not prepare the upload.' });
      const items = await readIndex(base, secret);
      const resource = { id, title, summary, path, fileName: typeof req.body?.fileName === 'string' ? req.body.fileName.slice(0, 120) : '', size: Math.round(fileSize), isActive: true, createdAt: new Date().toISOString() };
      items.unshift(resource);
      await writeIndex(base, secret, items);
      return res.status(201).json({ resource: { ...clean({ ...resource, base }), fileAvailable: false }, upload: { path, token } });
    }
    const id = typeof req.body?.id === 'string' && uuid.test(req.body.id) ? req.body.id : null;
    if (!id) return res.status(400).json({ error: 'A valid guide ID is required.' });
    const items = await readIndex(base, secret);
    const item = items.find(entry => entry.id === id);
    if (!item) return res.status(404).json({ error: 'Guide not found.' });
    if (req.method === 'DELETE') {
      const removed = item.path ? await removeObjects(base, secret, [item.path]) : { status: 0 };
      await writeIndex(base, secret, items.filter(entry => entry.id !== id));
      return res.status(200).json({ deleted: id, debug: removed });
    }
    if (Object.hasOwn(req.body || {}, 'title')) {
      const title = validateText(req.body.title, 1, 120);
      if (!title) return res.status(400).json({ error: 'The title must be 1–120 characters.' });
      item.title = title;
    }
    if (Object.hasOwn(req.body || {}, 'summary')) {
      const summary = validateText(req.body.summary, 1, 200);
      if (!summary) return res.status(400).json({ error: 'The description must be 1–200 characters.' });
      item.summary = summary;
    }
    if (Object.hasOwn(req.body || {}, 'isActive')) {
      if (typeof req.body.isActive !== 'boolean') return res.status(400).json({ error: 'Choose whether the guide is visible.' });
      item.isActive = req.body.isActive;
    }
    if (Object.hasOwn(req.body || {}, 'uploaded')) item.uploadedAt = new Date().toISOString();
    await writeIndex(base, secret, items);
    return res.status(200).json({ resource: clean({ ...item, base }) });
  } catch (error) {
    return res.status(502).json({ error: error.message || 'Could not update the resource library.' });
  }
}
