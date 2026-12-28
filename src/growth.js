import { clamp } from './geom.js';
import { makeRng } from './rng.js';

/** Easing helpers shared with the DOM animator. */
export const easeOutCubic = (p) => 1 - (1 - p) ** 3;
export const easeInOutCubic = (p) => (p < 0.5 ? 4 * p * p * p : 1 - (-2 * p + 2) ** 3 / 2);
export const easeOutBack = (p, overshoot = 1.35) => {
  const c1 = overshoot;
  const c3 = c1 + 1;
  return 1 + c3 * (p - 1) ** 3 + c1 * (p - 1) ** 2;
};

/**
 * Build the deterministic animation timeline for the padded (Option B) scene.
 *
 * Vines grow from 28 forest roots; child vines start when their parent's tip
 * reaches the branch corner. Leaves unfurl as the growing tip passes along the
 * vine. Flowers sit folded as buds, swell, then open in a staggered wave.
 *
 * All times are in seconds. Nothing here touches the DOM, so the plan can be
 * tested in Node and reused by any renderer.
 */
export function buildGrowthPlan(scaffold, ornament, model, seed, options = {}) {
  const duration = options.duration ?? 16.0;
  const rng = makeRng(seed, 'growth');
  const W = model.width;
  const H = model.height;

  const stageEnds = [0.08, 0.46, 0.58, 1.0];
  const stages = [
    { key: 'sprout', label: 'Sprouting', start: 0, end: duration * stageEnds[0] },
    { key: 'grow', label: 'Growing', start: duration * stageEnds[0], end: duration * stageEnds[1] },
    { key: 'bud', label: 'Budding', start: duration * stageEnds[1], end: duration * stageEnds[2] },
    { key: 'bloom', label: 'Blooming', start: duration * stageEnds[2], end: duration },
  ];
  const growthEnd = stages[1].end;
  const bloomBase = stages[3].start + duration * 0.006;
  const bloomLatestEnd = duration * 0.912;
  const wave = (p) => 0.55 * (p[0] / W) + 0.45 * (p[1] / H);

  /* ---------- Vines: root wave + branch inheritance ---------- */

  const vineTimes = new Array(scaffold.vines.length);
  const raw = new Array(scaffold.vines.length);
  for (const v of scaffold.vines) {
    const p0 = v.points[0];
    const start = v.parentId < 0 ? 0.25 + wave(p0) * 1.8 + rng.next() * 0.8 : 0;
    const dur = 0.55 + Math.pow(Math.max(v.length, 1), 0.72) * 0.085;
    raw[v.id] = { start, dur };
  }
  for (const v of scaffold.vines) {
    if (v.parentId >= 0 && raw[v.parentId]) {
      const parent = raw[v.parentId];
      raw[v.id].start = parent.start + parent.dur * clamp(v.parentT ?? 0, 0, 1);
    }
  }
  let maxEnd = 0;
  for (const t of raw) {
    if (!t) continue;
    t.end = t.start + t.dur;
    if (t.end > maxEnd) maxEnd = t.end;
  }
  // Compress/stretch the growth phase so the last vine tip arrives at 46%.
  const k = maxEnd > 0 ? growthEnd / maxEnd : 1;
  for (const v of scaffold.vines) {
    const t = raw[v.id];
    vineTimes[v.id] = { id: v.id, start: t.start * k, dur: t.dur * k, end: t.end * k };
  }

  /* ---------- Seedling sprouts at forest roots ---------- */

  const renderedVines = new Set(ornament.vines.map((v) => v.id));
  const sprouts = [];
  const sproutGreens = ['#aacfba', '#84ad8d', '#bccb95'];
  for (const v of scaffold.vines) {
    if (v.parentId >= 0) continue;
    const p0 = v.points[0];
    const vt = vineTimes[v.id];
    const appear = 0.14 + wave(p0) * 0.75 + rng.next() * 0.35;
    const growDur = 0.8 + rng.next() * 0.35;
    let fadeStart = Math.max(appear + growDur * 0.85, vt.start + vt.dur * 0.3 + 0.25);
    if (vt.start + vt.dur < 0.9) fadeStart = Math.max(appear + 0.5, vt.start + 0.45);
    const fadeDur = 0.75 + rng.next() * 0.25;
    sprouts.push({
      vineId: v.id,
      x: p0[0],
      y: p0[1],
      appear,
      growDur,
      fadeStart,
      fadeEnd: fadeStart + fadeDur,
      tilt: rng.range(-0.32, 0.32),
      scale: 0.82 + rng.next() * 0.26,
      light: sproutGreens[rng.int(sproutGreens.length)],
      rendered: renderedVines.has(v.id),
    });
  }
  sprouts.sort((a, b) => a.appear - b.appear);

  /* ---------- Leaves: unfurl as the tip passes ---------- */

  const leaves = ornament.leaves.map((leaf) => {
    const vt = vineTimes[leaf.vineId];
    let start = vt ? vt.start + vt.dur * leaf.t - 0.12 : growthEnd * 0.45 + rng.next() * 1.6;
    start = clamp(start, 0.12, growthEnd + 0.3);
    const dur = 0.72 + rng.next() * 0.42;
    const anchor = [leaf.anchor[0], leaf.anchor[1]];
    const tip = [leaf.tip[0], leaf.tip[1]];
    const leafAngle = Math.atan2(tip[1] - anchor[1], tip[0] - anchor[0]);
    const side = rng.chance(0.5) ? 1 : -1;
    const tilt = side * (0.34 + rng.next() * 0.42);
    return {
      start,
      dur,
      anchor,
      leafAngle,
      tilt,
      veinStart: start + dur * 0.68,
      veinDur: dur * 0.32,
    };
  });

  /* ---------- Main flowers ---------- */

  const vineStarts = new Map();
  const vineEnds = new Map();
  for (const v of scaffold.vines) {
    if (v.startCell >= 0) vineStarts.set(v.startCell, v.id);
    if (v.endCell >= 0) vineEnds.set(v.endCell, v.id);
  }

  const bloomSchedule = (attachTime, heart, style) => {
    let bdur;
    if (style === 'fan') bdur = 2.0 + rng.next() * 0.36;
    else if (style === 'rosette') bdur = 1.9 + rng.next() * 0.4;
    else if (style === 'little') bdur = 1.25 + rng.next() * 0.35;
    else bdur = 1.05 + rng.next() * 0.32;
    // Waves run from the top-left toward the bottom-right of the name, with a
    // little randomness, so the bloom sweeps across the letters until ~14.6s.
    let bstart = bloomBase + wave(heart) * 2.0 + rng.next() * 1.1;
    bstart = Math.min(bstart, bloomLatestEnd - bdur);
    bstart = Math.max(bstart, attachTime + 0.5, bloomBase - 0.12);
    bstart = Math.min(bstart, duration - bdur - 0.15);
    return { bloomStart: bstart, bloomDur: bdur };
  };

  const flowers = ornament.flowers.map((flower, index) => {
    const vt = vineTimes[flower.vine];
    let attachT = 0.98;
    if (vineStarts.get(flower.cell) === flower.vine) attachT = 0.03;
    const attach = vt ? vt.start + vt.dur * attachT : growthEnd * 0.7;
    const appear = Math.max(0.1, attach - 0.08);
    const swellDur = 0.95 + rng.next() * 0.5;
    const heart = [flower.heart[0], flower.heart[1]];
    const { bloomStart, bloomDur } = bloomSchedule(attach, heart, flower.style);
    const budAxis = -Math.PI * 0.5 + rng.range(-0.42, 0.42);
    return {
      index,
      style: flower.style,
      appear,
      swellDur,
      bloomStart,
      bloomDur,
      budAxis,
      heart,
      origin: [flower.anchor[0], flower.anchor[1]],
    };
  });

  /* ---------- Buds and small flowers ---------- */

  const buds = ornament.buds.map((bud, index) => {
    const vt = vineTimes[bud.vine];
    const attach = vt ? vt.start + vt.dur * 0.985 : growthEnd * 0.7;
    const appear = Math.max(0.1, attach - 0.06);
    const swellDur = 0.9 + rng.next() * 0.45;
    const heart = [bud.heart[0], bud.heart[1]];
    const origin = [bud.anchor[0], bud.anchor[1]];
    const budAxis = -Math.PI * 0.5 + rng.range(-0.62, 0.62);
    const isClosed = bud.style === 'bud';
    const { bloomStart, bloomDur } = isClosed
      ? { bloomStart: Infinity, bloomDur: 0 }
      : bloomSchedule(attach, heart, bud.style);
    return {
      index,
      style: bud.style,
      closed: isClosed,
      appear,
      swellDur,
      bloomStart,
      bloomDur,
      budAxis,
      heart,
      origin,
    };
  });

  let latest = duration;
  for (const list of [flowers, buds]) {
    for (const b of list) {
      if (Number.isFinite(b.bloomStart)) latest = Math.max(latest, b.bloomStart + b.bloomDur);
    }
  }
  // Guard against rounding / extreme layout pushing a bloom past the end.
  const overflow = latest - (duration - 0.12);
  if (overflow > 0) {
    for (const b of [...flowers, ...buds]) {
      if (!Number.isFinite(b.bloomStart)) continue;
      b.bloomStart = Math.max(0, b.bloomStart - overflow);
    }
  }

  return {
    duration,
    stages,
    growthEnd,
    vines: vineTimes,
    sprouts,
    leaves,
    flowers,
    buds,
    counts: {
      roots: sprouts.length,
      vines: ornament.vines.length,
      leaves: leaves.length,
      flowers: flowers.length,
      buds: buds.length,
    },
  };
}
