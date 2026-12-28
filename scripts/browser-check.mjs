// End-to-end checks for the minimal page and the Option B growth animation.
// Starts its own tiny static server. Run with: npm run check:page
// (Needs Playwright's Chromium: npx playwright install chromium-headless-shell)
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SHOTS = process.env.SAVE_SHOTS ? path.join(ROOT, 'test-output') : null;
if (SHOTS) fs.mkdirSync(SHOTS, { recursive: true });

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

const ready = () =>
  page.waitForFunction(
    () =>
      window.__floralAnimator &&
      window.__floral &&
      document.getElementById('art').getAttribute('aria-busy') === 'false' &&
      !document.getElementById('playBtn').disabled,
    null,
    { timeout: 30000 },
  );

const state = () => page.evaluate(() => window.__floralAnimator.getState());

const animCounts = () =>
  page.evaluate(() => {
    const q = (s) => [...document.querySelectorAll(s)];
    const hidden = (el) => el.style.visibility === 'hidden' || getComputedStyle(el).visibility === 'hidden';
    const edges = q('.vine-edge');
    return {
      leavesVisible: q('.layer--leaves .leaf').filter((el) => !hidden(el)).length,
      leafTransforms: q('.layer--leaves .leaf[transform]').length,
      veinsOpaque: q('.layer--veins .leaf-veins').filter((el) => el.style.opacity === '').length,
      vinesGrowing: edges.filter((el) => el.style.opacity === '1').length,
      vinesSolid: edges.filter((el) => el.style.opacity === '' && !el.style.strokeDasharray).length,
      flowersVisible: q('.layer--flowers .flower').filter((el) => !hidden(el)).length,
      centersVisible: q('.layer--flowers .flower-center').filter((el) => el.style.visibility === 'visible').length,
      flowerTransforms: q('.layer--flowers .petal[transform], .layer--flowers .flower-center[transform], .layer--flowers .flower[transform]').length,
      budsVisible: q('.layer--buds .flower').filter((el) => !hidden(el)).length,
      sprouts: q('.layer--sprouts .sprout').length,
      sproutsVisible: q('.layer--sprouts .sprout').filter(
        (el) => el.style.visibility === 'visible' && parseFloat(el.style.opacity || '1') > 0.02,
      ).length,
    };
  });

await page.goto(base, { waitUntil: 'domcontentloaded' });
await ready();

/* ---------- 1. Minimal page: exactly the requested text ---------- */
const text = await page.evaluate(() => {
  const norm = (s) => s.replace(/\s+/g, ' ').trim();
  const lines = document.body.innerText
    .split(/\n+/)
    .map(norm)
    .filter(Boolean);
  const bio = document.querySelector('main > p:last-child');
  const attr = document.querySelector('.attribution');
  return {
    lines,
    title: document.title,
    h1: document.querySelector('h1')?.textContent ?? '',
    bioText: bio?.textContent ?? '',
    bioClass: bio?.className ?? '',
    bioFontSize: parseFloat(getComputedStyle(bio).fontSize),
    bioFontWeight: getComputedStyle(bio).fontWeight,
    attrFontSize: parseFloat(getComputedStyle(attr).fontSize),
    attrLink: attr?.querySelector('a')?.getAttribute('href') ?? '',
    buttonsWithText: [...document.querySelectorAll('button')].filter((b) => b.innerText.trim().length > 0).length,
    inputsWithVisibleLabel: [...document.querySelectorAll('label')].length,
    url: location.href,
    meta: document.querySelector('meta[name="description"]')?.getAttribute('content') ?? '',
  };
});
assert.equal(text.title, 'Alex Sadler');
assert.equal(text.h1, 'Alex Sadler');
assert.equal(text.bioText, "I'm a software engineer in Cambridge, UK");
assert.equal(text.bioClass, '');
assert.equal(text.bioFontSize, 16);
assert.equal(text.bioFontWeight, '400');
assert.ok(text.attrFontSize <= 13 && text.attrFontSize < text.bioFontSize, 'attribution should be small');
assert.match(text.attrLink, /media\.mit\.edu\/projects\/non-overlapping-floral-patterns/);
assert.equal(text.buttonsWithText, 0, 'buttons must be icon-only');
assert.equal(text.inputsWithVisibleLabel, 0, 'timeline must be aria-labelled only');
assert.equal(text.lines[0], 'Alex Sadler');
assert.ok(text.lines[1].startsWith('Floral lettering grown from Lingdong Huang’s non-overlapping floral pattern algorithm (MIT Media Lab).'));
assert.equal(text.lines[2], "I'm a software engineer in Cambridge, UK");
assert.equal(text.lines.length, 3, `unexpected visible text: ${JSON.stringify(text.lines)}`);
assert.equal(text.url, base, 'landing URL should stay clean');
console.log(`✓ Text is exactly the heading, small attribution (${text.attrFontSize}px), and the plain bio (${text.bioFontSize}px): ${JSON.stringify(text.lines)}`);

