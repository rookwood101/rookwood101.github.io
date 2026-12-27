import opentype from 'opentype.js';
import { buildGlyphModel, sanitizeName } from './glyphs.js';
import { buildScaffold } from './algorithm.js';
import { buildOrnament } from './ornament.js';
import { renderSvg } from './render.js';
import { makeRng } from './rng.js';

const INITIAL_NAME = 'Alex Sadler';
const DEFAULT_SEED = 1;
const CANVAS = { width: 1200, height: 860 };
const DILATE = 8;

const $ = (id) => document.getElementById(id);
const els = {
  art: $('art'),
  form: $('nameForm'),
  nameInput: $('nameInput'),
  regrowBtn: $('regrowBtn'),
  shuffleBtn: $('shuffleBtn'),
  downloadBtn: $('downloadBtn'),
  status: $('status'),
  statFlowers: $('statFlowers'),
  statLeaves: $('statLeaves'),
  statBuds: $('statBuds'),
  statVines: $('statVines'),
  captionName: $('captionName'),
  captionNo: $('captionNo'),
  body: document.body,
};

let font = null;
let busy = false;
let current = null;

function randomSeed(exclude) {
  for (let i = 0; i < 8; i++) {
    const arr = new Uint32Array(1);
    crypto.getRandomValues(arr);
    const seed = 1 + (arr[0] % 999999);
    if (seed !== exclude) return seed;
  }
  return ((exclude ?? 0) + 7919) % 999999 + 1;
}

function parseSeed(raw) {
  const n = Number.parseInt(raw ?? '', 10);
  return Number.isFinite(n) && n > 0 ? Math.min(n, 99999999) : null;
}

function headlineCase(text) {
  return text
    .toLowerCase()
    .replace(/(^|[\s\-'])(\p{L})/gu, (m, a, b) => a + b.toUpperCase());
}

function prepareName(raw) {
  const upper = sanitizeName(raw);
  let out = '';
  let skipped = 0;
  for (const ch of upper) {
    if (ch === ' ') {
      out += ' ';
      continue;
    }
    let index = 0;
    try {
      index = font.charToGlyphIndex(ch);
    } catch (err) {
      index = 0;
    }
    if (index > 0) out += ch;
    else skipped++;
  }
  out = out.replace(/\s+/g, ' ').trim().slice(0, 28).trim();
  return { text: out || 'ALEX SADLER', skipped };
}

function setBusy(value, message) {
  busy = value;
  els.body.classList.toggle('is-working', value);
  els.regrowBtn.disabled = value || !font;
  els.shuffleBtn.disabled = value || !font;
  els.downloadBtn.disabled = value || !current;
  if (message) setStatus(message);
}

function setStatus(message, isError = false) {
  els.status.textContent = message;
  els.status.classList.toggle('is-error', isError);
}

function plural(n, one, many) {
  return `${n} ${n === 1 ? one : many}`;
}

function applyResult(result, updateUrl) {
  const { name, seed, model, scaffold, ornament, svg, skipped } = result;
  const no = String(seed).padStart(4, '0');

  els.art.innerHTML = svg;
  els.art.setAttribute('aria-busy', 'false');
  els.nameInput.value = name;
  els.captionName.textContent = name;
  els.captionNo.textContent = `No. ${no}`;
  els.statFlowers.textContent = ornament.flowers.length;
  els.statLeaves.textContent = ornament.leaves.length;
  els.statBuds.textContent = ornament.buds.length;
  els.statVines.textContent = ornament.vines.length;
  document.title = `${headlineCase(name)} in bloom — Fleuron`;

  current = { ...result, patternNo: no };
  window.__floral = current;

  const parts = [
    plural(ornament.flowers.length, 'blossom', 'blossoms'),
    plural(ornament.leaves.length, 'leaf', 'leaves'),
    plural(ornament.buds.length, 'bud', 'buds'),
  ].join(', ');
  let msg = `Planted ${parts} from ${scaffold.stats.nodes} corners.`;
  if (skipped > 0) {
    msg += ` ${plural(skipped, 'character was', 'characters were')} left out — Fraunces doesn’t include ${skipped === 1 ? 'it' : 'them'}.`;
  }
  setStatus(msg, false);

  if (updateUrl) {
    const url = `${location.pathname}?name=${encodeURIComponent(name)}&seed=${seed}`;
    history.replaceState(null, '', url);
  }
}

function generate({ rawName, seed, updateUrl = true, delay = 20 }) {
  if (busy || !font) return;
  const prepared = prepareName(rawName);
  els.art.setAttribute('aria-busy', 'true');
  setBusy(true, 'Planting a new pattern…');
  window.setTimeout(() => {
    try {
      const model = buildGlyphModel(font, prepared.text, CANVAS);
      const scaffold = buildScaffold(model, makeRng(prepared.text, seed, 'scaffold'));
      const ornament = buildOrnament(scaffold, makeRng(prepared.text, seed, 'ornament'), model);
      const svg = renderSvg(model, ornament, { dilate: DILATE });
      applyResult(
        { name: prepared.text, seed, model, scaffold, ornament, svg, skipped: prepared.skipped },
        updateUrl,
      );
    } catch (err) {
      console.error(err);
      els.art.setAttribute('aria-busy', 'false');
      setStatus('That pattern failed to grow. Try another name or press New pattern.', true);
    } finally {
      setBusy(false);
    }
    if (!current) els.downloadBtn.disabled = true;
  }, delay);
}

function downloadSvg() {
  if (!current) return;
  const slug =
    current.name
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '') || 'floral-name';
  const blob = new Blob([`<?xml version="1.0" encoding="UTF-8"?>\n${current.svg}`], {
    type: 'image/svg+xml;charset=utf-8',
  });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `${slug}-floral-${current.patternNo}.svg`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1500);
  setStatus(`Saved ${a.download}.`);
}

function bindEvents() {
  els.form.addEventListener('submit', (e) => {
    e.preventDefault();
    generate({ rawName: els.nameInput.value, seed: randomSeed(current?.seed) });
  });
  els.shuffleBtn.addEventListener('click', () => {
    generate({ rawName: els.nameInput.value || current?.name || INITIAL_NAME, seed: randomSeed(current?.seed) });
  });
  els.downloadBtn.addEventListener('click', downloadSvg);
}

async function init() {
  bindEvents();
  setBusy(true, 'Waking the garden…');
  try {
    const res = await fetch('assets/Fraunces-BlackSoft.ttf');
    if (!res.ok) throw new Error(`Typeface request failed (${res.status})`);
    font = opentype.parse(await res.arrayBuffer());
  } catch (err) {
    console.error(err);
    els.art.innerHTML =
      '<div class="art-error"><strong>The typeface could not be loaded.</strong><span>Serve this folder over HTTP and reload the page.</span></div>';
    setBusy(false);
    setStatus('Could not load the typeface. Serve the folder over HTTP (for example: python3 -m http.server) and reload.', true);
    return;
  }

  const params = new URLSearchParams(location.search);
  const nameFromUrl = params.get('name') || INITIAL_NAME;
  const seed = parseSeed(params.get('seed')) ?? DEFAULT_SEED;
  setBusy(false);
  // Delay one frame so the busy state is painted before the synchronous work.
  generate({ rawName: nameFromUrl, seed, updateUrl: true, delay: 30 });
}

init();
