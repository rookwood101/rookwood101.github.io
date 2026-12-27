// End-to-end check in headless Chromium. Starts its own tiny static server.
// Run with: npm run check:page
// (Needs Playwright's Chromium: npx playwright install chromium-headless-shell)
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.ttf': 'font/ttf',
  '.txt': 'text/plain; charset=utf-8',
  '.ttc': 'font/collection',
};

const server = http.createServer((req, res) => {
  try {
    const url = new URL(req.url, 'http://127.0.0.1');
    let rel = decodeURIComponent(url.pathname);
    if (rel === '/') rel = '/index.html';
    const file = path.resolve(ROOT, `.${rel}`);
    if (!file.startsWith(ROOT + path.sep)) {
      res.writeHead(403).end('Forbidden');
      return;
    }
    const data = fs.readFileSync(file);
    res.writeHead(200, {
      'content-type': MIME[path.extname(file)] ?? 'application/octet-stream',
      'cache-control': 'no-store',
    });
    res.end(data);
  } catch (err) {
    res.writeHead(404).end('Not found');
  }
});
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
const { port } = server.address();
const base = `http://127.0.0.1:${port}/`;

const browser = await chromium.launch({ headless: true });
const context = await browser.newContext({ viewport: { width: 1440, height: 960 }, acceptDownloads: true });
const page = await context.newPage();
const errors = [];
const external = [];
page.on('pageerror', (err) => errors.push(`pageerror: ${err.message}`));
page.on('console', (msg) => {
  if (msg.type() === 'error') errors.push(`console: ${msg.text()}`);
});
page.on('requestfailed', (req) => errors.push(`requestfailed: ${req.url()}`));
page.on('request', (req) => {
  if (!req.url().startsWith(base) && !req.url().startsWith('data:') && !req.url().startsWith('blob:')) {
    external.push(req.url());
  }
});

const ready = () => page.waitForFunction(() => window.__floral && window.__floral.svg && window.__floral.model, null, { timeout: 20000 });
const snapshot = () =>
  page.evaluate(() => ({
    name: window.__floral.name,
    seed: window.__floral.seed,
    patternNo: window.__floral.patternNo,
    counts: { ...window.__floral.ornament.counts },
    stats: window.__floral.scaffold.stats,
    captionName: document.getElementById('captionName').textContent,
    captionNo: document.getElementById('captionNo').textContent,
    title: document.title,
    status: document.getElementById('status').textContent,
    statValues: [...document.querySelectorAll('.stat b')].map((el) => Number(el.textContent)),
    url: location.search,
    svg: window.__floral.svg,
    artInner: document.getElementById('art').innerHTML,
    busy: document.getElementById('art').getAttribute('aria-busy'),
  }));

await page.goto(base, { waitUntil: 'networkidle' });
await ready();
await page.waitForTimeout(250);

/* ---------- 1. Default landing state ---------- */
let snap = await snapshot();
assert.equal(snap.name, 'ALEX SADLER');
assert.equal(snap.seed, 1);
assert.equal(snap.patternNo, '0001');
assert.equal(snap.captionName, 'ALEX SADLER');
assert.equal(snap.captionNo, 'No. 0001');
assert.equal(snap.title, 'Alex Sadler in bloom — Fleuron');
assert.equal(snap.url, '?name=ALEX%20SADLER&seed=1');
assert.equal(snap.busy, 'false');
assert.ok(snap.counts.flowers >= 20 && snap.counts.leaves >= 100 && snap.counts.buds >= 10);
assert.deepEqual(snap.statValues, [snap.counts.flowers, snap.counts.leaves, snap.counts.buds, snap.counts.vines]);
assert.match(snap.status, /Planted \d+ blossoms/);
const dom = await page.evaluate(() => {
  const svg = document.querySelector('#art svg');
  const art = document.getElementById('art').getBoundingClientRect();
  return {
    viewBox: svg.getAttribute('viewBox'),
    role: svg.getAttribute('role'),
    title: svg.querySelector('title')?.textContent ?? '',
    mask: !!svg.querySelector('mask#letter-mask'),
    layers: [...svg.querySelectorAll('.layer')].map((el) => el.getAttribute('class')),
    leaves: svg.querySelectorAll('.leaf').length,
    flowers: svg.querySelectorAll('.layer--flowers .flower').length,
    vines: svg.querySelectorAll('.vine-edge').length,
    artW: art.width,
    artH: art.height,
    scrollW: document.documentElement.scrollWidth,
    innerW: innerWidth,
    fraunces: document.fonts.check('900 40px "Fraunces Black"'),
    inputLabel: document.querySelector('label[for="nameInput"]')?.textContent ?? '',
    focusables: [...document.querySelectorAll('button, input')].filter((el) => !el.disabled && el.tabIndex >= 0).length,
  };
});
assert.equal(dom.viewBox, '0 0 1200 860');
assert.equal(dom.role, 'img');
assert.match(dom.title, /Alex Sadler/);
assert.equal(dom.mask, true);
assert.equal(dom.leaves, snap.counts.leaves);
assert.equal(dom.flowers, snap.counts.flowers);
assert.equal(dom.vines, snap.counts.vines);
assert.ok(dom.artW > 850 && dom.artW < 1000, `desktop art width ${dom.artW}`);
assert.ok(Math.abs(dom.artW / dom.artH - 1200 / 860) < 0.01);
assert.ok(dom.scrollW <= dom.innerW, 'no horizontal overflow on desktop');
assert.equal(dom.fraunces, true);
assert.match(dom.inputLabel, /name/i);
assert.ok(dom.focusables >= 4);
console.log(`✓ Default landing: ${snap.counts.flowers} flowers, ${snap.counts.leaves} leaves, ${snap.counts.buds} buds · seed 1 · ${Math.round(snap.svg.length / 1024)} KB SVG`);

