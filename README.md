# Alex Sadler — a name, in bloom

**Live:** [rookwood101.github.io](https://rookwood101.github.io/)

A minimal cream personal page whose entire heading is an animated, non-overlapping floral rendering of “Alex Sadler”, grown in the browser as pure vector SVG. The pattern follows the algorithm behind Lingdong Huang’s [Filling Arbitrary Shapes with Non-Overlapping Procedural Floral Patterns](https://www.media.mit.edu/projects/non-overlapping-floral-patterns/overview/) (MIT Media Lab), in an original botanical palette.

The floral artwork is the page’s `<h1>`: there is no separate plain-text heading. Below it sit one plain sentence, “I'm a software engineer in Cambridge, UK”, and a footer with a small attribution. The whole page shares the same cream (`#f4ecdc`) background, and the artwork has no paper rectangle of its own, so the lettering sits directly on the page. There are no controls, timeline or progress bar on the page — the animation simply plays once and settles in full bloom.

![Alex Sadler — animated floral lettering in full bloom](docs/preview.jpg)

## The artwork

- **Option B · padded inside**, half-scale units: the glyph is eroded inward by 3 px, anchors are sampled strictly inside that inset region, and invisible guard sites on the inset boundary hold every convex Voronoi cell inside it. Nothing is clipped by a mask; every vine, leaf, petal, centre and stroke finishes inside the padded letter.
- **Half-scale density:** four times the anchor density of the first study (linear unit ≈ 50%). For seed 1 the scene has 130 blossoms, 731 leaves, 45 buds and 522 vines inside 906 cells.
- **Palette:** coral, dusty rose, marigold, plum and teal petals; mint, sage, olive, fern and eucalyptus leaves; deep-green vines on warm paper.
- **Typeface:** Fraunces Black (soft, 72 pt optical size), bundled under the OFL.
- Option A (spill-out) is still implemented in `src/variants.js` and covered by the tests, but the live page shows the chosen padded option.

## The animation

A deterministic growth timeline is built from the scene geometry (`src/growth.js`) and played by a small SVG animator (`src/animator.js`). All motion uses transforms, stroke-dash reveals and opacity on the same static SVG — geometry is never recalculated mid-playback.

### Bloom timing (switchable)

`buildGrowthPlan` accepts a `bloomMode` option, and the page reads the same setting from the URL so it can be switched live without rebuilding:

- **`per-vine` (default, no query string):** each flower forms as a bud where its own vine arrives and opens roughly half a second to one second later. Blooms therefore spread across the name alongside growth; the timeline is 10 s long and the last blooms finish before the end. Early letters bloom while later letters are still sending out vines.
- **`end` (original behaviour):** `?bloom=end` on the page, or `{ bloomMode: 'end' }` in code. Every vine finishes first (at 46% of the timeline), buds wait, then all blooms open in one staggered wave over the final 16 s timeline. Use `?bloom=per-vine` to force the default explicitly.

| Stage (`per-vine`) | Time | What happens |
| --- | --- | --- |
| **Sprout** | 0–0.8 s | 28 tiny two-leaf seedlings fade in at the roots of the spanning forest. |
| **Grow** | 0.8–5.8 s | Vines extend tip-first from each root; a branch starts when its parent tip reaches the branch corner. Leaves unfurl as the tip passes their attachment point. |
| **Bloom** | 0.8–8.3 s (overlaps grow) | Each flower pops out as a bud at the vine tip that reached it, swells briefly, then opens into its bloom. Little flowers do the same; closed buds stay as buds. |
| **Settle** | 8.3–10 s | Final petals and centres finish; the pattern rests in full bloom. |

With `?bloom=end` the stages are contiguous instead: **sprout 0–1.28 s**, **grow 1.28–7.36 s**, **bud 7.36–9.28 s**, **bloom 9.28–16 s**, with all opening in a staggered wave from about 10 s to 14 s.

- **Autoplay:** starts about half a second after the artwork is generated; the cream page is blank at t=0 (no flash of the finished picture).
- **Reduced motion:** with `prefers-reduced-motion: reduce`, the page loads directly on the finished still at the end of the timeline.
- **Tiny details:** the seedling sprout layer, initial hidden states and all leaf/petal transforms are injected/applied at runtime only. The SVG source stays clean.

## How the pattern is grown

1. **Lettering.** The name is set in Fraunces; `opentype.js` converts it to outlines; `clipper-lib` resolves overlapping variable-font contours (non-zero winding) into one clean vector shape with true counters, then erodes it inward by 3 px for the padded option.
2. **Plant.** Weighted Mitchell best-candidate sampling places anchors inside the inset shape. Heavier anchors push candidates away, earning larger Voronoi cells reserved for flowers. A scanline occupancy grid keeps sampling fast.
3. **Frame.** A Voronoi diagram (Delaunay dual via `d3-delaunay`) supplies corners and edges. A Voronoi of those corners plus three weighted Lloyd iterations evens out corner spacing while heavy sites keep their room. Corner moves are kept only if every affected cell stays convex, and rim corners stay pinned.
4. **Thread.** A least-turn walk builds a spanning forest over the corner graph, preferring shallow bends with a gentle turning bias. Each path becomes a Hobby-spline vine, tightened automatically until the curve stays inside the padded shape. The same walk records parent paths, branch corners and where each cell edge sits along its vine — that metadata drives growth timing.
5. **Assign.** Free vine ends take a heavy flower cell (largest eligible cell with a comfortable neck angle) or a bud. Every remaining cell becomes a leaf on its deepest vine edge; leftovers become loose petals.
6. **Bloom.** Flowers cast a ray fan to their cell boundary and fit layered Bézier petals inside the cell; leaves follow their pocket’s long axis. Every ornament is generated whole inside its own convex cell, so neighbouring plants cannot collide.
7. **Animate.** Roots sprout in a spatial wave; children inherit growth from their parent’s tip; leaves emerge as the tip passes; each bud swells and blooms just after its own vine arrives (or waits for the final wave in `end` mode). No geometry is recomputed and no masks or clips are used.

Each name + seed is deterministic. The page pins “Alex Sadler”, seed 1. No runtime network requests and no bitmaps.

## Try it locally

Requires Node 20+ and Python 3 (only for the tiny static server).

```bash
npm install
npm run build
npm run serve          # http://127.0.0.1:4173
```

Open over HTTP; the typeface is loaded with `fetch()`, so opening `index.html` from the file system will not work. The page ships pre-built (`assets/app.js`); GitHub Pages serves the repository root with no build step.

To compare bloom timings locally, open `http://127.0.0.1:4173/` (per-vine, 10 s) and `http://127.0.0.1:4173/?bloom=end` (original final wave, 16 s). To change the live default, edit `DEFAULT_BLOOM_MODE` in `src/main.js` and rebuild.

## Verify

```bash
npm test               # geometry + growth-plan + determinism sweep (11 cases, both bloom modes)
npm run check:page     # end-to-end page checks in headless Chromium
```

`npm test` runs 11 seeded cases through the full pipeline and checks, for the padded scene, geometry containment and glyph clearance for both options plus the animation plans in both `per-vine` and `end` modes:

- every cell anchor and vertex stays inside its working shape; no SVG mask or clip path is used,
- every leaf, petal, centre and vine stays inside its cell; padded ornament points keep ≥ 3.8 px glyph clearance (measured ≈ 5 px) and vine centrelines ≥ 2.4 px (measured ≈ 3 px),
- every rendered vine / leaf / flower / bud has a valid timing; children start after parents; every flower and little bud opens completely by the end,
- in `per-vine` mode every bloom opens soon after its own bud appears (max wait < 1.6 s), many blooms start while vines are still growing, and blooms finish before the timeline ends,
- in `end` mode no flower opens before every vine has finished, and blooms are staggered across the final stage,
- the same name + seed produces byte-identical SVGs and an identical growth timeline in each mode; the two modes produce different timelines.

`npm run check:page` starts its own local server and opens the page in Chromium at desktop, phone and tablet widths. It verifies that the floral SVG is the `<h1>` (with accessible name “Alex Sadler”), that the visible text is only the bio line and footer attribution, that the page and art background are cream, and that no buttons, timeline or progress controls exist. It verifies autoplay, per-vine blooms opening while vines are still crawling, the staggered end state, backward seeking, replay, responsive layout, `?bloom=end` falling back to the original 16 s final-wave timing, reduced-motion loading the finished still, and that there are no console errors, external requests or horizontal overflow. It needs Playwright’s headless Chromium (`npx playwright install chromium-headless-shell`).

## Project layout

```
index.html               minimal page: floral heading, bio, footer attribution
assets/
  styles.css             cream page styling, seamless heading artwork, spinner
  app.js                 bundled generator + animator (built from src/)
  Fraunces-BlackSoft.ttf static cut of Fraunces (OFL)
  Fraunces-OFL.txt       font licence
  favicon.svg
src/
  main.js                page boot, bloom-mode query switch, autoplay
  variants.js            Option A/B configs, buildVariants for tests, buildPaddedScene for the page
  growth.js              deterministic growth/bloom timeline (per-vine + end modes)
  animator.js            SVG DOM animator (vine reveals, leaf unfurls, bud swell, petal opening)
  glyphs.js              name layout, outline cleaning, inset/halo shapes, fast inside/distance helpers
  algorithm.js           sampling, guarded Voronoi cells, convex-safe relaxation, spanning forest, Hobby vines
  voronoi.js             d3-delaunay wrapper, ray casting, tridiagonal solver
  ornament.js            leaves, flower styles, buds, loose petals, containment fitting
  render.js              clean unclipped SVG rendering (transparent background)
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
