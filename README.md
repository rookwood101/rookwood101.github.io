# Alex Sadler — a name, in bloom

**Live:** [rookwood101.github.io](https://rookwood101.github.io/)

A minimal personal page with one centrepiece: an animated, non-overlapping floral rendering of “Alex Sadler”, grown in the browser as pure vector SVG. The pattern follows the algorithm behind Lingdong Huang’s [Filling Arbitrary Shapes with Non-Overlapping Procedural Floral Patterns](https://www.media.mit.edu/projects/non-overlapping-floral-patterns/overview/) (MIT Media Lab), in an original botanical palette.

The visible text is deliberately tiny: a heading, a one-line attribution, and the plain sentence “I'm a software engineer in Cambridge, UK”. Everything else on the page is the artwork and four icon-only controls (play/pause, replay, timeline, download final SVG).

![Alex Sadler — animated floral lettering in full bloom](docs/preview.jpg)

## The artwork

- **Option B · padded inside**, half-scale units: the glyph is eroded inward by 3 px, anchors are sampled strictly inside that inset region, and invisible guard sites on the inset boundary hold every convex Voronoi cell inside it. Nothing is clipped by a mask; every vine, leaf, petal, centre and stroke finishes inside the padded letter.
- **Half-scale density:** four times the anchor density of the first study (linear unit ≈ 50%). For seed 1 the scene has 130 blossoms, 731 leaves, 45 buds and 522 vines inside 906 cells.
- **Palette:** coral, dusty rose, marigold, plum and teal petals; mint, sage, olive, fern and eucalyptus leaves; deep-green vines on warm paper.
- **Typeface:** Fraunces Black (soft, 72 pt optical size), bundled under the OFL.
- Option A (spill-out) is still implemented in `src/variants.js` and covered by the tests, but the live page shows the chosen padded option.

## The animation

A 16-second deterministic growth timeline is built from the scene geometry (`src/growth.js`) and played by a small SVG animator (`src/animator.js`). All motion uses transforms, stroke-dash reveals and opacity on the same static SVG — geometry is never recalculated mid-playback.

| Stage | Time | What happens |
| --- | --- | --- |
| **Sprout** | 0–1.28 s | 28 tiny two-leaf seedlings fade in at the roots of the spanning forest. |
| **Grow** | 1.28–7.36 s | Vines extend tip-first from each root; a branch starts when its parent tip reaches the branch corner. Leaves unfurl in sequence as the tip passes their attachment point. |
| **Bud** | 7.36–9.28 s | Every flower sits folded into a coloured, plump bud whose petals swell; closed buds pop out at the vine tips; all leaves are out. |
| **Bloom** | 9.28–16 s | Buds open in staggered waves moving across the name. Petals rotate from the bud axis and unfold with a slight spring, outer whorl before inner, then flower centres and curls scale in. The pattern settles in full bloom. |

- **Autoplay:** starts about half a second after the artwork is generated; the cream card is blank at t=0 (no flash of the finished picture).
- **Controls (icon-only, under the art):** play/pause, replay from seedlings, a native timeline slider for scrubbing, and a download button that saves the clean, unanimated final SVG (`alex-sadler-floral.svg`).
- **Reduced motion:** with `prefers-reduced-motion: reduce`, the page loads directly on the finished still at 16 s; pressing play still starts the animation on request.
- **Tiny details:** the seedling sprout layer, initial hidden states and all leaf/petal transforms are injected/applied at runtime only. The downloaded and pre-rendered SVG stays clean.

## How the pattern is grown

1. **Lettering.** The name is set in Fraunces; `opentype.js` converts it to outlines; `clipper-lib` resolves overlapping variable-font contours (non-zero winding) into one clean vector shape with true counters, then erodes it inward by 3 px for the padded option.
2. **Plant.** Weighted Mitchell best-candidate sampling places anchors inside the inset shape. Heavier anchors push candidates away, earning larger Voronoi cells reserved for flowers. A scanline occupancy grid keeps sampling fast.
3. **Frame.** A Voronoi diagram (Delaunay dual via `d3-delaunay`) supplies corners and edges. A Voronoi of those corners plus three weighted Lloyd iterations evens out corner spacing while heavy sites keep their room. Corner moves are kept only if every affected cell stays convex, and rim corners stay pinned.
4. **Thread.** A least-turn walk builds a spanning forest over the corner graph, preferring shallow bends with a gentle turning bias. Each path becomes a Hobby-spline vine, tightened automatically until the curve stays inside the padded shape. The same walk records parent paths, branch corners and where each cell edge sits along its vine — that metadata drives growth timing.
5. **Assign.** Free vine ends take a heavy flower cell (largest eligible cell with a comfortable neck angle) or a bud. Every remaining cell becomes a leaf on its deepest vine edge; leftovers become loose petals.
6. **Bloom.** Flowers cast a ray fan to their cell boundary and fit layered Bézier petals inside the cell; leaves follow their pocket’s long axis. Every ornament is generated whole inside its own convex cell, so neighbouring plants cannot collide.
7. **Animate.** Roots sprout in a spatial wave; children inherit growth from their parent’s tip; leaves emerge as the tip passes; buds swell; blooms open across the name. No geometry is recomputed and no masks or clips are used.

Each name + seed is deterministic. The page pins “Alex Sadler”, seed 1. No runtime network requests and no bitmaps.

## Try it locally

Requires Node 20+ and Python 3 (only for the tiny static server).

```bash
npm install
npm run build
npm run serve          # http://127.0.0.1:4173
```

Open over HTTP; the typeface is loaded with `fetch()`, so opening `index.html` from the file system will not work. The page ships pre-built (`assets/app.js`); GitHub Pages serves the repository root with no build step.

## Verify

```bash
npm test               # geometry + growth-plan + determinism sweep (11 cases)
npm run check:page     # end-to-end animation checks in headless Chromium
```

`npm test` runs 11 seeded cases through the full pipeline and checks, for the padded scene, geometry containment and glyph clearance for both options plus the animation plan:

- every cell anchor and vertex stays inside its working shape; no SVG mask or clip path is used,
- every leaf, petal, centre and vine stays inside its cell; padded ornament points keep ≥ 3.8 px glyph clearance (measured ≈ 5 px) and vine centrelines ≥ 2.4 px (measured ≈ 3 px),
- every rendered vine / leaf / flower / bud has a valid timing; children start after parents; leaves finish before the bud phase ends; every flower and little bud opens completely by the end; blooms are staggered and all stages are contiguous,
- the same name + seed produces byte-identical SVGs and an identical growth timeline.

`npm run check:page` starts its own local server and opens the page in Chromium at desktop, phone and tablet widths. It verifies that the visible text is exactly the heading, attribution and bio; that playback autoplays, pauses, scrubs, replays and stops at 16 s; that the four stages show the right DOM state (sprouts → growing vines/leaves → folded buds → staggered bloom → full bloom); that the downloaded SVG is clean and unanimated; that icon controls are labelled; that reduced-motion loads the final still; and that there are no console errors, external requests or horizontal overflow. It needs Playwright’s headless Chromium (`npx playwright install chromium-headless-shell`).

## Project layout

```
index.html               minimal page: heading, small attribution, art + player, plain bio
assets/
  styles.css             minimal page styling and icon-only player
  app.js                 bundled generator + animator (built from src/)
  Fraunces-BlackSoft.ttf static cut of Fraunces (OFL)
  Fraunces-OFL.txt       font licence
  favicon.svg
src/
  main.js                page boot, player wiring, download
  variants.js            Option A/B configs, buildVariants for tests, buildPaddedScene for the page
  growth.js              deterministic 16 s growth/bloom timeline
  animator.js            SVG DOM animator (vine reveals, leaf unfurls, bud swell, petal opening)
  glyphs.js              name layout, outline cleaning, inset/halo shapes, fast inside/distance helpers
  algorithm.js           sampling, guarded Voronoi cells, convex-safe relaxation, spanning forest, Hobby vines
  voronoi.js             d3-delaunay wrapper, ray casting, tridiagonal solver
  ornament.js            leaves, flower styles, buds, loose petals, containment fitting
  render.js              clean unclipped SVG rendering
  palette.js             botanical palette and seeded colour bags
  geom.js, rng.js        vector helpers and deterministic RNG
scripts/
  check.mjs              geometry, plan and determinism tests
  browser-check.mjs      end-to-end animation/page checks
docs/preview.jpg         README preview
```

## Credits

- **Algorithm:** Lingdong Huang, *Filling Arbitrary Shapes with Non-Overlapping Procedural Floral Patterns*, MIT Media Lab. Original sketches: [orntxt.dh](https://github.com/LingDong-/dither-sketches/blob/main/orntxt.dh) and [ornalt.dh](https://github.com/LingDong-/dither-sketches/blob/main/ornalt.dh). This is an independent JavaScript/SVG implementation of the published ideas; ornament shapes, palette, edge treatments, growth animation and typesetting are original.
- **Typeface:** Fraunces by Undercase Type, SIL Open Font License 1.1. Bundled static instance: Black, `opsz 72`, `SOFT 100`, `WONK 0`.
- **Runtime libraries:** `opentype.js`, `d3-delaunay` (with `delaunator` and `robust-predicates`), `clipper-lib`. Notices are in [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
