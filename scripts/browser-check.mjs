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
  '.jpg': 'image/jpeg',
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
const context = await browser.newContext({ viewport: { width: 1440, height: 1100 }, acceptDownloads: true });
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

const ready = () =>
  page.waitForFunction(
    () =>
      window.__floral &&
      window.__floral.variants &&
      window.__floral.variants.spill.svg &&
      window.__floral.variants.padded.svg &&
      document.getElementById('artA').getAttribute('aria-busy') === 'false',
    null,
    { timeout: 30000 },
  );

const snapshot = () =>
  page.evaluate(() => {
    const f = window.__floral;
    return {
      name: f.name,
      seed: f.seed,
      patternNo: f.patternNo,
      counts: { spill: { ...f.variants.spill.counts }, padded: { ...f.variants.padded.counts } },
      stats: { spill: { ...f.variants.spill.scaffold.stats }, padded: { ...f.variants.padded.scaffold.stats } },
      svgs: { spill: f.variants.spill.svg, padded: f.variants.padded.svg },
      dom: { spill: document.getElementById('artA').innerHTML, padded: document.getElementById('artB').innerHTML },
      captionNames: [document.getElementById('captionNameA').textContent, document.getElementById('captionNameB').textContent],
      captionNos: [document.getElementById('captionNoA').textContent, document.getElementById('captionNoB').textContent],
      statValues: {
        spill: ['A'].map((k) => ['Flowers', 'Leaves', 'Buds', 'Vines'].map((n) => Number(document.getElementById(`stat${n}${k}`).textContent)))[0],
        padded: ['B'].map((k) => ['Flowers', 'Leaves', 'Buds', 'Vines'].map((n) => Number(document.getElementById(`stat${n}${k}`).textContent)))[0],
      },
      title: document.title,
      status: document.getElementById('status').textContent,
      url: location.search,
      timings: f.timings,
    };
  });

await page.goto(base, { waitUntil: 'domcontentloaded' });
await ready();
await page.waitForTimeout(200);

/* ---------- 1. Default landing state ---------- */
let snap = await snapshot();
assert.equal(snap.name, 'ALEX SADLER');
assert.equal(snap.seed, 1);
assert.equal(snap.patternNo, '0001');
assert.equal(snap.url, '?name=ALEX%20SADLER&seed=1');
assert.equal(snap.title, 'Alex Sadler in bloom — Fleuron');
assert.deepEqual(snap.captionNames, ['ALEX SADLER', 'ALEX SADLER']);
assert.deepEqual(snap.captionNos, ['No. 0001', 'No. 0001']);
assert.match(snap.status, /Pattern No\. 0001 planted/);
for (const key of ['spill', 'padded']) {
  assert.deepEqual(snap.statValues[key], [snap.counts[key].flowers, snap.counts[key].leaves, snap.counts[key].buds, snap.counts[key].vines]);
  assert.ok(snap.counts[key].flowers >= 80 && snap.counts[key].leaves >= 400, `${key} counts look too sparse`);
  assert.ok(!/<mask|clip-path|clipPath/.test(snap.svgs[key]), `${key} SVG must not use masks or clipping`);
  assert.ok(!/NaN|undefined|Infinity/.test(snap.svgs[key]), `${key} SVG has invalid numbers`);
}
assert.ok(!/<mask|clip-path|clipPath/.test(snap.dom.spill + snap.dom.padded), 'DOM must not use masks or clipping');
assert.ok(snap.timings.total < 15000, `generation too slow: ${Math.round(snap.timings.total)}ms`);

