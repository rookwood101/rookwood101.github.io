import {
  TAU,
  add,
  clamp,
  cubicPoint,
  dist,
  distPointToSegment,
  len,
  mix,
  mul,
  norm,
  perp,
  pointAt,
  pointInCell,
  smoothPath,
  sub,
  bboxOf,
} from './geom.js';
import { raycastRings } from './voronoi.js';
import { PALETTE, LEAF_STROKE, PETAL_STROKE, makeLeafBag, makeFlowerBag } from './palette.js';

/* ------------------------------------------------------------------ */
/* Path + containment helpers                                          */
/* ------------------------------------------------------------------ */

function cubicSegsToD(segments, close = true) {
  if (!segments.length) return '';
  let d = `M${pointAt(segments[0][0])}`;
  for (const s of segments) d += `C${pointAt(s[1])} ${pointAt(s[2])} ${pointAt(s[3])}`;
  return close ? d + 'Z' : d;
}

function sampleSegs(segments, steps = 10) {
  const pts = [];
  for (const s of segments) {
    for (let i = 0; i <= steps; i++) pts.push(cubicPoint(s[0], s[1], s[2], s[3], i / steps));
  }
  return pts;
}

function distToCellBoundary(p, cell) {
  let best = Infinity;
  for (const ring of [cell.ring, ...cell.holes]) {
    for (let i = 0, n = ring.length; i < n; i++) {
      const d = distPointToSegment(p, ring[i], ring[(i + 1) % n]);
      if (d < best) best = d;
    }
  }
  return best;
}

function pointInsideCell(p, cell, tol = 0.35) {
  if (pointInCell(p, cell.ring, cell.holes)) return true;
  return distToCellBoundary(p, cell) <= tol;
}

function containsPoints(cell, pts, tol = 0.35, glyph = null) {
  for (const p of pts) {
    if (!pointInsideCell(p, cell, tol)) return false;
    // Optional extra guard: if a boundary shape is supplied, keep every point
    // of the petal inside it as well (the unclipped variants pass null here).
    if (glyph && !(glyph.inside(p) || glyph.distToOutline(p, tol) < tol)) return false;
  }
  return true;
}

function glyphFor(cell, ctx) {
  return !cell.fullyInside && ctx.model ? ctx.model : null;
}

function clearanceForFlower(cell, p, ctx) {
  let c = clearanceInCell(cell, p);
  if (ctx.model && !cell.fullyInside) {
    if (!ctx.model.inside(p)) return 0;
    c = Math.min(c, ctx.model.distToOutline(p));
  }
  return c;
}

/** Usable radius around an interior point before hitting the cell boundary. */
function clearanceInCell(cell, p) {
  if (!pointInCell(p, cell.ring, cell.holes)) return 0;
  return distToCellBoundary(p, cell);
}

/* ------------------------------------------------------------------ */
/* Petal geometry (three cubic Beziers, as in the reference)           */
/* ------------------------------------------------------------------ */

function petalSegments(q0, q1, e) {
  const e12 = mul(e, 1.2);
  const e03 = mul(e, 0.3);
  const e01 = mul(e, 0.1);
  const m7 = mix(q0, q1, 0.3);
  const m9 = mix(q0, q1, 0.9);
  const cl = [q0, add(m7, e12), add(q1, e), add(m9, e03)];
  const cm = [add(m9, e03), add(q1, e01), sub(q1, e01), sub(m9, e03)];
  const cr = [sub(m9, e03), sub(q1, e), sub(m7, e12), q0];
  return [cl, cm, cr];
}

function petalShape(q0, q1, e) {
  const segments = petalSegments(q0, q1, e);
  return {
    segments,
    d: cubicSegsToD(segments, true),
    fillPoints: sampleSegs(segments, 9),
  };
}

/** Shrink a petal from its tip until all of it fits inside the cell. */
function fitPetal(cell, q0, q1, e, glyph = null, tries = 7) {
  let curQ1 = [q1[0], q1[1]];
  let curE = [e[0], e[1]];
  let last = null;
  for (let attempt = 0; attempt < tries; attempt++) {
    last = petalShape(q0, curQ1, curE);
    if (containsPoints(cell, last.fillPoints, 0.24, glyph)) {
      return { ...last, q1: curQ1, e: curE, shrunk: attempt };
    }
    curQ1 = mix(q0, curQ1, 0.88);
    curE = mul(curE, 0.86);
  }
  return { ...last, q1: curQ1, e: curE, shrunk: tries, overflow: true };
}

/* ------------------------------------------------------------------ */
/* Leaves                                                              */
/* ------------------------------------------------------------------ */

