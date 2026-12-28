import opentype from 'opentype.js';
import { sanitizeName } from './glyphs.js';
import { buildVariants, VARIANT_KEYS, VARIANT_CONFIG } from './variants.js';

const INITIAL_NAME = 'Alex Sadler';
const DEFAULT_SEED = 1;

const $ = (id) => document.getElementById(id);
const els = {
  body: document.body,
  form: $('nameForm'),
  nameInput: $('nameInput'),
  regrowBtn: $('regrowBtn'),
  shuffleBtn: $('shuffleBtn'),
  status: $('status'),
  arts: { spill: $('artA'), padded: $('artB') },
  captionNames: { spill: $('captionNameA'), padded: $('captionNameB') },
  captionNos: { spill: $('captionNoA'), padded: $('captionNoB') },
  downloads: { spill: $('downloadA'), padded: $('downloadB') },
  stats: {
    spill: {
      flowers: $('statFlowersA'),
      leaves: $('statLeavesA'),
      buds: $('statBudsA'),
      vines: $('statVinesA'),
    },
    padded: {
      flowers: $('statFlowersB'),
      leaves: $('statLeavesB'),
      buds: $('statBudsB'),
      vines: $('statVinesB'),
    },
  },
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
  return (((exclude ?? 0) + 7919) % 999999) + 1;
}

function parseSeed(raw) {
  const n = Number.parseInt(raw ?? '', 10);
  return Number.isFinite(n) && n > 0 ? Math.min(n, 99999999) : null;
}

function headlineCase(text) {
  return text.toLowerCase().replace(/(^|[\s\-'])(\p{L})/gu, (m, a, b) => a + b.toUpperCase());
}

function slugify(text) {
  return (
    text
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '') || 'floral-name'
  );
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

function setStatus(message, isError = false) {
  els.status.textContent = message;
  els.status.classList.toggle('is-error', isError);
}

function setBusy(value, message) {
  busy = value;
  els.body.classList.toggle('is-working', value);
  els.regrowBtn.disabled = value || !font;
  els.shuffleBtn.disabled = value || !font;
  for (const key of VARIANT_KEYS) els.downloads[key].disabled = value || !current;
  for (const key of VARIANT_KEYS) els.arts[key].setAttribute('aria-busy', String(value));
  if (message) setStatus(message);
}

function plural(n, one, many) {
  return `${n} ${n === 1 ? one : many}`;
}

function applyResult(result, updateUrl) {
  const { name, seed, skipped } = result;
  const variants = { spill: result.spill, padded: result.padded };
  const patternNo = String(seed).padStart(4, '0');

  for (const key of VARIANT_KEYS) {
    const v = variants[key];
    const cfg = VARIANT_CONFIG[key];
    els.arts[key].innerHTML = v.svg;
    els.arts[key].setAttribute('aria-busy', 'false');
    els.captionNames[key].textContent = name;
    els.captionNos[key].textContent = `No. ${patternNo}`;
    const cells = els.stats[key];
    cells.flowers.textContent = v.counts.flowers;
    cells.leaves.textContent = v.counts.leaves;
    cells.buds.textContent = v.counts.buds;
    cells.vines.textContent = v.counts.vines;
    v.letter = cfg.letter;
  }

  els.nameInput.value = name;
  document.title = `${headlineCase(name)} in bloom — Fleuron`;

  current = { ...result, variants, patternNo };
  window.__floral = {
    name,
    seed,
    patternNo,
    model: result.model,
    timings: result.timings,
    variants,
  };

  const a = variants.spill.counts;
  const b = variants.padded.counts;
  let msg = `Pattern No. ${patternNo} planted — A: ${plural(a.flowers, 'blossom', 'blossoms')} & ${plural(a.leaves, 'leaf', 'leaves')}; B: ${plural(b.flowers, 'blossom', 'blossoms')} & ${plural(b.leaves, 'leaf', 'leaves')}, all inside.`;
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
  setBusy(true, 'Planting both options — this takes a few seconds at 50% scale…');
  window.setTimeout(() => {
    try {
      const result = buildVariants(font, prepared.text, seed);
      applyResult({ ...result, skipped: prepared.skipped }, updateUrl);
    } catch (err) {
      console.error(err);
      setStatus('That pattern failed to grow. Try another name or press New pattern.', true);
    } finally {
      setBusy(false);
      if (!current) for (const key of VARIANT_KEYS) els.arts[key].setAttribute('aria-busy', 'false');
    }
  }, delay);
}

function downloadSvg(key) {
  if (!current) return;
  const variant = current.variants[key];
  const filename = `${slugify(current.name)}-${key === 'spill' ? 'spill' : 'padded'}-${current.patternNo}.svg`;
  const blob = new Blob([`<?xml version="1.0" encoding="UTF-8"?>\n${variant.svg}`], {
    type: 'image/svg+xml;charset=utf-8',
  });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1500);
  setStatus(`Saved Option ${VARIANT_CONFIG[key].letter} as ${filename}.`);
}

function bindEvents() {
  els.form.addEventListener('submit', (e) => {
    e.preventDefault();
    generate({ rawName: els.nameInput.value, seed: randomSeed(current?.seed) });
  });
  els.shuffleBtn.addEventListener('click', () => {
    generate({
      rawName: els.nameInput.value || current?.name || INITIAL_NAME,
      seed: randomSeed(current?.seed),
    });
  });
  for (const key of VARIANT_KEYS) {
    els.downloads[key].addEventListener('click', () => downloadSvg(key));
  }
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
    for (const key of VARIANT_KEYS) {
      els.arts[key].innerHTML =
        '<div class="art-error"><strong>The typeface could not be loaded.</strong><span>Serve this folder over HTTP and reload the page.</span></div>';
    }
    setBusy(false);
    setStatus(
      'Could not load the typeface. Serve the folder over HTTP (for example: python3 -m http.server) and reload.',
      true,
    );
    return;
  }

  const params = new URLSearchParams(location.search);
  const nameFromUrl = params.get('name') || INITIAL_NAME;
  const seed = parseSeed(params.get('seed')) ?? DEFAULT_SEED;
  setBusy(false);
  generate({ rawName: nameFromUrl, seed, updateUrl: true, delay: 30 });
}

init();
