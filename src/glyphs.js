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
    const path = font.getPath(word, 0, 0, 100, { kerning: true });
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
      const path = font.getPath(word, 0, 0, 100, { kerning: true });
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

  // Group contours into polygons with holes for boolean clipping.
  const depths = contours.map((c, i) => {
    const p = c.pts[0];
    let d = 0;
    for (let j = 0; j < contours.length; j++) {
      if (i === j) continue;
      const o = contours[j];
      if (p[0] < o.bbox.x0 || p[0] > o.bbox.x1 || p[1] < o.bbox.y0 || p[1] > o.bbox.y1) continue;
      if (pointInRing(p, o.pts)) d++;
    }
    return d;
  });
  const outers = [];
  for (let i = 0; i < contours.length; i++) {
    if (depths[i] % 2 === 0) outers.push({ ...contours[i], index: i, holes: [] });
  }
  for (let i = 0; i < contours.length; i++) {
    if (depths[i] % 2 === 0) continue;
    const p = contours[i].pts[0];
    let best = null;
    for (const o of outers) {
      if (pointInRing(p, o.pts) && (!best || o.area < best.area)) best = o;
    }
    if (best) best.holes.push(contours[i].pts);
  }
  const mp = outers.map((o) => [o.pts, ...o.holes]);

  const edges = [];
  for (const c of contours) {
    for (let i = 0, n = c.pts.length; i < n; i++) edges.push([c.pts[i], c.pts[(i + 1) % n]]);
  }

  const insideBBox = (p) => p[0] >= 0 && p[0] <= W && p[1] >= 0 && p[1] <= H;

  function inside(p) {
    if (!insideBBox(p)) return false;
    // Bounding-box prefilter per contour.
    let count = 0;
    for (const c of contours) {
      if (p[0] < c.bbox.x0 || p[0] > c.bbox.x1 || p[1] < c.bbox.y0 || p[1] > c.bbox.y1) continue;
      if (pointInRing(p, c.pts)) count ^= 1;
    }
    return count === 1;
  }

  function distToOutline(p, limit = Infinity) {
    let best = limit;
    for (const c of contours) {
      if (
        p[0] < c.bbox.x0 - best ||
        p[0] > c.bbox.x1 + best ||
        p[1] < c.bbox.y0 - best ||
        p[1] > c.bbox.y1 + best
      ) {
        continue;
      }
      for (let i = 0, n = c.pts.length; i < n; i++) {
        const d = distPointToSegment(p, c.pts[i], c.pts[(i + 1) % n]);
        if (d < best) best = d;
      }
    }
    return best;
  }

  let glyphArea = 0;
  for (const o of outers) {
    glyphArea += o.area;
    for (const h of o.holes) glyphArea -= ringArea(h);
  }

  const glyphPathData = contours
    .map((c) => {
      const pts = signedArea(c.pts) >= 0 ? c.pts : [...c.pts].reverse();
      return (
        'M' +
        pts.map((p) => `${p[0].toFixed(2)} ${p[1].toFixed(2)}`).join('L') +
        'Z'
      );
    })
    .join('');

  return {
    text,
    tokens,
    width: W,
    height: H,
    lines,
    contours,
    edges,
    mp,
    glyphArea,
    glyphPathData,
    inside,
    distToOutline,
  };
}
