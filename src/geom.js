// Small 2D geometry toolkit. Points are [x, y] pairs throughout the app.

export const TAU = Math.PI * 2;

export const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
export const lerp = (a, b, t) => a + (b - a) * t;

export const add = (a, b) => [a[0] + b[0], a[1] + b[1]];
export const sub = (a, b) => [a[0] - b[0], a[1] - b[1]];
export const mul = (a, s) => [a[0] * s, a[1] * s];
export const mix = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
export const dot = (a, b) => a[0] * b[0] + a[1] * b[1];
export const cross = (a, b) => a[0] * b[1] - a[1] * b[0];
export const len = (a) => Math.hypot(a[0], a[1]);
export const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
export const dist2 = (a, b) => (a[0] - b[0]) ** 2 + (a[1] - b[1]) ** 2;
export const perp = (a) => [-a[1], a[0]];
export const rot = (a, ang) => {
  const c = Math.cos(ang);
  const s = Math.sin(ang);
  return [a[0] * c - a[1] * s, a[0] * s + a[1] * c];
};
export const norm = (a) => {
  const l = Math.hypot(a[0], a[1]);
  return l > 1e-12 ? [a[0] / l, a[1] / l] : [1, 0];
};

/** Signed turn from p0 -> p1 -> p2, positive is the same sense as atan2(cross, dot). */
export function turnAngle(p0, p1, p2) {
  const a = sub(p1, p0);
  const b = sub(p2, p1);
  return Math.atan2(cross(a, b), dot(a, b));
}

export function signedArea(ring) {
  let s = 0;
  for (let i = 0, n = ring.length; i < n; i++) {
    const a = ring[i];
    const b = ring[(i + 1) % n];
    s += a[0] * b[1] - b[0] * a[1];
  }
  return s * 0.5;
}

export function ringArea(ring) {
  return Math.abs(signedArea(ring));
}

/** Area-weighted centroid of a simple polygon. */
export function centroid(ring) {
  let a = 0;
  let cx = 0;
  let cy = 0;
  for (let i = 0, n = ring.length; i < n; i++) {
    const p = ring[i];
    const q = ring[(i + 1) % n];
    const f = p[0] * q[1] - q[0] * p[1];
    a += f;
    cx += (p[0] + q[0]) * f;
    cy += (p[1] + q[1]) * f;
  }
  if (Math.abs(a) < 1e-9) {
    let x = 0;
    let y = 0;
    for (const p of ring) {
      x += p[0];
      y += p[1];
    }
    return [x / ring.length, y / ring.length];
  }
  return [cx / (3 * a), cy / (3 * a)];
}

/** Centroid of an outer ring with holes removed. Holes are ordinary rings. */
export function polygonCentroid(outer, holes = []) {
  let area = signedArea(outer);
  let cx = 0;
  let cy = 0;
  const accumulate = (ring) => {
    for (let i = 0, n = ring.length; i < n; i++) {
      const p = ring[i];
      const q = ring[(i + 1) % n];
      const f = p[0] * q[1] - q[0] * p[1];
      cx += (p[0] + q[0]) * f;
      cy += (p[1] + q[1]) * f;
    }
  };
  accumulate(outer);
  let total = area;
  for (const h of holes) {
    const ha = signedArea(h);
    accumulate(h);
    total -= ha;
  }
  if (Math.abs(total) < 1e-9) return centroid(outer);
  return [cx / (6 * total), cy / (6 * total)];
}

/** Even-odd point in polygon for an open (unclosed) ring. */
export function pointInRing(p, ring) {
  const x = p[0];
  const y = p[1];
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const a = ring[i];
    const b = ring[j];
    if (a[1] > y !== b[1] > y) {
      const atX = ((b[0] - a[0]) * (y - a[1])) / (b[1] - a[1]) + a[0];
      if (x < atX) inside = !inside;
    }
  }
  return inside;
}

/** Point in a polygon with holes. */
export function pointInCell(p, outer, holes = []) {
  if (!pointInRing(p, outer)) return false;
  for (const h of holes) if (pointInRing(p, h)) return false;
  return true;
}