/* ---------- 2. Scene, layout, autoplay ---------- */
const info = await page.evaluate(() => {
  const rect = (sel) => {
    const r = document.querySelector(sel).getBoundingClientRect();
    return { x: r.x, y: r.y, w: r.width, h: r.height, top: r.top, bottom: r.bottom, right: r.right };
  };
  const f = window.__floral;
  const svg = document.querySelector('#art svg');
  return {
    counts: { ...f.ornament.counts },
    planCounts: { ...f.plan.counts },
    duration: f.plan.duration,
    stages: f.plan.stages.map((s) => ({ key: s.key, start: s.start, end: s.end })),
    flowersWithPetals: f.ornament.flowers.every((fl) => fl.petals.length > 0 && fl.petals.every((p) => p.base && p.tip)),
    viewBox: svg.getAttribute('viewBox'),
    svgHasMask: /<mask|clip-path|clipPath/.test(svg.outerHTML),
    leaksMask: /<mask|clip-path/.test(f.svg),
    leaves: svg.querySelectorAll('.leaf').length,
    flowers: svg.querySelectorAll('.layer--flowers .flower').length,
    vines: svg.querySelectorAll('.vine-edge').length,
    art: rect('#art'),
    h1: rect('h1'),
    attr: rect('.attribution'),
    player: rect('.player'),
    bio: rect('main > p:last-child'),
    scrollW: document.documentElement.scrollWidth,
    innerW: window.innerWidth,
    bodyH: document.body.scrollHeight,
    headingSize: parseFloat(getComputedStyle(document.querySelector('h1')).fontSize),
    playerButtons: [...document.querySelectorAll('.player button')].map((b) => ({
      id: b.id,
      label: b.getAttribute('aria-label'),
      title: b.title,
      disabled: b.disabled,
    })),
    timeline: {
      min: document.getElementById('timeline').min,
      max: document.getElementById('timeline').max,
      label: document.getElementById('timeline').getAttribute('aria-label'),
      value: document.getElementById('timeline').value,
    },
    ariaLabel: document.getElementById('art').getAttribute('aria-label'),
  };
});
assert.equal(info.counts.flowers, info.planCounts.flowers);
assert.equal(info.counts.leaves, info.planCounts.leaves);
assert.equal(info.counts.buds, info.planCounts.buds);
assert.equal(info.counts.vines, info.planCounts.vines);
assert.equal(info.leaves, info.counts.leaves);
assert.equal(info.flowers, info.counts.flowers);
assert.equal(info.vines, info.counts.vines);
assert.ok(info.counts.flowers >= 100 && info.counts.leaves >= 600, 'scene should be the rich padded option');
assert.equal(info.duration, 16);
assert.equal(info.stages.length, 4);
assert.equal(info.flowersWithPetals, true);
assert.equal(info.viewBox, '0 0 1200 860');
assert.equal(info.svgHasMask, false);
assert.equal(info.leaksMask, false);
assert.ok(info.art.w > 1020 && info.art.w < 1060, `desktop art width ${info.art.w}`);
assert.ok(Math.abs(info.art.w / info.art.h - 1200 / 860) < 0.01);
assert.ok(info.h1.top < info.attr.top && info.attr.top < info.art.top && info.art.top < info.player.top && info.player.top < info.bio.top, 'heading → attribution → artwork → player → bio');
assert.ok(info.scrollW <= info.innerW, 'no horizontal overflow on desktop');
assert.ok(info.headingSize >= 28, `heading should be a real heading, got ${info.headingSize}px`);
assert.equal(info.playerButtons.length, 3);
const btnInfo = Object.fromEntries(info.playerButtons.map((b) => [b.id, b]));
assert.equal(btnInfo.replayBtn.label, 'Replay from seedlings');
assert.equal(btnInfo.replayBtn.title, 'Replay');
assert.equal(btnInfo.downloadBtn.label, 'Download final artwork as SVG');
assert.equal(btnInfo.downloadBtn.title, 'Download final SVG');
assert.equal(info.playerButtons.every((b) => b.disabled === false), true);
assert.ok(['Play animation', 'Pause animation', 'Replay animation'].includes(btnInfo.playBtn.label));
assert.equal(info.timeline.max, '16');
assert.equal(info.timeline.min, '0');
assert.equal(info.timeline.label, 'Animation timeline');
assert.match(info.ariaLabel, /Animated floral lettering spelling Alex Sadler/);
console.log(`✓ Scene: ${info.counts.flowers} flowers, ${info.counts.leaves} leaves, ${info.counts.buds} buds, ${info.counts.vines} vines · ${info.planCounts.roots} seedling roots · ${info.duration}s timeline · no mask/clip`);

