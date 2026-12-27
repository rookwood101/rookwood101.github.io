import {
  dist,
  distPointToLine,
  polygonCentroid,
  ringArea,
  signedArea,
  turnAngle,
  dedupeRing,
  add,
  sub,
  mul,
  mix,
  cross,
  bboxOf,
} from './geom.js';
import { voronoi, solveTridiagonal, segmentIntersection } from './voronoi.js';

export const DEFAULTS = {
  density: 0.0010,
  minSites: 36,
  maxSites: 520,
  heavyFraction: 0.145,
  heavyWeight: 2.0,
  sampleTries: 16,
  relaxIterations: 3,
  rightTurn: Math.PI * 0.38, // 68 degrees; reference uses 45
  leftTurn: Math.PI * 0.46, // 83 degrees; reference uses 90
  minCellArea: 5,
  siteClearance: 2.4,
  budChance: 0.52, // not every open path end needs a bud; the rest become leaves
};

const TWO_PI = Math.PI * 2;

function normAngle(a) {
  while (a <= -Math.PI) a += TWO_PI;
  while (a > Math.PI) a -= TWO_PI;
  return a;
}

/* ------------------------------------------------------------------ */
/* 1. Weighted Mitchell best-candidate sampling                        */
/* ------------------------------------------------------------------ */

function sampleSites(model, rng, n, heavyCount, weightHeavy, tries, clearance) {
  const sites = [];
  const weights = [];
  const nHeavy = Math.min(heavyCount, n);
  for (let i = 0; i < n; i++) {
    const w = i < nHeavy ? weightHeavy : 1.0;
    let bestP = null;
    let bestD = -1;
    for (let t = 0; t < tries; t++) {
      let p = null;
      for (let triesInside = 0; triesInside < 80; triesInside++) {
        const q = [rng.range(0, model.width), rng.range(0, model.height)];
        if (!model.inside(q)) continue;
        if (clearance > 0 && model.distToOutline(q, clearance) < clearance) continue;
        p = q;
        break;
      }
      if (!p) continue;
      let d = Infinity;
      for (let k = 0; k < sites.length; k++) {
        const dk = dist(p, sites[k]) / weights[k];
        if (dk < d) d = dk;
      }
      if (d > bestD) {
        bestD = d;
        bestP = p;
      }
    }
    // Very thin glyph fragments can defeat rejection sampling; allow a looser
    // fallback rather than dropping a site.
    if (!bestP) {
      for (let t = 0; t < 400 && !bestP; t++) {
        const q = [rng.range(0, model.width), rng.range(0, model.height)];
        if (model.inside(q)) bestP = q;
      }
      if (!bestP) continue;
    }
    sites.push(bestP);
    weights.push(w);
  }
  return { sites, weights };
}

/* ------------------------------------------------------------------ */
/* 2. Voronoi cells clipped to the letter shape                        */
/* ------------------------------------------------------------------ */

function fixOrientation(ring, wantCCW) {
  const a = signedArea(ring);
  if ((a < 0) === wantCCW) ring.reverse();
  return ring;
}

/**
 * The Voronoi cells stay convex in the plane. Their intersection with the
 * letter silhouette supplies the centroid of each site; the silhouette itself
 * is applied as an exact vector mask at render time. This keeps the corner
 * graph intact even inside narrow glyph strokes and handles counters (holes)
 * without approximation.
 */
function buildClippedCells(sites, weights, model, minArea) {
  const raw = voronoi(sites, [-4, -4, model.width + 4, model.height + 4]);
  const cells = [];
  for (let i = 0; i < raw.length; i++) {
    const outer = fixOrientation(dedupeRing(raw[i], 1e-4), true);
    if (outer.length < 3) continue;
    const area = ringArea(outer);
    if (area < minArea) continue;
    cells.push({
      id: cells.length,
      sourceIndex: i,
      site: [sites[i][0], sites[i][1]],
      site0: [sites[i][0], sites[i][1]],
      weight: weights[i],
      ring: outer,
      holes: [],
      area,
      netArea: area,
      nodeIds: [],
      inside: true,
    });
  }
  return cells;
}