function bezierPoint(p0, p1, p2, p3, t) {
  return cubicPoint(p0, p1, p2, p3, t);
}

function buildLeaf(ctx, cell) {
  const { nodes, rng } = ctx;
  const role = ctx.role[cell.id];
  const p0 = nodes[role.a].p;
  const p1 = nodes[role.b].p;
  const p2 = cell.site;
  const p3 = cell.ring[role.farIndex];
  const q0 = mix(p0, p1, 0.5);
  const q1 = mix(q0, p2, 0.5);
  const q2 = [p2[0], p2[1]];
  const L = dist(p3, q0);
  let d = mul(sub(p1, p0), 0.5);
  if (len(d) < L * 0.15) d = mul(norm(d), L * 0.15);
  d = mul(d, 1.3);

  const leafTone = ctx.leafBag();
  const tone = PALETTE.leaves.find((l) => l.key === leafTone) ?? PALETTE.leaves[0];
  const scalloped = ctx.rng.chance(0.22) && L > 20;

  const makeShape = (dVec, scallop) => {
    const q3 = mix(p2, p3, scallop ? 0.7 : 0.5);
    const cl = [q0, sub(q1, dVec), sub(q2, mul(dVec, 0.65)), q3];
    const cr = [q3, add(q2, mul(dVec, 0.65)), add(q1, dVec), q0];
    const leftPts = sampleSegs([cl], 16);
    const rightPts = sampleSegs([cr], 16);
    let outlinePts;
    if (!scallop) {
      outlinePts = [...leftPts, ...rightPts.slice(1)];
    } else {
      // Scalloped edge, adapted from the reference leaf-02 construction.
      const ring = [...leftPts, ...rightPts.slice(1, -1)];
      const n = ring.length;
      const half = Math.floor(ring.length / 2);
      const centers = [];
      for (let i = 0; i < ring.length * 0.35; i++) {
        const v0 = ring[i];
        const v1 = ring[ring.length - 1 - i];
        centers.push([v0[0] * 0.6 + v1[0] * 0.4, v0[1] * 0.6 + v1[1] * 0.4]);
      }
      outlinePts = [];
      for (let i = 0; i < n; i++) {
        const v0 = ring[i];
        const ii = i < n / 2 ? i : n - 1 - i;
        const j = clamp(Math.floor((ii / (n * 0.5)) * centers.length), 0, centers.length - 1);
        const v1 = centers[j];
        // Scallop inward only (the reference's outward swing can leave the
        // cell), so the blade always stays inside its fitted outline.
        const t = 0.9 + Math.sin(i * 8) * 0.1;
        outlinePts.push([v1[0] * (1 - t) + v0[0] * t, v1[1] * (1 - t) + v0[1] * t]);
      }
    }
    return { cl, cr, q3, leftPts, rightPts, outlinePts };
  };

  // Shrink the blade if its outer curve peeks into a neighbouring cell. The
  // base q0 sits on the shared cell edge, so a small boundary tolerance is OK.
  let shape = null;
  let acceptedScale = 1;
  for (let attempt = 0; attempt < 26; attempt++) {
    const candidate = makeShape(mul(d, acceptedScale), scalloped);
    if (containsPoints(cell, candidate.outlinePts, 0.35)) {
      shape = candidate;
      break;
    }
    acceptedScale *= 0.86;
  }
  if (!shape) shape = makeShape(mul(d, acceptedScale), scalloped);

  let dPath;
  if (scalloped) {
    // A closed polyline through the scalloped samples: at this spacing the
    // segments are sub-pixel at normal viewing sizes and never overshoot.
    dPath = `M${shape.outlinePts.map(pointAt).join('L')}Z`;
  } else {
    dPath = `M${pointAt(q0)}C${pointAt(shape.cl[1])} ${pointAt(shape.cl[2])} ${pointAt(shape.q3)}C${pointAt(shape.cr[1])} ${pointAt(shape.cr[2])} ${pointAt(q0)}Z`;
  }

  // Leaf area estimate from its outline.
  let area = 0;
  const op = shape.outlinePts;
  for (let i = 0; i < op.length; i++) {
    const a = op[i];
    const b = op[(i + 1) % op.length];
    area += a[0] * b[1] - b[0] * a[1];
  }
  area = Math.abs(area) * 0.5;

  const veins = [];
  if (area > 55) {
    const cl = shape.cl;
    const cr = shape.cr;
    const center = [];
    for (const t of [0.02, 0.25, 0.5, 0.75, 0.98]) {
      const a = bezierPoint(cl[0], cl[1], cl[2], cl[3], t);
      const b = bezierPoint(cr[0], cr[1], cr[2], cr[3], 1 - t);
      center.push(mix(a, b, 0.5));
    }
    // Only add the midrib if it is safely inside the cell.
    if (containsPoints(cell, center, 0.6)) {
      veins.push({ d: smoothPath(center), strong: true });
      if (area > 170) {
        const baseVec = sub(shape.q3, q0);
        const ts = [0.3, 0.46, 0.62, 0.77];
        ts.forEach((t, k) => {
          const m = mix(
            bezierPoint(cl[0], cl[1], cl[2], cl[3], t),
            bezierPoint(cr[0], cr[1], cr[2], cr[3], 1 - t),
            0.5,
          );
          const edge = k % 2 === 0 ? bezierPoint(cl[0], cl[1], cl[2], cl[3], t) : bezierPoint(cr[0], cr[1], cr[2], cr[3], 1 - t);
          const target = mix(m, edge, 0.72);
          const back = mul(norm(baseVec), -dist(m, target) * 0.18);
          const ctrl = add(mix(m, target, 0.55), back);
          const curve = [m, ctrl, target];
          if (containsPoints(cell, curve, 0.6)) {
            veins.push({ d: `M${pointAt(m)}Q${pointAt(ctrl)} ${pointAt(target)}`, strong: false });
          }
        });
      }
    }
  }

  // Growth metadata: the vine that draws this pocket's edge and the fraction
  // along that vine where the leaf sits (used by the animation timeline).
  const edgeKey = role.a < role.b ? `${role.a}_${role.b}` : `${role.b}_${role.a}`;
  const usage = ctx.edgeUsage?.get(edgeKey);
  const vineId = usage ? usage.vineId : -1;
  const t = usage ? clamp((usage.t0 + usage.t1) * 0.5, 0, 1) : 0.5;

  return {
    kind: 'leaf',
    cell: cell.id,
    style: scalloped ? 'scalloped' : 'smooth',
    d: dPath,
    fill: tone.fill,
    stroke: LEAF_STROKE,
    veinStroke: tone.vein,
    veins,
    area,
    anchor: q0,
    tip: shape.q3,
    vineId,
    t,
  };
}