// Autoplay is running shortly after load.
await page.waitForTimeout(1300);
let st = await state();
assert.equal(st.playing, true, 'animation should autoplay');
assert.ok(st.time > 0.3 && st.time < 4, `autoplay time ${st.time}`);
assert.equal(await page.getAttribute('#playBtn', 'data-state'), 'playing');
assert.equal(await page.getAttribute('#playBtn', 'aria-label'), 'Pause animation');
const t1 = Number(await page.inputValue('#timeline'));
assert.ok(t1 > 0.3, 'timeline should follow playback');
const s1 = await animCounts();
assert.ok(s1.sproutsVisible > 0, 'sprouts should be visible during early autoplay');
console.log(`✓ Autoplay running: ${st.time.toFixed(2)}s in, ${s1.sproutsVisible} sprouts visible, timeline ${t1.toFixed(2)}`);

// Play/pause button pauses cleanly.
await page.click('#playBtn');
st = await state();
assert.equal(st.playing, false);
assert.equal(await page.getAttribute('#playBtn', 'data-state'), 'paused');
assert.equal(await page.getAttribute('#playBtn', 'aria-label'), 'Play animation');
const pausedAt = st.time;
await page.waitForTimeout(350);
st = await state();
assert.ok(Math.abs(st.time - pausedAt) < 1e-6, 'clock must stop while paused');
console.log('✓ Play/pause button stops and resumes the clock');

/* ---------- 3. Timeline stages (direct seeks) ---------- */
const at = async (t) => {
  await page.evaluate((tt) => window.__floralAnimator.seek(tt), t);
  await page.waitForTimeout(90);
  return animCounts();
};

const c0 = await at(0.05);
assert.equal(c0.sproutsVisible, 0, 'nothing visible at the very start');
assert.equal(c0.leavesVisible, 0);
assert.equal(c0.vinesGrowing + c0.vinesSolid, 0);
assert.equal(c0.flowersVisible, 0);
assert.equal(c0.centersVisible, 0);

const cSprout = await at(0.95);
assert.ok(cSprout.sproutsVisible >= 5, `expected seedlings at 0.95s, got ${cSprout.sproutsVisible}`);
assert.equal(cSprout.sprouts, info.planCounts.roots, 'one sprout is injected per root');
assert.ok(cSprout.vinesGrowing >= 3, 'first vines emerge from the seedlings');
assert.equal(cSprout.centersVisible, 0, 'no open flowers during sprouting');
if (SHOTS) {
  await page.locator('#art').screenshot({ path: path.join(SHOTS, 'stage-1-sprout.png') });
}