/** Point in a convex ring (either winding) by checking all edge half-planes. */
function pointInConvex(p, ring) {
  let pos = 0;
  let neg = 0;
  for (let i = 0, n = ring.length; i < n; i++) {
    const a = ring[i];
    const b = ring[(i + 1) % n];
    const c = (b[0] - a[0]) * (p[1] - a[1]) - (b[1] - a[1]) * (p[0] - a[0]);
    if (c > 1e-9) pos++;
    else if (c < -1e-9) neg++;
    if (pos && neg) return false;
  }
  return true;
}

function boxesOverlap(a, b) {
  return !(a.x1 < b.x0 || a.x0 > b.x1 || a.y1 < b.y0 || a.y0 > b.y1);
}

/** True when a convex Voronoi cell lies wholly inside the letter shape. */
function cellIsInsideGlyph(cell, model) {
  if (!model.inside(cell.site)) return false;
  const ring = cell.ring;
  const box = bboxOf(ring);
  for (const contour of model.contours) {
    if (!boxesOverlap(box, contour.bbox)) continue;
    const pts = contour.pts;
    for (let i = 0; i < pts.length; i++) {
      const a = pts[i];
      const b = pts[(i + 1) % pts.length];
      const ex0 = Math.min(a[0], b[0]);
      const ex1 = Math.max(a[0], b[0]);
      const ey0 = Math.min(a[1], b[1]);
      const ey1 = Math.max(a[1], b[1]);
      if (ex1 < box.x0 || ex0 > box.x1 || ey1 < box.y0 || ey0 > box.y1) continue;
      if (pointInConvex(a, ring)) return false;
      for (let j = 0; j < ring.length; j++) {
        const c = ring[j];
        const d = ring[(j + 1) % ring.length];
        if (segmentIntersection(c, d, a, b)) return false;
      }
    }
  }
  return true;
}

/**
 * Approximate centroid of the part of a boundary cell lying inside the
 * glyph, using a stratified 12x12 sample. The exact value is not needed for
 * an anchor; it only has to sit comfortably inside the letter.
 */
function sampledClippedCentroid(cell, model) {
  const box = bboxOf(cell.ring);
  const K = 12;
  let sx = 0;
  let sy = 0;
  const accepted = [];
  for (let gy = 0; gy < K; gy++) {
    const y = box.y0 + ((gy + 0.5) / K) * box.h;
    for (let gx = 0; gx < K; gx++) {
      const x = box.x0 + ((gx + 0.5) / K) * box.w;
      const p = [x, y];
      if (!pointInConvex(p, cell.ring)) continue;
      if (!model.inside(p)) continue;
      sx += x;
      sy += y;
      accepted.push(p);
    }
  }
  if (!accepted.length) return null;
  const c = [sx / accepted.length, sy / accepted.length];
  if (model.inside(c)) return c;
  // A concave piece of the glyph can put the mean outside the shape; use
  // the sampled point closest to that mean instead.
  let best = accepted[0];
  let bestD = Infinity;
  for (const p of accepted) {
    const d = (p[0] - c[0]) ** 2 + (p[1] - c[1]) ** 2;
    if (d < bestD) {
      bestD = d;
      best = p;
    }
  }
  return best;
}

/* ------------------------------------------------------------------ */
/* 3. Corner graph + weighted Lloyd relaxation                         */
/* ------------------------------------------------------------------ */

function buildCornerGraph(cells, model) {
  const nodeByKey = new Map();
  const nodes = [];
  const keyOf = (p) => `${p[0].toFixed(3)},${p[1].toFixed(3)}`;

  const getNode = (p) => {
    const key = keyOf(p);
    let node = nodeByKey.get(key);
    if (node) return node;
    node = {
      id: nodes.length,
      p: [p[0], p[1]],
      boundary: false,
      neighbors: [],
      neighborSet: new Set(),
      cells: [],
      cellSet: new Set(),
    };
    nodes.push(node);
    nodeByKey.set(key, node);
    return node;
  };

  const edgeCount = new Map();
  for (const cell of cells) {
    const ids = [];
    for (let j = 0; j < cell.ring.length; j++) {
      const node = getNode(cell.ring[j]);
      ids.push(node.id);
      if (node.id >= 0 && !node.cellSet.has(cell.id)) {
        node.cellSet.add(cell.id);
        node.cells.push(cell.id);
      }
    }
    cell.nodeIds = ids;
    for (let j = 0; j < ids.length; j++) {
      const a = ids[j];
      const b = ids[(j + 1) % ids.length];
      if (a < 0 || b < 0 || a === b) continue;
      const key = a < b ? `${a}_${b}` : `${b}_${a}`;
      let e = edgeCount.get(key);
      if (!e) {
        e = { a: Math.min(a, b), b: Math.max(a, b), count: 0 };
        edgeCount.set(key, e);
      }
      e.count++;
    }
  }
  // Every edge along a cell boundary belongs to a vine candidate graph. Edges
  // on the outline of the letters (touching a boundary vertex) are excluded.
  for (const e of edgeCount.values()) {
    const na = nodes[e.a];
    const nb = nodes[e.b];
    if (!na.neighborSet.has(e.b)) {
      na.neighborSet.add(e.b);
      na.neighbors.push(e.b);
    }
    if (!nb.neighborSet.has(e.a)) {
      nb.neighborSet.add(e.a);
      nb.neighbors.push(e.a);
    }
  }
  return nodes;
}

