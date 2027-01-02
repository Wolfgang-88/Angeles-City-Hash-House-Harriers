'use strict';
// Elevation from open terrain tiles (Terrarium encoding, about 15-30 m per pixel)
const Terrain = (() => {
  const Z = 13, S = 256, tiles = new Map();
  function load(x, y) {
    const k = x + '/' + y;
    if (tiles.has(k)) return tiles.get(k);
    const p = (async () => {
      const r = await fetch(CONFIG.dem.replace('{z}', Z).replace('{x}', x).replace('{y}', y));
      if (!r.ok) throw new Error('no elevation');
      const b = await createImageBitmap(await r.blob(), { colorSpaceConversion: 'none', premultiplyAlpha: 'none' }), c = new OffscreenCanvas(S, S).getContext('2d', { willReadFrequently: true });
      c.drawImage(b, 0, 0);
      return c.getImageData(0, 0, S, S).data;
    })();
    tiles.set(k, p);
    p.catch(() => tiles.delete(k)); // try again next time
    if (tiles.size > 120) tiles.delete(tiles.keys().next().value);
    return p;
  }
  async function pixel(px, py) {
    const n = S << Z; px = ((px % n) + n) % n; py = Math.max(0, Math.min(n - 1, py));
    const d = await load(px >> 8, py >> 8), i = ((py & 255) * S + (px & 255)) * 4;
    return d[i] * 256 + d[i + 1] + d[i + 2] / 256 - 32768;
  }
  async function at(p) {
    const n = S * 2 ** Z, x = (p[0] + 180) / 360 * n - .5, y = (1 - Math.asinh(Math.tan(p[1] * Math.PI / 180)) / Math.PI) / 2 * n - .5, i = Math.floor(x), j = Math.floor(y), u = x - i, v = y - j;
    const [a, b, c, d] = await Promise.all([pixel(i, j), pixel(i + 1, j), pixel(i, j + 1), pixel(i + 1, j + 1)]);
    return (a * (1 - u) + b * u) * (1 - v) + (c * (1 - u) + d * u) * v;
  }
  /** { d: [metres], e: [metres or null], pts } along a path */
  async function profile(pts) {
    const total = Geo.length(pts), step = Math.max(15, total / 1200), line = Geo.dense(pts, step), d = [], use = [];
    let pos = 0, last = -Infinity;
    line.forEach((p, i) => { if (i) pos += Geo.dist(line[i - 1], p); if (pos - last >= step * .6 || i === line.length - 1) { d.push(pos); use.push(p); last = pos; } });
    const raw = await Promise.all(use.map(p => at(p).catch(() => null)));
    const e = raw.map((v, i) => { if (v === null) return null; let s = 0, n = 0; for (let j = i - 2; j <= i + 2; j++) if (raw[j] !== undefined && raw[j] !== null) { s += raw[j]; n++; } return s / n; });
    return { d, e, pts: use };
  }
  return { at, profile };
})();