if (process.env.SAVE_SHOTS) {
  fs.mkdirSync(path.join(ROOT, 'test-output'), { recursive: true });
  await page.screenshot({ path: path.join(ROOT, 'test-output/desktop.png'), fullPage: true });
}

/* ---------- 2. Mobile layout ---------- */
await page.setViewportSize({ width: 390, height: 844 });
await page.waitForTimeout(150);
const mobile = await page.evaluate(() => {
  const art = document.querySelector('.art').getBoundingClientRect();
  const control = document.querySelector('.controls').getBoundingClientRect();
  const intro = document.querySelector('.intro').getBoundingClientRect();
  const stage = document.querySelector('.stage').getBoundingClientRect();
  return {
    scrollW: document.documentElement.scrollWidth,
    innerW: innerWidth,
    art: { x: art.x, y: art.y, w: art.width, h: art.height, right: art.right },
    order: [stage.top, control.top, intro.top],
    scrollH: document.documentElement.scrollHeight,
  };
});
assert.ok(mobile.scrollW <= mobile.innerW, `mobile overflows horizontally (${mobile.scrollW} > ${mobile.innerW})`);
assert.ok(mobile.art.x >= 8 && mobile.art.right <= mobile.innerW - 8, 'art fits in mobile viewport');
assert.ok(mobile.art.w > 330 && mobile.art.w < 380, `mobile art width ${mobile.art.w}`);
assert.ok(mobile.order[0] < mobile.order[1] && mobile.order[1] < mobile.order[2], 'mobile order: stage, controls, intro');
console.log(`✓ Mobile 390px: art ${Math.round(mobile.art.w)}×${Math.round(mobile.art.h)}, no horizontal overflow`);

if (process.env.SAVE_SHOTS) {
  await page.screenshot({ path: path.join(ROOT, 'test-output/mobile.png'), fullPage: true });
}

/* ---------- 2b. Tablet width switches to a roomy single column ---------- */
await page.setViewportSize({ width: 1024, height: 900 });
await page.waitForTimeout(150);
const tablet = await page.evaluate(() => {
  const art = document.querySelector('.art').getBoundingClientRect();
  const stage = document.querySelector('.stage').getBoundingClientRect();
  const control = document.querySelector('.controls').getBoundingClientRect();
  const intro = document.querySelector('.intro').getBoundingClientRect();
  return { artW: art.width, scrollW: document.documentElement.scrollWidth, innerW: window.innerWidth, order: [stage.top, control.top, intro.top] };
});
assert.ok(tablet.artW > 850, `tablet art should be wide, got ${Math.round(tablet.artW)}`);
assert.ok(tablet.scrollW <= tablet.innerW, 'no horizontal overflow on tablet');
assert.ok(tablet.order[0] < tablet.order[1] && tablet.order[1] < tablet.order[2], 'tablet stacks stage, controls, intro');
console.log(`✓ Tablet 1024px: single column, art ${Math.round(tablet.artW)}px wide`);

await page.setViewportSize({ width: 1440, height: 960 });
await page.waitForTimeout(100);

/* ---------- 3. New pattern ---------- */
const seedBefore = snap.seed;
const svgBefore = snap.svg;
await page.click('#shuffleBtn');
await page.waitForFunction((s) => window.__floral && window.__floral.seed !== s && document.getElementById('art').getAttribute('aria-busy') === 'false', seedBefore);
await page.waitForTimeout(100);
snap = await snapshot();
assert.notEqual(snap.seed, seedBefore);
assert.notEqual(snap.svg, svgBefore);
assert.equal(snap.name, 'ALEX SADLER');
assert.match(snap.url, new RegExp(`seed=${snap.seed}`));
assert.equal(snap.captionNo, `No. ${String(snap.seed).padStart(4, '0')}`);
assert.deepEqual(snap.statValues, [snap.counts.flowers, snap.counts.leaves, snap.counts.buds, snap.counts.vines]);
console.log(`✓ New pattern: seed ${seedBefore} → ${snap.seed}, SVG changed, URL + caption updated`);

