'use strict';
// Geometry, GPX and KML. No map or app access, so it can be tested on its own. Points are [lon, lat].
const Geo = (() => {
  const R = 6371008.8, rad = Math.PI / 180;
  function dist(a, b) {
    const s = Math.sin((b[1] - a[1]) * rad / 2), t = Math.sin((b[0] - a[0]) * rad / 2);
    return 2 * R * Math.asin(Math.min(1, Math.sqrt(s * s + Math.cos(a[1] * rad) * Math.cos(b[1] * rad) * t * t)));
  }
  const length = pts => { let d = 0; for (let i = 1; i < pts.length; i++) d += dist(pts[i - 1], pts[i]); return d; };
  const mix = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
  /** Nearest place on a line: { d: metres away, i: segment, at: [lon, lat], pos: metres from the start } */
  function nearest(p, pts) {
    const k = Math.cos(p[1] * rad), m = R * rad;
    let best = { d: Infinity }, pos = 0;
    for (let i = 0; i < pts.length - 1; i++) {
      const a = pts[i], b = pts[i + 1], ax = (a[0] - p[0]) * k * m, ay = (a[1] - p[1]) * m, dx = (b[0] - a[0]) * k * m, dy = (b[1] - a[1]) * m, l = dx * dx + dy * dy;
      const t = l ? Math.max(0, Math.min(1, -(ax * dx + ay * dy) / l)) : 0, d = Math.hypot(ax + t * dx, ay + t * dy), len = dist(a, b);
      if (d < best.d) best = { d, i, at: mix(a, b, t), pos: pos + t * len };
      pos += len;
    }
    return best;
  }
  function split(pts, n) { return [[...pts.slice(0, n.i + 1), n.at], [n.at, ...pts.slice(n.i + 1)]]; }
  /** Adds points so that no step is longer than max metres. */
  function dense(pts, max) {
    const out = pts.length ? [pts[0]] : [];
    for (let i = 1; i < pts.length; i++) { const n = Math.ceil(dist(pts[i - 1], pts[i]) / max); for (let j = 1; j <= n; j++) out.push(mix(pts[i - 1], pts[i], j / n)); if (!n) out.push(pts[i]); }
    return out;
  }
  /** Douglas-Peucker: drops points that lie within tol metres of the line. */
  function simplify(pts, tol) {
    if (pts.length < 3) return pts;
    const k = Math.cos(pts[0][1] * rad) * R * rad, m0 = R * rad, xy = pts.map(p => [p[0] * k, p[1] * m0]); // flat is exact enough here
    const off = (p, a, b) => { const dx = b[0] - a[0], dy = b[1] - a[1], l = dx * dx + dy * dy, t = l ? Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / l)) : 0; return Math.hypot(a[0] + t * dx - p[0], a[1] + t * dy - p[1]); };
    const keep = new Uint8Array(pts.length), todo = [[0, pts.length - 1]]; keep[0] = keep[pts.length - 1] = 1;
    while (todo.length) {
      const [a, b] = todo.pop(); let m = -1, far = tol;
      for (let i = a + 1; i < b; i++) { const d = off(xy[i], xy[a], xy[b]); if (d > far) { far = d; m = i; } }
      if (m > 0) { keep[m] = 1; todo.push([a, m], [m, b]); }
    }
    return pts.filter((p, i) => keep[i]);
  }
  /** Ascent and descent. Changes below 4 m are noise of the terrain data. */
  function climb(ele) {
    let up = 0, down = 0, ref = null;
    for (const e of ele) { if (e === null) continue; if (ref === null) { ref = e; continue; } const d = e - ref; if (d > 4) { up += d; ref = e; } else if (d < -4) { down -= d; ref = e; } }
    return { up: Math.round(up), down: Math.round(down) };
  }

  // ---- files ----
  const esc = s => String(s).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  /** pts: [lon, lat, ele or null], marks: [{ name, lon, lat }] */
  function gpx(o) {
    return '<?xml version="1.0" encoding="UTF-8"?>\n<gpx version="1.1" creator="Wolf Trail" xmlns="http://www.topografix.com/GPX/1/1">\n'
      + '<metadata><name>' + esc(o.name) + '</name>' + (o.note ? '<desc>' + esc(o.note) + '</desc>' : '') + '<time>' + new Date().toISOString() + '</time></metadata>\n'
      + o.marks.map(m => `<wpt lat="${m.lat.toFixed(6)}" lon="${m.lon.toFixed(6)}"><name>${esc(m.name)}</name></wpt>\n`).join('')
      + '<trk><name>' + esc(o.name) + '</name>' + (o.note ? '<desc>' + esc(o.note) + '</desc>' : '') + '<type>running</type><trkseg>\n'
      + o.pts.map(p => `<trkpt lat="${p[1].toFixed(6)}" lon="${p[0].toFixed(6)}">${p[2] === null || p[2] === undefined ? '' : '<ele>' + p[2].toFixed(1) + '</ele>'}</trkpt>\n`).join('') + '</trkseg></trk>\n</gpx>\n';
  }
  function kml(o) {
    const c = p => p[0].toFixed(6) + ',' + p[1].toFixed(6);
    return '<?xml version="1.0" encoding="UTF-8"?>\n<kml xmlns="http://www.opengis.net/kml/2.2"><Document><name>' + esc(o.name) + '</name>\n'
      + '<Style id="path"><LineStyle><color>ff2e4dff</color><width>4</width></LineStyle></Style>\n'
      + '<Placemark><name>' + esc(o.name) + '</name>' + (o.note ? '<description>' + esc(o.note) + '</description>' : '') + '<styleUrl>#path</styleUrl><LineString><tessellate>1</tessellate><coordinates>'
      + o.pts.map(c).join(' ') + '</coordinates></LineString></Placemark>\n'
      + o.marks.map(m => `<Placemark><name>${esc(m.name)}</name><Point><coordinates>${c([m.lon, m.lat])}</coordinates></Point></Placemark>\n`).join('') + '</Document></kml>\n';
  }
  /** Reads GPX or KML: { tracks: [{ name, note, pts, marked }], marks: [{ name, lon, lat }] } or null. marked: the points were set by hand (GPX route). */
  function parse(text) {
    const d = new DOMParser().parseFromString(text.replace(/^\uFEFF/, '').trim(), 'text/xml'), root = d.documentElement;
    if (!root || !/^(gpx|kml)$/i.test(root.localName)) return null;
    const all = (e, n) => Array.from(e.getElementsByTagNameNS('*', n)), own = (e, n) => { const c = Array.from(e.children).find(x => x.localName === n); return c ? c.textContent.trim() : ''; };
    const ok = p => isFinite(p[0]) && isFinite(p[1]) && Math.abs(p[0]) <= 180 && Math.abs(p[1]) <= 90;
    const out = { tracks: [], marks: [] }, track = (e, pts, marked) => { pts = pts.filter((p, i) => ok(p) && (!i || p[0] !== pts[i - 1][0] || p[1] !== pts[i - 1][1])); if (pts.length > 1) out.tracks.push({ name: own(e, 'name'), note: (own(e, 'desc') || own(e, 'description')).replace(/<[^>]+>/g, ' ').slice(0, 500), pts, marked: !!marked }); };
    const ll = e => [parseFloat(e.getAttribute('lon')), parseFloat(e.getAttribute('lat'))], mark = (e, p) => { if (ok(p)) out.marks.push({ name: own(e, 'name'), lon: p[0], lat: p[1] }); };
    if (/^gpx$/i.test(root.localName)) {
      all(root, 'trk').forEach(t => track(t, all(t, 'trkpt').map(ll)));
      all(root, 'rte').forEach(t => { const l = all(t, 'rtept'); track(t, l.map(ll), l.length <= 60); });
      all(root, 'wpt').forEach(w => mark(w, ll(w)));
    } else {
      const list = s => s.trim().split(/\s+/).map(c => c.split(',').slice(0, 2).map(parseFloat));
      for (const p of all(root, 'Placemark')) {
        // MultiGeometry: the parts of one path, joined in order
        const pts = [...all(p, 'LineString'), ...all(p, 'outerBoundaryIs')].flatMap(l => { const c = all(l, 'coordinates')[0]; return c ? list(c.textContent) : []; });
        const gx = all(p, 'Track').flatMap(t => all(t, 'coord').map(c => c.textContent.trim().split(/\s+/).slice(0, 2).map(parseFloat)));
        if (pts.length > 1) track(p, pts); else if (gx.length > 1) track(p, gx);
        else { const q = all(p, 'Point')[0], c = q && all(q, 'coordinates')[0]; if (c) mark(p, list(c.textContent)[0]); }
      }
    }
    return out;
  }
  /** Link for Google Maps: start, end and at most nine points in between. */
  function googleUrl(pts, marks) {
    let via = marks.slice(1, -1).map(m => [m.lon, m.lat]);
    if (via.length > 9 || !via.length) {
      const total = length(pts), n = Math.min(9, Math.floor(total / 300)), at = []; let pos = 0, k = 1;
      for (let i = 1; i < pts.length && k <= n; i++) { const l = dist(pts[i - 1], pts[i]); while (k <= n && pos + l >= total * k / (n + 1)) { at.push(mix(pts[i - 1], pts[i], l ? (total * k / (n + 1) - pos) / l : 0)); k++; } pos += l; }
      via = at;
    }
    const c = p => p[1].toFixed(6) + ',' + p[0].toFixed(6), q = { api: 1, origin: c(pts[0]), destination: c(pts[pts.length - 1]), travelmode: 'walking' };
    if (via.length) q.waypoints = via.map(c).join('|');
    return 'https://www.google.com/maps/dir/?' + Object.entries(q).map(([k, v]) => k + '=' + encodeURIComponent(v)).join('&');
  }
  return { dist, length, mix, nearest, split, dense, simplify, climb, gpx, kml, parse, googleUrl };
})();
if (typeof module !== 'undefined') module.exports = Geo;
