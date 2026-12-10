import { createClient } from '@supabase/supabase-js';

const site = 'https://www.groverco.in';
const config = await (await fetch(`${site}/api/admin-config`)).json();
const client = createClient(config.url, config.key, { auth: { persistSession: false } });
const { data, error } = await client.auth.signInWithPassword({ email: process.env.ADMIN_EMAIL, password: process.env.ADMIN_PASSWORD });
if (error) { console.log('signin failed:', error.message); process.exit(1); }
const token = data.session.access_token;
const call = async (endpoint, method = 'GET', body, bearer = true) => {
  const res = await fetch(`${site}${endpoint}`, { method, headers: { ...(bearer ? { Authorization: `Bearer ${token}` } : {}), ...(body ? { 'Content-Type': 'application/json' } : {}) }, ...(body ? { body: JSON.stringify(body) } : {}) });
  const text = await res.text();
  let json = null; try { json = JSON.parse(text); } catch {}
  console.log(method, endpoint.replace(site, ''), '->', res.status, text.slice(0, 160));
  return { res, json };
};

const pdf = Buffer.from('%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj\n2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj\n3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 200 200]>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF\n');

console.log('1. admin list');
const before = await call('/api/admin-resources');
console.log('   count:', before.json?.resources?.length);

console.log('2. create');
const created = await call('/api/admin-resources', 'POST', { title: 'Probe guide', summary: 'Temporary upload used to verify the resource manager.', fileName: 'probe.pdf', size: pdf.length });
if (created.res.status !== 201) process.exit(1);
const { resource, upload } = created.json;

console.log('3. upload to storage');
const file = new File([pdf], 'probe.pdf', { type: 'application/pdf' });
const up = await client.storage.from('grover-resources').uploadToSignedUrl(upload.path, upload.token, file, { contentType: 'application/pdf' });
console.log('   upload error:', up.error?.message || 'none');

console.log('4. mark uploaded');
await call('/api/admin-resources', 'PATCH', { id: resource.id, uploaded: true });

console.log('5. admin list again');
const after = await call('/api/admin-resources');
const entry = after.json.resources.find(item => item.id === resource.id);
console.log('   visible:', entry?.title, '| fileAvailable:', entry?.fileAvailable);

console.log('6. public list');
const pub = await call('/api/public-resources', 'GET', null, false);
const publicEntry = pub.json.resources.find(item => item.id === resource.id);
console.log('   public url:', publicEntry?.url);

console.log('7. download the published pdf');
const download = await fetch(publicEntry.url);
const bytes = Buffer.from(await download.arrayBuffer());
console.log('   status:', download.status, '| bytes:', bytes.length, '| pdf:', bytes.slice(0, 5).toString());

console.log('8. hide');
await call('/api/admin-resources', 'PATCH', { id: resource.id, isActive: false });
const hidden = await call('/api/public-resources', 'GET', null, false);
console.log('   hidden while paused:', !hidden.json.resources.some(item => item.id === resource.id));

console.log('9. show again');
await call('/api/admin-resources', 'PATCH', { id: resource.id, isActive: true });
const shown = await call('/api/public-resources', 'GET', null, false);
console.log('   appears again:', shown.json.resources.some(item => item.id === resource.id));

console.log('10. delete');
await call('/api/admin-resources', 'DELETE', { id: resource.id });
const finalAdmin = await call('/api/admin-resources');
const finalPublic = await call('/api/public-resources', 'GET', null, false);
console.log('   admin empty:', finalAdmin.json.resources.length === 0, '| public empty:', finalPublic.json.resources.length === 0, '| file gone:', (await fetch(publicEntry.url)).status);