/* ------------------------------------------------------------------ */
/* Flower centres                                                      */
/* ------------------------------------------------------------------ */

function makeCenter(origin, cx, cy, radius, family, rng) {
  const r = Math.max(0.7, radius);
  const discR = Math.max(0.65, Math.min(r * 0.42, 6.5));
  const curlR = clamp(r * 0.2, 0.8, 3.1);
  const maxOff = Math.max(0.1, r - curlR - discR * 0.15);
  const count = r < 2.2 ? 3 : 5 + rng.int(3);
  const angleOrigin = Math.atan2(cy - origin[1], cx - origin[0]);
  const curls = [];
  for (let j = 0; j < count; j++) {
    const a1 = rng.range(0, TAU);
    const rr = rng.range(0.28, 1.0) * maxOff;
    const ox = cx + Math.cos(a1) * rr;
    const oy = cy + Math.sin(a1) * rr;
    const a2 = Math.atan2(oy - origin[1], ox - origin[0]);
    const sweep = rng.range(1.25, 1.65) * Math.PI;
    const start = a2 - sweep * 0.5 + rng.range(-0.35, 0.35);
    const pts = [];
    for (let k = 0; k < 6; k++) {
      const a = start + sweep * (k / 5);
      pts.push([ox + Math.cos(a) * curlR, oy + Math.sin(a) * curlR]);
    }
    const end = pts[pts.length - 1];
    curls.push({
      d: smoothPath(pts),
      dot: { x: end[0], y: end[1], r: clamp(curlR * 0.58, 0.55, 2.1) },
    });
  }
  return {
    x: cx,
    y: cy,
    discR,
    fill: family.center,
    stroke: PALETTE.ink,
    curls,
    curlStroke: PALETTE.ink,
    dotFill: family.petalLight ?? family.light,
  };
}

/* ------------------------------------------------------------------ */
/* Main flowers: fan (terminal flower) and rosette                     */
/* ------------------------------------------------------------------ */

