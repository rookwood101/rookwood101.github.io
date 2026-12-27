// Developer helper: render a still SVG + PNG without launching the web page.
// Usage: node scripts/preview.mjs "Alex Sadler" 7 out-prefix [dilate] [density]
import fs from 'node:fs';
import opentype from 'opentype.js';
import { chromium } from 'playwright-core';
import { buildGlyphModel } from '../src/glyphs.js';
import { buildScaffold } from '../src/algorithm.js';
import { buildOrnament } from '../src/ornament.js';
import { renderSvg } from '../src/render.js';
import { makeRng } from '../src/rng.js';

const name = process.argv[2] ?? 'Alex Sadler';
const seed = Number(process.argv[3] ?? 1);
const prefix = process.argv[4] ?? '/tmp/opencode/preview';
const dilate = Number(process.argv[5] ?? 11);
const density = process.argv[6] ? Number(process.argv[6]) : undefined;

const fontFile = process.env.FONT_FILE ?? '../assets/Fraunces-BlackSoft.ttf';
const buf = fs.readFileSync(new URL(fontFile, import.meta.url));
const font = opentype.parse(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength));
const t0 = performance.now();
const model = buildGlyphModel(font, name, { height: 860 });
const sc = buildScaffold(model, makeRng(name, seed, 'scaffold'), density ? { density } : {});
const or = buildOrnament(sc, makeRng(name, seed, 'ornament'), model);
const svg = renderSvg(model, or, { dilate });
const svg2 = svg.replace('<svg ', '<svg class="art" ').replace('width="1200" height="860" ', '');
fs.writeFileSync(`${prefix}.svg`, svg);
const html = `<!doctype html><meta charset="utf-8"><style>html,body{margin:0;background:#f4ecdc}svg{display:block;width:1200px;height:860px}</style>${svg2}`;
fs.writeFileSync(`${prefix}.html`, html);

const browser = await chromium.launch({ headless: true });
const page = await browser.newPage({ viewport: { width: 1200, height: 860 }, deviceScaleFactor: 1 });
await page.goto(`file://${prefix}.html`);
await page.screenshot({ path: `${prefix}.png` });
await browser.close();
console.log(
  JSON.stringify({
    ms: Math.round(performance.now() - t0),
    stats: sc.stats,
    counts: or.counts,
    styles: or.flowers.reduce((m, f) => ((m[f.style] = (m[f.style] || 0) + 1), m), {}),
    budStyles: or.buds.reduce((m, f) => ((m[f.style] = (m[f.style] || 0) + 1), m), {}),
    svgBytes: svg.length,
  }),
);
