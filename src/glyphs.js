import ClipperLib from 'clipper-lib';
import {
  bboxOf,
  cubicPoint,
  distPointToSegment,
  pointInRing,
  quadPoint,
  ringArea,
  signedArea,
  dedupeRing,
} from './geom.js';

const CURVE_STEPS = 12;
const CLIP_SCALE = 100;

/* ------------------------------------------------------------------ */
/* Vector shape helpers (Clipper)                                      */
/* ------------------------------------------------------------------ */

function oriented(ring, wantPositive) {
  return (signedArea(ring) > 0) === wantPositive ? ring : [...ring].reverse();
}

function toIntPath(ring, wantPositive) {
  return oriented(ring, wantPositive).map((p) => ({
    X: Math.round(p[0] * CLIP_SCALE),
    Y: Math.round(p[1] * CLIP_SCALE),
  }));
}

/** Convert a Clipper PolyTree (outer nodes with hole children) to our MP form. */
function treeToMP(tree) {
  const conv = (path) => dedupeRing(path.map((p) => [p.X / CLIP_SCALE, p.Y / CLIP_SCALE]), 1e-4);
  const out = [];
  for (const node of tree.Childs()) {
    const outer = conv(node.Contour());
    if (outer.length < 3) continue;
    const holes = [];
    for (const child of node.Childs()) {
      const hole = conv(child.Contour());
      if (hole.length >= 3) holes.push(hole);
    }
    out.push([outer, ...holes]);
  }
  return out;
}

/**
 * Resolve the overlapping contours of a variable-font instance into one clean
 * multipolygon under the non-zero winding rule. Positive contours add, negative
 * contours (true counters) subtract. The result has no overlapping pieces and
 * no self-cancelling seams.
 */
function cleanGlyphMP(contours) {
  if (!contours.length) return [];
  let posArea = 0;
  let negArea = 0;
  for (const c of contours) {
    const a = signedArea(c.pts);
    if (a > 0) posArea += a;
    else negArea -= a;
  }
  const outerPositive = posArea >= negArea;
  const additive = contours.filter((c) => signedArea(c.pts) > 0 === outerPositive);
  const subtractive = contours.filter((c) => signedArea(c.pts) < 0 === outerPositive);
  if (!additive.length) return [];
  const clipper = new ClipperLib.Clipper();
  clipper.AddPaths(
    additive.map((c) => toIntPath(c.pts, true)),
    ClipperLib.PolyType.ptSubject,
    true,
  );
  if (subtractive.length) {
    clipper.AddPaths(
      subtractive.map((c) => toIntPath(c.pts, false)),
      ClipperLib.PolyType.ptClip,
      true,
    );
  }
  const tree = new ClipperLib.PolyTree();
  clipper.Execute(
    subtractive.length ? ClipperLib.ClipType.ctDifference : ClipperLib.ClipType.ctUnion,
    tree,
    ClipperLib.PolyFillType.pftNonZero,
    ClipperLib.PolyFillType.pftNonZero,
  );
  return treeToMP(tree);
}

/** Erode a multipolygon by `padding` pixels (positive = inset, rounded corners). */
export function insetMP(mp, padding) {
  if (!mp.length || padding === 0) return mp;
  const offsetter = new ClipperLib.ClipperOffset(2.5, 0.25);
  for (const poly of mp) {
    offsetter.AddPaths(
      poly.map((ring, idx) => toIntPath(ring, idx === 0)),
      ClipperLib.JoinType.jtRound,
      ClipperLib.EndType.etClosedPolygon,
    );
  }
  const tree = new ClipperLib.PolyTree();
  offsetter.Execute(tree, -padding * CLIP_SCALE);
  return treeToMP(tree);
}

