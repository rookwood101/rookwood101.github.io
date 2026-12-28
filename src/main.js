import opentype from 'opentype.js';
import { buildPaddedScene } from './variants.js';
import { createAnimator } from './animator.js';

const NAME = 'Alex Sadler';
const SEED = 1;

const $ = (id) => document.getElementById(id);
const els = {
  art: $('art'),
  playBtn: $('playBtn'),
  replayBtn: $('replayBtn'),
  timeline: $('timeline'),
  downloadBtn: $('downloadBtn'),
};

let scene = null;
let animator = null;
let draggingTimeline = false;

function formatTime(seconds) {
  const s = Math.max(0, Math.floor(seconds));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

function updatePlayButton(state) {
  const { playing, finished } = state;
  els.playBtn.dataset.state = playing ? 'playing' : finished ? 'ended' : 'paused';
  const label = playing ? 'Pause animation' : finished ? 'Replay animation' : 'Play animation';
  els.playBtn.setAttribute('aria-label', label);
  els.playBtn.title = playing ? 'Pause' : finished ? 'Replay' : 'Play';
}

function setControlsEnabled(enabled) {
  els.playBtn.disabled = !enabled;
  els.replayBtn.disabled = !enabled;
  els.timeline.disabled = !enabled;
  els.downloadBtn.disabled = !enabled;
}

function downloadFinalSvg() {
  if (!scene) return;
  const blob = new Blob([`<?xml version="1.0" encoding="UTF-8"?>\n${scene.svg}`], {
    type: 'image/svg+xml;charset=utf-8',
  });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = 'alex-sadler-floral.svg';
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1500);
}

function bindEvents() {
  els.playBtn.addEventListener('click', () => {
    if (animator) animator.toggle();
  });
  els.replayBtn.addEventListener('click', () => {
    if (animator) animator.replay();
  });
  els.downloadBtn.addEventListener('click', downloadFinalSvg);

  els.timeline.addEventListener('pointerdown', () => {
    draggingTimeline = true;
  });
  const endDrag = () => {
    draggingTimeline = false;
  };
  els.timeline.addEventListener('pointerup', endDrag);
  els.timeline.addEventListener('pointercancel', endDrag);
  els.timeline.addEventListener('change', endDrag);
  els.timeline.addEventListener('input', () => {
    if (animator) animator.seek(Number(els.timeline.value));
  });
  // Keyboard adjustments don't fire pointer events; pause + seek just like a drag.
  els.timeline.addEventListener('keydown', () => {
    draggingTimeline = true;
  });
  els.timeline.addEventListener('keyup', endDrag);

  document.addEventListener('visibilitychange', () => {
    if (document.hidden && animator) animator.pause();
  });
}

async function init() {
  bindEvents();
  setControlsEnabled(false);
  try {
    const res = await fetch('assets/Fraunces-BlackSoft.ttf');
    if (!res.ok) throw new Error(`Typeface request failed (${res.status})`);
    const font = opentype.parse(await res.arrayBuffer());
    scene = buildPaddedScene(font, NAME, SEED);
  } catch (err) {
    console.error(err);
    els.art.innerHTML = '';
    return;
  }

  els.art.innerHTML = scene.svg;
  els.art.setAttribute('aria-busy', 'false');
  const svg = els.art.querySelector('svg');
  els.timeline.max = String(scene.plan.duration);
  els.timeline.value = '0';

  animator = createAnimator({
    svg,
    scene: scene.ornament,
    plan: scene.plan,
    onUpdate(t) {
      if (!draggingTimeline) els.timeline.value = t.toFixed(2);
      els.timeline.setAttribute('aria-valuetext', `${formatTime(t)} of ${formatTime(scene.plan.duration)}`);
    },
    onState: updatePlayButton,
  });

  window.__floral = {
    name: scene.name,
    seed: scene.seed,
    model: scene.model,
    scaffold: scene.scaffold,
    ornament: scene.ornament,
    plan: scene.plan,
    svg: scene.svg,
    animator,
    timings: scene.timings,
  };
  window.__floralAnimator = animator;

  setControlsEnabled(true);
  const reduceMotion = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  if (reduceMotion) {
    animator.seek(scene.plan.duration);
  } else {
    animator.scheduleAutoplay(450);
  }
}

init();
