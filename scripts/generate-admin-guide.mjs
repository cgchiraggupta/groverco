#!/usr/bin/env node
/**
 * Generate the admin guide PDF linked from the admin panel.
 *
 * Run from the repository root:
 *     npm i --no-save playwright-core
 *     npx playwright-core install chromium
 *     node scripts/generate-admin-guide.mjs
 *
 * The script builds the site, serves it locally, captures the screenshots in
 * docs/admin-guide/shots/ and prints docs/admin-guide/index.html to
 * public/admin/grover-co-admin-guide.pdf. Every admin screenshot uses the
 * sample leads defined below, served by request mocks: no real lead, key or
 * password is read. Edit the wording in docs/admin-guide/index.html.
 *
 * Set CHROMIUM_PATH to use a browser that is already installed.
 */
import { mkdir } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build, preview } from 'vite';
import { chromium } from 'playwright-core';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const shotsDir = resolve(root, 'docs/admin-guide/shots');
const guidePage = resolve(root, 'docs/admin-guide/index.html');
const pdfPath = resolve(root, 'public/admin/grover-co-admin-guide.pdf');
const width = 1000;

// ---- sample data shown in the admin screenshots
const day = 86400000, now = Date.now();
const iso = offset => new Date(now - offset).toISOString();
const today = new Date(now).toISOString().slice(0, 10);
const id = n => `00000000-0000-4000-8000-00000000000${n}`;
const sourceLabels = ['Website', 'Instagram', 'LinkedIn', 'Google', 'Referral', 'Event / Exhibition', 'WhatsApp', 'Other'];
const sources = [
  ...sourceLabels.map((label, i) => ({ id: `10000000-0000-4000-8000-00000000000${i}`, label, is_active: true, created_at: iso(30 * day) })),
  { id: '10000000-0000-4000-8000-000000000009', label: 'Trade fair 2026', is_active: false, created_at: iso(20 * day) }
];
const lead = (n, extra) => ({ id: id(n), status: 'new', marker: 'none', notes: '', follow_up_at: null, contact_count: 0, last_contacted_at: null, matching_consent: false, archived_at: null, practice: '', service: '', source: 'Website', details: {}, ...extra });
const submissions = [
  lead(1, { kind: 'service', name: 'Aarav Mehta (sample)', phone: '+91 90000 00001', email: 'aarav@example.com', practice: 'Grover Strategy House', service: 'GST Filing & Registration', source: 'Google', marker: 'red', follow_up_at: today, created_at: iso(0.1 * day), details: { business: 'Mehta Traders', industry: 'Retail', contactPreference: 'Phone', details: 'We need GST registration for a new trading firm this month.' } }),
  lead(2, { kind: 'business', name: 'Kavya Rao (sample)', phone: '+91 90000 00002', email: 'kavya@example.com', source: 'Instagram', status: 'reviewing', marker: 'blue', matching_consent: true, follow_up_at: today, created_at: iso(1 * day), notes: 'Wants two reels before the weekend launch.', details: { 'Business name': 'Sample Cafe', 'Business domain': 'Food and beverage', 'Campaign goal': 'Launch a new weekend menu', 'Category / niche': 'Food', Platform: 'Instagram', Location: 'Delhi', Audience: '18-35, food lovers in Delhi', 'Content format': 'Reels' } }),
  lead(3, { kind: 'creator', name: 'Ishaan Verma (sample)', phone: '+91 90000 00003', email: 'ishaan@example.com', source: 'Referral', status: 'contacted', contact_count: 2, last_contacted_at: iso(0.5 * day), matching_consent: true, created_at: iso(2 * day), details: { 'Creator / brand name': 'Delhi Food Diaries', 'Profile links': 'instagram.com/example', 'Category / niche': 'Food', Platform: 'Instagram', Location: 'Delhi', Audience: '18-30, Delhi NCR', 'Content format': 'Reels, Stories' } }),
  lead(4, { kind: 'creator', name: 'Meera Nair (sample)', phone: '+91 90000 00004', email: 'meera@example.com', source: 'LinkedIn', matching_consent: true, created_at: iso(3 * day), details: { 'Creator / brand name': 'Plates and Places', 'Profile links': 'instagram.com/example-two', 'Category / niche': 'Food, Travel', Platform: 'Instagram', Location: 'Mumbai', Audience: '22-40, metro cities', 'Content format': 'Videos' } }),
  lead(5, { kind: 'resources', name: 'Rohan Gupta (sample)', phone: '+91 90000 00005', email: '', created_at: iso(4 * day), details: { 'Resource requested': 'Business Readiness Checklist' } }),
  lead(6, { kind: 'service', name: 'Neha Kapoor (sample)', phone: '+91 90000 00006', email: 'neha@example.com', practice: 'Works by Nish', service: 'Social Media Management', source: 'WhatsApp', status: 'closed', contact_count: 3, last_contacted_at: iso(5 * day), created_at: iso(9 * day), details: { business: 'Kapoor Studio', industry: 'Design', contactPreference: 'Either', details: 'Monthly social media management for a design studio.' } })
];
const encode = value => Buffer.from(JSON.stringify(value)).toString('base64url');
const token = `${encode({ alg: 'HS256', typ: 'JWT' })}.${encode({ sub: id(9), role: 'authenticated', exp: Math.floor(now / 1000) + 3600 })}.sample`;
const user = { id: id(9), aud: 'authenticated', role: 'authenticated', email: 'admin@example.com', email_confirmed_at: iso(30 * day), created_at: iso(30 * day), app_metadata: {}, user_metadata: {} };
const json = body => ({ status: 200, contentType: 'application/json', body: JSON.stringify(body) });
const resourceSamples = [
  { id: '20000000-0000-4000-8000-000000000001', title: 'Brand launch checklist', summary: 'Ten steps to prepare a business before launch day.', fileName: 'brand-launch-checklist.pdf', size: 486000, isActive: true, createdAt: iso(12 * day), fileAvailable: true, url: 'https://sample-project.supabase.co/storage/v1/object/public/grover-resources/resources/sample-one.pdf' },
  { id: '20000000-0000-4000-8000-000000000002', title: 'Creator rate card template', summary: 'A simple starting point for pricing collaborations.', fileName: 'rate-card-template.pdf', size: 264000, isActive: true, createdAt: iso(20 * day), fileAvailable: true, url: 'https://sample-project.supabase.co/storage/v1/object/public/grover-resources/resources/sample-two.pdf' }
];

