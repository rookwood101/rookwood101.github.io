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
} from './geom.js';
import { voronoi, solveTridiagonal } from './voronoi.js';

export const DEFAULTS = {
  // 4x the original anchor area density = half the linear cell size, so roughly
  // twice as many rows of leaves, buds and blossoms fit into each letter.
  density: 0.0040,
  minSites: 80,
  maxSites: 1800,
  heavyFraction: 0.145,
  heavyWeight: 2.0,
  sampleTries: 16,
  relaxIterations: 3,
  rightTurn: Math.PI * 0.38, // 68 degrees; reference uses 45
  leftTurn: Math.PI * 0.46, // 83 degrees; reference uses 90
  minCellArea: 0.8,
  siteClearance: 0.9,
  budChance: 0.52, // not every open path end needs a bud; the rest become leaves
  guardSpacing: 2.0, // boundary guard spacing for the padded variant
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

function buildCandidateGrid(shape, cellSize = 4.6) {
  const b = shape.bbox;
  const cols = Math.max(1, Math.ceil(b.w / cellSize));
  const rows = Math.max(1, Math.ceil(b.h / cellSize));
  const cells = [];
  for (let gy = 0; gy < rows; gy++) {
    const y = b.y0 + (gy + 0.5) * cellSize;
    for (let gx = 0; gx < cols; gx++) {
      const x = b.x0 + (gx + 0.5) * cellSize;
      if (shape.inside([x, y])) cells.push([x, y]);
    }
  }
  return { cells, cellSize };
}

function sampleSites(shape, rng, n, heavyCount, weightHeavy, tries, clearance) {
  const sites = [];
  const weights = [];
  const nHeavy = Math.min(heavyCount, n);
  const grid = buildCandidateGrid(shape);
  const cs = grid.cells.length ? grid.cellSize : 1;
  const half = cs * 0.5;
  const drawCandidate = () => {
    for (let attempt = 0; attempt < 60; attempt++) {
      if (!grid.cells.length) break;
      const base = grid.cells[rng.int(grid.cells.length)];
      const q = [base[0] + rng.range(-half, half), base[1] + rng.range(-half, half)];
      if (!shape.inside(q)) continue;
      if (clearance > 0 && shape.distToOutline(q, clearance) < clearance) continue;
      return q;
    }
    return null;
  };

  for (let i = 0; i < n; i++) {
    const w = i < nHeavy ? weightHeavy : 1.0;
    let bestP = null;
    let bestD2 = -1;
    for (let t = 0; t < tries; t++) {
      const p = drawCandidate();
      if (!p) continue;
      // Weighted squared distance: min_k |p - site_k|^2 / weight_k^2.
      let minSq = Infinity;
      for (let k = 0; k < sites.length; k++) {
        const dx = p[0] - sites[k][0];
        const dy = p[1] - sites[k][1];
        const q = (dx * dx + dy * dy) / (weights[k] * weights[k]);
        if (q < minSq) minSq = q;
      }
      if (minSq > bestD2) {
        bestD2 = minSq;
        bestP = p;
      }
    }
    // Very thin slivers can defeat the clearance check; relax it as a fallback.
    if (!bestP) {
      for (let t = 0; t < 300 && !bestP; t++) {
        const base = grid.cells[rng.int(grid.cells.length)];
        const q = [base[0] + rng.range(-half, half), base[1] + rng.range(-half, half)];
        if (shape.inside(q)) bestP = q;
      }
    }
    if (!bestP) continue;
    sites.push(bestP);
    weights.push(w);
  }
  return { sites, weights };
}

/* ------------------------------------------------------------------ */
/* 2. Voronoi cells (with optional guard sites for padded letters)      */
/* ------------------------------------------------------------------ */

function fixOrientation(ring, wantCCW) {
  const a = signedArea(ring);
  if ((a < 0) === wantCCW) ring.reverse();
  return ring;
}

/**
 * Build one convex Voronoi cell per ornament-bearing site. `raw` may contain
 * extra guard cells at the end (used by the padded variant); only the first
 * `sites.length` cells are kept.
 */
function buildCells(raw, sites, weights, minArea) {
  const cells = [];
  for (let i = 0; i < sites.length; i++) {
    const outer = fixOrientation(dedupeRing(raw[i] ?? [], 1e-4), true);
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
    });
  }
  return cells;
}

/**
 * Place guard sites along every boundary ring of the padded letter shape.
 * Guard cells are not rendered: they only stop the real cells from spilling
 * outside the shape, so every ornament can be generated whole and un-clipped.
 */