function toneBag(n, rng, style) {
  const tones = new Array(n).fill('petal');
  if (style === 'rosette') {
    const marks = rng.shuffle([...Array(n).keys()]);
    marks.slice(0, Math.ceil(n * 0.28)).forEach((i) => (tones[i] = 'dark'));
    marks.slice(Math.ceil(n * 0.28), Math.ceil(n * 0.58)).forEach((i) => (tones[i] = 'light'));
  } else {
    const marks = rng.shuffle([...Array(n).keys()]);
    marks.slice(0, Math.ceil(n * 0.25)).forEach((i) => (tones[i] = 'light'));
    marks.slice(Math.ceil(n * 0.25), Math.ceil(n * 0.38)).forEach((i) => (tones[i] = 'dark'));
  }
  return tones;
}

function makeFanFlower(ctx, cell, corner, familyKey) {
  const { rng, nodes } = ctx;
  const family = PALETTE.flowers[familyKey];
  const p0 = nodes[corner].p;
  const p1 = cell.site;
  const sz = dist(p0, p1);
  if (sz < 3) return null;
  const rings = [cell.ring, ...cell.holes];
  const ang0 = Math.atan2(p1[1] - p0[1], p1[0] - p0[0]);

  const glyph = glyphFor(cell, ctx);
  let q0 = null;
  for (const frac of [0.3, 0.38, 0.48, 0.6, 0.72, 0.84, 0.94, 1.0, 0.2, 0.1, 0]) {
    const cand = mix(p0, p1, frac);
    if (pointInsideCell(cand, cell, 0.12) && (!glyph || glyph.inside(cand))) {
      q0 = cand;
      break;
    }
  }
  if (!q0) return null;

  const nRays = 32;
  let hits = [];
  for (let i = 0; i < nRays; i++) {
    const ang = ang0 + (i / (nRays - 1) - 0.5) * Math.PI;
    const dir = [Math.cos(ang), Math.sin(ang)];
    const hit = raycastRings(q0, dir, rings);
    if (hit && hit.t > sz * 0.88) hits.push({ ang, point: hit.point, t: hit.t });
  }
  if (hits.length > 2) hits = hits.slice(1, -1);
  if (hits.length < 2) return null;

  const order = rng.shuffle([...Array(hits.length).keys()]);
  const nn = Math.min(order.length, 8);
  const tones = toneBag(nn, rng, 'fan');
  const petals = [];
  for (let i = 0; i < nn; i++) {
    const idx = order[i];
    const h = hits[idx];
    const t = order.length > 1 ? idx / (order.length - 1) : 0.5;
    const ti = i / nn;
    const sh = i > nn / 2 ? 0.3 : 0.1;
    const factor = 1 - sh - ti * 0.1;
    const rawQ1 = mix(q0, h.point, factor);
    const d = sub(rawQ1, q0);
    if (len(d) < sz * 0.3) continue;
    const w = Math.sin(clamp(t, 0, 1) * Math.PI);
    const width = sz * (w * 0.1 + 0.2);
    const e = mul(norm(perp(d)), width);
    const fit = fitPetal(cell, q0, rawQ1, e, glyph);
    if (fit.overflow) continue;
    const q1 = fit.q1;
    const lengthUsed = dist(q0, q1);
    if (lengthUsed < sz * 0.25) continue;
    const tone = tones[i];
    petals.push({
      ...fit,
      tone,
      fill: family[tone],
      stroke: PETAL_STROKE,
      vein: `M${pointAt(mix(q0, q1, 0.38))}L${pointAt(mix(q0, q1, 0.82))}`,
      veinStroke: family.vein,
      base: q0,
      tip: q1,
    });
  }
  if (petals.length < 2) return null;

  const clearance = clearanceForFlower(cell, p1, ctx);
  const radius = Math.min(sz * 0.27, clearance * 0.58, 14);
  const center = radius > 0.75 ? makeCenter(q0, p1[0], p1[1], radius, family, rng) : null;
  return {
    kind: 'flower',
    style: 'fan',
    small: false,
    cell: cell.id,
    family: familyKey,
    petals,
    center,
    anchor: q0,
    heart: p1,
    bbox: bboxOf(petals.flatMap((p) => p.fillPoints)),
  };
}

