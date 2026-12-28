import { clamp } from './geom.js';
import { easeOutCubic, easeOutBack } from './growth.js';
import { PALETTE } from './palette.js';

const SVG_NS = 'http://www.w3.org/2000/svg';
const RAD2DEG = 180 / Math.PI;
const fmt = (n) => (Math.round(n * 100) / 100).toString();
const wrapDeg = (d) => {
  let x = d % 360;
  if (x > 180) x -= 360;
  if (x <= -180) x += 360;
  return x;
};

function setTransform(el, value) {
  if (value) el.setAttribute('transform', value);
  else el.removeAttribute('transform');
}

function setVisibility(el, visible) {
  const v = visible ? 'visible' : 'hidden';
  if (el.style.visibility !== v) el.style.visibility = v;
}

function makeSprout(s, index) {
  const g = document.createElementNS(SVG_NS, 'g');
  g.setAttribute('class', 'sprout');
  g.setAttribute('data-vine-id', String(s.vineId));
  g.setAttribute('data-sprout', String(index));
  g.style.visibility = 'hidden';
  const stroke = PALETTE.ink;
  g.innerHTML = `
    <path class="sprout-stem" d="M0 0C-0.9 -4 0.9 -7.5 0 -11.5" fill="none" stroke="${PALETTE.vineCore}" stroke-width="1.5" stroke-linecap="round"/>
    <path class="sprout-leaf" d="M0 -6C-3.8 -9.3 -7.8 -9.9 -11 -8.8C-9.4 -5.6 -4.8 -4.6 0 -6Z" fill="${s.light}" stroke="${stroke}" stroke-width="0.75" stroke-linejoin="round"/>
    <path class="sprout-leaf" d="M0 -8.2C3.2 -11.8 7.3 -12.7 10.4 -12C9 -8.7 4.6 -7.1 0 -8.2Z" fill="#aacfba" stroke="${stroke}" stroke-width="0.75" stroke-linejoin="round"/>
    <circle class="sprout-seed" cx="0" cy="0" r="1.6" fill="${stroke}"/>
  `;
  return g;
}

/**
 * DOM/SVG animator for the padded scene. Owns a clock and transforms; the page
 * supplies UI callbacks. Geometry is never recomputed here — only transforms,
 * stroke reveals and opacities change.
 */