function sampleGuards(shape, spacing) {
  const guards = [];
  for (const ringObj of shape.rings) {
    const pts = ringObj.pts;
    const n = pts.length;
    if (!n) continue;
    const segLen = [];
    let total = 0;
    for (let i = 0; i < n; i++) {
      const a = pts[i];
      const b = pts[(i + 1) % n];
      const d = Math.hypot(b[0] - a[0], b[1] - a[1]);
      segLen.push(d);
      total += d;
    }
    if (total < spacing * 0.5) continue;
    const count = Math.max(3, Math.ceil(total / spacing));
    const step = total / count;
    let seg = 0;
    let segStart = 0;
    for (let k = 0; k < count; k++) {
      // Offset by half a step so guards straddle corners instead of sitting on them.
      const target = (k + 0.5) * step;
      while (seg < n - 1 && segStart + segLen[seg] < target) {
        segStart += segLen[seg];
        seg++;
      }
      const a = pts[seg];
      const b = pts[(seg + 1) % n];
      const t = segLen[seg] > 1e-9 ? (target - segStart) / segLen[seg] : 0;
      guards.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]);
    }
  }
  return guards;
}

/* ------------------------------------------------------------------ */
/* 3. Corner graph + weighted Lloyd relaxation                         */
/* ------------------------------------------------------------------ */

function buildCornerGraph(cells, model, edgeMode = 'all') {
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
  // Edges with only one adjacent real cell lie on the interface with the
  // unrendered guard cells. Their endpoints mark the rim of the working shape:
  // they are pinned during relaxation so the guard boundary cannot drift.
  for (const e of edgeCount.values()) {
    if (e.count < 2) {
      nodes[e.a].boundary = true;
      nodes[e.b].boundary = true;
    }
  }
  for (const e of edgeCount.values()) {
    if (edgeMode === 'interior' && e.count < 2) continue;
    const na = nodes[e.a];
    const nb = nodes[e.b];
    if (edgeMode === 'interior' && (na.boundary || nb.boundary)) continue;
    if (!na.neighborSet.has(e.b)) {
      na.neighborSet.add(e.b);
      na.neighbors.push(e.b);
    }
    if (!nb.neighborSet.has(e.a)) {
      nb.neighborSet.add(e.a);
      nb.neighbors.push(e.a);
    }
  }
  for (const n of nodes) {
    n.active = n.neighbors.length > 0 && (edgeMode !== 'interior' || !n.boundary);
  }
  return nodes;
}

/** True when every turn of a closed ring goes the same way. */
function ringIsConvex(ring) {
  let sign = 0;
  const n = ring.length;
  for (let i = 0; i < n; i++) {
    const a = ring[i];
    const b = ring[(i + 1) % n];
    const c = ring[(i + 2) % n];
    const cr = (b[0] - a[0]) * (c[1] - b[1]) - (b[1] - a[1]) * (c[0] - b[0]);
    if (Math.abs(cr) < 1e-8) continue;
    const s = Math.sign(cr);
    if (sign === 0) sign = s;
    else if (s !== sign) return false;
  }
  return true;
}

function relaxCorners(nodes, cells, model, iterations) {
  const W = model.width;
  const H = model.height;
  for (let it = 0; it < iterations; it++) {
    const pts = nodes.map((n) => [n.p[0], n.p[1]]);
    if (!pts.length) break;
    const cornerCells = voronoi(pts, [-2, -2, W + 2, H + 2]);
    for (let i = 0; i < nodes.length; i++) {
      const node = nodes[i];
      if (node.boundary) continue; // guard-interface corners stay pinned
      const poly = cornerCells[i];
      if (!poly || poly.length < 3) continue;
      // Only relax corners whose Voronoi cell of corners lies wholly inside
      // the working shape.
      let inside = true;
      for (const v of poly) {
        if (!model.inside(v)) {
          inside = false;
          break;
        }
      }
      if (!inside) continue;
      const c = polygonCentroid(poly);
      const p = node.p;
      let fx = (c[0] - p[0]) * 0.5;
      let fy = (c[1] - p[1]) * 0.5;
      for (const ci of node.cells) {
        const cell = cells[ci];
        const k = (cell.weight - 1.0) * 0.1;
        if (k !== 0) {
          fx += (p[0] - cell.site0[0]) * k;
          fy += (p[1] - cell.site0[1]) * k;
        }
      }
      if (Math.abs(fx) + Math.abs(fy) < 1e-9) continue;
      const oldX = p[0];
      const oldY = p[1];
      const nx = oldX + fx;
      const ny = oldY + fy;
      if (!model.inside([nx, ny])) continue;

      // Tentatively move the corner in its incident cells; keep the move only
      // if every affected Voronoi cell remains convex (no bow-ties or folds).
      p[0] = nx;
      p[1] = ny;
      for (const ci of node.cells) {
        const cell = cells[ci];
        for (let j = 0; j < cell.ring.length; j++) {
          if (cell.nodeIds[j] === i) {
            cell.ring[j][0] = nx;
            cell.ring[j][1] = ny;
          }
        }
      }
      let valid = true;
      for (const ci of node.cells) {
        if (!ringIsConvex(cells[ci].ring)) {
          valid = false;
          break;
        }
      }
      if (!valid) {
        p[0] = oldX;
        p[1] = oldY;
        for (const ci of node.cells) {
          const cell = cells[ci];
          for (let j = 0; j < cell.ring.length; j++) {
            if (cell.nodeIds[j] === i) {
              cell.ring[j][0] = oldX;
              cell.ring[j][1] = oldY;
            }
          }
        }
      }
    }
  }
  // Write relaxed corner positions back into every cell contour and move each
  // anchor (ornament centre) to the centroid of its convex cell.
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
    cell.fullyInside = true;
    cell.site = polygonCentroid(cell.ring);
  }
}