/** Shared point-in-shape and distance helpers for a clean multipolygon. */
export function makeShapeFromMP(mp, width, height) {
  const polys = [];
  const rings = [];
  let area = 0;
  for (const poly of mp) {
    const outer = oriented(dedupeRing(poly[0], 1e-4), true);
    if (outer.length < 3) continue;
    const holes = poly
      .slice(1)
      .map((h) => oriented(dedupeRing(h, 1e-4), false))
      .filter((h) => h.length >= 3);
    const outerBox = bboxOf(outer);
    const holeObjs = holes.map((ring) => ({ ring, bbox: bboxOf(ring) }));
    polys.push({ outer, holes, holeObjs, bbox: outerBox });
    area += ringArea(outer);
    rings.push({ pts: outer, bbox: outerBox });
    for (const h of holes) {
      area -= ringArea(h);
      rings.push({ pts: h, bbox: bboxOf(h) });
    }
  }

  /* ---- Fast point-in-shape: scanline crossing tables (0.5 px rows) ---- */
  const ROW_H = 0.5;
  const rowCount = Math.max(1, Math.ceil(height / ROW_H));
  const rowCross = Array.from({ length: rowCount }, () => []);
  for (const r of rings) {
    const pts = r.pts;
    for (let i = 0, n = pts.length; i < n; i++) {
      const a = pts[i];
      const b = pts[(i + 1) % n];
      if (a[1] === b[1]) continue;
      const yMin = Math.min(a[1], b[1]);
      const yMax = Math.max(a[1], b[1]);
      const r0 = Math.max(0, Math.floor(yMin / ROW_H - 0.5));
      const r1 = Math.min(rowCount - 1, Math.ceil(yMax / ROW_H - 0.5));
      for (let row = r0; row <= r1; row++) {
        const y = (row + 0.5) * ROW_H;
        // Half-open rule: every vertex is counted once.
        if ((a[1] <= y && b[1] > y) || (b[1] <= y && a[1] > y)) {
          const x = a[0] + ((y - a[1]) / (b[1] - a[1])) * (b[0] - a[0]);
          if (x >= 0 && x <= width) rowCross[row].push(x);
        }
      }
    }
  }
  for (const xs of rowCross) xs.sort((a, b) => a - b);

  /* ---- Fast distance-to-outline: uniform grid of boundary segments ---- */
  const EDGE_CELL = 14;
  const ecols = Math.max(1, Math.ceil(width / EDGE_CELL));
  const erows = Math.max(1, Math.ceil(height / EDGE_CELL));
  const edgeGrid = new Array(ecols * erows);
  for (const r of rings) {
    const pts = r.pts;
    for (let i = 0, n = pts.length; i < n; i++) {
      const a = pts[i];
      const b = pts[(i + 1) % n];
      const cx0 = Math.max(0, Math.floor(Math.min(a[0], b[0]) / EDGE_CELL));
      const cx1 = Math.min(ecols - 1, Math.floor(Math.max(a[0], b[0]) / EDGE_CELL));
      const cy0 = Math.max(0, Math.floor(Math.min(a[1], b[1]) / EDGE_CELL));
      const cy1 = Math.min(erows - 1, Math.floor(Math.max(a[1], b[1]) / EDGE_CELL));
      for (let cy = cy0; cy <= cy1; cy++) {
        for (let cx = cx0; cx <= cx1; cx++) {
          const idx = cy * ecols + cx;
          (edgeGrid[idx] ??= []).push(a[0], a[1], b[0], b[1]);
        }
      }
    }
  }

  function inside(p) {
    const x = p[0];
    const y = p[1];
    if (x < 0 || x > width || y < 0 || y > height) return false;
    const row = Math.floor(y / ROW_H);
    if (row < 0 || row >= rowCount) return false;
    const xs = rowCross[row];
    let lo = 0;
    let hi = xs.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (xs[mid] <= x) lo = mid + 1;
      else hi = mid;
    }
    return (lo & 1) === 1;
  }

  function distToOutline(p, limit = Infinity) {
    let best = limit;
    if (limit <= 64) {
      const cx0 = Math.max(0, Math.floor((p[0] - limit) / EDGE_CELL));
      const cx1 = Math.min(ecols - 1, Math.floor((p[0] + limit) / EDGE_CELL));
      const cy0 = Math.max(0, Math.floor((p[1] - limit) / EDGE_CELL));
      const cy1 = Math.min(erows - 1, Math.floor((p[1] + limit) / EDGE_CELL));
      for (let cy = cy0; cy <= cy1; cy++) {
        for (let cx = cx0; cx <= cx1; cx++) {
          const segs = edgeGrid[cy * ecols + cx];
          if (!segs) continue;
          for (let i = 0; i < segs.length; i += 4) {
            const d = distPointToSegment(p, [segs[i], segs[i + 1]], [segs[i + 2], segs[i + 3]]);
            if (d < best) best = d;
          }
        }
      }
      return best;
    }
    for (const r of rings) {
      const b = r.bbox;
      if (p[0] < b.x0 - best || p[0] > b.x1 + best || p[1] < b.y0 - best || p[1] > b.y1 + best) continue;
      const pts = r.pts;
      for (let i = 0, n = pts.length; i < n; i++) {
        const d = distPointToSegment(p, pts[i], pts[(i + 1) % n]);
        if (d < best) best = d;
      }
    }
    return best;
  }

  const glyphPathData = polys
    .flatMap((poly) => [poly.outer, ...poly.holes])
    .map((pts) => 'M' + pts.map((p) => `${p[0].toFixed(2)} ${p[1].toFixed(2)}`).join('L') + 'Z')
    .join('');

  const box = rings.length ? bboxOf(rings.flatMap((r) => r.pts)) : { x0: 0, y0: 0, x1: 0, y1: 0, w: 0, h: 0 };

  return {
    mp: polys.map((p) => [p.outer, ...p.holes]),
    polys,
    rings,
    bbox: box,
    area,
    glyphArea: area,
    glyphPathData,
    width,
    height,
    inside,
    distToOutline,
  };
}

