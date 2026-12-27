import { f } from './geom.js';
import { PALETTE } from './palette.js';

const xml = (s) =>
  String(s)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');

function renderPetal(petal) {
  const stroke = petal.stroke && petal.stroke !== 'none' ? ` stroke="${petal.stroke}"` : ' stroke="none"';
  const vein = petal.vein ? `<path class="petal-vein" d="${petal.vein}" stroke="${petal.veinStroke}"/>` : '';
  return `<g class="petal" data-tone="${petal.tone}"><path class="petal-body" d="${petal.d}" fill="${petal.fill}"${stroke}/>${vein}</g>`;
}

function renderFlower(flower, index) {
  const petals = flower.petals.map(renderPetal).join('');
  let center = '';
  if (flower.center) {
    const c = flower.center;
    const curls = c.curls
      .map(
        (curl) =>
          `<path class="curl" d="${curl.d}"/><circle class="curl-dot" cx="${f(curl.dot.x)}" cy="${f(curl.dot.y)}" r="${f(curl.dot.r)}" fill="${c.dotFill}" stroke="${c.curlStroke}"/>`,
      )
      .join('');
    center = `<g class="flower-center">${curls}<circle class="disc" cx="${f(c.x)}" cy="${f(c.y)}" r="${f(c.discR)}" fill="${c.fill}" stroke="${c.stroke}"/></g>`;
  }
  return `<g class="flower flower--${flower.style}" data-index="${index}" data-style="${flower.style}" data-family="${flower.family}" data-cell="${flower.cell}">${petals}${center}</g>`;
}

export function renderSvg(model, scene, options = {}) {
  const W = model.width;
  const H = model.height;
  const title = options.title ?? `${model.tokens.map((t) => t[0] + t.slice(1).toLowerCase()).join(' ')} — botanical lettering`;
  const desc = options.description ?? 'A name drawn with non-overlapping procedural flowers, leaves and vines.';

  const leafPaths = scene.leaves
    .map(
      (leaf) =>
        `<g class="leaf" data-cell="${leaf.cell}" data-style="${leaf.style}"><path class="leaf-body" d="${leaf.d}" fill="${leaf.fill}" stroke="${leaf.stroke}"/></g>`,
    )
    .join('');

  const veinPaths = scene.leaves
    .flatMap((leaf) =>
      leaf.veins.map(
        (v) =>
          `<path class="leaf-vein ${v.strong ? 'leaf-vein--mid' : 'leaf-vein--side'}" d="${v.d}" stroke="${leaf.veinStroke}"/>`,
      ),
    )
    .join('');

  const vineEdges = scene.vines.map((v) => `<path class="vine-edge" d="${v.d}"/>`).join('');
  const vineCores = scene.vines.map((v) => `<path class="vine-core" d="${v.d}"/>`).join('');
  const vineHighlights = scene.vines.map((v) => `<path class="vine-highlight" d="${v.d}"/>`).join('');

  const flowerMarkup = scene.flowers.map((fl, i) => renderFlower(fl, i)).join('');
  const budMarkup = scene.buds.map((fl, i) => renderFlower(fl, i)).join('');
  const strayMarkup = scene.strays
    .map(
      (p, i) =>
        `<g class="stray" data-index="${i}" data-family="${p.family}"><path class="petal-body" d="${p.d}" fill="${p.fill}" stroke="${p.stroke}"/><path class="petal-vein" d="${p.veinD}" stroke="${p.veinStroke}"/></g>`,
    )
    .join('');

  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" role="img" aria-labelledby="art-title art-desc">
<title id="art-title">${xml(title)}</title>
<desc id="art-desc">${xml(desc)}</desc>
<style>
  .paper{fill:url(#paper-glow)}
  .leaf-body{stroke-width:1.55;stroke-linejoin:round}
  .leaf-vein{fill:none;stroke-linecap:round;opacity:.62}
  .leaf-vein--mid{stroke-width:1.25}
  .leaf-vein--side{stroke-width:.95;opacity:.48}
  .vine-edge,.vine-core,.vine-highlight{fill:none;stroke-linecap:round;stroke-linejoin:round}
  .vine-edge{stroke:${PALETTE.vineOuter};stroke-width:7.2}
  .vine-core{stroke:${PALETTE.vineCore};stroke-width:3.3}
  .vine-highlight{stroke:${PALETTE.vineHighlight};stroke-width:1;opacity:.32}
  .petal-body{stroke-width:1.5;stroke-linejoin:round}
  .petal-vein{fill:none;stroke-width:.95;stroke-linecap:round;opacity:.5}
  .flower-center .curl{fill:none;stroke:${PALETTE.ink};stroke-width:1.35;stroke-linecap:round}
  .flower-center .curl-dot{stroke-width:1.05}
  .flower-center .disc{stroke-width:1.35}
</style>
<defs>
  <radialGradient id="paper-glow" cx="50%" cy="44%" r="72%">
    <stop offset="0%" stop-color="#faf4e8"/>
    <stop offset="62%" stop-color="${PALETTE.paper}"/>
    <stop offset="100%" stop-color="#eee3cf"/>
  </radialGradient>
  <mask id="letter-mask" maskUnits="userSpaceOnUse" x="0" y="0" width="${W}" height="${H}">
    <rect x="0" y="0" width="${W}" height="${H}" fill="#000"/>
    <path d="${model.glyphPathData}" fill="#fff" fill-rule="evenodd" stroke="#fff" stroke-width="${options.dilate ?? 11}" stroke-linejoin="round"/>
  </mask>
</defs>
<rect class="paper" x="0" y="0" width="${W}" height="${H}" fill="url(#paper-glow)"/>
<g class="artwork" mask="url(#letter-mask)">
  <g class="layer layer--leaves">${leafPaths}</g>
  <g class="layer layer--veins">${veinPaths}</g>
  <g class="layer layer--vines"><g class="vine-edges">${vineEdges}</g><g class="vine-cores">${vineCores}</g><g class="vine-highlights">${vineHighlights}</g></g>
  <g class="layer layer--strays">${strayMarkup}</g>
  <g class="layer layer--flowers">${flowerMarkup}</g>
  <g class="layer layer--buds">${budMarkup}</g>
</g>
</svg>`;
}
