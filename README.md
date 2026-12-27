# Fleuron — a name, in bloom

**Live:** [rookwood101.github.io](https://rookwood101.github.io/)

Non-overlapping procedural floral lettering in pure vector SVG, generated in the browser. A name is planted letter by letter with the algorithm behind Lingdong Huang’s [Filling Arbitrary Shapes with Non-Overlapping Procedural Floral Patterns](https://www.media.mit.edu/projects/non-overlapping-floral-patterns/overview/) (MIT Media Lab), then dressed in an original botanical palette.

![Fleuron — Alex Sadler in bloom](docs/preview.jpg)

## How it grows

1. **Lettering.** The name is set in a bundled cut of Fraunces (Black, soft, 72pt optical size), converted to linked vector anchors by `opentype.js`.
2. **Plant.** Weighted Mitchell best-candidate sampling places anchors inside the letters. Heavier anchors push candidates away, so they receive larger Voronoi cells and are reserved for flowers.
3. **Frame.** A Voronoi diagram (Delaunay dual via `d3-delaunay`) gives cell corners and edges. A Voronoi of those corners plus three weighted Lloyd iterations evens out corner spacing while heavy sites keep their breathing room. Anchors on boundary cells move to the centroid of the part of their cell inside the glyph.
4. **Thread.** A least-turn depth-first walk builds a spanning forest over the corner graph, preferring shallow bends with a gentle turning bias. Each path becomes a Hobby spline vine. Heavy cells are the roots and terminals of paths.
5. **Assign.** Free vine ends either take a heavy flower cell (largest eligible cell with a comfortable neck angle) or a bud. Every remaining free cell becomes a leaf on the deepest vine edge of that cell. Any leftovers become loose petals.
6. **Bloom.** Each flower fan-casts rays from its throat to its cell boundary, keeps long hits, then fits layered Bézier petals (`makePetal`-style three-curve blades) inside the cell. Leaves follow the long axis of their pocket with a midrib and alternating side veins. Flowers that touch the edge of a letter are also fitted inside the glyph silhouette.
7. **Silhouette.** The full pattern plane is masked by the exact letter outlines, including counters, so the edges are crisp at any zoom. Every ornament is contained in its own Voronoi cell, so leaves and blooms from neighbouring cells never overlap.

Each pattern is deterministic from `name + seed`. The same URL always reproduces the same byte-identical SVG, and every petal, leaf, vein and vine is a vector path — no bitmaps and no runtime network requests.

## Current stage: static study

This repository currently contains **Stage 1, the still artwork**, for review. The planned Stage 2 adds growth animation on top of the same geometry and seed:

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

- **Your name** + **Regrow**: grow a fresh pattern for the name in the field (up to 28 characters; characters missing from the font are skipped with a note).
- **New pattern**: keep the name, change the seed.
- **Download SVG**: save the current artwork as a self-contained SVG (vector paths, embedded styles, mask and paper background).
- **URL state**: `?name=Alex%20Sadler&seed=1` — share or reload to reproduce a pattern.

The default landing uses seed `1` for “Alex Sadler”. The page ships pre-built (`assets/app.js`), so GitHub Pages serves it straight from the repository root with no build step.

## Verify

```bash
npm test               # geometry, containment, determinism and speed sweep
npm run check:page     # end-to-end in headless Chromium, including mobile layout + SVG download
```

`npm test` runs 15 seeded cases through the full pipeline and checks that:

- every Voronoi anchor is inside the letters and cells do not overlap,
- every heavy/bud/petal cell receives its ornament,
- every leaf, petal and flower centre stays inside its own cell,
- boundary-cell flowers stay inside the glyph, and
- the same name + seed produces byte-identical SVG (and a different seed does not).

`npm run check:page` starts its own local server, opens the page in Chromium at desktop and 390px phone widths, exercises the name field, new-pattern and download flows, verifies the shareable URL reproduces identical DOM, and confirms there are no console errors or external requests. It needs Playwright’s headless Chromium (`npx playwright install chromium-headless-shell`).

For a quick still without launching the page:

```bash
npm run preview -- "Alex Sadler" 1 /tmp/preview 8
# arguments: name, seed, output prefix, letter-mask dilation, optional density
```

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
  main.js                page state, controls, URL, SVG download
  glyphs.js              name layout, outline flattening, point-in-polygon
  algorithm.js           sampling, Voronoi, corner relaxation, spanning forest, Hobby vines
  voronoi.js             d3-delaunay wrapper, ray casting, small linear algebra helpers
  ornament.js            leaves, flower styles, buds, loose petals, containment fitting
  render.js              SVG string rendering + letter mask
  palette.js             botanical palette and seeded colour bags
  geom.js, rng.js        vector helpers and deterministic RNG
scripts/
  check.mjs              geometry + determinism tests
  browser-check.mjs      end-to-end page checks
  preview.mjs            CLI still preview (SVG + PNG)
docs/preview.jpg         README preview
```

## Credits

- **Algorithm:** Lingdong Huang, *Filling Arbitrary Shapes with Non-Overlapping Procedural Floral Patterns*, MIT Media Lab. Original sketches: [orntxt.dh](https://github.com/LingDong-/dither-sketches/blob/main/orntxt.dh) (font demo) and [ornalt.dh](https://github.com/LingDong-/dither-sketches/blob/main/ornalt.dh) (presets) in Dither. This is an independent JavaScript/SVG implementation of the published ideas; ornament shapes, palette and typesetting are original.
- **Typeface:** Fraunces by Undercase Type (Phaedra Charles, Flavia Zimbardi), SIL Open Font License 1.1. The bundled static instance is Black, `opsz 72`, `SOFT 100`, `WONK 0`, cut from the upstream variable font.
- **Runtime libraries:** `opentype.js`, `d3-delaunay` (with `delaunator` and `robust-predicates`). Notices are in [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