function makeRosetteFlower(ctx, cell, corner, familyKey) {
  const { rng, nodes } = ctx;
  const family = PALETTE.flowers[familyKey];
  const p0 = nodes[corner].p;
  const p1 = cell.site;
  const sz = dist(p0, p1);
  if (sz < 3) return null;
  const rings = [cell.ring, ...cell.holes];

  const glyph = glyphFor(cell, ctx);
  let q0 = null;
  for (const frac of [0.88, 0.94, 1.0]) {
    const cand = mix(p0, p1, frac);
    if (pointInsideCell(cand, cell, 0.12) && (!glyph || glyph.inside(cand))) {
      q0 = cand;
      break;
    }
  }
  if (!q0) return null;

  const threshold = Math.max(sz * 0.46, Math.sqrt(Math.max(cell.area, 1)) * 0.28);
  const dir0 = Math.atan2(p1[1] - p0[1], p1[0] - p0[0]);
  const rays = [];
  const nRays = 16;
  const offset = dir0 - Math.PI * 0.5 + rng.range(-0.12, 0.12);
  for (let i = 0; i < nRays; i++) {
    const ang = offset + (i / nRays) * TAU + rng.range(-0.055, 0.055);
    const dir = [Math.cos(ang), Math.sin(ang)];
    const hit = raycastRings(q0, dir, rings);
    if (hit && hit.t > threshold) rays.push({ ang, point: hit.point, t: hit.t });
  }
  if (rays.length < 4) return null;
  const avgL = rays.reduce((s, r) => s + r.t, 0) / rays.length;
  const order = rng.shuffle([...Array(rays.length).keys()]);
  const nn = Math.min(order.length, 8);
  const tones = toneBag(nn, rng, 'rosette');
  const petals = [];

  // Outer whorl.
  for (let i = 0; i < nn; i++) {
    const idx = order[i];
    const r = rays[idx];
    const ti = i / nn;
    const l = Math.min(
      (Math.min(r.t, avgL * 1.25) * 0.55 + avgL * 0.35) * ((1 - ti) * 0.42 + 0.58),
      r.t * 0.86,
    );
    const dir = [Math.cos(r.ang), Math.sin(r.ang)];
    const q1raw = add(q0, mul(dir, l));
    const e = mul(perp(dir), l * 0.35);
    const fit = fitPetal(cell, q0, q1raw, e, glyph);
    if (fit.overflow) continue;
    const span = dist(q0, fit.q1);
    if (span < 2.5) continue;
    petals.push({
      ...fit,
      tone: tones[i],
      layer: 'outer',
      fill: family[tones[i]],
      stroke: PETAL_STROKE,
      vein: `M${pointAt(mix(q0, fit.q1, 0.34))}L${pointAt(mix(q0, fit.q1, 0.78))}`,
      veinStroke: family.vein,
      base: q0,
      tip: fit.q1,
    });
  }

  // Inner whorl, lighter, tucked between outer petals.
  const innerCount = 5;
  const innerOffset = offset + TAU / (innerCount * 2) + rng.range(-0.1, 0.1);
  for (let i = 0; i < innerCount; i++) {
    const ang = innerOffset + (i / innerCount) * TAU + rng.range(-0.1, 0.1);
    const dir = [Math.cos(ang), Math.sin(ang)];
    const hit = raycastRings(q0, dir, rings);
    if (!hit) continue;
    const l = Math.min(avgL * 0.4, hit.t * 0.52, 0.52 * Math.sqrt(cell.area));
    if (l < 2) continue;
    const q1raw = add(q0, mul(dir, l));
    const e = mul(perp(dir), l * 0.4);
    const fit = fitPetal(cell, q0, q1raw, e, glyph);
    if (fit.overflow || dist(q0, fit.q1) < 2) continue;
    petals.push({
      ...fit,
      tone: 'light',
      layer: 'inner',
      fill: family.light,
      stroke: PETAL_STROKE,
      vein: `M${pointAt(mix(q0, fit.q1, 0.3))}L${pointAt(mix(q0, fit.q1, 0.72))}`,
      veinStroke: family.vein,
      base: q0,
      tip: fit.q1,
    });
  }
  if (petals.length < 3) return null;

  const clearance = clearanceForFlower(cell, q0, ctx);
  const radius = Math.min(avgL * 0.2, clearance * 0.6, 13.5);
  const center = radius > 0.75 ? makeCenter(q0, q0[0], q0[1], radius, family, rng) : null;
  return {
    kind: 'flower',
    style: 'rosette',
    small: false,
    cell: cell.id,
    family: familyKey,
    petals,
    center,
    anchor: q0,
    heart: q0,
    bbox: bboxOf(petals.flatMap((p) => p.fillPoints)),
  };
}

/**
 * Last-resort filler for a cell whose anchor sits in a very thin sliver at
 * the edge of a letter: one small petal, shrunk until it fits the visible
 * region, so every heavy/bud cell still carries an ornament.
 */
