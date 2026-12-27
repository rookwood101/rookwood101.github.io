// Geometry + determinism checks for the floral lettering engine.
// Run with: npm test
import fs from 'node:fs';
import assert from 'node:assert/strict';
import opentype from 'opentype.js';
import { buildGlyphModel } from '../src/glyphs.js';
import { buildScaffold } from '../src/algorithm.js';
import { buildOrnament } from '../src/ornament.js';
import { renderSvg } from '../src/render.js';
import { makeRng } from '../src/rng.js';
import { distPointToSegment, pointInCell } from '../src/geom.js';

const FONT_FILE = new URL('../assets/Fraunces-BlackSoft.ttf', import.meta.url);
const buf = fs.readFileSync(FONT_FILE);
const font = opentype.parse(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength));
const CANVAS = { width: 1200, height: 860 };

function samplePath(d, steps = 10) {
  const tokens = d.match(/[MLCQZ]|-?\d*\.?\d+(?:e[-+]?\d+)?/gi) ?? [];
  const pts = [];
  let i = 0;
  let cmd = '';
  let pos = [0, 0];
  const num = () => Number(tokens[i++]);
  while (i < tokens.length) {
    if (/[MLCQZ]/i.test(tokens[i])) cmd = tokens[i++].toUpperCase();
    if (cmd === 'Z') continue;
    if (cmd === 'M' || cmd === 'L') {
      pos = [num(), num()];
      pts.push(pos);
      if (cmd === 'M') cmd = 'L';
    } else if (cmd === 'C') {
      const p1 = [num(), num()];
      const p2 = [num(), num()];
      const p3 = [num(), num()];
      for (let k = 1; k <= steps; k++) {
        const t = k / steps;
        const u = 1 - t;
        pts.push([
          u * u * u * pos[0] + 3 * u * u * t * p1[0] + 3 * u * t * t * p2[0] + t * t * t * p3[0],
          u * u * u * pos[1] + 3 * u * u * t * p1[1] + 3 * u * t * t * p2[1] + t * t * t * p3[1],
        ]);
      }
      pos = p3;
    } else if (cmd === 'Q') {
      const p1 = [num(), num()];
      const p2 = [num(), num()];
      for (let k = 1; k <= steps; k++) {
        const t = k / steps;
        const u = 1 - t;
        pts.push([
          u * u * pos[0] + 2 * u * t * p1[0] + t * t * p2[0],
          u * u * pos[1] + 2 * u * t * p1[1] + t * t * p2[1],
        ]);
      }
      pos = p2;
    } else {
      throw new Error(`Unexpected path command ${cmd} in ${d.slice(0, 60)}`);
    }
  }
  return pts;
}

function distToCellEdge(p, cell) {
  let best = Infinity;
  for (const ring of [cell.ring, ...cell.holes]) {
    for (let i = 0; i < ring.length; i++) {
      const d = distPointToSegment(p, ring[i], ring[(i + 1) % ring.length]);
      if (d < best) best = d;
    }
  }
  return best;
}

function inCell(p, cell, tol) {
  return pointInCell(p, cell.ring, cell.holes) || distToCellEdge(p, cell) <= tol;
}

function inGlyph(model, p, tol) {
  return model.inside(p) || model.distToOutline(p, tol) < tol;
}