const cGrow = await at(4.2);
assert.ok(cGrow.vinesGrowing + cGrow.vinesSolid > 80, `vines should be growing at 4.2s: ${cGrow.vinesGrowing + cGrow.vinesSolid}`);
assert.ok(cGrow.leavesVisible > 30, `leaves should be unfurling at 4.2s: ${cGrow.leavesVisible}`);
assert.equal(cGrow.centersVisible, 0, 'flowers should still be closed buds at 4.2s');
if (SHOTS) {
  await page.locator('#art').screenshot({ path: path.join(SHOTS, 'stage-2-grow.png') });
}

const cBud = await at(8.2);
assert.equal(cBud.vinesSolid, info.counts.vines, 'all vines should be fully grown before bloom');
assert.equal(cBud.vinesGrowing, 0);
assert.equal(cBud.leavesVisible, info.counts.leaves, 'all leaves should be out before bloom');
assert.equal(cBud.leafTransforms, 0, 'leaf unfurl transforms should be cleared');
assert.equal(cBud.flowersVisible, info.counts.flowers, 'every flower should exist as a swollen bud');
assert.equal(cBud.centersVisible, 0, 'no flower centres open before the bloom stage');
assert.equal(cBud.budsVisible, info.counts.buds, 'every little/closed bud should be present');
if (SHOTS) {
  await page.locator('#art').screenshot({ path: path.join(SHOTS, 'stage-3-bud.png') });
}

const cBloom = await at(11.2);
assert.ok(cBloom.centersVisible > 5 && cBloom.centersVisible < info.counts.flowers, `staggered bloom expected at 11.2s, got ${cBloom.centersVisible}/${info.counts.flowers} open`);
assert.ok(cBloom.flowerTransforms > 0, 'petals should be mid-unfurl at 11.2s');
if (SHOTS) {
  await page.locator('#art').screenshot({ path: path.join(SHOTS, 'stage-4-bloom.png') });
}

const cEnd = await at(16);
assert.equal(cEnd.vinesSolid, info.counts.vines);
assert.equal(cEnd.leavesVisible, info.counts.leaves);
assert.equal(cEnd.veinsOpaque, await page.evaluate(() => document.querySelectorAll('.layer--veins .leaf-veins').length));
assert.equal(cEnd.flowersVisible, info.counts.flowers);
assert.equal(cEnd.centersVisible, info.counts.flowers);
assert.equal(cEnd.budsVisible, info.counts.buds);
assert.equal(cEnd.flowerTransforms, 0, 'all petal/centre transforms should be cleared at the end');
assert.equal(cEnd.leafTransforms, 0);
assert.equal(cEnd.sproutsVisible, 0, 'seedling sprouts should be gone at the end');
assert.equal(await page.inputValue('#timeline'), '16');
assert.equal(await page.getAttribute('#playBtn', 'data-state'), 'ended');
assert.equal(await page.getAttribute('#playBtn', 'aria-label'), 'Replay animation');
if (SHOTS) {
  await page.locator('#art').screenshot({ path: path.join(SHOTS, 'stage-5-final.png') });
}
console.log(`✓ Stages: 0.95s sprouts (${cSprout.sproutsVisible}) · 4.2s growth (${cGrow.leavesVisible} leaves, ${cGrow.vinesGrowing + cGrow.vinesSolid} vines) · 8.2s buds (${cBud.flowersVisible} folded, 0 open) · 11.2s bloom (${cBloom.centersVisible}/${info.counts.flowers} open) · 16s full bloom`);

/* ---------- 4. Scrub via the real timeline control ---------- */
const scrub = await page.evaluate(() => {
  const el = document.getElementById('timeline');
  el.value = '7.5';
  el.dispatchEvent(new Event('input', { bubbles: true }));
  return { value: el.value, state: window.__floralAnimator.getState() };
});
assert.ok(Math.abs(scrub.state.time - 7.5) < 0.02);
assert.equal(scrub.state.playing, false);
assert.equal(await page.getAttribute('#playBtn', 'data-state'), 'paused');
assert.equal((await animCounts()).centersVisible, 0, 'scrubbing backwards re-folds buds');
console.log('✓ Timeline slider scrubs (7.5s, paused, buds folded again)');

