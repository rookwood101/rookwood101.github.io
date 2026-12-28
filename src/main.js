import opentype from 'opentype.js';
import { buildPaddedScene } from './variants.js';
import { createAnimator } from './animator.js';
import { normalizeBloomMode } from './growth.js';

const NAME = 'Alex Sadler';
const SEED = 1;

// Bloom timing is switchable without a rebuild:
//   default (no query)  → flowers bloom soon after their own vine arrives
//   ?bloom=end          → wait for every vine, then bloom in one final wave
//   ?bloom=per-vine     → force the per-vine behaviour explicitly
const DEFAULT_BLOOM_MODE = 'per-vine';

const $ = (id) => document.getElementById(id);
const els = { art: $('art') };

let scene = null;
let animator = null;

function resolveBloomMode() {
  const fromQuery = new URLSearchParams(window.location.search).get('bloom');
  return fromQuery ? normalizeBloomMode(fromQuery) : DEFAULT_BLOOM_MODE;
}

async function init() {
  const bloomMode = resolveBloomMode();
  document.addEventListener('visibilitychange', () => {
    if (document.hidden && animator) animator.pause();
  });

  try {
    const res = await fetch('assets/Fraunces-BlackSoft.ttf');
    if (!res.ok) throw new Error(`Typeface request failed (${res.status})`);
    const font = opentype.parse(await res.arrayBuffer());
    scene = buildPaddedScene(font, NAME, SEED, { bloomMode });
  } catch (err) {
    console.error(err);
    els.art.innerHTML = '';
    els.art.setAttribute('aria-busy', 'false');
    return;
  }

  els.art.innerHTML = scene.svg;
  els.art.setAttribute('aria-busy', 'false');
  const svg = els.art.querySelector('svg');

  animator = createAnimator({
    svg,
    scene: scene.ornament,
    plan: scene.plan,
  });

  window.__floral = {
    name: scene.name,
    seed: scene.seed,
    bloomMode: scene.plan.bloomMode,
    model: scene.model,
    scaffold: scene.scaffold,
    ornament: scene.ornament,
    plan: scene.plan,
    svg: scene.svg,
    animator,
    timings: scene.timings,
  };
  window.__floralAnimator = animator;

  const reduceMotion = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  if (reduceMotion) {
    animator.seek(scene.plan.duration);
  } else {
    animator.scheduleAutoplay(450);
  }
}

init();