const dom = await page.evaluate(() => {
  const rect = (sel) => {
    const r = document.querySelector(sel).getBoundingClientRect();
    return { x: r.x, y: r.y, w: r.width, h: r.height, top: r.top, right: r.right, bottom: r.bottom };
  };
  const info = (sel) => {
    const root = document.querySelector(sel);
    const svg = root.querySelector('svg');
    return {
      viewBox: svg?.getAttribute('viewBox'),
      role: svg?.getAttribute('role'),
      title: svg?.querySelector('title')?.textContent ?? '',
      leaves: svg?.querySelectorAll('.leaf').length ?? 0,
      flowers: svg?.querySelectorAll('.layer--flowers .flower').length ?? 0,
      vines: svg?.querySelectorAll('.vine-edge').length ?? 0,
      nodes: svg?.querySelectorAll('*').length ?? 0,
    };
  };
  return {
    a: info('#artA'),
    b: info('#artB'),
    artA: rect('#artA'),
    artB: rect('#artB'),
    optA: rect('.option:nth-child(1)'),
    optB: rect('.option:nth-child(2)'),
    compare: rect('.compare'),
    controls: rect('.controls'),
    intro: rect('.intro'),
    notes: rect('.notes'),
    scrollW: document.documentElement.scrollWidth,
    innerW: window.innerWidth,
    fraunces: document.fonts.check('900 40px "Fraunces Black"'),
    downloadButtons: [...document.querySelectorAll('.caption__dl')].map((b) => ({ label: b.getAttribute('aria-label'), disabled: b.disabled })),
  };
});
assert.equal(dom.a.viewBox, '0 0 1200 860');
assert.equal(dom.b.viewBox, '0 0 1200 860');
assert.equal(dom.a.role, 'img');
assert.equal(dom.b.role, 'img');
assert.match(dom.a.title, /Option A/);
assert.match(dom.b.title, /Option B/);
assert.equal(dom.a.leaves, snap.counts.spill.leaves);
assert.equal(dom.a.flowers, snap.counts.spill.flowers);
assert.equal(dom.a.vines, snap.counts.spill.vines);
assert.equal(dom.b.leaves, snap.counts.padded.leaves);
assert.equal(dom.b.flowers, snap.counts.padded.flowers);
assert.equal(dom.b.vines, snap.counts.padded.vines);
assert.ok(dom.artA.w > 580 && dom.artA.w < 700, `desktop spill art width ${dom.artA.w}`);
assert.ok(Math.abs(dom.artB.w - dom.artA.w) < 2, 'both desktop plates share a width');
assert.ok(Math.abs(dom.artA.top - dom.artB.top) < 2, 'options sit side by side on desktop');
assert.ok(Math.abs(dom.artA.w / dom.artA.h - 1200 / 860) < 0.01);
assert.ok(dom.optA.right < dom.optB.x, 'desktop columns do not overlap');
assert.ok(dom.controls.top < dom.compare.top && dom.compare.top < dom.notes.top, 'desktop reading order: intro/controls, compare, notes');
assert.ok(dom.scrollW <= dom.innerW, 'no horizontal overflow on desktop');
assert.equal(dom.fraunces, true);
assert.deepEqual(dom.downloadButtons, [
  { label: 'Download Option A as SVG', disabled: false },
  { label: 'Download Option B as SVG', disabled: false },
]);
console.log(
  `✓ Desktop 1440px: A ${snap.counts.spill.flowers} flowers / ${snap.counts.spill.leaves} leaves · B ${snap.counts.padded.flowers} / ${snap.counts.padded.leaves} · ${Math.round(snap.timings.total)}ms`,
);

if (process.env.SAVE_SHOTS) {
  fs.mkdirSync(path.join(ROOT, 'test-output'), { recursive: true });
  await page.screenshot({ path: path.join(ROOT, 'test-output/desktop.png'), fullPage: true });
}

/* ---------- 2. Mobile layout ---------- */
await page.setViewportSize({ width: 390, height: 844 });
await page.waitForTimeout(180);
const mobile = await page.evaluate(() => {
  const rect = (sel) => {
    const r = document.querySelector(sel).getBoundingClientRect();
    return { x: r.x, y: r.y, w: r.width, h: r.height, top: r.top, right: r.right, bottom: r.bottom };
  };
  return {
    scrollW: document.documentElement.scrollWidth,
    innerW: window.innerWidth,
    artA: rect('#artA'),
    artB: rect('#artB'),
    optA: rect('.option:nth-child(1)'),
    optB: rect('.option:nth-child(2)'),
    compare: rect('.compare'),
    controls: rect('.controls'),
    intro: rect('.intro'),
    scrollH: document.documentElement.scrollHeight,
  };
});
assert.ok(mobile.scrollW <= mobile.innerW, `mobile overflows horizontally (${mobile.scrollW} > ${mobile.innerW})`);
assert.ok(mobile.artA.x >= 8 && mobile.artA.right <= mobile.innerW - 8, 'spill art fits phone viewport');
assert.ok(mobile.artB.x >= 8 && mobile.artB.right <= mobile.innerW - 8, 'padded art fits phone viewport');
assert.ok(mobile.artA.w > 330 && mobile.artA.w < 380, `mobile art width ${mobile.artA.w}`);
assert.ok(mobile.optB.top > mobile.optA.bottom, 'options stack on mobile');
assert.ok(mobile.compare.top < mobile.controls.top && mobile.controls.top < mobile.intro.top, 'mobile order: plates, controls, intro');
console.log(`✓ Mobile 390px: both plates stacked at ${Math.round(mobile.artA.w)}px wide, no horizontal overflow`);