/* ---------- 5. Replay, play to end, play from end ---------- */
await page.click('#replayBtn');
st = await state();
assert.equal(st.playing, true);
assert.ok(st.time < 0.2, 'replay restarts from seedlings');
await page.waitForTimeout(350);
st = await state();
assert.ok(st.playing && st.time > 0.15, 'replay keeps playing');
await page.click('#playBtn'); // pause
assert.equal((await state()).playing, false);

await page.evaluate(() => window.__floralAnimator.seek(15.82));
await page.waitForTimeout(60);
await page.click('#playBtn'); // plays the last 0.18s
await page.waitForFunction(() => {
  const s = window.__floralAnimator.getState();
  return s.finished && !s.playing;
}, null, { timeout: 4000 });
assert.equal(await page.getAttribute('#playBtn', 'data-state'), 'ended');
assert.equal(await page.getAttribute('#playBtn', 'aria-label'), 'Replay animation');

await page.click('#playBtn'); // play at the end restarts from 0
await page.waitForFunction(() => {
  const s = window.__floralAnimator.getState();
  return s.playing && s.time > 0.12;
}, null, { timeout: 3000 });
await page.click('#playBtn'); // pause again for layout checks
assert.equal((await state()).playing, false);
console.log('✓ Replay, end-of-timeline completion and replay-from-ended all work');

/* ---------- 6. Download the final still SVG ---------- */
await page.evaluate(() => window.__floralAnimator.seek(16));
await page.waitForTimeout(80);
if (SHOTS) await page.screenshot({ path: path.join(SHOTS, 'desktop-final.png'), fullPage: true });
const [download] = await Promise.all([page.waitForEvent('download'), page.click('#downloadBtn')]);
const suggested = download.suggestedFilename();
const savedText = fs.readFileSync(await download.path(), 'utf8');
assert.equal(suggested, 'alex-sadler-floral.svg');
assert.ok(savedText.startsWith('<?xml version="1.0" encoding="UTF-8"?>'));
assert.ok(savedText.includes('<g class="artwork">'));
assert.ok(!/<mask|clip-path|clipPath|<script|<image|<foreignObject|href="http|style="visibility/.test(savedText), 'download must be the clean, unclipped still SVG');
const parsed = await page.evaluate((xml) => {
  const doc = new DOMParser().parseFromString(xml, 'image/svg+xml');
  const svg = doc.documentElement;
  return {
    error: doc.querySelector('parsererror')?.textContent ?? null,
    root: svg.localName,
    viewBox: svg.getAttribute('viewBox'),
    paths: svg.querySelectorAll('path').length,
    transforms: svg.querySelectorAll('[transform]').length,
    sprouts: svg.querySelectorAll('.sprout').length,
    title: svg.querySelector('title')?.textContent ?? '',
  };
}, savedText);
assert.equal(parsed.error, null);
assert.equal(parsed.root, 'svg');
assert.equal(parsed.viewBox, '0 0 1200 860');
assert.ok(parsed.paths > 1500);
assert.equal(parsed.transforms, 0, 'exported still must have no animation transforms');
assert.equal(parsed.sprouts, 0, 'exported still must not include the injected sprout layer');
assert.match(parsed.title, /Alex Sadler/i);
console.log(`✓ Download: “${suggested}” · ${Math.round(savedText.length / 1024)} KB · ${parsed.paths} paths · clean still SVG, no animation state`);

/* ---------- 7. Responsive layout (phone + tablet) ---------- */
await page.evaluate(() => window.__floralAnimator.seek(12.7));
await page.waitForTimeout(80);
if (SHOTS) await page.screenshot({ path: path.join(SHOTS, 'desktop.png'), fullPage: true });

