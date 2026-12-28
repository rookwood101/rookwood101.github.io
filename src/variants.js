import { buildGlyphModel, buildInnerShape, buildOuterShape } from './glyphs.js';
import { buildScaffold } from './algorithm.js';
import { buildOrnament } from './ornament.js';
import { renderSvg } from './render.js';
import { makeRng } from './rng.js';
import { buildGrowthPlan } from './growth.js';

export const CANVAS = { width: 1200, height: 860 };

/**
 * The two edge treatments compared on the page. Both use the same 50% unit
 * scale (4x the original anchor density) and the same palette.
 */
export const VARIANT_CONFIG = {
  spill: {
    key: 'spill',
    letter: 'A',
    name: 'Let it spill outside',
    short: 'Unclipped',
    halo: 18, // px the outermost guard sites sit beyond the glyph
    scaffold: {
      guards: true,
      guardSpacing: 3.0,
      siteClearance: 0.8,
      edgeMode: 'all',
    },
    strokeScale: 0.5,
  },
  padded: {
    key: 'padded',
    letter: 'B',
    name: 'Tucked inside with padding',
    short: 'Padded inside',
    padding: 3, // px the inner sampling region is inset from the glyph
    scaffold: {
      guards: true,
      guardSpacing: 6.8,
      siteClearance: 3.6,
      edgeMode: 'all',
      leftTurn: Math.PI * 0.55,
      rightTurn: Math.PI * 0.52,
      budChance: 0.42,
      constrainVines: true,
    },
    strokeScale: 0.5,
  },
};

export const VARIANT_KEYS = ['spill', 'padded'];

/**
 * Build only the padded (Option B) scene plus its growth timeline. This is
 * what the live page uses.
 */
export function buildPaddedScene(font, name, seed, planOptions = {}) {
  const t0 = performance.now();
  const cfg = VARIANT_CONFIG.padded;
  const model = buildGlyphModel(font, name, CANVAS);
  const inner = buildInnerShape(model, cfg.padding);
  const scaffold = buildScaffold(inner, makeRng(model.text, seed, 'B', 'scaffold'), {
    ...cfg.scaffold,
  });
  const ornament = buildOrnament(scaffold, makeRng(model.text, seed, 'B', 'ornament'));
  const plan = buildGrowthPlan(scaffold, ornament, model, seed, planOptions);
  const svg = renderSvg(model, ornament, {
    strokeScale: cfg.strokeScale,
    title: `${model.text} — botanical lettering in bloom`,
    description:
      'Animated floral lettering: flowers, leaves and vines grow from seedlings and bloom inside padded letterforms.',
  });
  return {
    name: model.text,
    seed,
    model,
    shape: inner,
    scaffold,
    ornament,
    plan,
    svg,
    counts: { ...ornament.counts },
    timings: { total: performance.now() - t0 },
  };
}

/**
 * Build both edge variants for one name + seed. The lettering model is shared;
 * each variant has its own scaffold, ornament set and SVG.
 */
export function buildVariants(font, name, seed) {
  const t0 = performance.now();
  const model = buildGlyphModel(font, name, CANVAS);
  const outer = buildOuterShape(model, VARIANT_CONFIG.spill.halo);
  const inner = buildInnerShape(model, VARIANT_CONFIG.padded.padding);
  const tLayout = performance.now();

  const spillCfg = VARIANT_CONFIG.spill;
  const spillScaffold = buildScaffold(model, makeRng(model.text, seed, 'A', 'scaffold'), {
    ...spillCfg.scaffold,
    guardShape: outer,
  });
  const spillOrnament = buildOrnament(spillScaffold, makeRng(model.text, seed, 'A', 'ornament'));
  const spillSvg = renderSvg(model, spillOrnament, {
    strokeScale: spillCfg.strokeScale,
    title: `${model.text} — Option A, let it spill`,
    description:
      'Botanical lettering where whole flowers, leaves and vines finish outside the letter outlines. Nothing is clipped.',
  });

  const paddedCfg = VARIANT_CONFIG.padded;
  const paddedScaffold = buildScaffold(inner, makeRng(model.text, seed, 'B', 'scaffold'), {
    ...paddedCfg.scaffold,
  });
  const paddedOrnament = buildOrnament(paddedScaffold, makeRng(model.text, seed, 'B', 'ornament'));
  const paddedSvg = renderSvg(model, paddedOrnament, {
    strokeScale: paddedCfg.strokeScale,
    title: `${model.text} — Option B, padded inside`,
    description:
      'Botanical lettering inset inside an eroded copy of the letterforms. Every flower, leaf and vine is complete and padded from the edge.',
  });

  const spill = {
    key: 'spill',
    model,
    shape: outer,
    scaffold: spillScaffold,
    ornament: spillOrnament,
    svg: spillSvg,
    counts: { ...spillOrnament.counts },
  };
  const padded = {
    key: 'padded',
    model,
    shape: inner,
    scaffold: paddedScaffold,
    ornament: paddedOrnament,
    svg: paddedSvg,
    counts: { ...paddedOrnament.counts },
  };

  return {
    name: model.text,
    seed,
    model,
    spill,
    padded,
    timings: { layout: tLayout - t0, total: performance.now() - t0 },
  };
}
