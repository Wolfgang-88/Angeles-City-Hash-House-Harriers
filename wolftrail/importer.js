// Reads Google Takeout exports (GeoJSON, CSV), KML/GPX and Google Maps links. No map or app access.
const Importer = (() => {
  const num = (a, b) => { const la = +a, lo = +b; return isFinite(la) && isFinite(lo) && Math.abs(la) <= 90 && Math.abs(lo) <= 180 && (la || lo) ? { lat: la, lon: lo } : null; };
  const N = '(-?\\d{1,3}(?:\\.\\d+)?)';

  /** Coordinates or search text hidden in a Google Maps link. */
  function fromUrl(url) {
    if (!url) return {};
    let u = url;
    try { u = decodeURIComponent(url.replace(/\+/g, ' ')); } catch (e) { /* keep the raw link */ }
    let m = u.match(new RegExp('!3d' + N + '!4d' + N)) || u.match(new RegExp('[?&](?:q|query|ll|destination|daddr)=(?:loc:)?' + N + '\\s*,\\s*' + N + '(?=&|$)'))
      || u.match(new RegExp('/search/' + N + '\\s*,\\s*' + N)) || u.match(new RegExp('@' + N + ',' + N));
    if (m) { const c = num(m[1], m[2]); if (c) return c; }
    m = u.match(/[?&](?:q|query)=([^&]+)/) || u.match(/\/maps\/(?:search|place)\/([^/@?]+)/);
    return m && !new RegExp('^' + N + '\\s*,').test(m[1]) ? { query: m[1].trim() } : {};
  }

  const day = d => { const t = new Date(d); return d && !isNaN(t) ? t.toLocaleDateString('en-GB', { day: '2-digit', month: '2-digit', year: 'numeric', timeZone: 'UTC' }) : ''; };
  const junk = /keine Informationen verfügbar|No location information is available/i;

  function geojson(j, out) {
    for (const f of j.features || []) {
      const p = f.properties || {}, l = p.location || p.Location || {}, g = l['Geo Coordinates'] || {};
      const url = p.google_maps_url || p['Google Maps URL'] || '';
      const c = f.geometry && f.geometry.type === 'Point' ? f.geometry.coordinates : [];
      const u = fromUrl(url);
      const at = num(c[1], c[0]) || num(g.Latitude, g.Longitude) || (u.lat !== undefined ? u : null);
      const note = [p.note, p.Comment, p.comment, p.description].find(s => s && !junk.test(s)) || '';
      add(out, at, u.query, { name: l.name || l['Business Name'] || p.Title || p.name || '', address: l.address || l.Address || p.address || '', date: p.date || p.Published || '', note, url });
    }
  }

  function add(out, at, query, o) {
    const e = { name: String(o.name).trim(), address: String(o.address || '').trim(), note: String(o.note || '').trim(), date: o.date || '', url: o.url || '' };
    if (at) {
      if (!e.name) e.name = e.address || ('Pin' + (day(e.date) ? ' from ' + day(e.date) : ''));
      out.places.push(Object.assign(e, { lat: at.lat, lon: at.lon }));
    } else {
      const q = e.address || query || e.name;
      if (!q) { out.skipped++; return; }
      if (!e.name) e.name = q;
      out.open.push(Object.assign(e, { query: q }));
    }
  }

  function csv(text) {
    const rows = [[]]; let cell = '', quoted = false;
    for (let i = 0; i < text.length; i++) {
      const c = text[i];
      if (quoted) { if (c === '"') { if (text[i + 1] === '"') { cell += '"'; i++; } else quoted = false; } else cell += c; }
      else if (c === '"') quoted = true;
      else if (c === ',') { rows[rows.length - 1].push(cell); cell = ''; }
      else if (c === '\n') { rows[rows.length - 1].push(cell.replace(/\r$/, '')); cell = ''; rows.push([]); }
      else cell += c;
    }
    rows[rows.length - 1].push(cell);
    return rows;
  }

  function parse(text) {
    const out = { places: [], open: [], skipped: 0 };
    text = text.replace(/^\uFEFF/, '').trim();
    if (text[0] === '{' || text[0] === '[') {
      let j;
      try { j = JSON.parse(text); } catch (e) { return null; }
      if (!Array.isArray(j.features)) return null;
      geojson(j, out);
    } else if (text[0] === '<') {
      const d = new DOMParser().parseFromString(text, 'text/xml'), t = (e, n) => { const x = e.getElementsByTagName(n)[0]; return x ? x.textContent.trim() : ''; };
      if (!d.querySelector('kml,gpx')) return null;
      for (const e of d.getElementsByTagName('Placemark')) {
        const pt = e.getElementsByTagName('Point')[0];
        if (!pt) continue;
        const c = t(pt, 'coordinates').split(',');
        add(out, num(c[1], c[0]), '', { name: t(e, 'name'), address: t(e, 'address'), note: t(e, 'description').replace(/<[^>]+>/g, ' ') });
      }
      for (const e of d.getElementsByTagName('wpt')) add(out, num(e.getAttribute('lat'), e.getAttribute('lon')), '', { name: t(e, 'name'), note: t(e, 'desc') });
    } else {
      const rows = csv(text), head = rows.findIndex(r => r.some(c => /^(url)$/i.test(c.trim())));
      if (head < 0) return null;
      const col = re => rows[head].findIndex(c => re.test(c.trim())), cu = col(/^url$/i), ct = col(/^(title|titel|name)$/i), cn = col(/^(note|notiz)$/i);
      for (const r of rows.slice(head + 1)) {
        if (!r[cu]) continue;
        const u = fromUrl(r[cu]);
        add(out, u.lat !== undefined ? u : null, u.query, { name: (r[ct] || '').replace(/^(Dropped pin|Markierte Stelle)$/i, ''), note: r[cn] || '', url: r[cu] });
      }
    }
    return out;
  }

  /** Coordinates typed by hand: "15.16, 120.59". */
  function coords(s) {
    const m = s.trim().match(/^(-?\d{1,2}(?:[.,]\d+)?)\s*[,;\s]\s*(-?\d{1,3}(?:[.,]\d+)?)$/);
    return m ? num(m[1].replace(',', '.'), m[2].replace(',', '.')) : null;
  }

  // ---- routes from Google Maps links ----
  const plain = s => { s = s.replace(/\+/g, ' '); try { return decodeURIComponent(s).trim(); } catch (e) { return s.trim(); } };

  /** First Google Maps link in a text, '' if there is none. */
  function link(text) {
    const m = String(text).match(/https?:\/\/(?:maps\.app\.goo\.gl|goo\.gl\/maps|g\.co\/maps|maps\.google\.[a-z.]{2,6}|(?:www\.)?google\.[a-z.]{2,6}\/maps)[/?][^\s<>"]+/i);
    return m ? m[0].replace(/^http:/i, 'https:') : '';
  }

  /** The "data=" part of a link: !<field><type><value>, type m holds the next <value> entries. */
  function tree(data) {
    const t = data.split('!').slice(1).map(x => { const m = x.match(/^(\d+)([a-z])(.*)$/); return m ? { f: +m[1], t: m[2], v: m[3] } : { f: 0, t: '', v: '' }; });
    let i = 0;
    const read = end => { const out = []; while (i < end) { const e = t[i++]; if (e.t === 'm') e.kids = read(Math.min(end, i + +e.v)); out.push(e); } return out; };
    return read(t.length);
  }
  function directions(list) {
    for (const e of list) if (e.kids) {
      const d = directions(e.kids) || (e.f === 4 && e.kids.some(k => (k.f === 1 && k.t === 'm') || (k.f === 3 && k.t === 'e')) ? e.kids : null);
      if (d) return d;
    }
    return null;
  }
  const point = l => { const v = f => (l.find(k => k.f === f && k.t === 'd') || {}).v; return num(v(2), v(1)); }; // 1d = longitude, 2d = latitude

  /** "geocode=" in links from the Google Maps app: one base64 entry per stop, fields 2 and 3 are latitude and longitude in millionths of a degree. */
  function blob(s) {
    try {
      const b = atob(s.replace(/-/g, '+').replace(/_/g, '/').replace(/=+$/, '')), n = i => b.charCodeAt(i) | b.charCodeAt(i + 1) << 8 | b.charCodeAt(i + 2) << 16 | b.charCodeAt(i + 3) << 24;
      return b.length >= 10 && b.charCodeAt(0) === 0x15 && b.charCodeAt(5) === 0x1d ? num(n(1) / 1e6, n(6) / 1e6) : null;
    } catch (e) { return null; }
  }

  /** text: name, address or coordinates; the result has lat/lon or only a query */
  function stop(text, at) {
    const m = text.match(new RegExp('^(?:loc:)?' + N + '\\s*,\\s*' + N + '$')), c = at || (m ? num(m[1], m[2]) : null);
    const parts = text.split(',').map(s => s.trim()), name = m ? '' : /^\d+\w?$/.test(parts[0]) ? parts.slice(0, 2).join(', ') : parts[0];
    return Object.assign({ name: name.slice(0, 120) }, c || { query: text });
  }

  /** { start, stops, mode, avoid } or null if the link is not a route. start is null if Google starts at the current location. */
  function route(url) {
    let u; try { u = new URL(url); } catch (e) { return null; }
    const q = k => (u.searchParams.get(k) || '').trim();
    let l = [], mode, avoid = false;
    const dir = u.pathname.match(/\/maps\/dir\/(.*)$/);
    if (dir && !q('destination')) {
      const cut = dir[1].search(/(^|\/)(@|data=|am=)/), seg = (cut < 0 ? dir[1] : dir[1].slice(0, cut)).split('/');
      if (seg.length > 1 && !seg[seg.length - 1]) seg.pop();
      if (seg.length < 2) return null;
      const data = u.pathname.match(/data=([^/]*)/), d = directions(tree(data ? plain(data[1]) : '')) || [];
      const blocks = d.filter(k => k.f === 1 && k.t === 'm'), fits = blocks.length === seg.length;
      seg.forEach((s, i) => {
        const b = fits ? blocks[i].kids : [], at = b.find(k => k.f === 2 && k.t === 'm'), text = plain(s);
        l.push(text ? stop(text, at && point(at.kids)) : null);
        // places the line was dragged to follow the stop before them
        for (const v of b.filter(k => k.f === 3 && k.t === 'm')) { const p = v.kids.find(k => k.f === 1 && k.t === 'm'), c = p && point(p.kids); if (c) l.push(Object.assign({ name: 'Via point', via: true }, c)); }
      });
      mode = { 0: 'car', 2: 'foot', 9: 'motorcycle' }[(d.find(k => k.f === 3 && k.t === 'e') || {}).v];
      avoid = d.some(k => k.f === 2 && k.t === 'm' && k.kids.some(o => o.f === 1 && o.t === 'b' && o.v === '1'));
    } else if (q('destination')) {
      l = [q('origin'), ...q('waypoints').split('|').map(s => s.trim().replace(/^via:/, '')).filter(s => s && !/^optimize:/.test(s)), q('destination')].map(s => s ? stop(s) : null);
      mode = { driving: 'car', walking: 'foot', 'two-wheeler': 'motorcycle' }[q('travelmode')];
      avoid = /highways/.test(q('avoid'));
    } else if (q('daddr')) {
      const names = [q('saddr'), ...q('daddr').split(/\s+to:\s*/)], codes = q('geocode').split(';');
      l = names.map((s, i) => s ? stop(s, codes.length === names.length ? blob(codes[i].trim()) : null) : null);
      mode = { d: 'car', w: 'foot', l: 'motorcycle' }[q('dirflg')[0]];
      avoid = /h/.test(q('dirflg'));
    }
    if (l.length < 2 || l.slice(1).includes(null)) return null;
    return { start: l[0], stops: l.slice(1), mode, avoid };
  }
  return { parse, fromUrl, coords, link, route };
})();
if (typeof module !== 'undefined') module.exports = Importer;