await page.setViewportSize({ width: 390, height: 844 });
await page.waitForTimeout(180);
const mobile = await page.evaluate(() => {
  const rect = (sel) => {
    const r = document.querySelector(sel).getBoundingClientRect();
    return { x: r.x, y: r.y, w: r.width, h: r.height, top: r.top, bottom: r.bottom, right: r.right };
  };
  const textLines = document.body.innerText.split(/\n+/).map((s) => s.trim()).filter(Boolean);
  return {
    scrollW: document.documentElement.scrollWidth,
    innerW: window.innerWidth,
    art: rect('#art'),
    player: rect('.player'),
    timeline: rect('#timeline'),
    bio: rect('main > p:last-child'),
    textLines,
  };
});
assert.ok(mobile.scrollW <= mobile.innerW, `mobile horizontal overflow (${mobile.scrollW} > ${mobile.innerW})`);
assert.ok(mobile.art.x >= 8 && mobile.art.right <= mobile.innerW - 8, 'art fits phone');
assert.ok(mobile.art.w > 350 && mobile.art.w < 380, `mobile art width ${mobile.art.w}`);
assert.ok(mobile.timeline.w > 180, `timeline should stay usable on mobile, got ${mobile.timeline.w}px`);
assert.ok(mobile.player.bottom <= mobile.bio.top, 'player sits above the bio on mobile');
assert.equal(mobile.textLines.length, 3);
if (SHOTS) await page.screenshot({ path: path.join(SHOTS, 'mobile.png'), fullPage: true });
console.log(`✓ Mobile 390px: art ${Math.round(mobile.art.w)}×${Math.round(mobile.art.h)}, timeline ${Math.round(mobile.timeline.w)}px, no horizontal overflow`);

await page.setViewportSize({ width: 768, height: 900 });
await page.waitForTimeout(160);
const tablet = await page.evaluate(() => {
  const r = document.getElementById('art').getBoundingClientRect();
  return { artW: r.width, scrollW: document.documentElement.scrollWidth, innerW: window.innerWidth };
});
assert.ok(tablet.scrollW <= tablet.innerW, 'no tablet overflow');
assert.ok(tablet.artW > 700 && tablet.artW < 750, `tablet art width ${tablet.artW}`);
console.log(`✓ Tablet 768px: art ${Math.round(tablet.artW)}px wide, no horizontal overflow`);
await page.setViewportSize({ width: 1440, height: 960 });

assert.deepEqual(errors, [], `browser errors: ${errors.join('; ')}`);
assert.deepEqual(external, [], `unexpected external requests: ${external.join(', ')}`);
console.log('✓ No console errors, failed requests or external network calls');

/* ---------- 8. prefers-reduced-motion: starts on the finished still ---------- */
const rmContext = await browser.newContext({ viewport: { width: 1200, height: 900 }, reducedMotion: 'reduce' });
const rmPage = await rmContext.newPage();
const rmErrors = [];
rmPage.on('pageerror', (err) => rmErrors.push(err.message));
await rmPage.goto(base, { waitUntil: 'domcontentloaded' });
await rmPage.waitForFunction(
  () => window.__floralAnimator && document.getElementById('art').getAttribute('aria-busy') === 'false' && !document.getElementById('playBtn').disabled,
  null,
  { timeout: 30000 },
);
await rmPage.waitForTimeout(250);
const rm = await rmPage.evaluate(() => {
  const centers = [...document.querySelectorAll('.layer--flowers .flower-center')];
  return {
    state: window.__floralAnimator.getState(),
    btn: document.getElementById('playBtn').dataset.state,
    label: document.getElementById('playBtn').getAttribute('aria-label'),
    centersVisible: centers.filter((el) => el.style.visibility === 'visible').length,
    centersTotal: centers.length,
    timeline: document.getElementById('timeline').value,
    playDisabled: document.getElementById('playBtn').disabled,
  };
});
assert.equal(rm.state.playing, false, 'reduced motion must not autoplay');
assert.equal(rm.state.finished, true);
assert.equal(rm.state.time, 16);
assert.equal(rm.btn, 'ended');
assert.equal(rm.label, 'Replay animation');
assert.equal(rm.centersVisible, rm.centersTotal);
assert.equal(rm.timeline, '16');
// The user can still opt into playback manually.
await rmPage.click('#playBtn');
await rmPage.waitForFunction(() => {
  const s = window.__floralAnimator.getState();
  return s.playing && s.time > 0.12;
}, null, { timeout: 3000 });
assert.deepEqual(rmErrors, []);
await rmContext.close();
console.log('✓ prefers-reduced-motion: loads on the full bloom still (16s), manual play still works');

await browser.close();
server.close();
console.log('\nAll browser checks passed.');