function relaxCorners(nodes, cells, model, iterations) {
  const W = model.width;
  const H = model.height;
  for (let it = 0; it < iterations; it++) {
    const pts = nodes.map((n) => [n.p[0], n.p[1]]);
    if (!pts.length) break;
    const cornerCells = voronoi(pts, [-2, -2, W + 2, H + 2]);
    const updates = new Float64Array(nodes.length * 2);
    for (let i = 0; i < nodes.length; i++) {
      const poly = cornerCells[i];
      if (!poly || poly.length < 3) continue;
      // Only relax corners whose Voronoi cell of corners lies wholly inside
      // the letter. Boundary-adjacent corners are effectively pinned.
      let ok = true;
      for (const v of poly) {
        if (!model.inside(v)) {
          ok = false;
          break;
        }
      }
      if (!ok) continue;
      const c = polygonCentroid(poly);
      const p = nodes[i].p;
      let fx = (c[0] - p[0]) * 0.5;
      let fy = (c[1] - p[1]) * 0.5;
      for (const ci of nodes[i].cells) {
        const cell = cells[ci];
        const k = (cell.weight - 1.0) * 0.1;
        if (k !== 0) {
          fx += (p[0] - cell.site0[0]) * k;
          fy += (p[1] - cell.site0[1]) * k;
        }
      }
      updates[i * 2] = fx;
      updates[i * 2 + 1] = fy;
    }
    for (let i = 0; i < nodes.length; i++) {
      nodes[i].p[0] += updates[i * 2];
      nodes[i].p[1] += updates[i * 2 + 1];
    }
  }
  // Write relaxed corner positions back into every cell contour. Each anchor
  // moves to the centroid of the part of its cell that lies inside the letters.
  for (const cell of cells) {
    for (let j = 0; j < cell.ring.length; j++) {
      const id = cell.nodeIds[j];
      if (id >= 0) {
        cell.ring[j][0] = nodes[id].p[0];
        cell.ring[j][1] = nodes[id].p[1];
      }
    }
    cell.area = ringArea(cell.ring);
    cell.netArea = cell.area;
    const fully = cellIsInsideGlyph(cell, model);
    cell.fullyInside = fully;
    if (fully) {
      cell.site = polygonCentroid(cell.ring);
      cell.inside = true;
    } else {
      const c = sampledClippedCentroid(cell, model);
      if (c) cell.site = c;
      cell.inside = model.inside(cell.site);
    }
  }
}

/* ------------------------------------------------------------------ */
/* 4. Least-turn spanning forest                                       */
/* ------------------------------------------------------------------ */

