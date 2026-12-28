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
 * How blooming is timed relative to vine growth.
 *
 * - `per-vine` (default): each flower forms as a bud when its own vine arrives
 *   and opens shortly afterwards, so blooms follow the growth across the name.
 * - `end`: every vine finishes first; buds wait and then all blooms open in a
 *   staggered wave over the last part of the timeline (the original behaviour).
 */
export const BLOOM_MODES = ['per-vine', 'end'];

export function normalizeBloomMode(mode) {
  return mode === 'end' || mode === 'after-growth' ? 'end' : 'per-vine';
}

/**
 * Build the deterministic animation timeline for the padded (Option B) scene.
 *
 * Vines grow from 28 forest roots; child vines start when their parent's tip
 * reaches the branch corner. Leaves unfurl as the growing tip passes along the
 * vine. Flowers sit folded as buds, swell, then open either right after their
 * vine arrives (`per-vine`) or after all vines finish (`end`).
 *
 * All times are in seconds. Nothing here touches the DOM, so the plan can be
 * tested in Node and reused by any renderer.
 */
export function buildGrowthPlan(scaffold, ornament, model, seed, options = {}) {
  const bloomMode = normalizeBloomMode(options.bloomMode);
  const perVine = bloomMode === 'per-vine';
  const duration = options.duration ?? (perVine ? 10.0 : 16.0);
  const rng = makeRng(seed, 'growth');
  const W = model.width;
  const H = model.height;

  // Growth occupies 46% of the timeline in the original `end` mode. In
  // `per-vine` mode it gets a little more room, and flowers bloom alongside it.
  const growthFraction = perVine ? 0.58 : 0.46;
  const growthEnd = duration * growthFraction;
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
  // Compress/stretch the growth phase so the last vine tip arrives at growthEnd.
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
  for (const v of scaffold.vines) {
    if (v.startCell >= 0) vineStarts.set(v.startCell, v.id);
  }

  // Bloom length depends only on the flower style; kept separate so both
  // scheduling modes draw the same durations from the same seeded RNG.
  const bloomDuration = (style) => {
    if (style === 'fan') return 2.0 + rng.next() * 0.36;
    if (style === 'rosette') return 1.9 + rng.next() * 0.4;
    if (style === 'little') return 1.25 + rng.next() * 0.35;
    return 1.05 + rng.next() * 0.32;
  };

  // Original `end` mode: blooms wait for the global bloom stage and sweep
  // across the name from top-left to bottom-right.
  const bloomStageStart = duration * (perVine ? 0.72 : 0.58);
  const bloomBase = bloomStageStart + duration * 0.006;
  const bloomLatestEnd = duration * 0.912;
  const scheduleEndBloom = (attachTime, heart, style) => {
    const bdur = bloomDuration(style);
    let bstart = bloomBase + wave(heart) * 2.0 + rng.next() * 1.1;
    bstart = Math.min(bstart, bloomLatestEnd - bdur);
    bstart = Math.max(bstart, attachTime + 0.5, bloomBase - 0.12);
    bstart = Math.min(bstart, duration - bdur - 0.15);
    return { bloomStart: bstart, bloomDur: bdur };
  };

  // Per-vine mode: the bud has just formed where the vine arrived, so it opens
  // as soon as it has swollen, with only a short, slightly random pause.
  const schedulePerVineBloom = (appearTime, swellDur, style) => {
    const bdur = bloomDuration(style);
    const pause = 0.16 + rng.next() * 0.34;
    let bstart = appearTime + swellDur + pause;
    bstart = Math.min(bstart, duration - bdur - 0.15);
    bstart = Math.max(bstart, appearTime + 0.05);
    return { bloomStart: bstart, bloomDur: bdur };
  };

  const flowers = ornament.flowers.map((flower, index) => {
    const vt = vineTimes[flower.vine];
    const attachT = vineStarts.get(flower.cell) === flower.vine ? 0.03 : 0.98;
    const attach = vt ? vt.start + vt.dur * attachT : growthEnd * 0.7;
    const appear = Math.max(0.1, attach - (perVine ? 0.04 : 0.08));
    const swellDur = perVine ? 0.34 + rng.next() * 0.2 : 0.95 + rng.next() * 0.5;
    const heart = [flower.heart[0], flower.heart[1]];
    const { bloomStart, bloomDur } = perVine
      ? schedulePerVineBloom(appear, swellDur, flower.style)
      : scheduleEndBloom(attach, heart, flower.style);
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
    const swellDur = perVine ? 0.4 + rng.next() * 0.22 : 0.9 + rng.next() * 0.45;
    const heart = [bud.heart[0], bud.heart[1]];
    const origin = [bud.anchor[0], bud.anchor[1]];
    const budAxis = -Math.PI * 0.5 + rng.range(-0.62, 0.62);
    const isClosed = bud.style === 'bud';
    const { bloomStart, bloomDur } = isClosed
      ? { bloomStart: Infinity, bloomDur: 0 }
      : perVine
        ? schedulePerVineBloom(appear, swellDur, bud.style)
        : scheduleEndBloom(attach, heart, bud.style);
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

  let latest = 0;
  let earliestBloom = Infinity;
  for (const list of [flowers, buds]) {
    for (const b of list) {
      if (Number.isFinite(b.bloomStart)) {
        latest = Math.max(latest, b.bloomStart + b.bloomDur);
        earliestBloom = Math.min(earliestBloom, b.bloomStart);
      }
    }
  }
  // Guard against rounding / extreme layout pushing a bloom past the end.
  const overflow = latest - (duration - 0.12);
  if (overflow > 0) {
    for (const b of [...flowers, ...buds]) {
      if (!Number.isFinite(b.bloomStart)) continue;
      b.bloomStart = Math.max(b.appear + 0.05, b.bloomStart - overflow);
    }
    latest = 0;
    earliestBloom = Infinity;
    for (const list of [flowers, buds]) {
      for (const b of list) {
        if (Number.isFinite(b.bloomStart)) {
          latest = Math.max(latest, b.bloomStart + b.bloomDur);
          earliestBloom = Math.min(earliestBloom, b.bloomStart);
        }
      }
    }
  }

  const bloomWindow = {
    start: Number.isFinite(earliestBloom) ? earliestBloom : 0,
    end: latest > 0 ? latest : duration,
  };

  const stages = perVine
    ? [
        { key: 'sprout', label: 'Sprouting', start: 0, end: duration * 0.08 },
        { key: 'grow', label: 'Growing', start: duration * 0.08, end: growthEnd },
        { key: 'bloom', label: 'Blooming', start: bloomWindow.start, end: bloomWindow.end },
        { key: 'settle', label: 'Settling', start: bloomWindow.end, end: duration },
      ]
    : [
        { key: 'sprout', label: 'Sprouting', start: 0, end: duration * 0.08 },
        { key: 'grow', label: 'Growing', start: duration * 0.08, end: growthEnd },
        { key: 'bud', label: 'Budding', start: growthEnd, end: duration * 0.58 },
        { key: 'bloom', label: 'Blooming', start: duration * 0.58, end: duration },
      ];

  return {
    bloomMode,
    duration,
    stages,
    bloomWindow,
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
