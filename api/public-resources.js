const BUCKET = 'grover-resources';
const INDEX = 'index.json';

export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  if (req.method !== 'GET') return res.status(405).json({ error: 'Method not allowed.' });
  const { SUPABASE_URL: url, SUPABASE_SERVICE_ROLE_KEY: secret } = process.env;
  if (!url || !secret) return res.status(503).json({ error: 'Resources are temporarily unavailable.' });
  const base = url.replace(/\/$/, '');
  try {
    const response = await fetch(`${base}/storage/v1/object/${BUCKET}/${INDEX}`, {
      headers: { apikey: secret, Authorization: `Bearer ${secret}` }, signal: AbortSignal.timeout(10000)
    });
    if (response.ok) {
      const items = await response.json().catch(() => []);
      const resources = (Array.isArray(items) ? items : [])
        .filter(item => item && item.isActive !== false && typeof item.path === 'string' && item.path)
        .map(item => ({
          id: item.id, title: item.title, summary: item.summary, createdAt: item.createdAt,
          url: `${base}/storage/v1/object/public/${BUCKET}/${item.path}`
        }));
      return res.status(200).json({ resources });
    }
    const text = await response.text().catch(() => '');
    if (response.status === 404 || /NoSuchKey|not_found|Object not found/i.test(text)) return res.status(200).json({ resources: [] });
    return res.status(502).json({ error: 'Could not load resources.' });
  } catch {
    return res.status(502).json({ error: 'Could not load resources.' });
  }
}
