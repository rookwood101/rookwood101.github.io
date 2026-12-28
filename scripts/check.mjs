// Geometry + determinism checks for both edge treatments (spill + padded).
// Run with: npm test
import fs from 'node:fs';
import assert from 'node:assert/strict';
import opentype from 'opentype.js';
import { buildVariants, VARIANT_KEYS, VARIANT_CONFIG } from '../src/variants.js';
import { buildGrowthPlan } from '../src/growth.js';
import { distPointToSegment, pointInCell, bboxOf } from '../src/geom.js';

const FONT_FILE = new URL('../assets/Fraunces-BlackSoft.ttf', import.meta.url);
const buf = fs.readFileSync(FONT_FILE);
const font = opentype.parse(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength));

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

function roleCells(scaffold, kind) {
  return scaffold.cells
    .filter((c) => scaffold.role[c.id]?.kind === kind)
    .map((c) => c.id)
    .sort((a, b) => a - b);
}

function builtCells(list) {
  return list.map((f) => f.cell).sort((a, b) => a - b);
}

function checkVariant(variant, key, model) {
  const cfg = VARIANT_CONFIG[key];
  const { scaffold: sc, ornament: or, shape } = variant;
  const cells = sc.cells;
  const issues = [];
  const W = model.width;
  const H = model.height;
  let checkedShapes = 0;
  let minGlyphClearance = Infinity;
  let points = [];

  // 1. SVG has no clipping constructs and no invalid numbers.
  const svg = variant.svg;
  if (!svg.startsWith('<svg')) issues.push('SVG missing root');
  if (/NaN|undefined|Infinity/.test(svg)) issues.push('invalid number in SVG');
  if (/<mask|clip-path|clipPath/.test(svg)) issues.push('SVG uses a clip or mask');
  if (!svg.includes('viewBox="0 0 1200 860"')) issues.push('unexpected viewBox');

  // 2. Every Voronoi cell (and its anchor) stays inside the working shape:
  //    outer halo for spill, inset glyph for padded.
  let outsideCells = 0;
  for (const c of cells) {
    if (!shape.inside(c.site)) issues.push(`cell ${c.id} anchor outside working shape`);
    for (const p of c.ring) {
      if (!shape.inside(p)) outsideCells++;
      points.push(p);
    }
  }
  if (outsideCells) issues.push(`${outsideCells} cell vertices outside working shape`);

  // 3. Every assigned cell receives exactly its ornament kind.
  const pairs = [
    ['flower', builtCells(or.flowers)],
    ['bud', builtCells(or.buds)],
    ['petal', builtCells(or.strays)],
  ];
  for (const [kind, got] of pairs) {
    const expect = roleCells(sc, kind);
    if (JSON.stringify(expect) !== JSON.stringify(got)) {
      issues.push(`${kind} cells mismatch: expected ${expect.length}, built ${got.length}`);
    }
  }

  const recordGlyph = (kind, p, limit) => {
    if (points.length < 400000) points.push(p);
    if (key !== 'padded') return;
    if (!model.inside(p)) {
      issues.push(`${kind} point outside the letter`);
      return;
    }
    const clearance = model.distToOutline(p, 40);
    if (clearance < limit) {
      issues.push(`${kind} only ${clearance.toFixed(2)}px from the letter edge (need ${limit}px)`);
    }
    if (clearance < minGlyphClearance) minGlyphClearance = clearance;
  };

  // 4. Leaves stay inside their cell (never cropped by any mask).
  for (const leaf of or.leaves) {
    const cell = cells[leaf.cell];
    checkedShapes++;
    for (const p of samplePath(leaf.d, 12)) {
      if (!inCell(p, cell, 1.15)) {
        issues.push(`leaf ${leaf.cell} leaves its cell by ${distToCellEdge(p, cell).toFixed(2)}px`);
        break;
      }
      recordGlyph('leaf', p, 3.8);
    }
  }

  // 5. Flowers, buds and loose petals stay inside their cell. In the padded
  //    option, petals/centres also keep clear of the glyph edge by > padding.
  const checkFlower = (flower) => {
    const cell = cells[flower.cell];
    for (const petal of flower.petals) {
      checkedShapes++;
      for (const p of samplePath(petal.d, 8)) {
        if (!inCell(p, cell, 0.7)) {
          issues.push(`${flower.kind} ${flower.style} ${flower.cell} petal leaves its cell by ${distToCellEdge(p, cell).toFixed(2)}px`);
          return;
        }
        recordGlyph(`${flower.kind} petal`, p, 3.8);
      }
    }
    if (flower.center) {
      const q = [flower.center.x, flower.center.y];
      if (!inCell(q, cell, 0.2)) issues.push(`${flower.kind} ${flower.cell} centre outside cell`);
      const discR = flower.center.discR;
      recordGlyph(`${flower.kind} centre`, q, 3.8 + discR);
      for (const curl of flower.center.curls) {
        recordGlyph(`${flower.kind} curl`, [curl.dot.x, curl.dot.y], 3.8 + curl.dot.r);
      }
    }
  };
  or.flowers.forEach(checkFlower);
  or.buds.forEach(checkFlower);
  for (const stray of or.strays) {
    const cell = cells[stray.cell];
    checkedShapes++;
    for (const p of samplePath(stray.d, 8)) {
      if (!inCell(p, cell, 0.7)) {
        issues.push(`loose petal ${stray.cell} leaves its cell`);
        break;
      }
      recordGlyph('loose petal', p, 3.8);
    }
  }

  // 6. Vines are valid and (for padded) their whole centreline keeps a clear
  //    margin from the letter edge; (for spill) everything fits the canvas.
  for (const vine of or.vines) {
    if (!vine.d.startsWith('M')) issues.push(`vine ${vine.id} has no path`);
    if (vine.length < 2) issues.push(`vine ${vine.id} is too short`);
    for (const p of samplePath(vine.d, 10)) {
      if (key === 'padded') {
        if (!model.inside(p)) issues.push(`vine ${vine.id} leaves the letter`);
        const clearance = model.distToOutline(p, 40);
        if (clearance < 2.4) issues.push(`vine ${vine.id} only ${clearance.toFixed(2)}px from letter edge`);
        if (clearance < minGlyphClearance) minGlyphClearance = clearance;
      }
      points.push(p);
    }
  }

  // 7. Nothing may run off the canvas in either option.
  if (points.length) {
    const bb = bboxOf(points);
    if (bb.x0 < 2 || bb.y0 < 2 || bb.x1 > W - 2 || bb.y1 > H - 2) {
      issues.push(`artwork touches the canvas edge: ${JSON.stringify(bb)}`);
    }
  }

  return {
    issues,
    checkedShapes,
    minGlyphClearance,
    counts: or.counts,
    stats: sc.stats,
    svgLength: svg.length,
  };
}