function buildSpanningForest(cells, nodes, model, opts, rng) {
  const role = new Array(cells.length).fill(null);
  const visited = new Array(nodes.length).fill(0);
  const paths = [];

  const pointOfToken = (tok) => (tok < -1 ? cells[-tok - 2].site : nodes[tok].p);
  const markerFor = (cellId) => -2 - cellId;

  function walk(path, startCur) {
    let cur = startCur;
    while (true) {
      if (visited[cur]) return;
      path.push(cur);
      visited[cur] = 1;
      let descend = false;
      const neighbors = nodes[cur].neighbors;
      for (const nb of neighbors) {
        if (visited[nb]) continue;
        if (path.length > 1) {
          const prevTok = path[path.length - 2];
          const p0 = pointOfToken(prevTok);
          const p1 = nodes[cur].p;
          const p2 = nodes[nb].p;
          const angle = turnAngle(p0, p1, p2);
          let bob = -1;
          for (const ci of nodes[nb].cells) {
            if (cells[ci].weight > 1.0 && !role[ci]) {
              const angle2 = turnAngle(p1, p2, cells[ci].site);
              if (Math.abs(angle2) < Math.PI / 2) {
                bob = ci;
                break;
              }
            }
          }
          if (angle > -opts.rightTurn && angle < opts.leftTurn) {
            if (bob === -1) {
              cur = nb;
              descend = true;
              break;
            }
            role[bob] = { kind: 'flower', corner: nb, atEnd: true };
            visited[nb] = 1;
            path.push(nb);
            path.push(markerFor(bob));
            return;
          }
        } else {
          cur = nb;
          descend = true;
          break;
        }
      }
      if (!descend) return;
    }
  }

  function walkAll(prv, cur) {
    if (prv === -1 && cur === -1) {
      // Start new paths from heavy (flower) cells whose corners are unvisited.
      for (const cell of cells) {
        if (cell.weight <= 1.0 || role[cell.id]) continue;
        for (const id of cell.nodeIds) {
          if (id < 0 || visited[id]) continue;
          role[cell.id] = { kind: 'flower', corner: id, atStart: true };
          walkAll(markerFor(cell.id), id);
          return;
        }
      }
      // Then from any unvisited corner.
      for (let i = 0; i < nodes.length; i++) {
        if (!visited[i]) {
          walkAll(-1, i);
          return;
        }
      }
      return;
    }
    const path = [];
    if (prv !== -1) path.push(prv);
    walk(path, cur);
    if (path.length > 1) paths.push(path);

    // Branch off from an internal node of an existing path when possible.
    for (let pi = 0; pi < paths.length; pi++) {
      const p = paths[pi];
      for (let i = 1; i < p.length - 1; i++) {
        const tok = p[i];
        if (tok < 0) continue;
        for (const nb of nodes[tok].neighbors) {
          if (!visited[nb]) {
            visited[tok]++;
            walkAll(tok, nb);
            return;
          }
        }
      }
    }
    walkAll(-1, -1);
  }

  walkAll(-1, -1);

  // Set of corners/edges used by vines (the reference's corner_qs).
  const pathEdges = new Set();
  for (const p of paths) {
    for (let j = 0; j < p.length - 1; j++) {
      const a = p[j];
      const b = p[j + 1];
      if (a >= 0 && b >= 0) {
        pathEdges.add(a < b ? `${a}_${b}` : `${b}_${a}`);
      }
    }
  }

  // Close open ends at an unassigned heavy corner, or plan a bud cell.
  const ends = new Array(paths.length).fill(-1);
  for (let i = 0; i < paths.length; i++) {
    const p = paths[i];
    let e = p[p.length - 1];
    if (e >= 0) {
      for (const ci of nodes[e].cells) {
        if (cells[ci].weight > 1.0 && !role[ci]) {
          p.push(markerFor(ci));
          role[ci] = { kind: 'flower', corner: e, atEnd: true };
          e = p[p.length - 1];
          break;
        }
      }
    }
    if (e >= 0 && visited[e] <= 1 && rng.chance(opts.budChance)) {
      const prevTok = p[p.length - 2];
      const p0 = pointOfToken(prevTok);
      const p1 = nodes[e].p;
      let bestArea = 0;
      let bestCell = -1;
      for (const ci of nodes[e].cells) {
        if (role[ci]) continue;
        const p2 = cells[ci].site;
        const ang = Math.abs(turnAngle(p0, p1, p2));
        if (ang < Math.PI / 2 && cells[ci].area > bestArea) {
          bestArea = cells[ci].area;
          bestCell = ci;
        }
      }
      if (bestCell >= 0) {
        role[bestCell] = { kind: 'bud', corner: e };
        ends[i] = bestCell;
      }
    }
  }

  // Assign every remaining cell to the leaf edge that best fits it.
  for (const cell of cells) {
    if (role[cell.id]) continue;
    let md = 0;
    let best = null;
    const n = cell.ring.length;
    for (let j = 0; j < n; j++) {
      const a = cell.nodeIds[j];
      const b = cell.nodeIds[(j + 1) % n];
      if (a < 0 || b < 0 || a === b) continue;
      const key = a < b ? `${a}_${b}` : `${b}_${a}`;
      if (!pathEdges.has(key)) continue;
      const p0 = nodes[a].p;
      const p1 = nodes[b].p;
      let dd = 0;
      let dk = -1;
      for (let k = 0; k < n; k++) {
        if (k === j || k === (j + 1) % n) continue;
        const d = distPointToLine(cell.ring[k], p0, p1);
        if (d > dd) {
          dd = d;
          dk = k;
        }
      }
      if (dk >= 0 && dd > md) {
        md = dd;
        best = { a, b, farIndex: dk, edgeIndex: j };
      }
    }
    if (best) role[cell.id] = { kind: 'leaf', ...best };
  }

  // Mark every cell that could not be assigned.
  for (const cell of cells) {
    if (!role[cell.id]) role[cell.id] = { kind: 'petal' };
  }

  return { paths, ends, role, visited, pathEdges };
}