if (process.env.SAVE_SHOTS) {
  await page.screenshot({ path: path.join(ROOT, 'test-output/mobile.png'), fullPage: true });
}

/* ---------- 3. Tablet switches to roomy single-column plates ---------- */
await page.setViewportSize({ width: 1024, height: 900 });
await page.waitForTimeout(180);
const tablet = await page.evaluate(() => {
  const rect = (sel) => {
    const r = document.querySelector(sel).getBoundingClientRect();
    return { x: r.x, y: r.y, w: r.width, h: r.height, top: r.top, right: r.right, bottom: r.bottom };
  };
  return {
    scrollW: document.documentElement.scrollWidth,
    innerW: window.innerWidth,
    artA: rect('#artA'),
    artB: rect('#artB'),
    optA: rect('.option:nth-child(1)'),
    optB: rect('.option:nth-child(2)'),
    compare: rect('.compare'),
    controls: rect('.controls'),
    intro: rect('.intro'),
  };
});
assert.ok(tablet.scrollW <= tablet.innerW, 'no horizontal overflow on tablet');
assert.ok(tablet.artA.w > 850, `tablet art should be wide, got ${Math.round(tablet.artA.w)}`);
assert.ok(tablet.optB.top > tablet.optA.bottom, 'tablet stacks options');
assert.ok(tablet.compare.top < tablet.controls.top && tablet.controls.top < tablet.intro.top, 'tablet order: plates, controls, intro');
console.log(`✓ Tablet 1024px: single column, plates ${Math.round(tablet.artA.w)}px wide`);

await page.setViewportSize({ width: 1440, height: 1100 });
await page.waitForTimeout(120);

/* ---------- 4. New pattern ---------- */
const seedBefore = snap.seed;
const svgsBefore = snap.svgs;
await page.click('#shuffleBtn');
await page.waitForFunction(
  (s) => window.__floral && window.__floral.seed !== s && document.getElementById('artA').getAttribute('aria-busy') === 'false',
  seedBefore,
);
await page.waitForTimeout(120);
snap = await snapshot();
assert.notEqual(snap.seed, seedBefore);
assert.notEqual(snap.svgs.spill, svgsBefore.spill);
assert.notEqual(snap.svgs.padded, svgsBefore.padded);
assert.notEqual(snap.svgs.spill, snap.svgs.padded);
assert.equal(snap.name, 'ALEX SADLER');
assert.match(snap.url, new RegExp(`seed=${snap.seed}`));
assert.equal(snap.captionNos[0], `No. ${String(snap.seed).padStart(4, '0')}`);
assert.equal(snap.captionNos[1], snap.captionNos[0]);
for (const key of ['spill', 'padded']) {
  assert.deepEqual(snap.statValues[key], [snap.counts[key].flowers, snap.counts[key].leaves, snap.counts[key].buds, snap.counts[key].vines]);
  assert.ok(!/<mask|clip-path|clipPath/.test(snap.svgs[key]));
}
console.log(`✓ New pattern: seed ${seedBefore} → ${snap.seed}; both options regrew, captions/stats/URL updated`);

/* ---------- 5. Regrow with a different name ---------- */
await page.fill('#nameInput', 'Maya Lin');
await page.press('#nameInput', 'Enter');
await page.waitForFunction(
  () => window.__floral && window.__floral.name === 'MAYA LIN' && document.getElementById('artA').getAttribute('aria-busy') === 'false',
);
await page.waitForTimeout(120);
snap = await snapshot();
assert.equal(snap.name, 'MAYA LIN');
assert.deepEqual(snap.captionNames, ['MAYA LIN', 'MAYA LIN']);
assert.equal(snap.title, 'Maya Lin in bloom — Fleuron');
assert.match(snap.url, /name=MAYA%20LIN/);
assert.ok(snap.counts.spill.flowers > 60 && snap.counts.padded.flowers > 50);
console.log(`✓ Name change: “Maya Lin” → A ${snap.counts.spill.flowers} blossoms, B ${snap.counts.padded.flowers} blossoms`);