/** Build the inward-offset letter shape used for the padded option. */
export function buildInnerShape(model, padding) {
  const mp = insetMP(model.mp, padding);
  const shape = makeShapeFromMP(mp, model.width, model.height);
  shape.padding = padding;
  return shape;
}

/** Build the outward-offset halo that bounds the spill-out option. */
export function buildOuterShape(model, halo) {
  const mp = insetMP(model.mp, -halo);
  const shape = makeShapeFromMP(mp, model.width, model.height);
  shape.halo = halo;
  return shape;
}

function flattenCommands(commands) {
  const contours = [];
  let cur = null;
  let pos = [0, 0];
  const finish = () => {
    if (cur && cur.length > 2) {
      const ring = dedupeRing(cur, 1e-4);
      if (ring.length > 2) contours.push(ring);
    }
    cur = null;
  };
  for (const c of commands) {
    switch (c.type) {
      case 'M':
        finish();
        pos = [c.x, c.y];
        cur = [pos];
        break;
      case 'L':
        if (!cur) cur = [pos];
        pos = [c.x, c.y];
        cur.push(pos);
        break;
      case 'Q': {
        if (!cur) cur = [pos];
        const p0 = pos;
        const p1 = [c.x1, c.y1];
        const p2 = [c.x, c.y];
        for (let i = 1; i <= CURVE_STEPS; i++) cur.push(quadPoint(p0, p1, p2, i / CURVE_STEPS));
        pos = p2;
        break;
      }
      case 'C': {
        if (!cur) cur = [pos];
        const p0 = pos;
        const p1 = [c.x1, c.y1];
        const p2 = [c.x2, c.y2];
        const p3 = [c.x, c.y];
        for (let i = 1; i <= CURVE_STEPS; i++) cur.push(cubicPoint(p0, p1, p2, p3, i / CURVE_STEPS));
        pos = p3;
        break;
      }
      case 'Z':
        if (cur) pos = cur[0];
        finish();
        break;
      default:
        break;
    }
  }
  finish();
  return contours;
}

export function sanitizeName(raw) {
  const text = String(raw ?? '')
    .normalize('NFC')
    .toUpperCase()
    .replace(/[’‘]/g, "'")
    .replace(/[“”]/g, '"')
    .replace(/\s+/g, ' ')
    .trim();
  return text.slice(0, 28) || 'ALEX SADLER';
}

/**
 * Lay out a name as vector lettering and return contours plus helpers for
 * point-in-shape and shape clipping.
 */
