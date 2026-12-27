import { Delaunay } from 'd3-delaunay';
import { cross, sub } from './geom.js';

/**
 * Ordinary Voronoi diagram of `sites`, each cell clipped to `bounds`.
 * Delaunator computes the diagram in O(n log n); we only need the dual cells.
 */
export function voronoi(sites, bounds) {
  if (!sites.length) return [];
  const flat = new Float64Array(sites.length * 2);
  for (let i = 0; i < sites.length; i++) {
    flat[i * 2] = sites[i][0];
    flat[i * 2 + 1] = sites[i][1];
  }
  const diagram = new Delaunay(flat).voronoi(bounds);
  const cells = new Array(sites.length);
  for (let i = 0; i < sites.length; i++) {
    const poly = diagram.cellPolygon(i);
    if (!poly || poly.length < 4) {
      cells[i] = [];
    } else {
      // d3 closes the ring by repeating the first point; drop that duplicate.
      cells[i] = poly.slice(0, -1).map((p) => [p[0], p[1]]);
    }
  }
  return cells;
}

const EPS = 1e-7;

/**
 * Cast a ray from q0 in direction d against one or more rings.
 * Returns the closest hit point, or null if the ray misses everything.
 */
export function raycastRings(q0, d, rings) {
  let bestT = Infinity;
  for (const ring of rings) {
    for (let i = 0, n = ring.length; i < n; i++) {
      const a = ring[i];
      const b = ring[(i + 1) % n];
      const sx = b[0] - a[0];
      const sy = b[1] - a[1];
      const den = d[0] * sy - d[1] * sx;
      if (Math.abs(den) < 1e-12) continue;
      const px = a[0] - q0[0];
      const py = a[1] - q0[1];
      const t = (px * sy - py * sx) / den;
      const u = (px * d[1] - py * d[0]) / den;
      if (t > EPS && u >= -1e-9 && u <= 1 + 1e-9 && t < bestT) bestT = t;
    }
  }
  if (!Number.isFinite(bestT)) return null;
  return { point: [q0[0] + d[0] * bestT, q0[1] + d[1] * bestT], t: bestT };
}

/** Intersect two segments, returning the point when they properly cross. */
export function segmentIntersection(a, b, c, d) {
  const r = sub(b, a);
  const s = sub(d, c);
  const den = cross(r, s);
  if (Math.abs(den) < 1e-12) return null;
  const t = cross(sub(c, a), s) / den;
  const u = cross(sub(c, a), r) / den;
  if (t < 0 || t > 1 || u < 0 || u > 1) return null;
  return [a[0] + r[0] * t, a[1] + r[1] * t];
}

/** Solve a tridiagonal system with the Thomas algorithm. */
export function solveTridiagonal(A, B, C, D) {
  const n = B.length;
  const Cp = new Array(n);
  const Dp = new Array(n);
  const X = new Array(n);
  Cp[0] = C[0] / B[0];
  Dp[0] = D[0] / B[0];
  for (let i = 1; i < n; i++) {
    const denom = B[i] - Cp[i - 1] * A[i];
    Cp[i] = C[i] / denom;
    Dp[i] = (D[i] - Dp[i - 1] * A[i]) / denom;
  }
  X[n - 1] = Dp[n - 1];
  for (let i = n - 2; i >= 0; i--) X[i] = Dp[i] - Cp[i] * X[i + 1];
  return X;
}