function makePetalFiller(ctx, cell, familyKey) {
  const { rng } = ctx;
  const family = PALETTE.flowers[familyKey];
  const glyph = glyphFor(cell, ctx);
  let c = cell.site;
  if (!pointInsideCell(c, cell, 0.1)) return null;
  if (glyph && !glyph.inside(c)) {
    // Nudge the filler anchor back into the letter if it landed in a sliver.
    let best = null;
    let bestClear = 0;
    for (const r of [1, 2, 3.5, 5.5, 8]) {
      for (let k = 0; k < 10; k++) {
        const a = (k / 10) * TAU;
        const p = [cell.site[0] + Math.cos(a) * r, cell.site[1] + Math.sin(a) * r];
        if (!pointInsideCell(p, cell, 0.1) || !glyph.inside(p)) continue;
        const cl = glyph.distToOutline(p);
        if (cl > bestClear) {
          bestClear = cl;
          best = p;
        }
      }
      if (best) break;
    }
    if (!best) return null;
    c = best;
  }
  const size = Math.max(1.2, Math.sqrt(Math.max(cell.area, 1)) * 0.24);
  const baseAng = rng.range(0, TAU);
  for (let k = 0; k < 10; k++) {
    const ang = baseAng + (k / 10) * TAU;
    const dir = [Math.cos(ang), Math.sin(ang)];
    const q1 = add(c, mul(dir, size * 1.25));
    const e = mul(perp(dir), size * 0.48);
    const fit = fitPetal(cell, c, q1, e, glyph);
    if (fit.overflow || dist(c, fit.q1) < 0.35) continue;
    const tone = k % 3 === 0 ? 'light' : 'petal';
    return {
      kind: 'flower',
      style: 'petal',
      small: true,
      cell: cell.id,
      family: familyKey,
      petals: [
        {
          ...fit,
          tone,
          layer: 'outer',
          fill: family[tone],
          stroke: PETAL_STROKE,
          vein: null,
          base: c,
          tip: fit.q1,
        },
      ],
      center: null,
      anchor: c,
      heart: c,
      bbox: bboxOf(fit.fillPoints),
    };
  }
  return null;
}

function buildMainFlower(ctx, cell, corner, familyKey) {
  const wantRosette = ctx.rng.chance(0.46);
  let flower = null;
  if (wantRosette) {
    flower = makeRosetteFlower(ctx, cell, corner, familyKey) || makeFanFlower(ctx, cell, corner, familyKey);
  } else {
    flower = makeFanFlower(ctx, cell, corner, familyKey) || makeRosetteFlower(ctx, cell, corner, familyKey);
  }
  if (flower) return flower;
  return (
    makeLittleFlower(ctx, cell, corner, familyKey, true) ||
    makeClosedBud(ctx, cell, corner, familyKey) ||
    makePetalFiller(ctx, cell, familyKey)
  );
}

/* ------------------------------------------------------------------ */
/* Small flowers, closed buds and stray petals                         */
/* ------------------------------------------------------------------ */

function makeLittleFlower(ctx, cell, corner, familyKey, force = false) {
  const { rng, nodes } = ctx;
  const family = PALETTE.flowers[familyKey];
  const p0 = nodes[corner].p;
  const p1 = cell.site;
  const sz = dist(p0, p1);
  if (sz < 2) return null;
  const glyph = glyphFor(cell, ctx);
  let c = null;
  for (const frac of [0.7, 0.82, 0.92, 1.0]) {
    const cand = mix(p0, p1, frac);
    if (pointInsideCell(cand, cell, 0.12) && (!glyph || glyph.inside(cand))) {
      c = cand;
      break;
    }
  }
  if (!c) return null;
  const clearance = clearanceForFlower(cell, c, ctx);
  const R = Math.min(sz * 0.78, clearance * 0.82, Math.sqrt(Math.max(cell.area, 1)) * 0.37);
  if (R < 2.8 && !force) return null;
  if (R < 0.55) return null;
  const axis = Math.atan2(p1[1] - p0[1], p1[0] - p0[0]) + rng.range(-0.2, 0.2);
  const petals = [];
  const n = R < 2.2 ? 3 : 5;
  for (let k = 0; k < n; k++) {
    const ang = axis + (k / n) * TAU + rng.range(-0.12, 0.12);
    const dir = [Math.cos(ang), Math.sin(ang)];
    const q1 = add(c, mul(dir, R * 0.88));
    const e = mul(perp(dir), R * 0.36);
    const fit = fitPetal(cell, c, q1, e, glyph);
    if (fit.overflow || dist(c, fit.q1) < 1.2) continue;
    const tone = k % 2 === 0 ? 'petal' : 'light';
    petals.push({
      ...fit,
      tone,
      layer: 'outer',
      fill: family[tone],
      stroke: PETAL_STROKE,
      vein: `M${pointAt(mix(c, fit.q1, 0.34))}L${pointAt(mix(c, fit.q1, 0.76))}`,
      veinStroke: family.vein,
      base: c,
      tip: fit.q1,
    });
  }
  if (petals.length < 3) return null;
  const radius = Math.min(R * 0.3, clearance * 0.4, 9);
  const center = radius > 0.7 ? makeCenter(c, c[0], c[1], radius, family, rng) : null;
  return {
    kind: 'flower',
    style: 'little',
    small: true,
    cell: cell.id,
    family: familyKey,
    petals,
    center,
    anchor: c,
    heart: c,
    bbox: bboxOf(petals.flatMap((p) => p.fillPoints)),
  };
}