export function buildGlyphModel(font, rawName, options = {}) {
  const W = options.width ?? 1200;
  const H = options.height ?? 1120;
  const marginX = options.marginX ?? 64;
  const marginY = options.marginY ?? 62;
  const maxW = W - marginX * 2;
  const maxH = H - marginY * 2;
  const text = sanitizeName(rawName);
  const tokens = text.split(' ').filter(Boolean);

  // Measure each word at 100px.
  const measured = tokens.map((word) => {
    const path = font.getPath(word, 0, 0, 100, { kerning: true, letterSpacing: 0.026 });
    const unit = flattenCommands(path.commands);
    const all = unit.flat();
    const box = bboxOf(all);
    return { word, unit, box, w: box.w, h: box.h };
  });

  /**
   * Each line is scaled to a common target width. For the classic two-word
   * lockup the words occupy separate lines, with the upper word larger.
   */
  let layout = [];
  const fitLine = (m, targetW, maxSize = 400) => Math.min((targetW / m.w) * 100, maxSize);

  if (measured.length === 1) {
    const m = measured[0];
    const size = Math.min(fitLine(m, maxW, 430), (maxH / m.h) * 100);
    layout.push({ ...m, size, targetW: (m.w * size) / 100 });
  } else if (measured.length === 2) {
    const [a, b] = measured;
    let sa = fitLine(a, maxW, 410);
    let sb = fitLine(b, maxW, 370);
    let ha = (a.h * sa) / 100;
    let hb = (b.h * sb) / 100;
    const ratioCap = 1.58;
    if (ha > hb * ratioCap) {
      ha = hb * ratioCap;
      sa = (ha / a.h) * 100;
    }
    if (hb > ha * ratioCap) {
      hb = ha * ratioCap;
      sb = (hb / b.h) * 100;
    }
    layout.push({ ...a, size: sa, targetW: (a.w * sa) / 100 });
    layout.push({ ...b, size: sb, targetW: (b.w * sb) / 100 });
  } else {
    // Greedy balanced wrapping for longer names, all lines at one size.
    const lines = [];
    let cur = [];
    const totalLen = tokens.join('').length;
    const maxChars = Math.ceil(totalLen / Math.max(2, Math.ceil(measured.length / 2))) + 1;
    for (let i = 0; i < measured.length; i++) {
      cur.push(measured[i]);
      const chars = cur.reduce((s, m) => s + m.word.length, 0);
      if (chars >= maxChars && i < measured.length - 1) {
        lines.push(cur);
        cur = [];
      }
    }
    if (cur.length) lines.push(cur);
    const merged = lines.map((ls) => {
      const word = ls.map((m) => m.word).join(' ');
      const path = font.getPath(word, 0, 0, 100, { kerning: true, letterSpacing: 0.026 });
      const unit = flattenCommands(path.commands);
      const all = unit.flat();
      const box = bboxOf(all);
      return { word, unit, box, w: box.w, h: box.h };
    });
    let widest = 0;
    for (const m of merged) widest = Math.max(widest, m.w);
    let size = fitLine({ w: widest, h: widest }, maxW, 270);
    const gapK = 0.24;
    const totalUnitH = merged.reduce((s, m) => s + m.h, 0) + gapK * merged[0].h * (merged.length - 1);
    size = Math.min(size, (maxH / totalUnitH) * 100);
    for (const m of merged) layout.push({ ...m, size, targetW: (m.w * size) / 100 });
  }

  // Vertical flow: slightly smaller gap above the larger top line.
  const heights = layout.map((m) => (m.h * m.size) / 100);
  let gap = layout.length === 2 ? Math.min(64, Math.max(26, heights[1] * 0.2)) : Math.min(52, heights[0] * 0.22);
  let totalH = heights.reduce((a, b) => a + b, 0) + gap * (layout.length - 1);
  if (totalH > maxH) {
    const k = maxH / totalH;
    for (const m of layout) m.size *= k;
    for (let i = 0; i < heights.length; i++) heights[i] *= k;
    gap *= k;
    totalH = maxH;
  }
  let top = (H - totalH) / 2;
  if (top < marginY) top = marginY;

  const contours = [];
  const lines = [];
  layout.forEach((m, lineIndex) => {
    const scale = m.size / 100;
    const width = m.w * scale;
    const height = m.h * scale;
    const offsetX = (W - width) / 2 - m.box.x0 * scale;
    const offsetY = top - m.box.y0 * scale;
    for (const unitRing of m.unit) {
      const pts = unitRing.map((p) => [p[0] * scale + offsetX, p[1] * scale + offsetY]);
      const box = bboxOf(pts);
      const area = ringArea(pts);
      if (pts.length >= 3 && area > 2) {
        contours.push({ pts, bbox: box, area, lineIndex, word: m.word });
      }
    }
    lines.push({ word: m.word, size: m.size, bbox: [offsetX + m.box.x0 * scale, offsetY + m.box.y0 * scale, offsetX + m.box.x1 * scale, offsetY + m.box.y1 * scale] });
    top += height + gap;
  });

  // Resolve the font's overlapping strokes into a clean union + real counters.
  const mp = cleanGlyphMP(contours);
  const shape = makeShapeFromMP(mp, W, H);

  return {
    ...shape,
    text,
    tokens,
    lines,
    rawContours: contours,
  };
}