export function distPointToSegment(p, a, b) {
  const ab = sub(b, a);
  const l2 = dot(ab, ab);
  if (l2 < 1e-12) return dist(p, a);
  const t = clamp(dot(sub(p, a), ab) / l2, 0, 1);
  return dist(p, [a[0] + ab[0] * t, a[1] + ab[1] * t]);
}

/** Perpendicular distance to the infinite line through a and b. */
export function distPointToLine(p, a, b) {
  const ab = sub(b, a);
  const l = len(ab);
  if (l < 1e-12) return dist(p, a);
  return Math.abs(cross(sub(p, a), ab)) / l;
}

export function cubicPoint(p0, p1, p2, p3, t) {
  const u = 1 - t;
  const a = u * u * u;
  const b = 3 * u * u * t;
  const c = 3 * u * t * t;
  const d = t * t * t;
  return [
    a * p0[0] + b * p1[0] + c * p2[0] + d * p3[0],
    a * p0[1] + b * p1[1] + c * p2[1] + d * p3[1],
  ];
}

export function quadPoint(p0, p1, p2, t) {
  const u = 1 - t;
  return [
    u * u * p0[0] + 2 * u * t * p1[0] + t * t * p2[0],
    u * u * p0[1] + 2 * u * t * p1[1] + t * t * p2[1],
  ];
}

/** Format a coordinate for SVG path data. Keeps files compact. */
export const f = (v) => {
  const r = Math.round(v * 10) / 10;
  return Object.is(r, -0) ? '0' : String(r);
};

export const pointAt = (p) => `${f(p[0])} ${f(p[1])}`;

export function polylinePath(pts, close = false) {
  if (!pts.length) return '';
  let d = `M${pointAt(pts[0])}`;
  for (let i = 1; i < pts.length; i++) d += `L${pointAt(pts[i])}`;
  return close ? d + 'Z' : d;
}

export function smoothPath(pts, close = false) {
  // Catmull-Rom -> cubic Bezier, useful for free-form vein lines.
  if (pts.length < 2) return '';
  if (pts.length === 2) return polylinePath(pts, close);
  const n = pts.length;
  const get = (i) => (close ? pts[(i + n) % n] : pts[clamp(i, 0, n - 1)]);
  let d = `M${pointAt(pts[0])}`;
  const segs = close ? n : n - 1;
  for (let i = 0; i < segs; i++) {
    const p0 = get(i - 1);
    const p1 = get(i);
    const p2 = get(i + 1);
    const p3 = get(i + 2);
    const c1 = [p1[0] + (p2[0] - p0[0]) / 6, p1[1] + (p2[1] - p0[1]) / 6];
    const c2 = [p2[0] - (p3[0] - p1[0]) / 6, p2[1] - (p3[1] - p1[1]) / 6];
    d += `C${pointAt(c1)} ${pointAt(c2)} ${pointAt(p2)}`;
  }
  return close ? d + 'Z' : d;
}

export function bboxOf(pts) {
  let x0 = Infinity;
  let y0 = Infinity;
  let x1 = -Infinity;
  let y1 = -Infinity;
  for (const p of pts) {
    if (p[0] < x0) x0 = p[0];
    if (p[1] < y0) y0 = p[1];
    if (p[0] > x1) x1 = p[0];
    if (p[1] > y1) y1 = p[1];
  }
  return { x0, y0, x1, y1, w: x1 - x0, h: y1 - y0 };
}

/** Remove consecutive duplicate points (and an optional repeated closing point). */
export function dedupeRing(ring, eps = 1e-4) {
  const out = [];
  for (const p of ring) {
    const q = out[out.length - 1];
    if (!q || Math.abs(p[0] - q[0]) > eps || Math.abs(p[1] - q[1]) > eps) out.push([p[0], p[1]]);
  }
  if (out.length > 1) {
    const a = out[0];
    const b = out[out.length - 1];
    if (Math.abs(a[0] - b[0]) <= eps && Math.abs(a[1] - b[1]) <= eps) out.pop();
  }
  return out;
}