function makeClosedBud(ctx, cell, corner, familyKey) {
  const { rng, nodes } = ctx;
  const family = PALETTE.flowers[familyKey];
  const p0 = nodes[corner].p;
  const p1 = cell.site;
  const sz = dist(p0, p1);
  if (sz < 6) return makeLittleFlower(ctx, cell, corner, familyKey, true);
  const glyph = glyphFor(cell, ctx);
  let base = null;
  for (const frac of [0.24, 0.36, 0.5, 0.65, 0.8, 1.0]) {
    const cand = mix(p0, p1, frac);
    if (pointInsideCell(cand, cell, 0.12) && (!glyph || glyph.inside(cand))) {
      base = cand;
      break;
    }
  }
  if (!base) return makeLittleFlower(ctx, cell, corner, familyKey, true);
  const u = norm(sub(p1, base));
  const tip = mix(base, p1, 0.92);
  const L = dist(base, tip);
  const w = Math.min(L * 0.29, 9.5);
  if (L < 4) return makeLittleFlower(ctx, cell, corner, familyKey, true);
  const leafTone = ctx.leafBag();
  const sepals = [];
  for (const sgn of [-1, 1]) {
    const dir = [Math.cos(Math.atan2(u[1], u[0]) + sgn * 0.58), Math.sin(Math.atan2(u[1], u[0]) + sgn * 0.58)];
    const sTip = add(base, mul(dir, L * 0.58));
    const sE = mul(perp(dir), Math.min(L * 0.14, 4.6));
    const fit = fitPetal(cell, base, sTip, sE, glyph);
    if (fit.overflow) continue;
    sepals.push({
      ...fit,
      tone: 'sepal',
      layer: 'sepal',
      fill: leafTone === 'olive' ? '#6c9a77' : leafTone === 'eucalyptus' ? '#4d876b' : '#6c9a77',
      stroke: PETAL_STROKE,
      vein: null,
      base,
      tip: fit.q1,
    });
  }
  const bodyFit = fitPetal(cell, base, tip, mul(perp(u), w), glyph);
  if (bodyFit.overflow) return makeLittleFlower(ctx, cell, corner, familyKey, true);
  const body = {
    ...bodyFit,
    tone: 'petal',
    layer: 'bud',
    fill: family.petal,
    stroke: PETAL_STROKE,
    vein: null,
    base,
    tip: bodyFit.q1,
  };
  const innerFit = fitPetal(cell, base, mix(base, bodyFit.q1, 0.9), mul(perp(u), w * 0.42), glyph);
  const inner = innerFit.overflow
    ? null
    : {
        ...innerFit,
        tone: 'light',
        layer: 'bud',
        fill: family.light,
        stroke: 'none',
        vein: null,
        base,
        tip: innerFit.q1,
      };
  const petals = [...sepals, body, ...(inner ? [inner] : [])];
  return {
    kind: 'flower',
    style: 'bud',
    small: true,
    cell: cell.id,
    family: familyKey,
    petals,
    center: null,
    anchor: base,
    heart: bodyFit.q1,
    bbox: bboxOf(petals.flatMap((p) => p.fillPoints)),
  };
}

function buildBud(ctx, cell, corner, familyKey) {
  const closed = ctx.rng.chance(0.62);
  let flower = null;
  if (closed) {
    flower = makeClosedBud(ctx, cell, corner, familyKey) || makeLittleFlower(ctx, cell, corner, familyKey, true);
  } else {
    flower = makeLittleFlower(ctx, cell, corner, familyKey, true) || makeClosedBud(ctx, cell, corner, familyKey);
  }
  if (!flower) flower = makePetalFiller(ctx, cell, familyKey);
  if (!flower || !flower.petals || !flower.petals.length) return null;
  return { ...flower, role: 'bud', small: true };
}