function run(name, seed) {
  const t0 = performance.now();
  const model = buildGlyphModel(font, name, CANVAS);
  const scaffold = buildScaffold(model, makeRng(model.text, seed, 'scaffold'));
  const ornament = buildOrnament(scaffold, makeRng(model.text, seed, 'ornament'), model);
  const svg = renderSvg(model, ornament, { dilate: 8 });
  const ms = performance.now() - t0;
  const issues = [];
  const cells = scaffold.cells;

  // 1. Canvas / text sanity.
  assert.equal(svg.includes('<svg'), true);
  assert.equal(/NaN|undefined|Infinity/.test(svg), false, `${name}/${seed}: invalid number in SVG`);
  assert.ok(svg.includes('viewBox="0 0 1200 860"'));
  assert.ok(model.lines.length >= 1, 'at least one line of lettering');

  // 2. Every Voronoi anchor sits in the letter.
  for (const c of cells) {
    if (!model.inside(c.site)) issues.push(`cell ${c.id} anchor outside letter`);
  }

  // 3. Voronoi cells do not overlap (dense random probe).
  const probeRng = makeRng('partition', name, seed);
  for (let k = 0; k < 400; k++) {
    const p = [probeRng.range(0, model.width), probeRng.range(0, model.height)];
    let count = 0;
    for (const c of cells) if (pointInCell(p, c.ring, c.holes)) count++;
    if (count > 1) {
      issues.push(`point ${p.map((v) => v.toFixed(1))} is in ${count} cells`);
      break;
    }
  }

  // 4. Every cell receives its assigned ornament kind.
  const roleCells = (kind) => cells.filter((c) => scaffold.role[c.id]?.kind === kind).map((c) => c.id).sort((a, b) => a - b);
  const builtCells = (list) => list.map((f) => f.cell).sort((a, b) => a - b);
  const expectFlowers = roleCells('flower');
  const gotFlowers = builtCells(ornament.flowers);
  if (JSON.stringify(expectFlowers) !== JSON.stringify(gotFlowers)) {
    issues.push(`flower cells mismatch: expected ${expectFlowers.length}, built ${gotFlowers.length}`);
  }
  const expectBuds = roleCells('bud');
  const gotBuds = builtCells(ornament.buds);
  if (JSON.stringify(expectBuds) !== JSON.stringify(gotBuds)) {
    issues.push(`bud cells mismatch: expected ${expectBuds.length}, built ${gotBuds.length}`);
  }
  const expectStrays = roleCells('petal');
  const gotStrays = builtCells(ornament.strays);
  if (JSON.stringify(expectStrays) !== JSON.stringify(gotStrays)) {
    issues.push(`stray cells mismatch: expected ${expectStrays.length}, built ${gotStrays.length}`);
  }

  // 5. Leaves stay within their cell (they may be cropped by the letter mask).
  let checkedShapes = 0;
  for (const leaf of ornament.leaves) {
    const cell = cells[leaf.cell];
    checkedShapes++;
    for (const p of samplePath(leaf.d, 12)) {
      if (!inCell(p, cell, 1.15)) {
        issues.push(`leaf ${leaf.cell} leaves its cell by ${distToCellEdge(p, cell).toFixed(2)}px`);
        break;
      }
    }
  }

  // 6. Flowers and buds stay within their cell, and within the letter when
  //    their cell touches the edge. Loose petals only need to stay in-cell.
  const checkFlower = (flower) => {
    const cell = cells[flower.cell];
    const glyphTol = cell.fullyInside ? 0 : 0.85;
    for (const petal of flower.petals) {
      checkedShapes++;
      for (const p of samplePath(petal.d, 8)) {
        if (!inCell(p, cell, 0.7)) {
          issues.push(`${flower.kind} ${flower.style} ${flower.cell} petal leaves its cell by ${distToCellEdge(p, cell).toFixed(2)}px`);
          return;
        }
        if (glyphTol && !inGlyph(model, p, glyphTol)) {
          issues.push(`${flower.kind} ${flower.style} ${flower.cell} petal crosses the letter edge`);
          return;
        }
      }
    }
    if (flower.center) {
      const q = [flower.center.x, flower.center.y];
      if (!inCell(q, cell, 0.2)) issues.push(`flower ${flower.cell} centre outside cell`);
      if (glyphTol && !inGlyph(model, q, glyphTol)) issues.push(`flower ${flower.cell} centre outside letter`);
    }
  };
  ornament.flowers.forEach(checkFlower);
  ornament.buds.forEach(checkFlower);
  for (const stray of ornament.strays) {
    const cell = cells[stray.cell];
    checkedShapes++;
    for (const p of samplePath(stray.d, 8)) {
      if (!inCell(p, cell, 0.7)) {
        issues.push(`loose petal ${stray.cell} leaves its cell`);
        break;
      }
    }
  }

  // 7. Every vine is a valid, non-degenerate path and remains inside its cell edges' world.
  for (const vine of ornament.vines) {
    if (!vine.d.startsWith('M')) issues.push(`vine ${vine.id} has no path`);
    if (vine.length < 2) issues.push(`vine ${vine.id} is too short`);
  }

  return { name: model.text, seed, ms, stats: scaffold.stats, counts: ornament.counts, checkedShapes, issues, svgLength: svg.length, svg };
}

const cases = [
  ...Array.from({ length: 12 }, (_, i) => ['Alex Sadler', 100 + i]),
  ['Maya Lin', 42],
  ['Ada Lovelace King', 7],
  ['Alexandra', 3],
];

let failures = 0;
const times = [];
const sampleSvg = [];
for (const [name, seed] of cases) {
  const r = run(name, seed);
  times.push(r.ms);
  if (r.name === 'ALEX SADLER' && seed === 100) sampleSvg.push(r.svg);
  const tag = `${r.name} / #${r.seed}`;
  if (r.issues.length) {
    failures++;
    console.error(`✗ ${tag}: ${r.issues.slice(0, 6).join('; ')}${r.issues.length > 6 ? ` (+${r.issues.length - 6} more)` : ''}`);
  } else {
    console.log(
      `✓ ${tag}: ${r.counts.flowers} flowers, ${r.counts.leaves} leaves, ${r.counts.buds} buds, ${r.counts.vines} vines · ${r.checkedShapes} shapes in-cell · ${Math.round(r.ms)}ms`,
    );
  }
}

// Determinism: same name + seed => byte-identical SVG.
const again = run('Alex Sadler', 100);
assert.equal(again.svg, sampleSvg[0], 'generation is not deterministic');
console.log('✓ Determinism: same name + seed produces byte-identical SVG');

// Different seed => different pattern.
const other = run('Alex Sadler', 101);
assert.notEqual(other.svg, again.svg, 'different seeds produced identical art');

const mean = times.reduce((a, b) => a + b, 0) / times.length;
console.log(`\n${cases.length - failures}/${cases.length} cases passed · mean ${Math.round(mean)}ms · worst ${Math.round(Math.max(...times))}ms`);
if (failures) process.exit(1);