await build({ root, logLevel: 'warn' });
const server = await preview({ root, logLevel: 'warn', preview: { host: '127.0.0.1', port: 4179, strictPort: false } });
const base = server.resolvedUrls.local[0].replace(/\/$/, '');
await mkdir(shotsDir, { recursive: true });
await mkdir(dirname(pdfPath), { recursive: true });

const browser = await chromium.launch(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {});
try {
  const context = await browser.newContext({ viewport: { width, height: 1100 }, deviceScaleFactor: 2, timezoneId: 'Asia/Kolkata', locale: 'en-IN' });
  await context.route('**/api/public-sources', route => route.fulfill(json({ sources: sourceLabels.map(label => ({ label })) })));
  await context.route('**/api/admin-config', route => route.fulfill(json({ url: 'https://sample-project.supabase.co', key: 'sb_publishable_sample' })));
  await context.route('https://sample-project.supabase.co/**', route => route.fulfill(json(route.request().url().includes('/token') ? { access_token: token, token_type: 'bearer', expires_in: 3600, expires_at: Math.floor(now / 1000) + 3600, refresh_token: 'sample-refresh', user } : user)));
  await context.route('**/api/admin-submissions*', route => route.fulfill(json({ submissions })));
  await context.route('**/api/admin-sources', route => route.fulfill(json({ sources })));
  await context.route('**/api/admin-resources', route => route.fulfill(json({ resources: resourceSamples })));
  await context.route('**/formsubmit.co/**', route => route.abort());
  await context.route('**/api/submissions', route => route.abort());
  const page = await context.newPage();
  const file = name => resolve(shotsDir, `${name}.png`);

  // Numbered markers that the guide text refers to. `at` places the marker
  // relative to the element's text: right (default), left, or a corner.
  async function mark(list) {
    await page.evaluate(marks => {
      document.querySelectorAll('.guide-mark').forEach(node => node.remove());
      for (const [number, selector, at = 'right', dx = 0, dy = 0] of marks) {
        const element = document.querySelector(selector);
        if (!element) throw new Error(`Guide marker target not found: ${selector}`);
        const range = document.createRange(); range.selectNodeContents(element);
        const text = range.getBoundingClientRect(), box = element.getBoundingClientRect();
        const rect = at === 'right' && text.width ? text : box, size = 24;
        let x = rect.right + 7, y = rect.top + rect.height / 2 - size / 2;
        if (at === 'left') x = rect.left - size - 7;
        if (at === 'tr') { x = rect.right - size / 2; y = rect.top - size / 2; }
        if (at === 'tl') { x = rect.left - size / 2; y = rect.top - size / 2; }
        const host = element.closest('dialog') || document.body;
        const origin = host === document.body ? { left: -scrollX, top: -scrollY } : host.getBoundingClientRect();
        const inset = host === document.body ? { x: 0, y: 0 } : { x: host.clientLeft - host.scrollLeft, y: host.clientTop - host.scrollTop };
        const badge = document.createElement('span'); badge.className = 'guide-mark'; badge.textContent = number;
        badge.style.cssText = `position:absolute;left:${x - origin.left - inset.x + dx}px;top:${y - origin.top - inset.y + dy}px;width:${size}px;height:${size}px;border-radius:50%;background:#f2c84b;color:#17130a;font:700 13px/${size}px Arial,sans-serif;text-align:center;letter-spacing:0;box-shadow:0 0 0 2px #0d130f,0 2px 8px rgba(0,0,0,.55);z-index:2147483647;pointer-events:none`;
        host.append(badge);
      }
    }, list);
  }
  // Screenshot the area covered by one or more elements, in page coordinates.
  async function area(selectors, name, pad = 16) {
    const clip = await page.evaluate(([list, padding, maxWidth]) => {
      const rects = list.map(selector => document.querySelector(selector)).filter(Boolean).map(node => node.getBoundingClientRect());
      const left = Math.max(0, Math.min(...rects.map(r => r.left)) + scrollX - padding), top = Math.max(0, Math.min(...rects.map(r => r.top)) + scrollY - padding);
      const right = Math.min(maxWidth, Math.max(...rects.map(r => r.right)) + scrollX + padding), bottom = Math.max(...rects.map(r => r.bottom)) + scrollY + padding;
      return { x: left, y: top, width: right - left, height: bottom - top };
    }, [selectors, pad, width]);
    await page.screenshot({ path: file(name), fullPage: true, clip });
  }

  // ---- public website
  await page.goto(`${base}/`, { waitUntil: 'networkidle' });
  await mark([[1, '#navigation a[href="#about"]', 'left'], [2, '.quick-access button[data-intake="resources"]', 'tl', 6, 8], [3, '.nav-cta', 'tr']]);
  await page.screenshot({ path: file('01-home'), clip: { x: 0, y: 0, width, height: 640 } });
  await page.evaluate(() => { document.querySelector('#strategy-services').open = true; });
  await page.waitForTimeout(300);
  await mark([[1, '#strategy-services .summary-action', 'left'], [2, '#strategy-services .service-enquire']]);
  await area(['.service-intro', '#strategy-services'], '02-services', 12);
  await mark([]);
  await page.evaluate(() => scrollTo(0, 0));
  await page.locator('#strategy-services .service-enquire').first().click();
  await page.waitForTimeout(500);
  await mark([[1, '#enquiry-service'], [2, '#enquiry-form .form-grid label', 'left'], [3, '#enquiry-form .service-consent', 'left'], [4, '#enquiry-form button[type=submit]', 'tr'], [5, '#enquiry-form .form-fallback', 'left']]);
  await page.locator('dialog[open]').screenshot({ path: file('03-enquiry-form') });
  await page.locator('dialog[open] .dialog-close').click();
  await page.goto(`${base}/resources/`, { waitUntil: 'networkidle' });
  await page.screenshot({ path: file('04-resources-page'), clip: { x: 0, y: 0, width, height: 700 } });

  // ---- admin panel (sample data)
  await page.goto(`${base}/admin/`, { waitUntil: 'networkidle' });
  await page.fill('#email', 'admin@example.com');
  await page.fill('#password', 'sample-password');
  await page.evaluate(() => document.activeElement.blur());
  await mark([[1, '#email', 'left'], [2, '#password', 'left'], [3, '#login-form button[type=submit]', 'tr'], [4, '#forgot-password', 'tr']]);
  await area(['#login-view'], '10-admin-login', 40);
  await mark([]);
  await page.click('#login-form button[type=submit]');
  await page.waitForSelector('#dashboard:not([hidden])');
  await page.waitForTimeout(400);
  await mark([[1, '#sign-out', 'left'], [2, '.head-actions .admin-link', 'left'], [3, '.summary-card', 'tl'], [4, '.source-report h2']]);
  await area(['.admin-header', '.dashboard-head', '#crm-summary'], '11-admin-summary', 0);
  // Keep the first three sources and the paused one so the picture stays short.
  await page.evaluate(() => [...document.querySelectorAll('#source-list .source-row')].forEach((row, index, rows) => { if (index > 2 && index < rows.length - 1) row.style.display = 'none'; }));
  await mark([[1, '#source-form button', 'tr'], [2, '#source-list .source-row input', 'tl'], [3, '#source-list .source-row .source-active'], [4, '#source-list .source-row button', 'tr'], [5, '#source-list .source-row.is-paused .source-active']]);
  await area(['.source-manager'], '12-admin-sources', 14);
  await mark([[1, '#new-resource-title', 'left'], [2, '#new-resource-summary', 'left'], [3, '#new-resource-file', 'left'], [4, '#resource-form button', 'tr'],
    [5, '#resource-list .resource-actions a', 'tr'], [6, '#resource-list .resource-actions button:nth-of-type(1)', 'tr'], [7, '#resource-list .resource-actions button:nth-of-type(2)', 'tr']]);
  await area(['.resource-manager'], '16-admin-resources', 14);
  await mark([]);
  await page.selectOption('#match-business', id(2));
  await page.waitForTimeout(300);
  await mark([[1, '.match-panel label', 'right', 0, -12], [2, '.match-candidate .match-reasons'], [3, '.match-candidate a.admin-link', 'tr']]);
  await area(['.match-panel'], '13-admin-matching', 14);
  await mark([[1, '#kind-filter', 'tr', -16, 0], [2, '#search', 'tr', -18, 0], [3, '#include-archived', 'right', 4, 0]]);
  await area(['.filters', '.admin-note', '#dashboard-status'], '14-admin-filters', 9);
  const card = '#submissions .submission';
  await mark([[1, `${card} .meta`], [2, `${card} .lead-chips`], [3, `${card} dl dt`], [4, `${card} .lead-controls .lead-field span`], [5, `${card} .lead-controls .lead-field:last-child span`],
    [6, `${card} .lead-actions button:nth-of-type(1)`, 'tr'], [7, `${card} .lead-actions button:nth-of-type(2)`, 'tr'], [8, `${card} .lead-actions button:nth-of-type(3)`, 'tr'], [9, `${card} .lead-actions button:nth-of-type(4)`, 'tr']]);
  await area([card], '15-admin-lead', 16);
  await mark([]);

  // ---- the PDF
  await page.setViewportSize({ width: 900, height: 1200 });
  await page.goto(pathToFileURL(guidePage).href, { waitUntil: 'load' });
  await page.pdf({ path: pdfPath, printBackground: true, preferCSSPageSize: true });
  console.log(`Wrote ${pdfPath}`);
} finally {
  await browser.close();
  await new Promise(done => server.httpServer.close(done));
}
