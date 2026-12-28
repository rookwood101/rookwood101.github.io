# Fleuron — a name, in bloom

**Live:** [rookwood101.github.io](https://rookwood101.github.io/)

Non-overlapping procedural floral lettering in pure vector SVG, generated in the browser. A name is planted letter by letter with the algorithm behind Lingdong Huang’s [Filling Arbitrary Shapes with Non-Overlapping Procedural Floral Patterns](https://www.media.mit.edu/projects/non-overlapping-floral-patterns/overview/) (MIT Media Lab), then dressed in an original botanical palette.

The current study shows **two unclipped edge treatments side by side**, both at **half-scale units** (4× the anchor density of the original study, so twice as many rows of plants fit into each letter):

- **Option A · Let it spill outside** — no mask, no crop. Voronoi cells at the rim are bounded by guard sites on a halo 18 px beyond the glyph, so whole flowers, leaves and vines finish outside the letters. The silhouette gets plush and letters lean into each other.
- **Option B · Tucked inside with padding** — the glyph is eroded inward by 3 px and anchors are sampled strictly inside that inset region. Guard sites on the inset boundary hold the rim, so every vine, leaf, petal and flower centre is generated whole and stays inside the padded letter. Measured minimum clearance for a vine centreline is ≈ 2.8–3.1 px from the original glyph edge; shape outlines sit ≈ 5 px inside.

![Fleuron — two unclipped floral lettering options for Alex Sadler](docs/preview.jpg)

## How it grows

1. **Lettering.** The name is set in a bundled cut of Fraunces (Black, soft, 72 pt optical size). `opentype.js` converts the glyphs to outlines; Clipper resolves overlapping variable-font contours (non-zero winding) into one clean vector shape with true counters.
2. **Plant.** Weighted Mitchell best-candidate sampling places anchors inside the working shape. Heavier anchors push candidates away, so they receive larger Voronoi cells and are reserved for flowers. A scanline occupancy grid keeps sampling fast.
3. **Frame.** A Voronoi diagram (Delaunay dual via `d3-delaunay`) gives cell corners and edges. A Voronoi of those corners plus three weighted Lloyd iterations evens out corner spacing while heavy sites keep their breathing room. Corner moves are kept only if every affected cell stays convex, and rim corners are pinned.
4. **Thread.** A least-turn walk builds a spanning forest over the corner graph, preferring shallow bends with a gentle turning bias. Each path becomes a Hobby-spline vine. For Option B, the spline tension is tightened automatically until the whole curve stays inside the padded shape.
5. **Assign.** Free vine ends either take a heavy flower cell (largest eligible cell with a comfortable neck angle) or a bud. Every remaining free cell becomes a leaf on the deepest vine edge of that cell. Leftovers become loose petals.
6. **Bloom.** Each flower fans rays from its throat to its cell boundary, keeps long hits, then fits layered Bézier petals inside the cell. Leaves follow the long axis of their pocket with a midrib and alternating side veins. Every ornament is generated whole inside its own convex Voronoi cell, so plants in neighbouring cells never overlap.
7. **Edge.** Option A puts invisible guard sites on an outward halo 18 px beyond the glyph: real cells can spill past the letters but cannot run off to the canvas edge. Option B puts guard sites on the inset boundary (3 px erosion, 3.6 px site clearance), which leaves a clean paper margin between every plant and the glyph edge. Neither option uses an SVG mask or clip path.

Each pattern is deterministic from `name + seed`. The same URL reproduces byte-identical SVG for both options, and every petal, leaf, vein and vine is a vector path — no bitmaps and no runtime network requests.

## Current stage: static study

This repository contains **Stage 1, the still artwork**, now with both edge treatments, for review. The planned Stage 2 adds growth animation on top of the same geometry and seed:

- seedlings and tiny shoots emerge,
- vines grow tip-first with leaves unfurling in sequence,
- buds swell as the vine completes each section,
- flowers bloom in staggered waves,
- the finished pattern settles.

The scene already retains what that needs: vine centerlines as cubic segments plus polylines, per-vine flower/bud attachments, leaf anchors and tips, and each petal’s base/tip. No geometry regeneration will be required.

## Try it locally

Requires Node 20+ and Python 3 (only for the tiny static server).

```bash
npm install
npm run build
npm run serve          # http://127.0.0.1:4173
```

Open the URL over HTTP; the typeface is fetched with `fetch()`, so opening `index.html` directly from the file system will not work.

### Controls

- **Your name** + **Regrow**: grow a fresh pair of patterns for the name in the field (up to 28 characters; characters missing from the font are skipped with a note).
- **New pattern**: keep the name, change the seed. Both options regrow together.
- **Download button on each plate**: save Option A or Option B as a self-contained SVG (vector paths, embedded styles and paper background, no mask or clip path).
- **URL state**: `?name=Alex%20Sadler&seed=1` — share or reload to reproduce both patterns.

The default landing uses seed `1` for “Alex Sadler”. The page ships pre-built (`assets/app.js`), so GitHub Pages serves it straight from the repository root with no build step.

## Verify

```bash
npm test               # geometry, containment, determinism and speed sweep for both options
npm run check:page     # end-to-end in headless Chromium, including mobile/tablet layout + SVG downloads
```

`npm test` runs 11 seeded cases (eight for “Alex Sadler” plus other name lengths) through the full pipeline and checks that, for both options:

- every cell anchor and cell vertex stays inside its working shape (outer halo for A, inset glyph for B),
- no SVG mask or clip path is used and no invalid numbers appear,
- every assigned flower / bud / loose-petal cell receives its ornament,
- every leaf, petal, loose petal and flower centre stays inside its own cell,
- for Option B, every petal/leaf/centre point stays at least 3.8 px inside the glyph (plus centre radius) and every vine centreline at least 2.4 px inside; measured minimums are ≈ 5 px and ≈ 3 px respectively,
- nothing touches the canvas edge, and
- the same name + seed produces byte-identical SVG for both options while different seeds produce different art.

`npm run check:page` starts its own local server, opens the page in Chromium at desktop, tablet and 390 px phone widths, exercises name changes, new-pattern, reload determinism, unsupported characters and both SVG downloads, and confirms there are no console errors or external requests. It needs Playwright’s headless Chromium (`npx playwright install chromium-headless-shell`).

## Project layout

```
index.html               page shell
assets/
  styles.css             page UI
  app.js                 bundled generator (built from src/)
  Fraunces-BlackSoft.ttf static cut of Fraunces (OFL)
  Fraunces-OFL.txt       font licence
  favicon.svg
src/
  main.js                page state, controls, URL, SVG downloads
  variants.js            the two edge-treatment configs + build entry
  glyphs.js              name layout, outline cleaning, inset/halo shapes, fast inside/distance helpers
  algorithm.js           sampling, guarded Voronoi cells, convex-safe relaxation, spanning forest, Hobby vines
  voronoi.js             d3-delaunay wrapper, ray casting, small linear algebra helpers
  ornament.js            leaves, flower styles, buds, loose petals, containment fitting
  render.js              SVG string rendering (no mask, no clipping)
  palette.js             botanical palette and seeded colour bags
  geom.js, rng.js        vector helpers and deterministic RNG
scripts/
  check.mjs              geometry + determinism tests for both variants
  browser-check.mjs      end-to-end page checks
docs/preview.jpg         README preview
```

## Credits

- **Algorithm:** Lingdong Huang, *Filling Arbitrary Shapes with Non-Overlapping Procedural Floral Patterns*, MIT Media Lab. Original sketches: [orntxt.dh](https://github.com/LingDong-/dither-sketches/blob/main/orntxt.dh) (font demo) and [ornalt.dh](https://github.com/LingDong-/dither-sketches/blob/main/ornalt.dh) (presets) in Dither. This is an independent JavaScript/SVG implementation of the published ideas; ornament shapes, palette, edge treatments and typesetting are original.
- **Typeface:** Fraunces by Undercase Type (Phaedra Charles, Flavia Zimbardi), SIL Open Font License 1.1. The bundled static instance is Black, `opsz 72`, `SOFT 100`, `WONK 0`, cut from the upstream variable font.
- **Runtime libraries:** `opentype.js`, `d3-delaunay` (with `delaunator` and `robust-predicates`), `clipper-lib`. Notices are in [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