/* ---------- 6. Reload determinism / shareable URL ---------- */
const beforeReload = await snapshot();
await page.reload({ waitUntil: 'domcontentloaded' });
await ready();
await page.waitForTimeout(200);
const afterReload = await snapshot();
assert.equal(afterReload.svgs.spill, beforeReload.svgs.spill);
assert.equal(afterReload.svgs.padded, beforeReload.svgs.padded);
assert.equal(afterReload.dom.spill, beforeReload.dom.spill);
assert.equal(afterReload.dom.padded, beforeReload.dom.padded);
assert.equal(afterReload.name, beforeReload.name);
assert.equal(afterReload.seed, beforeReload.seed);
console.log('✓ Reload: same URL reproduces both SVGs byte-for-byte');

/* ---------- 7. Unsupported glyph handling ---------- */
await page.fill('#nameInput', 'Zoë 🪴');
await page.press('#nameInput', 'Enter');
await page.waitForFunction(
  () => window.__floral && window.__floral.name === 'ZOË' && document.getElementById('artA').getAttribute('aria-busy') === 'false',
);
await page.waitForTimeout(100);
snap = await snapshot();
assert.match(snap.status, /left out/);
assert.deepEqual(snap.captionNames, ['ZOË', 'ZOË']);
console.log('✓ Unsupported characters are skipped with a clear status note');

/* ---------- 8. SVG downloads for both options ---------- */
await page.fill('#nameInput', 'Alex Sadler');
await page.press('#nameInput', 'Enter');
await page.waitForFunction(
  () => window.__floral && window.__floral.name === 'ALEX SADLER' && document.getElementById('artA').getAttribute('aria-busy') === 'false',
);
await page.waitForTimeout(100);
for (const [key, btn, label, kind] of [
  ['spill', '#downloadA', 'A', 'spill'],
  ['padded', '#downloadB', 'B', 'padded'],
]) {
  const [download] = await Promise.all([page.waitForEvent('download'), page.click(btn)]);
  const suggested = download.suggestedFilename();
  const savedPath = await download.path();
  const svgText = fs.readFileSync(savedPath, 'utf8');
  assert.match(suggested, new RegExp(`^alex-sadler-${kind}-\\d{4,}\\.svg$`));
  assert.ok(svgText.startsWith('<?xml version="1.0" encoding="UTF-8"?>'));
  assert.ok(svgText.includes('<svg xmlns="http://www.w3.org/2000/svg"'));
  assert.ok(svgText.includes('<g class="artwork">'));
  assert.ok(!/<mask|clip-path|clipPath|<script|<image|<foreignObject|href="http/i.test(svgText), `${label} SVG must be self-contained and unclipped`);
  const parsed = await page.evaluate((text) => {
    const doc = new DOMParser().parseFromString(text, 'image/svg+xml');
    return {
      error: doc.querySelector('parsererror')?.textContent ?? null,
      root: doc.documentElement.localName,
      viewBox: doc.documentElement.getAttribute('viewBox'),
      paths: doc.querySelectorAll('path').length,
    };
  }, svgText);
  assert.equal(parsed.error, null);
  assert.equal(parsed.root, 'svg');
  assert.equal(parsed.viewBox, '0 0 1200 860');
  assert.ok(parsed.paths > 1500, `Option ${label} should contain a rich vector scene, got ${parsed.paths} paths`);
  console.log(`✓ Download Option ${label}: “${suggested}” · ${Math.round(svgText.length / 1024)} KB · ${parsed.paths} paths · valid unclipped XML`);
}

/* ---------- 9. Algorithm notes expand cleanly ---------- */
const details = await page.evaluate(() => {
  const d = document.querySelector('details.method');
  d.open = true;
  const r = d.getBoundingClientRect();
  return {
    height: r.height,
    items: d.querySelectorAll('ol li').length,
    scrollW: document.documentElement.scrollWidth,
    innerW: window.innerWidth,
  };
});
assert.equal(details.items, 6);
assert.ok(details.height > 200);
assert.ok(details.scrollW <= details.innerW, 'open method panel does not overflow');
console.log('✓ Algorithm notes expand cleanly (6 steps)');

assert.deepEqual(errors, [], `browser errors: ${errors.join('; ')}`);
assert.deepEqual(external, [], `unexpected external requests: ${external.join(', ')}`);
console.log('✓ No console errors, failed requests or external network calls');

await browser.close();
server.close();
console.log('\nAll browser checks passed.');