function buildStrayPetal(ctx, cell) {
  const { rng } = ctx;
  const familyKey = ctx.flowerBag();
  const family = PALETTE.flowers[familyKey];
  const c = cell.site;
  const rad = Math.min(Math.sqrt(Math.max(cell.area, 1)) * 0.3, 11.5);
  const a = rng.range(0, TAU);
  const dVec = [Math.cos(a) * rad, Math.sin(a) * rad];
  const q0 = sub(c, dVec);
  const q1 = add(c, dVec);
  const e = mul(perp(dVec), 1 / 1.5);
  const fit = fitPetal(cell, q0, q1, e);
  const tone = rng.pick(['petal', 'light', 'dark', 'light']);
  return {
    kind: 'stray',
    cell: cell.id,
    d: fit.d,
    fill: family[tone],
    stroke: PETAL_STROKE,
    veinD: `M${pointAt(mix(q0, fit.q1, 0.3))}L${pointAt(mix(q0, fit.q1, 0.8))}`,
    veinStroke: family.vein,
    overflow: !!fit.overflow,
    family: familyKey,
    bbox: bboxOf(fit.fillPoints),
  };
}

/* ------------------------------------------------------------------ */
/* Scene assembly                                                      */
/* ------------------------------------------------------------------ */

export function buildOrnament(scaffold, rngSeed, model = null) {
  const rng = { ...rngSeed };
  const ctx = {
    rng,
    nodes: scaffold.nodes,
    role: scaffold.role,
    edgeUsage: scaffold.edgeUsage,
    model,
    leafBag: makeLeafBag(rng),
    flowerBag: makeFlowerBag(rng),
  };

  const leaves = [];
  const flowers = [];
  const budsData = [];
  const strays = [];
  const coveredFlowerCells = new Set();

  // 1. Leaves.
  for (const cell of scaffold.cells) {
    const role = scaffold.role[cell.id];
    if (role?.kind === 'leaf') leaves.push(buildLeaf(ctx, cell));
  }

  // 2. Main flowers at every vine terminal that was blessed as a heavy cell.
  for (const vine of scaffold.vines) {
    for (const att of vine.flowers) {
      if (coveredFlowerCells.has(att.cell)) continue;
      const cell = scaffold.cells[att.cell];
      const familyKey = ctx.flowerBag();
      const flower = buildMainFlower(ctx, cell, att.corner, familyKey);
      if (flower) {
        flower.vine = vine.id;
        flowers.push(flower);
      }
      coveredFlowerCells.add(att.cell);
    }
  }
  // Safety net: any heavy cell that did not get a marker still receives a flower.
  for (const cell of scaffold.cells) {
    if (scaffold.role[cell.id]?.kind !== 'flower' || coveredFlowerCells.has(cell.id)) continue;
    const corner = scaffold.role[cell.id].corner;
    const flower = buildMainFlower(ctx, cell, corner, ctx.flowerBag());
    if (flower) {
      flower.vine = -1;
      flowers.push(flower);
    }
    coveredFlowerCells.add(cell.id);
  }

  // 3. Buds and small flowers.
  const budVineByCell = new Map();
  for (const vine of scaffold.vines) {
    if (vine.budCell >= 0) budVineByCell.set(vine.budCell, vine.id);
  }
  for (const cell of scaffold.cells) {
    const role = scaffold.role[cell.id];
    if (role?.kind === 'bud') {
      const bud = buildBud(ctx, cell, role.corner, ctx.flowerBag());
      if (bud) budsData.push({ ...bud, vine: budVineByCell.get(cell.id) ?? -1 });
    }
  }

  // 4. Loose petals in leftover cells.
  for (const cell of scaffold.cells) {
    if (scaffold.role[cell.id]?.kind === 'petal') strays.push(buildStrayPetal(ctx, cell));
  }

  // Sub-2px orphan slivers (two nearly-coincident corners) add no visible vine
  // and carry no ornament; leave them out of the scene and the SVG.
  const vines = scaffold.vines
    .filter((v) => v.length >= 2.0)
    .map((v) => ({
      id: v.id,
      d: cubicSegsToD(v.segments, false),
      segments: v.segments,
      polyline: v.polyline,
      points: v.points,
      length: v.length,
      startCell: v.startCell,
      endCell: v.endCell,
      budCell: v.budCell,
      branch: v.branch,
      parentId: v.parentId,
      parentT: v.parentT,
      flowers: v.flowers,
    }));

  return {
    leaves,
    vines,
    flowers,
    buds: budsData,
    strays,
    counts: {
      leaves: leaves.length,
      vines: vines.length,
      flowers: flowers.length,
      buds: budsData.length,
      strays: strays.length,
    },
  };
}