/* ------------------------------------------------------------------ */
/* 4. Least-turn spanning forest                                       */
/* ------------------------------------------------------------------ */

function buildSpanningForest(cells, nodes, model, opts, rng) {
  const role = new Array(cells.length).fill(null);
  const visited = new Array(nodes.length).fill(0);
  const paths = [];
  // For each path: which earlier path it branched from (-1 for a root) and the
  // corner node where it branched. Used to time the growth animation.
  const pathParents = [];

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

  function startWalk(prv, cur, parentPath = -1, branchNode = -1) {
    const path = [];
    if (prv !== -1) path.push(prv);
    walk(path, cur);
    if (path.length > 1) {
      paths.push(path);
      pathParents.push({ parentPath, branchNode });
    }
  }

  function startNextRoot() {
    // Prefer heavy (flower) cells whose corners are still unvisited.
    for (const cell of cells) {
      if (cell.weight <= 1.0 || role[cell.id]) continue;
      for (const id of cell.nodeIds) {
        if (id < 0 || visited[id] || !nodes[id].active) continue;
        role[cell.id] = { kind: 'flower', corner: id, atStart: true };
        startWalk(markerFor(cell.id), id);
        return true;
      }
    }
    // Then start from any unvisited active corner.
    for (let i = 0; i < nodes.length; i++) {
      if (!visited[i] && nodes[i].active) {
        startWalk(-1, i);
        return true;
      }
    }
    return false;
  }

  // Iterative equivalent of the reference's recursive walk_all: finish every
  // branch off existing paths before planting the next new root.
  if (startNextRoot()) {
    let pi = 0;
    let ii = 1;
    while (true) {
      if (pi >= paths.length) {
        if (!startNextRoot()) break;
        ii = 1;
        continue;
      }
      const p = paths[pi];
      if (ii >= p.length - 1) {
        pi++;
        ii = 1;
        continue;
      }
      const tok = p[ii];
      if (tok < 0) {
        ii++;
        continue;
      }
      let nextNb = -1;
      for (const nb of nodes[tok].neighbors) {
        if (!visited[nb]) {
          nextNb = nb;
          break;
        }
      }
      if (nextNb >= 0) {
        visited[tok]++;
        startWalk(tok, nextNb, pi, tok);
      } else {
        ii++;
      }
    }
  }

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

  return { paths, ends, role, visited, pathEdges, pathParents };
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

/** True when every sampled point of every cubic segment stays inside `shape`. */
function vineStaysInside(segments, shape, steps = 14) {
  for (const s of segments) {
    for (let i = 0; i <= steps; i++) {
      const t = i / steps;
      const u = 1 - t;
      const a = u * u * u;
      const b = 3 * u * u * t;
      const c = 3 * u * t * t;
      const d = t * t * t;
      const p = [
        a * s[0][0] + b * s[1][0] + c * s[2][0] + d * s[3][0],
        a * s[0][1] + b * s[1][1] + c * s[2][1] + d * s[3][1],
      ];
      if (!shape.inside(p)) return false;
    }
  }
  return true;
}

/**
 * Run the paper's geometry pipeline and return cells, vines and assignments.
 *
 * `shape` is the region that anchors are sampled in. For the spill-out option
 * it is the plain glyph model. For the padded option it is an inward-offset
 * copy of the glyph, accompanied by guard sites on its boundary so that every
 * real Voronoi cell stays inside the padded region.
 */
export function buildScaffold(shape, rng, options = {}) {
  const opts = { ...DEFAULTS, ...options };
  const nRaw = Math.round((shape.area ?? shape.glyphArea) * opts.density);
  const n = Math.max(opts.minSites, Math.min(opts.maxSites, nRaw));
  const heavyCount = Math.round(n * opts.heavyFraction);

  const sampled = sampleSites(
    shape,
    rng,
    n,
    heavyCount,
    opts.heavyWeight,
    opts.sampleTries,
    opts.siteClearance,
  );
  const { sites, weights } = sampled;
  let raw = null;
  let guardCount = 0;

  // Guard sites sit on a boundary region. For the padded option that region is
  // the inset letter shape (guards keep cells out); for the spill-out option
  // it is an outer halo (guards stop hull cells from running to the canvas).
  const guardRegion = opts.guardShape ?? shape;
  if (opts.guards) {
    const guards = sampleGuards(guardRegion, opts.guardSpacing);
    guardCount = guards.length;
    const allSites = sites.concat(guards);
    raw = voronoi(allSites, [-4, -4, shape.width + 4, shape.height + 4]);
  } else {
    raw = voronoi(sites, [-4, -4, shape.width + 4, shape.height + 4]);
  }

  const cells = buildCells(raw, sites, weights, opts.minCellArea);
  const nodes = buildCornerGraph(cells, shape, opts.edgeMode ?? 'all');
  relaxCorners(nodes, cells, shape, opts.relaxIterations);
  const { paths, ends, role, visited, pathEdges, pathParents } = buildSpanningForest(
    cells,
    nodes,
    shape,
    opts,
    rng,
  );

  // Spline tension candidates for vines that must remain inside a padded shape.
  const omegaCandidates = [1.0, 0.86, 0.72, 0.58, 0.44, 0.3, 0.16];

  // Polyline arclength fraction (0..1) nearest to a point.
  const fracAt = (polyline, p) => {
    let best = 0;
    let bestD = Infinity;
    for (let k = 0; k < polyline.length; k++) {
      const dx = polyline[k][0] - p[0];
      const dy = polyline[k][1] - p[1];
      const d = dx * dx + dy * dy;
      if (d < bestD) {
        bestD = d;
        best = k;
      }
    }
    const cum = new Float64Array(polyline.length);
    for (let k = 1; k < polyline.length; k++) {
      cum[k] = cum[k - 1] + dist(polyline[k - 1], polyline[k]);
    }
    return cum[polyline.length - 1] > 1e-9 ? cum[best] / cum[polyline.length - 1] : 0;
  };

  // Smooth vine polylines and remember every attachment. `pathToVine` and
  // `edgeUsage` let the animation and leaf assignments find, for any forest
  // edge, the vine that draws it and where along that vine it lies.
  const vines = [];
  const vinesById = [];
  const pathToVine = new Array(paths.length).fill(-1);
  const edgeUsage = new Map();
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

    let segments = hobby(pts, 1.0);
    if (opts.constrainVines) {
      // Hobby curves with full tension can swing outside a narrow padded
      // pocket. Pick the roundest tension whose curve stays inside it.
      let chosen = null;
      for (const omega of omegaCandidates) {
        const candidate = hobby(pts, omega);
        if (vineStaysInside(candidate, guardRegion)) {
          chosen = candidate;
          break;
        }
      }
      if (!chosen) {
        chosen = [];
        for (let k = 0; k < pts.length - 1; k++) {
          const a = pts[k];
          const b = pts[k + 1];
          chosen.push([a, mix(a, b, 1 / 3), mix(a, b, 2 / 3), b]);
        }
      }
      segments = chosen;
    }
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
    const vineId = vines.length;
    const meta = pathParents[i] ?? { parentPath: -1, branchNode: -1 };
    let parentId = -1;
    let parentT = 0;
    if (meta.parentPath >= 0) {
      const candidate = pathToVine[meta.parentPath];
      if (candidate >= 0 && vinesById[candidate]) {
        parentId = candidate;
        parentT = fracAt(vinesById[candidate].polyline, nodes[meta.branchNode].p);
      }
    }
    const vine = {
      id: vineId,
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
      parentId,
      parentT,
      branch: parentId >= 0,
    };
    vines.push(vine);
    vinesById[vineId] = vine;
    pathToVine[i] = vineId;

    // Record where each corner-to-corner edge of this path lives along the vine.
    for (let j = 0; j < tokens.length - 1; j++) {
      const a = tokens[j];
      const b = tokens[j + 1];
      if (a < 0 || b < 0 || a === b) continue;
      const key = a < b ? `${a}_${b}` : `${b}_${a}`;
      if (edgeUsage.has(key)) continue;
      edgeUsage.set(key, {
        vineId,
        pathIndex: i,
        t0: fracAt(polyline, nodes[a].p),
        t1: fracAt(polyline, nodes[b].p),
      });
    }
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
    pathParents,
    edgeUsage,
    vines,
    stats: {
      sites: sites.length,
      cells: cells.length,
      nodes: nodes.length,
      guards: guardCount,
      vines: vines.length,
      flowers: cells.filter((c) => role[c.id]?.kind === 'flower').length,
      buds: cells.filter((c) => role[c.id]?.kind === 'bud').length,
      leaves: cells.filter((c) => role[c.id]?.kind === 'leaf').length,
      petals: cells.filter((c) => role[c.id]?.kind === 'petal').length,
    },
  };
}