export function createAnimator({ svg, scene, plan, onUpdate, onState }) {
  const duration = plan.duration;
  const root = svg;

  /* ---------- Collect element references ---------- */

  const vineRefs = [];
  for (const v of scene.vines) {
    const timing = plan.vines[v.id];
    if (!timing) continue;
    const edge = root.querySelector(`.vine-edge[data-vine-id="${v.id}"]`);
    const core = root.querySelector(`.vine-core[data-vine-id="${v.id}"]`);
    if (!edge || !core) continue;
    const len = Math.max(v.length, 1) + 0.5;
    for (const el of [edge, core]) {
      el.style.strokeDasharray = `${fmt(len)} ${fmt(len)}`;
      el.style.strokeDashoffset = fmt(len);
      el.style.opacity = '0';
    }
    vineRefs.push({ edge, core, start: timing.start, duration: timing.dur, len, state: 0 });
  }

  const leafByIndex = new Map();
  for (const el of root.querySelectorAll('.layer--leaves .leaf')) {
    leafByIndex.set(Number(el.dataset.index), el);
  }
  const veinByIndex = new Map();
  for (const el of root.querySelectorAll('.layer--veins .leaf-veins')) {
    veinByIndex.set(Number(el.dataset.leaf), el);
  }
  const leafRefs = scene.leaves.map((leaf, i) => {
    const el = leafByIndex.get(i) ?? null;
    const timing = plan.leaves[i];
    const elVein = veinByIndex.get(i) ?? null;
    if (el) {
      el.style.visibility = 'hidden';
      el.style.opacity = '0';
    }
    if (elVein) elVein.style.opacity = '0';
    return {
      el,
      vein: elVein,
      timing,
      ax: timing.anchor[0],
      ay: timing.anchor[1],
      tiltDeg: timing.tilt * RAD2DEG,
      leafDeg: timing.leafAngle * RAD2DEG,
      state: 0,
    };
  }).filter((l) => l.el);

  const flowerByIndex = new Map();
  for (const el of root.querySelectorAll('.layer--flowers .flower')) {
    flowerByIndex.set(Number(el.dataset.index), el);
  }
  const budByIndex = new Map();
  for (const el of root.querySelectorAll('.layer--buds .flower')) {
    budByIndex.set(Number(el.dataset.index), el);
  }

  const buildFlowerRefs = (flowers, lookup, plans) =>
    flowers
      .map((flower, index) => {
        const el = lookup.get(index);
        const p = plans[index];
        if (!el || !p) return null;
        el.style.visibility = 'hidden';
        const petalEls = [...el.querySelectorAll(':scope > .petal')];
        const innerTotal = flower.petals.filter((pt) => pt.layer === 'inner').length;
        const outerTotal = flower.petals.length - innerTotal;
        let innerSeen = 0;
        let outerSeen = 0;
        const budDeg = p.budAxis * RAD2DEG;
        const petals = flower.petals.map((petal, j) => {
          const elPetal = petalEls[j] ?? null;
          const baseX = petal.base[0];
          const baseY = petal.base[1];
          const baseAngle = Math.atan2(petal.tip[1] - baseY, petal.tip[0] - baseX);
          const baseDeg = baseAngle * RAD2DEG;
          let delay;
          if (petal.layer === 'inner' && innerTotal > 0) {
            delay = 0.24 + 0.28 * (innerSeen / Math.max(1, innerTotal - 1));
            innerSeen++;
          } else {
            delay = 0.035 + 0.325 * (outerSeen / Math.max(1, outerTotal - 1));
            outerSeen++;
          }
          return {
            el: elPetal,
            baseX,
            baseY,
            baseDeg,
            deltaDeg: wrapDeg(budDeg - baseDeg),
            delay,
            sx0: 0.62,
            sy0: 0.78,
            prevKey: '',
          };
        }).filter((pt) => pt.el);
        const centerEl = el.querySelector(':scope > .flower-center');
        if (centerEl) centerEl.style.visibility = 'hidden';
        return {
          el,
          plan: p,
          closed: !!p.closed,
          petals,
          centerEl,
          budDeg,
          hx: p.heart[0],
          hy: p.heart[1],
          ox: p.origin[0],
          oy: p.origin[1],
          finished: false,
          folded: false,
        };
      })
      .filter(Boolean);

  const flowerRefs = buildFlowerRefs(scene.flowers, flowerByIndex, plan.flowers);
  const budRefs = buildFlowerRefs(scene.buds, budByIndex, plan.buds);

  /* ---------- Seedling sprouts (injected, not part of the still SVG) ---------- */

  const artwork = root.querySelector('.artwork');
  const sproutsLayer = document.createElementNS(SVG_NS, 'g');
  sproutsLayer.setAttribute('class', 'layer layer--sprouts');
  sproutsLayer.style.pointerEvents = 'none';
  const flowerLayer = root.querySelector('.layer--flowers');
  if (flowerLayer && artwork) artwork.insertBefore(sproutsLayer, flowerLayer);
  const sproutRefs = plan.sprouts.map((s, i) => {
    const el = makeSprout(s, i);
    sproutsLayer.appendChild(el);
    return {
      el,
      s,
      tiltDeg: s.tilt * RAD2DEG,
      state: 0,
      baseX: fmt(s.x),
      baseY: fmt(s.y),
    };
  });

  /* ---------- Loose petals (rare; fade in during bloom) ---------- */

  const strayBase = plan.bloomWindow ? plan.bloomWindow.start : plan.stages[3].start;
  const strayRefs = [...root.querySelectorAll('.layer--strays .stray')].map((el, i) => {
    el.style.visibility = 'hidden';
    el.style.opacity = '0';
    const appear = strayBase + 0.35 + (i % 6) * 0.24;
    return { el, appear, duration: 0.9, state: 0 };
  });

  /* ---------- Per-frame application ---------- */

  function applyVine(v, t) {
    if (t <= 0) {
      if (v.state !== 0) {
        for (const el of [v.edge, v.core]) {
          el.style.opacity = '0';
          el.style.strokeDasharray = `${fmt(v.len)} ${fmt(v.len)}`;
          el.style.strokeDashoffset = fmt(v.len);
        }
        v.state = 0;
      }
      return;
    }
    const p = (t - v.start) / v.duration;
    if (p <= 0) {
      if (v.state !== 0) {
        for (const el of [v.edge, v.core]) {
          el.style.opacity = '0';
          el.style.strokeDasharray = `${fmt(v.len)} ${fmt(v.len)}`;
          el.style.strokeDashoffset = fmt(v.len);
        }
        v.state = 0;
      }
      return;
    }
    if (p >= 1) {
      if (v.state !== 3) {
        for (const el of [v.edge, v.core]) {
          el.style.opacity = '';
          el.style.strokeDasharray = '';
          el.style.strokeDashoffset = '';
        }
        v.state = 3;
      }
      return;
    }
    const off = fmt(v.len * (1 - p));
    for (const el of [v.edge, v.core]) {
      if (el.style.opacity !== '1') {
        el.style.opacity = '1';
        el.style.strokeDasharray = `${fmt(v.len)} ${fmt(v.len)}`;
      }
      el.style.strokeDashoffset = off;
    }
    v.state = 2;
  }

  function applyLeaf(l, t) {
    const L = l.timing;
    if (t < L.start) {
      if (l.state !== 0) {
        l.el.style.visibility = 'hidden';
        l.el.style.opacity = '0';
        setTransform(l.el, '');
        if (l.vein) l.vein.style.opacity = '0';
        l.state = 0;
      }
      return;
    }
    const p = clamp((t - L.start) / L.dur, 0, 1);
    if (p >= 1) {
      if (l.state !== 3) {
        l.el.style.visibility = 'visible';
        l.el.style.opacity = '';
        setTransform(l.el, '');
        if (l.vein) l.vein.style.opacity = '';
        l.state = 3;
      }
      return;
    }
    l.state = 2;
    setVisibility(l.el, true);
    if (l.el.style.opacity !== '1') l.el.style.opacity = '1';
    const e = easeOutCubic(p);
    const sx = 0.1 + 0.9 * Math.max(0, easeOutBack(p, 1.2));
    const sy = 0.32 + 0.68 * e;
    const rot = l.leafDeg + l.tiltDeg * (1 - e);
    setTransform(
      l.el,
      `translate(${fmt(l.ax)} ${fmt(l.ay)}) rotate(${fmt(rot)}) scale(${fmt(sx)} ${fmt(sy)}) rotate(${fmt(-l.leafDeg)}) translate(${fmt(-l.ax)} ${fmt(-l.ay)})`,
    );
    if (l.vein) {
      const vp = clamp((t - L.veinStart) / L.veinDur, 0, 1);
      l.vein.style.opacity = fmt(vp);
    }
  }

  function clearPetalTransforms(fl, centerVisible = false) {
    for (const pt of fl.petals) {
      setTransform(pt.el, '');
      pt.prevKey = '';
    }
    if (fl.centerEl) {
      setTransform(fl.centerEl, '');
      fl.centerEl.style.visibility = centerVisible ? 'visible' : 'hidden';
    }
  }

  function applyFlower(fl, t) {
    const P = fl.plan;
    if (t < P.appear) {
      if (fl.folded || fl.finished || fl.el.style.visibility !== 'hidden') {
        setVisibility(fl.el, false);
        clearPetalTransforms(fl);
        fl.folded = false;
        fl.finished = false;
      }
      return;
    }
    setVisibility(fl.el, true);

    // Closed buds (and single-petal fillers): just pop out and swell.
    if (fl.closed) {
      const sp = clamp((t - P.appear) / P.swellDur, 0, 1);
      if (sp >= 1) {
        setTransform(fl.el, '');
      } else {
        const e = easeOutBack(sp, 1.1);
        const sc = 0.22 + 0.78 * e;
        setTransform(
          fl.el,
          `translate(${fmt(fl.ox)} ${fmt(fl.oy)}) scale(${fmt(Math.max(0.02, sc))}) translate(${fmt(-fl.ox)} ${fmt(-fl.oy)})`,
        );
      }
      return;
    }

    if (t < P.bloomStart) {
      // Folded bud that swells, then waits for its turn to open.
      const sp = clamp((t - P.appear) / P.swellDur, 0, 1);
      if (sp >= 1 && fl.folded) return;
      const swell = 0.12 + 0.88 * easeOutCubic(sp);
      for (const pt of fl.petals) {
        const key = sp >= 1 ? 'folded' : `swell:${fmt(swell)}`;
        if (pt.prevKey === key) continue;
        pt.prevKey = key;
        const sx = pt.sx0 * swell;
        const sy = pt.sy0 * swell;
        setTransform(
          pt.el,
          `translate(${fmt(pt.baseX)} ${fmt(pt.baseY)}) rotate(${fmt(fl.budDeg)}) scale(${fmt(sx)} ${fmt(sy)}) rotate(${fmt(-pt.baseDeg)}) translate(${fmt(-pt.baseX)} ${fmt(-pt.baseY)})`,
        );
      }
      if (fl.centerEl) fl.centerEl.style.visibility = 'hidden';
      fl.folded = sp >= 1;
      fl.finished = false;
      return;
    }

    const p = clamp((t - P.bloomStart) / P.bloomDur, 0, 1);
    if (p >= 1) {
      if (!fl.finished) {
        clearPetalTransforms(fl, true);
        fl.finished = true;
        fl.folded = false;
      }
      return;
    }
    fl.folded = false;
    fl.finished = false;

    for (const pt of fl.petals) {
      const qs = clamp((p - pt.delay) / (1 - pt.delay), 0, 1);
      if (qs >= 1) {
        if (pt.prevKey !== 'done') {
          setTransform(pt.el, '');
          pt.prevKey = 'done';
        }
        continue;
      }
      const qr = easeOutCubic(qs);
      const qb = easeOutBack(qs, 1.22);
      const sx = pt.sx0 + (1 - pt.sx0) * qb;
      const sy = pt.sy0 + (1 - pt.sy0) * qb;
      const rot = pt.deltaDeg * (1 - qr);
      const tr = `translate(${fmt(pt.baseX)} ${fmt(pt.baseY)}) rotate(${fmt(fl.budDeg + rot)}) scale(${fmt(Math.max(0.02, sx))} ${fmt(Math.max(0.02, sy))}) rotate(${fmt(-pt.baseDeg)}) translate(${fmt(-pt.baseX)} ${fmt(-pt.baseY)})`;
      if (pt.prevKey !== tr) {
        pt.prevKey = tr;
        setTransform(pt.el, tr);
      }
    }

    if (fl.centerEl) {
      const cs = clamp((p - 0.5) / 0.5, 0, 1);
      if (cs <= 0) {
        fl.centerEl.style.visibility = 'hidden';
      } else if (cs >= 1) {
        fl.centerEl.style.visibility = 'visible';
        setTransform(fl.centerEl, '');
      } else {
        fl.centerEl.style.visibility = 'visible';
        const sc = Math.max(0.02, easeOutBack(cs, 1.6));
        setTransform(
          fl.centerEl,
          `translate(${fmt(fl.hx)} ${fmt(fl.hy)}) scale(${fmt(sc)}) translate(${fmt(-fl.hx)} ${fmt(-fl.hy)})`,
        );
      }
    }
  }

  function applySprout(sp, t) {
    const S = sp.s;
    if (t < S.appear || t >= S.fadeEnd) {
      if (sp.state !== 0) {
        sp.el.style.visibility = 'hidden';
        sp.el.style.opacity = '0';
        sp.state = 0;
      }
      return;
    }
    const p = clamp((t - S.appear) / S.growDur, 0, 1);
    const fade = clamp((t - S.fadeStart) / (S.fadeEnd - S.fadeStart), 0, 1);
    const grow = 0.08 + 0.92 * easeOutBack(p, 1.3);
    const sc = S.scale * grow * (1 + 0.12 * fade);
    setVisibility(sp.el, true);
    sp.el.style.opacity = fmt(1 - fade);
    setTransform(
      sp.el,
      `translate(${sp.baseX} ${sp.baseY}) rotate(${fmt(sp.tiltDeg)}) scale(${fmt(Math.max(0.01, sc))})`,
    );
    sp.state = 2;
  }

  function applyStray(st, t) {
    const p = clamp((t - st.appear) / st.duration, 0, 1);
    if (p <= 0) {
      if (st.state !== 0) {
        st.el.style.visibility = 'hidden';
        st.el.style.opacity = '0';
        st.state = 0;
      }
      return;
    }
    if (p >= 1) {
      if (st.state !== 3) {
        st.el.style.visibility = 'visible';
        st.el.style.opacity = '';
        st.state = 3;
      }
      return;
    }
    st.el.style.visibility = 'visible';
    st.el.style.opacity = fmt(easeOutCubic(p));
    st.state = 2;
  }

  /* ---------- Clock & public API ---------- */

  let currentTime = 0;
  let playing = false;
  let rafId = 0;
  let lastNow = 0;
  let autoplayTimer = 0;
  let destroyed = false;

  function apply(t) {
    const tt = clamp(t, 0, duration);
    currentTime = tt;
    for (const v of vineRefs) applyVine(v, tt);
    for (const l of leafRefs) applyLeaf(l, tt);
    for (const fl of flowerRefs) applyFlower(fl, tt);
    for (const b of budRefs) applyFlower(b, tt);
    for (const sp of sproutRefs) applySprout(sp, tt);
    for (const st of strayRefs) applyStray(st, tt);
    if (onUpdate) onUpdate(tt, duration);
  }

  function getState() {
    return { playing, time: currentTime, duration, finished: currentTime >= duration - 1e-4 };
  }

  function emitState() {
    if (onState) onState(getState());
  }

  function frame(now) {
    if (!playing || destroyed) return;
    const dt = Math.min(0.08, Math.max(0, (now - lastNow) / 1000));
    lastNow = now;
    const next = currentTime + dt;
    if (next >= duration) {
      apply(duration);
      playing = false;
      rafId = 0;
      emitState();
      return;
    }
    apply(next);
    rafId = requestAnimationFrame(frame);
  }

  function play() {
    if (destroyed || playing) return;
    if (currentTime >= duration - 1e-4) apply(0);
    playing = true;
    lastNow = performance.now();
    emitState();
    rafId = requestAnimationFrame(frame);
  }

  function pause() {
    if (!playing) return;
    playing = false;
    if (rafId) cancelAnimationFrame(rafId);
    rafId = 0;
    emitState();
  }

  function toggle() {
    if (playing) pause();
    else play();
  }

  function seek(t) {
    if (destroyed) return;
    if (playing) {
      playing = false;
      if (rafId) cancelAnimationFrame(rafId);
      rafId = 0;
    }
    apply(t);
    emitState();
  }

  function replay() {
    if (destroyed) return;
    if (playing) {
      playing = false;
      if (rafId) cancelAnimationFrame(rafId);
      rafId = 0;
    }
    apply(0);
    play();
  }

  function destroy() {
    destroyed = true;
    playing = false;
    if (rafId) cancelAnimationFrame(rafId);
    if (autoplayTimer) clearTimeout(autoplayTimer);
    rafId = 0;
    autoplayTimer = 0;
    if (sproutsLayer.parentNode) sproutsLayer.parentNode.removeChild(sproutsLayer);
  }

  // Start in the fully hidden state (no flash of finished artwork).
  apply(0);

  return {
    play,
    pause,
    toggle,
    seek,
    replay,
    destroy,
    getState,
    apply,
    emitState,
    get duration() {
      return duration;
    },
    scheduleAutoplay(delay = 450) {
      if (autoplayTimer) clearTimeout(autoplayTimer);
      autoplayTimer = window.setTimeout(() => {
        autoplayTimer = 0;
        if (!destroyed && currentTime < 0.02) play();
      }, delay);
    },
  };
}
