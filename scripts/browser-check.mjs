// End-to-end checks for the minimal cream page, floral heading, and both bloom
// timing modes. Starts its own tiny static server. Run with: npm run check:page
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
const CREAM = 'rgb(244, 236, 220)'; // #f4ecdc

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
const context = await browser.newContext({ viewport: { width: 1440, height: 960 } });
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

const ready = (p = page) =>
  p.waitForFunction(
    () =>
      window.__floralAnimator &&
      window.__floral &&
      document.getElementById('art').getAttribute('aria-busy') === 'false',
    null,
    { timeout: 30000 },
  );

const state = (p = page) => p.evaluate(() => window.__floralAnimator.getState());

const animCounts = (p = page) =>
  p.evaluate(() => {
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

/* ---------- 1. Minimal page: floral heading, bio, footer attribution ---------- */
const text = await page.evaluate(() => {
  const norm = (s) => s.replace(/\s+/g, ' ').trim();
  const lines = document.body.innerText
    .split(/\n+/)
    .map(norm)
    .filter(Boolean);
  const bio = document.querySelector('.bio');
  const attr = document.querySelector('.attribution');
  const footer = document.querySelector('footer');
  const h1 = document.querySelector('h1');
  const art = document.getElementById('art');
  const svg = art.querySelector('svg');
  const bg = (el) => getComputedStyle(el).backgroundColor;
  return {
    lines,
    title: document.title,
    h1Text: norm([...h1.childNodes].filter((n) => n.nodeType === 3).map((n) => n.textContent).join('')),
    h1Label: h1.getAttribute('aria-label'),
    h1ContainsArt: h1.contains(art),
    artContainsSvg: art.contains(svg),
    svgTag: svg.tagName.toLowerCase(),
    svgTitle: svg.querySelector('title')?.textContent ?? '',
    svgRole: svg.getAttribute('role'),
    headingCount: document.querySelectorAll('h1').length,
    bioText: norm(bio?.textContent ?? ''),
    bioClass: bio?.className ?? '',
    bioFontSize: parseFloat(getComputedStyle(bio).fontSize),
    bioFontWeight: getComputedStyle(bio).fontWeight,
    attrFontSize: parseFloat(getComputedStyle(attr).fontSize),
    attrInFooter: !!footer && footer.contains(attr),
    attrLink: attr?.querySelector('a')?.getAttribute('href') ?? '',
    controls: document.querySelectorAll('button, input, select, .player, #timeline, #playBtn, #replayBtn, #downloadBtn').length,
    htmlBg: bg(document.documentElement),
    bodyBg: bg(document.body),
    artBg: bg(art),
    paperRects: svg.querySelectorAll('rect.paper, rect').length,
    url: location.href,
  };
});
assert.equal(text.title, 'Alex Sadler');
assert.equal(text.headingCount, 1);
assert.equal(text.h1Label, 'Alex Sadler');
assert.equal(text.h1ContainsArt, true, 'the floral artwork must live inside the heading');
assert.equal(text.artContainsSvg, true);
assert.equal(text.svgTag, 'svg');
assert.equal(text.svgRole, 'img');
assert.match(text.svgTitle, /Alex Sadler/i);
assert.equal(text.h1Text, '', 'no separate plain-text heading is visible');
assert.equal(text.bioText, "I'm a software engineer in Cambridge, UK");
assert.equal(text.bioClass, 'bio');
assert.equal(text.bioFontSize, 16);
assert.equal(text.bioFontWeight, '400');
assert.ok(text.attrFontSize <= 13 && text.attrFontSize < text.bioFontSize, 'attribution should be small');
assert.equal(text.attrInFooter, true, 'attribution should be in the footer');
assert.match(text.attrLink, /media\.mit\.edu\/projects\/non-overlapping-floral-patterns/);
assert.equal(text.controls, 0, 'progress bar and controls must be removed');
assert.equal(text.htmlBg, CREAM);
assert.equal(text.bodyBg, CREAM);
assert.equal(text.artBg, CREAM);
assert.equal(text.paperRects, 0, 'art should blend into the page, without its own paper rectangle');
assert.equal(text.lines[0], "I'm a software engineer in Cambridge, UK");
assert.ok(text.lines[1].startsWith('Floral lettering grown from Lingdong Huang’s non-overlapping floral pattern algorithm (MIT Media Lab).'));
assert.equal(text.lines.length, 2, `unexpected visible text: ${JSON.stringify(text.lines)}`);
assert.equal(text.url, base, 'landing URL should stay clean');
console.log(`✓ Page: floral SVG is the <h1>, one bio line, attribution in the footer, cream background (${text.bodyBg}), no controls`);

/* ---------- 2. Scene, layout, autoplay ---------- */
const info = await page.evaluate(() => {
  const rect = (sel) => {
    const r = document.querySelector(sel).getBoundingClientRect();
    return { x: r.x, y: r.y, w: r.width, h: r.height, top: r.top, bottom: r.bottom, right: r.right };
  };
  const f = window.__floral;
  const svg = document.querySelector('#art svg');
  return {
    bloomMode: f.bloomMode,
    counts: { ...f.ornament.counts },
    planCounts: { ...f.plan.counts },
    duration: f.plan.duration,
    growthEnd: f.plan.growthEnd,
    bloomWindow: { ...f.plan.bloomWindow },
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
    bio: rect('.bio'),
    footer: rect('footer'),
    attribution: rect('.attribution'),
    scrollW: document.documentElement.scrollWidth,
    innerW: window.innerWidth,
    bodyH: document.body.scrollHeight,
    pageH: document.querySelector('.page').getBoundingClientRect().height,
    innerH: window.innerHeight,
    svgRect: rect('#art svg'),
    h1FontSize: parseFloat(getComputedStyle(document.querySelector('h1')).fontSize),
    flowerWaits: f.plan.flowers.map((fl) => fl.bloomStart - fl.appear),
    bloomsDuringGrowth: f.plan.flowers.filter((fl) => fl.bloomStart < f.plan.growthEnd).length,
    latestFlowerBloomStart: Math.max(...f.plan.flowers.map((fl) => fl.bloomStart)),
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
assert.equal(info.bloomMode, 'per-vine');
assert.equal(info.duration, 10);
assert.equal(info.stages.map((s) => s.key).join(','), 'sprout,grow,bloom,settle');
assert.equal(info.flowersWithPetals, true);
assert.equal(info.viewBox, '0 0 1200 860');
assert.equal(info.svgHasMask, false);
assert.equal(info.leaksMask, false);
assert.ok(info.art.w > 1020 && info.art.w < 1060, `desktop art width ${info.art.w}`);
assert.ok(Math.abs(info.art.w / info.art.h - 1200 / 860) < 0.01);
assert.ok(Math.abs(info.h1.top - info.art.top) < 0.5 && Math.abs(info.h1.w - info.art.w) < 0.5, 'heading box wraps the artwork');
assert.ok(info.h1.top < info.bio.top && info.bio.bottom < info.footer.top, 'heading → bio → footer');
assert.ok(info.footer.bottom <= info.pageH + 1 && info.pageH >= info.innerH - 1, 'footer closes out the page');
assert.ok(info.scrollW <= info.innerW, 'no horizontal overflow on desktop');
assert.ok(info.h1FontSize <= 16, 'heading should not add default h1 text styling around the art');
// Per-vine locality: each bloom starts within ~1s of its bud appearing, and
// many flowers are already opening while other vines are still crawling.
assert.ok(Math.max(...info.flowerWaits) < 1.3, `flowers wait too long after arriving: ${Math.max(...info.flowerWaits).toFixed(2)}s`);
assert.ok(info.bloomsDuringGrowth > info.counts.flowers * 0.6, `only ${info.bloomsDuringGrowth} blooms begin during growth`);
assert.ok(info.bloomWindow.end < info.duration - 0.5, 'blooms finish before the timeline ends');
console.log(`✓ Scene: ${info.counts.flowers} flowers, ${info.counts.leaves} leaves, ${info.counts.buds} buds, ${info.counts.vines} vines · ${info.planCounts.roots} seedling roots · ${info.duration}s per-vine timeline · no mask/clip`);
console.log(`✓ Per-vine timing: ${info.bloomsDuringGrowth}/${info.counts.flowers} blooms start before growth ends, max wait after arrival ${Math.max(...info.flowerWaits).toFixed(2)}s`);

// Autoplay is running shortly after load.
await page.waitForTimeout(1300);
let st = await state();
assert.equal(st.playing, true, 'animation should autoplay');
assert.ok(st.time > 0.25 && st.time < 4, `autoplay time ${st.time}`);
const s1 = await animCounts();
assert.ok(s1.sproutsVisible > 0, 'sprouts should be visible during early autoplay');
console.log(`✓ Autoplay running: ${st.time.toFixed(2)}s in, ${s1.sproutsVisible} sprouts visible`);

// Play/pause API still stops the clock cleanly.
await page.evaluate(() => window.__floralAnimator.pause());
st = await state();
assert.equal(st.playing, false);
const pausedAt = st.time;
await page.waitForTimeout(300);
st = await state();
assert.ok(Math.abs(st.time - pausedAt) < 1e-6, 'clock must stop while paused');

/* ---------- 3. Timeline stages (direct seeks) ---------- */
const at = async (t, p = page) => {
  await p.evaluate((tt) => window.__floralAnimator.seek(tt), t);
  await p.waitForTimeout(80);
  return animCounts(p);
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
assert.equal(cSprout.centersVisible, 0, 'no open flowers during early sprouting');
if (SHOTS) {
  await page.locator('#art').screenshot({ path: path.join(SHOTS, 'stage-1-sprout.png') });
}

// Mid-growth: vines still crawling, leaves out, and some early flowers open.
const midT = info.growthEnd * 0.62;
const cGrow = await at(midT);
assert.ok(cGrow.vinesGrowing > 0, `vines should still be growing at ${midT.toFixed(2)}s`);
assert.ok(cGrow.vinesGrowing + cGrow.vinesSolid > 80, `vines should be well underway: ${cGrow.vinesGrowing + cGrow.vinesSolid}`);
assert.ok(cGrow.leavesVisible > 30, `leaves should be unfurling: ${cGrow.leavesVisible}`);
assert.ok(cGrow.centersVisible > 5, `some flowers should already be open mid-growth, got ${cGrow.centersVisible}`);
assert.ok(cGrow.centersVisible < info.counts.flowers, 'not every flower should be open mid-growth');
if (SHOTS) {
  await page.locator('#art').screenshot({ path: path.join(SHOTS, 'stage-2-grow.png') });
}

// Just after the last vine arrives: every vine is solid, but late blooms are
// still opening (the bloom sweep is local, not one final global wave).
const afterGrowth = info.growthEnd + 0.25;
const cAfterGrow = await at(afterGrowth);
assert.equal(cAfterGrow.vinesSolid, info.counts.vines, 'all vines should be grown once growth ends');
assert.equal(cAfterGrow.vinesGrowing, 0);
assert.equal(cAfterGrow.flowersVisible, info.counts.flowers, 'every flower should exist as a bud or bloom');
assert.equal(cAfterGrow.budsVisible, info.counts.buds, 'every little/closed bud should be present');
assert.ok(cAfterGrow.centersVisible > 5, 'many flowers should be open by the end of growth');
assert.ok(cAfterGrow.centersVisible < info.counts.flowers, `late blooms should still be opening after growth, got ${cAfterGrow.centersVisible}/${info.counts.flowers}`);
if (SHOTS) {
  await page.locator('#art').screenshot({ path: path.join(SHOTS, 'stage-3-bud.png') });
}

const lateBloomT = info.latestFlowerBloomStart + 0.25;
const cBloom = await at(lateBloomT);
assert.ok(cBloom.centersVisible > 5 && cBloom.centersVisible < info.counts.flowers, `final blooms expected at ${lateBloomT.toFixed(2)}s, got ${cBloom.centersVisible}/${info.counts.flowers} open`);
assert.ok(cBloom.flowerTransforms > 0, 'petals should still be mid-unfurl near the end of the bloom window');
if (SHOTS) {
  await page.locator('#art').screenshot({ path: path.join(SHOTS, 'stage-4-bloom.png') });
}

const cEnd = await at(10);
assert.equal(cEnd.vinesSolid, info.counts.vines);
assert.equal(cEnd.leavesVisible, info.counts.leaves);
assert.equal(cEnd.veinsOpaque, await page.evaluate(() => document.querySelectorAll('.layer--veins .leaf-veins').length));
assert.equal(cEnd.flowersVisible, info.counts.flowers);
assert.equal(cEnd.centersVisible, info.counts.flowers);
assert.equal(cEnd.budsVisible, info.counts.buds);
assert.equal(cEnd.flowerTransforms, 0, 'all petal/centre transforms should be cleared at the end');
assert.equal(cEnd.leafTransforms, 0);
assert.equal(cEnd.sproutsVisible, 0, 'seedling sprouts should be gone at the end');
assert.equal((await state()).finished, true);
if (SHOTS) {
  await page.locator('#art').screenshot({ path: path.join(SHOTS, 'stage-5-final.png') });
}
console.log(`✓ Stages: 0.05s blank · 0.95s sprouts (${cSprout.sproutsVisible}) · ${midT.toFixed(1)}s growth (${cGrow.centersVisible} open, ${cGrow.vinesGrowing} vines still growing · ${cGrow.leavesVisible} leaves) · ${afterGrowth.toFixed(1)}s vines done (${cAfterGrow.centersVisible}/${info.counts.flowers} open) · ${lateBloomT.toFixed(1)}s final blooms (${cBloom.centersVisible}/${info.counts.flowers} open) · 10s full bloom`);

/* ---------- 4. Direct seek backwards re-folds buds ---------- */
await page.evaluate(() => window.__floralAnimator.seek(1.0));
await page.waitForTimeout(60);
const back = await animCounts();
const startBack = await page.evaluate(() => window.__floralAnimator.getState());
assert.ok(Math.abs(startBack.time - 1.0) < 0.02);
assert.equal(startBack.playing, false);
assert.ok(back.centersVisible < info.counts.flowers, 'seeking backwards should re-fold later blooms');
await page.evaluate(() => window.__floralAnimator.seek(0.05));
await page.waitForTimeout(60);
assert.equal((await animCounts()).centersVisible, 0, 'seeking back to the start hides every flower');
console.log('✓ Seeking backwards re-folds buds and resets the scene');

/* ---------- 5. Replay and end-of-timeline completion ---------- */
await page.evaluate(() => window.__floralAnimator.seek(9.8));
await page.waitForTimeout(40);
await page.evaluate(() => window.__floralAnimator.play());
await page.waitForFunction(() => {
  const s = window.__floralAnimator.getState();
  return s.finished && !s.playing;
}, null, { timeout: 4000 });
assert.equal((await state()).time, 10);

await page.evaluate(() => window.__floralAnimator.replay());
st = await state();
assert.equal(st.playing, true);
assert.ok(st.time < 0.25, 'replay restarts from the seedlings');
await page.waitForTimeout(300);
st = await state();
assert.ok(st.playing && st.time > 0.1, 'replay keeps playing');
await page.evaluate(() => window.__floralAnimator.pause());
console.log('✓ Play-to-end completion and replay-from-seedlings work through the animator API');

/* ---------- 6. Desktop screenshots / responsive layout ---------- */
await page.evaluate(() => window.__floralAnimator.seek(10));
await page.waitForTimeout(80);
if (SHOTS) await page.screenshot({ path: path.join(SHOTS, 'desktop-final.png'), fullPage: true });
await page.evaluate(() => window.__floralAnimator.seek(4.0));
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
    h1: rect('h1'),
    bio: rect('.bio'),
    footer: rect('footer'),
    attribution: rect('.attribution'),
    bodyBg: getComputedStyle(document.body).backgroundColor,
    textLines,
  };
});
assert.ok(mobile.scrollW <= mobile.innerW, `mobile horizontal overflow (${mobile.scrollW} > ${mobile.innerW})`);
assert.ok(mobile.art.x >= 8 && mobile.art.right <= mobile.innerW - 8, 'art fits phone');
assert.ok(mobile.art.w > 350 && mobile.art.w < 380, `mobile art width ${mobile.art.w}`);
assert.ok(mobile.h1.top <= mobile.art.top + 1 && mobile.h1.bottom >= mobile.art.bottom - 1, 'heading wraps art on mobile');
assert.ok(mobile.h1.top < mobile.bio.top && mobile.bio.bottom < mobile.footer.top, 'heading → bio → footer on mobile');
assert.ok(mobile.attribution.x >= 8 && mobile.attribution.right <= mobile.innerW - 8, 'attribution fits phone');
assert.equal(mobile.bodyBg, CREAM);
assert.equal(mobile.textLines.length, 2);
if (SHOTS) await page.screenshot({ path: path.join(SHOTS, 'mobile.png'), fullPage: true });
console.log(`✓ Mobile 390px: art ${Math.round(mobile.art.w)}×${Math.round(mobile.art.h)}, cream page, footer attribution, no horizontal overflow`);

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

/* ---------- 7. Switchable bloom mode: ?bloom=end ---------- */
const endPage = await context.newPage();
const endErrors = [];
endPage.on('pageerror', (err) => endErrors.push(err.message));
endPage.on('console', (msg) => {
  if (msg.type() === 'error') endErrors.push(`console: ${msg.text()}`);
});
await endPage.goto(`${base}?bloom=end`, { waitUntil: 'domcontentloaded' });
await ready(endPage);
const endInfo = await endPage.evaluate(() => {
  const f = window.__floral;
  return {
    bloomMode: f.bloomMode,
    duration: f.plan.duration,
    growthEnd: f.plan.growthEnd,
    stages: f.plan.stages.map((s) => s.key),
    earliestBloom: Math.min(...f.plan.flowers.map((fl) => fl.bloomStart)),
    latestGrowth: Math.max(...f.plan.vines.filter(Boolean).map((v) => v.end)),
    counts: { ...f.ornament.counts },
  };
});
assert.equal(endInfo.bloomMode, 'end');
assert.equal(endInfo.duration, 16);
assert.equal(endInfo.stages.join(','), 'sprout,grow,bud,bloom');
assert.ok(endInfo.earliestBloom > endInfo.growthEnd, 'end mode must wait for every vine before blooming');
const eGrow = await at(6.5, endPage);
assert.equal(eGrow.centersVisible, 0, 'end mode: no flowers open while vines are still growing');
assert.ok(eGrow.vinesGrowing + eGrow.vinesSolid > 100, 'end mode: vines are growing at 6.5s');
const eBuds = await at(8.2, endPage);
assert.equal(eBuds.vinesSolid, endInfo.counts.vines);
assert.equal(eBuds.centersVisible, 0, 'end mode: all buds still folded before bloom stage');
const eBloom = await at(12.0, endPage);
assert.ok(eBloom.centersVisible > 5 && eBloom.centersVisible < endInfo.counts.flowers, `end mode staggered bloom expected at 12s, got ${eBloom.centersVisible}/${endInfo.counts.flowers}`);
const eEnd = await at(16, endPage);
assert.equal(eEnd.centersVisible, endInfo.counts.flowers);
assert.equal(eEnd.flowerTransforms, 0);
assert.deepEqual(endErrors, []);
await endPage.close();
console.log('✓ ?bloom=end switches back to the original final-wave timing (16s, no open flowers until after growth)');

/* ---------- 8. prefers-reduced-motion: starts on the finished still ---------- */
const rmContext = await browser.newContext({ viewport: { width: 1200, height: 900 }, reducedMotion: 'reduce' });
const rmPage = await rmContext.newPage();
const rmErrors = [];
rmPage.on('pageerror', (err) => rmErrors.push(err.message));
await rmPage.goto(base, { waitUntil: 'domcontentloaded' });
await ready(rmPage);
await rmPage.waitForTimeout(250);
const rm = await rmPage.evaluate(() => {
  const centers = [...document.querySelectorAll('.layer--flowers .flower-center')];
  const bg = (el) => getComputedStyle(el).backgroundColor;
  return {
    state: window.__floralAnimator.getState(),
    duration: window.__floral.plan.duration,
    centersVisible: centers.filter((el) => el.style.visibility === 'visible').length,
    centersTotal: centers.length,
    bodyBg: bg(document.body),
    h1Label: document.querySelector('h1').getAttribute('aria-label'),
  };
});
assert.equal(rm.state.playing, false, 'reduced motion must not autoplay');
assert.equal(rm.state.finished, true);
assert.equal(rm.state.time, rm.duration);
assert.equal(rm.duration, 10);
assert.equal(rm.centersVisible, rm.centersTotal);
assert.equal(rm.bodyBg, CREAM);
assert.equal(rm.h1Label, 'Alex Sadler');
// The user can still opt into playback manually through the animator API.
await rmPage.evaluate(() => window.__floralAnimator.play());
await rmPage.waitForFunction(() => {
  const s = window.__floralAnimator.getState();
  return s.playing && s.time > 0.12;
}, null, { timeout: 3000 });
assert.deepEqual(rmErrors, []);
await rmContext.close();
console.log('✓ prefers-reduced-motion: loads on the full bloom still (10s), manual play still works');

await browser.close();
server.close();
console.log('\nAll browser checks passed.');
