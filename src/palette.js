// The botanical palette: warm paper, deep green ink, sage-to-emerald leaves,
// and five flower families. Kept here so colour experiments stay easy.

export const PALETTE = {
  paper: '#f4ecdc',
  paperDeep: '#e8dcc6',
  page: '#11261f',
  pageSoft: '#1a342b',
  ink: '#17352c',
  inkSoft: '#3d5c4f',
  vineOuter: '#14322a',
  vineCore: '#4a8060',
  vineHighlight: '#9bc19c',
  leaves: [
    { key: 'mint', fill: '#aacfba', vein: '#2f5d4b', veinDark: '#1e4437' },
    { key: 'sage', fill: '#84ad8d', vein: '#234b3d', veinDark: '#1e4437' },
    { key: 'emerald', fill: '#4d876b', vein: '#d3e5c8', veinDark: '#b9d6bb' },
    { key: 'olive', fill: '#bccb95', vein: '#315646', veinDark: '#1e4437' },
    { key: 'eucalyptus', fill: '#6da49d', vein: '#173c3a', veinDark: '#143331' },
    { key: 'fern', fill: '#6c9a77', vein: '#1c4136', veinDark: '#16372d' },
  ],
  flowers: {
    coral: {
      petal: '#e78267',
      light: '#f4aa90',
      dark: '#d36351',
      vein: '#a8433d',
      center: '#f3c35e',
      centerDark: '#7e3b2d',
      weight: 27,
    },
    rose: {
      petal: '#d58598',
      light: '#eeb1bd',
      dark: '#bb667e',
      vein: '#95405c',
      center: '#f5d17e',
      centerDark: '#7e3851',
      weight: 22,
    },
    marigold: {
      petal: '#efb04a',
      light: '#f8d081',
      dark: '#dc8f35',
      vein: '#a45d22',
      center: '#7b3f2b',
      centerDark: '#5b2c1f',
      weight: 18,
    },
    plum: {
      petal: '#8e5a92',
      light: '#b482b7',
      dark: '#734377',
      vein: '#532b5a',
      center: '#f1c35d',
      centerDark: '#4d2647',
      weight: 17,
    },
    teal: {
      petal: '#4d9b98',
      light: '#85c3bd',
      dark: '#377c80',
      vein: '#235c61',
      center: '#f2c65e',
      centerDark: '#204c4d',
      weight: 16,
    },
  },
};

export const LEAF_STROKE = PALETTE.ink;
export const PETAL_STROKE = '#223a32';

/** A bag of weighted keys, reshuffled each time it empties. */
export function makeBag(rng, entries) {
  const bag = [];
  let last = null;
  const refill = () => {
    const items = [];
    for (const [key, weight] of entries) {
      for (let i = 0; i < weight; i++) items.push(key);
    }
    rng.shuffle(items);
    // Avoid an immediate repeat across the bag boundary when possible.
    if (items.length > 1 && items[items.length - 1] === last) {
      [items[0], items[items.length - 1]] = [items[items.length - 1], items[0]];
    }
    bag.push(...items);
  };
  refill();
  return () => {
    if (!bag.length) refill();
    last = bag.pop();
    return last;
  };
}

export function makeLeafBag(rng) {
  return makeBag(rng, [
    ['mint', 26],
    ['sage', 22],
    ['fern', 16],
    ['emerald', 15],
    ['olive', 10],
    ['eucalyptus', 11],
  ]);
}

export function makeFlowerBag(rng) {
  return makeBag(
    rng,
    Object.entries(PALETTE.flowers).map(([key, v]) => [key, v.weight]),
  );
}