/* ------------------------------------------------------------------ */
/* 5. Hobby splines                                                    */
/* ------------------------------------------------------------------ */

function hobby(points, omega = 1.0) {
  const n = points.length - 1;
  if (n < 1) return [];
  if (n === 1) {
    const p0 = points[0];
    const p3 = points[1];
    return [[p0, mix(p0, p3, 1 / 3), mix(p0, p3, 2 / 3), p3]];
  }
  const chords = [];
  const d = [];
  for (let i = 0; i < n; i++) {
    chords.push(sub(points[i + 1], points[i]));
    d.push(Math.hypot(chords[i][0], chords[i][1]));
  }
  const gamma = [0];
  for (let i = 1; i < n; i++) {
    const v = chords[i - 1];
    const w = chords[i];
    gamma.push(Math.atan2(w[1] * v[0] - w[0] * v[1], v[0] * w[0] + v[1] * w[1]));
  }
  gamma.push(0);

  const A = [0];
  const B = [2 + omega];
  const C = [2 * omega + 1];
  const D = [-C[0] * gamma[1]];
  for (let i = 1; i < n; i++) {
    A.push(1 / d[i - 1]);
    B.push((2 * d[i - 1] + 2 * d[i]) / (d[i - 1] * d[i]));
    C.push(1 / d[i]);
    D.push(-(2 * gamma[i] * d[i] + gamma[i + 1] * d[i - 1]) / (d[i - 1] * d[i]));
  }
  A.push(2 * omega + 1);
  B.push(2 + omega);
  C.push(0);
  D.push(0);

  const alpha = solveTridiagonal(A, B, C, D);
  const beta = [];
  for (let i = 0; i < n - 1; i++) beta.push(-gamma[i + 1] - alpha[i + 1]);
  beta.push(-alpha[n]);

  const rho = (a, b) => 2 / (1 + (2 / 3) * Math.cos(b) + (1 / 3) * Math.cos(a));
  const rotate = (v, ang) => {
    const c = Math.cos(ang);
    const s = Math.sin(ang);
    return [v[0] * c - v[1] * s, v[0] * s + v[1] * c];
  };
  const unit = (v) => {
    const l = Math.hypot(v[0], v[1]) || 1;
    return [v[0] / l, v[1] / l];
  };

  const out = [];
  for (let i = 0; i < n; i++) {
    const a = (rho(alpha[i], beta[i]) * d[i]) / 3;
    const b = (rho(beta[i], alpha[i]) * d[i]) / 3;
    const c0 = add(points[i], mul(unit(rotate(chords[i], alpha[i])), a));
    const c1 = sub(points[i + 1], mul(unit(rotate(chords[i], -beta[i])), b));
    out.push([points[i], c0, c1, points[i + 1]]);
  }
  return out;
}

function sampleBezierSegments(segments, steps = 20) {
  const pts = [];
  for (const [p0, c1, c2, p3] of segments) {
    for (let i = 0; i <= steps; i++) {
      const t = i / steps;
      const u = 1 - t;
      const a = u * u * u;
      const b = 3 * u * u * t;
      const c = 3 * u * t * t;
      const e = t * t * t;
      pts.push([
        a * p0[0] + b * c1[0] + c * c2[0] + e * p3[0],
        a * p0[1] + b * c1[1] + c * c2[1] + e * p3[1],
      ]);
    }
  }
  return pts;
}