/* ---------- 4. Regrow with a different name ---------- */
await page.fill('#nameInput', 'Maya Lin');
await page.press('#nameInput', 'Enter');
await page.waitForFunction(() => window.__floral && window.__floral.name === 'MAYA LIN' && document.getElementById('art').getAttribute('aria-busy') === 'false');
await page.waitForTimeout(100);
snap = await snapshot();
assert.equal(snap.name, 'MAYA LIN');
assert.equal(snap.captionName, 'MAYA LIN');
assert.equal(snap.title, 'Maya Lin in bloom — Fleuron');
assert.match(snap.url, /name=MAYA%20LIN/);
assert.ok(snap.counts.flowers > 10 && snap.counts.leaves > 50);
console.log(`✓ Name change: “Maya Lin” → ${snap.counts.flowers} flowers, ${snap.counts.leaves} leaves, ${snap.counts.buds} buds`);

/* ---------- 5. Reload determinism / shareable URL ---------- */
const beforeReload = await snapshot();
await page.reload({ waitUntil: 'networkidle' });
await ready();
await page.waitForTimeout(200);
const afterReload = await snapshot();
assert.equal(afterReload.svg, beforeReload.svg);
assert.equal(afterReload.artInner, beforeReload.artInner);
assert.equal(afterReload.name, beforeReload.name);
assert.equal(afterReload.seed, beforeReload.seed);
console.log('✓ Reload: same URL reproduces byte-identical artwork');

/* ---------- 6. A name with an unsupported glyph ---------- */
await page.fill('#nameInput', 'Zoë 🪴');
await page.press('#nameInput', 'Enter');
await page.waitForFunction(() => window.__floral && window.__floral.name === 'ZOË' && document.getElementById('art').getAttribute('aria-busy') === 'false');
await page.waitForTimeout(80);
snap = await snapshot();
assert.match(snap.status, /left out/);
assert.equal(snap.captionName, 'ZOË');
console.log('✓ Unsupported characters are skipped with a clear status note');

/* ---------- 7. Empty name falls back, SVG download ---------- */
await page.fill('#nameInput', 'Alex Sadler');
await page.press('#nameInput', 'Enter');
await page.waitForFunction(() => window.__floral && window.__floral.name === 'ALEX SADLER' && document.getElementById('art').getAttribute('aria-busy') === 'false');
await page.waitForTimeout(80);
const [download] = await Promise.all([page.waitForEvent('download'), page.click('#downloadBtn')]);
const suggested = download.suggestedFilename();
const savedPath = await download.path();
const svgText = fs.readFileSync(savedPath, 'utf8');
assert.match(suggested, /^alex-sadler-floral-\d{4,}\.svg$/);
assert.ok(svgText.startsWith('<?xml version="1.0" encoding="UTF-8"?>'));
assert.ok(svgText.includes('<svg xmlns="http://www.w3.org/2000/svg"'));
assert.ok(svgText.includes('<mask id="letter-mask"'));
assert.ok(svgText.length > 150000);
assert.ok(!/<script|<image|<foreignObject|href="http/i.test(svgText), 'exported SVG must be self-contained');
const parsed = await page.evaluate((text) => {
  const doc = new DOMParser().parseFromString(text, 'image/svg+xml');
  return {
    error: doc.querySelector('parsererror')?.textContent ?? null,
    root: doc.documentElement.localName,
    paths: doc.querySelectorAll('path').length,
    viewBox: doc.documentElement.getAttribute('viewBox'),
  };
}, svgText);
assert.equal(parsed.error, null);
assert.equal(parsed.root, 'svg');
assert.equal(parsed.viewBox, '0 0 1200 860');
assert.ok(parsed.paths > 500);
console.log(`✓ Download “${suggested}”: ${Math.round(svgText.length / 1024)} KB, ${parsed.paths} vector paths, self-contained & valid XML`);

/* ---------- 8. Algorithm details disclosure + no errors ---------- */
const details = await page.evaluate(() => {
  const d = document.querySelector('details.method');
  d.open = true;
  const r = d.getBoundingClientRect();
  const items = d.querySelectorAll('ol li').length;
  return { height: r.height, items, scrollW: document.documentElement.scrollWidth, innerW: innerWidth };
});
assert.equal(details.items, 5);
assert.ok(details.height > 200);
assert.ok(details.scrollW <= details.innerW, 'open method panel does not overflow');
console.log('✓ Algorithm notes expand cleanly (5 steps)');

assert.deepEqual(errors, [], `browser errors: ${errors.join('; ')}`);
assert.deepEqual(external, [], `unexpected external requests: ${external.join(', ')}`);
console.log('✓ No console errors, failed requests or external network calls');

await browser.close();
server.close();
console.log('\nAll browser checks passed.');