function checkPlan(plan, ornament, seed) {
  const issues = [];
  const T = plan.duration;
  const inside = (value, name) => {
    if (!Number.isFinite(value) || value < -1e-6 || value > T + 1e-6) {
      issues.push(`${name} out of range (${value})`);
    }
  };
  // Stages are ordered, contiguous, and end at the duration.
  let cursor = 0;
  for (const stage of plan.stages) {
    if (Math.abs(stage.start - cursor) > 1e-6) issues.push(`stage ${stage.key} is not contiguous`);
    if (stage.end <= stage.start) issues.push(`stage ${stage.key} has no length`);
    cursor = stage.end;
  }
  if (Math.abs(cursor - T) > 1e-6) issues.push('stages do not cover the full duration');

  // Vines: every rendered vine has a timing, children start after their parent.
  const byId = new Map(plan.vines.filter(Boolean).map((v) => [v.id, v]));
  for (const v of ornament.vines) {
    const vt = byId.get(v.id);
    if (!vt) {
      issues.push(`vine ${v.id} has no timing`);
      continue;
    }
    inside(vt.start, `vine ${v.id} start`);
    inside(vt.end, `vine ${v.id} end`);
    if (vt.dur <= 0) issues.push(`vine ${v.id} has non-positive duration`);
    if (vt.end > plan.growthEnd + 1e-4) issues.push(`vine ${v.id} ends after growth phase`);
    if (v.parentId >= 0 && byId.has(v.parentId)) {
      const parent = byId.get(v.parentId);
      if (vt.start + 1e-4 < parent.start) issues.push(`vine ${v.id} starts before its parent`);
      if (v.parentT < 0 || v.parentT > 1) issues.push(`vine ${v.id} parent parameter out of range`);
    }
  }
  // Sprouts: one per root, ordered events, all before the bud phase ends.
  const roots = [...byId.values()].filter((v) => {
    const source = ornament.vines.find((o) => o.id === v.id);
    return source && source.parentId < 0;
  });
  if (!plan.sprouts.length) issues.push('no seedling sprouts planned');
  for (const s of plan.sprouts) {
    inside(s.appear, 'sprout appear');
    if (s.fadeEnd <= s.appear) issues.push('sprout fades before appearing');
    if (s.fadeStart < s.appear) issues.push('sprout fades before appearing');
    if (s.fadeEnd > T * 0.55) issues.push('sprout lingers too long');
  }
  if (roots.length && plan.sprouts.length < roots.length * 0.5) issues.push('too few root sprouts');

  // Leaves: every leaf has a timing, unfurls after growth starts, ends in the timeline.
  if (plan.leaves.length !== ornament.leaves.length) issues.push('leaf plan length mismatch');
  for (const [i, l] of plan.leaves.entries()) {
    inside(l.start, `leaf ${i} start`);
    if (l.dur <= 0) issues.push(`leaf ${i} has non-positive unfurl duration`);
    if (l.start + l.dur > T * 0.62) issues.push(`leaf ${i} ends too late (${(l.start + l.dur).toFixed(2)}s)`);
    if (!Number.isFinite(l.leafAngle) || !Number.isFinite(l.tilt)) issues.push(`leaf ${i} has invalid angle`);
  }

  // Flowers: every flower has a timing, stays folded as a bud, and opens fully
  // before the end. Petals exist for every flower.
  if (plan.flowers.length !== ornament.flowers.length) issues.push('flower plan length mismatch');
  for (const [i, f] of plan.flowers.entries()) {
    inside(f.appear, `flower ${i} appear`);
    inside(f.bloomStart, `flower ${i} bloomStart`);
    inside(f.bloomStart + f.bloomDur, `flower ${i} bloomEnd`);
    if (f.bloomStart < f.appear + 0.4) issues.push(`flower ${i} blooms before its bud can form`);
    if (f.bloomDur < 0.9) issues.push(`flower ${i} bloom too fast`);
    if (f.bloomStart < plan.stages[2].start - 0.2) issues.push(`flower ${i} opens before bud phase`);
    if (f.bloomStart + f.bloomDur > T - 0.05) issues.push(`flower ${i} opens past the end`);
    const flower = ornament.flowers[i];
    if (!flower.petals.length) issues.push(`flower ${i} has no petals`);
    for (const petal of flower.petals) {
      if (!petal.base || !petal.tip) issues.push(`flower ${i} petal missing base/tip`);
    }
  }
  if (plan.flowers.length && plan.flowers.every((f) => f.bloomStart < plan.stages[3].start)) {
    issues.push('no flower blooms during the bloom stage');
  }
  // At least some flowers are spaced out across the bloom window.
  const starts = plan.flowers.map((f) => f.bloomStart);
  if (starts.length > 5 && Math.max(...starts) - Math.min(...starts) < T * 0.05) {
    issues.push('blooms are not staggered');
  }

  // Buds: closed buds pop/swell; little flowers open during bloom.
  if (plan.buds.length !== ornament.buds.length) issues.push('bud plan length mismatch');
  for (const [i, b] of plan.buds.entries()) {
    inside(b.appear, `bud ${i} appear`);
    if (b.closed) {
      if (b.bloomStart !== Infinity) issues.push(`closed bud ${i} should not have a bloom start`);
    } else {
      inside(b.bloomStart, `bud ${i} bloomStart`);
      inside(b.bloomStart + b.bloomDur, `bud ${i} bloomEnd`);
      if (b.bloomStart + b.bloomDur > T - 0.05) issues.push(`bud ${i} opens past the end`);
    }
  }
  return issues;
}