/* ------------------------------------------------------------------ */
/* Public entry point                                                  */
/* ------------------------------------------------------------------ */

/**
 * Run the paper's geometry pipeline and return cells, vines and assignments.
 * Ornament geometry is built separately in ornament.js.
 */
export function buildScaffold(model, rng, options = {}) {
  const opts = { ...DEFAULTS, ...options };
  const nRaw = Math.round(model.glyphArea * opts.density);
  const n = Math.max(opts.minSites, Math.min(opts.maxSites, nRaw));
  const heavyCount = Math.round(n * opts.heavyFraction);

  const { sites, weights } = sampleSites(
    model,
    rng,
    n,
    heavyCount,
    opts.heavyWeight,
    opts.sampleTries,
    opts.siteClearance,
  );
  const cells = buildClippedCells(sites, weights, model, opts.minCellArea);
  const nodes = buildCornerGraph(cells, model);
  relaxCorners(nodes, cells, model, opts.relaxIterations);
  const { paths, ends, role, visited, pathEdges } = buildSpanningForest(cells, nodes, model, opts, rng);

  // Smooth vine polylines and remember every attachment.
  const vines = [];
  for (let i = 0; i < paths.length; i++) {
    const tokens = paths[i];
    const rawPts = [];
    let startCell = -1;
    let endCell = -1;
    for (let j = 0; j < tokens.length; j++) {
      const tok = tokens[j];
      if (tok < -1) {
        const ci = -tok - 2;
        rawPts.push(cells[ci].site);
        if (j === 0) startCell = ci;
        else endCell = ci;
      } else {
        rawPts.push(nodes[tok].p);
      }
    }
    const budCell = ends[i];
    if (budCell >= 0) rawPts.push(cells[budCell].site);

    // Drop consecutive duplicates, which would make Hobby's system singular.
    const pts = [];
    for (const p of rawPts) {
      if (!pts.length || dist(pts[pts.length - 1], p) > 0.05) pts.push([p[0], p[1]]);
    }
    if (pts.length < 2) continue;

    const segments = hobby(pts, 1.0);
    const polyline = sampleBezierSegments(segments, 24);
    const cornerTok = (index) => {
      for (let k = index; k >= 0 && k < tokens.length; k += index === 0 ? 1 : -1) {
        if (tokens[k] >= 0) return tokens[k];
      }
      return -1;
    };
    // Which corner does each flower/bud attach to?
    const attachedFlowers = [];
    for (let j = 0; j < tokens.length; j++) {
      const tok = tokens[j];
      if (tok >= 0) continue;
      const ci = -tok - 2;
      const corner = j === 0 ? cornerTok(1) : cornerTok(j - 1);
      attachedFlowers.push({ cell: ci, corner });
    }
    let budCorner = -1;
    if (budCell >= 0) {
      budCorner = -1;
      for (let k = tokens.length - 1; k >= 0; k--) {
        if (tokens[k] >= 0) {
          budCorner = tokens[k];
          break;
        }
      }
    }
    const length = polyline.reduce((sum, p, k) => (k ? sum + dist(polyline[k - 1], p) : 0), 0);
    vines.push({
      id: vines.length,
      pathIndex: i,
      points: pts,
      segments,
      polyline,
      length,
      startCell,
      endCell,
      budCell,
      budCorner,
      flowers: attachedFlowers,
      branch: startCell === -1 && !(tokens[0] < -1),
    });
  }

  return {
    options: opts,
    nRequested: n,
    cells,
    nodes,
    paths,
    ends,
    role,
    visited,
    pathEdges,
    vines,
    stats: {
      sites: sites.length,
      cells: cells.length,
      nodes: nodes.length,
      vines: vines.length,
      flowers: cells.filter((c) => role[c.id]?.kind === 'flower').length,
      buds: cells.filter((c) => role[c.id]?.kind === 'bud').length,
      leaves: cells.filter((c) => role[c.id]?.kind === 'leaf').length,
      petals: cells.filter((c) => role[c.id]?.kind === 'petal').length,
    },
  };
}