function run(name, seed) {
  const t0 = performance.now();
  const result = buildVariants(font, name, seed);
  const ms = performance.now() - t0;
  const issues = [];
  const variants = {};
  for (const key of VARIANT_KEYS) {
    const checked = checkVariant(result[key], key, result.model);
    variants[key] = checked;
    for (const issue of checked.issues) issues.push(`${key}: ${issue}`);
  }
  const planT0 = performance.now();
  const plan = buildGrowthPlan(result.padded.scaffold, result.padded.ornament, result.model, seed);
  const planMs = performance.now() - planT0;
  const planIssues = checkPlan(plan, result.padded.ornament, seed);
  for (const issue of planIssues) issues.push(`plan: ${issue}`);
  return {
    name: result.name,
    seed,
    ms,
    planMs,
    timings: result.timings,
    variants,
    plan,
    issues,
    spillSvg: result.spill.svg,
    paddedSvg: result.padded.svg,
    full: result,
  };
}

const cases = [
  ...Array.from({ length: 8 }, (_, i) => ['Alex Sadler', 100 + i]),
  ['Maya Lin', 42],
  ['Ada Lovelace King', 7],
  ['Alexandra', 3],
];

let failures = 0;
const times = [];
let baseline = null;
for (const [name, seed] of cases) {
  const r = run(name, seed);
  times.push(r.ms + r.planMs);
  if (r.name === 'ALEX SADLER' && seed === 100) baseline = r;
  const tag = `${r.name} / #${r.seed}`;
  const a = r.variants.spill;
  const b = r.variants.padded;
  if (r.issues.length) {
    failures++;
    console.error(`✗ ${tag}: ${r.issues.slice(0, 7).join('; ')}${r.issues.length > 7 ? ` (+${r.issues.length - 7} more)` : ''}`);
  } else {
    console.log(
      `✓ ${tag} · ${Math.round(r.ms)}ms + plan ${Math.round(r.planMs)}ms\n` +
        `    A spill : ${a.counts.flowers} flowers, ${a.counts.leaves} leaves, ${a.counts.buds} buds, ${a.counts.vines} vines · ${a.checkedShapes} shapes in-cell\n` +
        `    B padded: ${b.counts.flowers} flowers, ${b.counts.leaves} leaves, ${b.counts.buds} buds, ${b.counts.vines} vines · ${b.checkedShapes} shapes in-cell · min glyph clearance ${b.minGlyphClearance.toFixed(2)}px\n` +
        `    Timeline: ${r.plan.duration}s · ${r.plan.counts.roots} seedling roots, ${r.plan.counts.leaves} leaves, ${r.plan.counts.flowers} flowers, ${r.plan.counts.buds} buds · bloom ${Math.min(...r.plan.flowers.map((f) => f.bloomStart)).toFixed(1)}–${Math.max(...r.plan.flowers.map((f) => f.bloomStart + f.bloomDur)).toFixed(1)}s`,
    );
  }
}

// Determinism: same name + seed => byte-identical SVGs for both variants.
const again = run('Alex Sadler', 100);
assert.equal(again.spillSvg, baseline.spillSvg, 'spill variant is not deterministic');
assert.equal(again.paddedSvg, baseline.paddedSvg, 'padded variant is not deterministic');
assert.equal(JSON.stringify(again.plan), JSON.stringify(baseline.plan), 'growth timeline is not deterministic');
console.log('✓ Determinism: same name + seed produces byte-identical SVG and an identical growth timeline');

// Different seed => different artwork.
const other = run('Alex Sadler', 101);
assert.notEqual(other.spillSvg, baseline.spillSvg, 'different seeds produced identical spill art');
assert.notEqual(other.paddedSvg, baseline.paddedSvg, 'different seeds produced identical padded art');
assert.notEqual(baseline.spillSvg, baseline.paddedSvg, 'spill and padded variants should differ');

const mean = times.reduce((a, b) => a + b, 0) / times.length;
console.log(`\n${cases.length - failures}/${cases.length} cases passed · mean ${Math.round(mean)}ms · worst ${Math.round(Math.max(...times))}ms`);
if (failures) process.exit(1);
