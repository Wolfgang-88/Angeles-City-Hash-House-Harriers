'use strict';
// Web side of the bridge: does in the browser what the Windows program did in its local server.
const WolfNative = (() => {
  const emit = (name, data) => window.wolfEvent(name, data);

  // ---- storage: IndexedDB of this browser ----
  let db;
  const base = () => db = db || new Promise((ok, fail) => {
    const r = indexedDB.open('wolf-trail', 1);
    r.onupgradeneeded = () => r.result.createObjectStore('data');
    r.onsuccess = () => ok(r.result);
    r.onerror = () => { db = null; fail(r.error); };
  });
  async function stored(mode, fn) {
    const t = (await base()).transaction('data', mode), q = fn(t.objectStore('data'));
    return new Promise((ok, fail) => { t.oncomplete = () => ok(q.result); t.onerror = t.onabort = () => fail(t.error || new Error('storage')); });
  }
  let kept = false;
  function save({ key, text }) {
    // asks the browser not to clear the paths when space runs low
    if (!kept && key === 'paths') { kept = true; if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => { }); }
    return stored('readwrite', s => text ? s.put(text, key) : s.delete(key)).then(() => true);
  }

  // ---- routing ----
  const routes = new Map();
  /** An error with the message 'net' means that the server did not do its work; other messages are its answer. */
  async function route({ points, trails }) {
    const q = new URLSearchParams({
      lonlats: points.map(p => p[0].toFixed(6) + ',' + p[1].toFixed(6)).join('|'), profile: 'hiking-mountain', alternativeidx: 0, format: 'geojson',
      // the three values in which the running profile of Wolf Trail differs from the one on the server
      'profile:hiking_routes_preference': '0.0', 'profile:SAC_scale_limit': '2', 'profile:path_preference': trails ? '20.0' : '0.0'
    }).toString();
    if (routes.has(q)) return routes.get(q);
    let r, text;
    try { r = await fetch(CONFIG.router + '?' + q, { signal: AbortSignal.timeout(60000) }); text = await r.text(); } catch (e) { throw new Error('net'); }
    if (r.status === 400 && !/killed|watchdog/.test(text)) throw new Error(text.trim());
    let pts;
    try { pts = JSON.parse(text).features[0].geometry.coordinates.map(c => [c[0], c[1]]); } catch (e) { throw new Error('net'); }
    if (pts.length < 2) throw new Error('no track found');
    if (routes.size > 300) routes.delete(routes.keys().next().value);
    routes.set(q, { pts });
    return { pts };
  }

  // ---- search ----
  let queue = Promise.resolve(), last = 0;
  /** Nominatim allows one request per second and no suggestions while typing. */
  function geocode({ q }) {
    const job = queue.then(async () => {
      await new Promise(ok => setTimeout(ok, Math.max(0, last + 1100 - Date.now())));
      last = Date.now();
      const r = await fetch(CONFIG.search + '?' + new URLSearchParams({ format: 'jsonv2', limit: 8, 'accept-language': 'en', q }), { signal: AbortSignal.timeout(15000) });
      if (!r.ok) throw new Error('HTTP ' + r.status);
      return (await r.json()).map(o => ({ name: o.name || o.display_name.split(',')[0], near: o.display_name, kind: o.type || '', lon: +o.lon, lat: +o.lat }));
    });
    queue = job.catch(() => { });
    return job;
  }

  // ---- location ----
  let asked = false, watch = null;
  function locate(explicit) {
    asked = explicit;
    if (!navigator.geolocation) return emit('gpsOff', true);
    if (watch !== null) navigator.geolocation.clearWatch(watch);
    watch = navigator.geolocation.watchPosition(p => {
      asked = false;
      emit('gps', { lat: p.coords.latitude, lon: p.coords.longitude, acc: p.coords.accuracy });
    }, e => { if (asked) { asked = false; emit(e.code === 1 ? 'gpsDenied' : 'gpsOff', true); } }, { enableHighAccuracy: true, maximumAge: 1000, timeout: 30000 });
  }

  // ---- files ----
  const LIMIT = 30e6;
  async function limited(stream) {
    const r = stream.getReader(), parts = []; let n = 0;
    for (;;) { const { done, value } = await r.read(); if (done) break; n += value.length; if (n > LIMIT) { r.cancel(); throw new Error('too big'); } parts.push(value); }
    return new TextDecoder().decode(await new Blob(parts).arrayBuffer());
  }
  /** The map files inside a KMZ or ZIP, read through the list at the end of the archive. */
  async function unzip(f) {
    const b = new Uint8Array(await f.arrayBuffer()), v = new DataView(b.buffer), out = [];
    let e = b.length - 22; while (e >= 0 && v.getUint32(e, true) !== 0x06054b50) e--;
    if (e < 0) throw new Error('damaged');
    let p = v.getUint32(e + 16, true);
    for (let i = v.getUint16(e + 10, true); i > 0 && v.getUint32(p, true) === 0x02014b50; i--) {
      const how = v.getUint16(p + 10, true), size = v.getUint32(p + 20, true), n = v.getUint16(p + 28, true), at = v.getUint32(p + 42, true), name = new TextDecoder().decode(b.subarray(p + 46, p + 46 + n));
      p += 46 + n + v.getUint16(p + 30, true) + v.getUint16(p + 32, true);
      if (!/\.(kml|gpx|json)$/i.test(name) || /(^|\/)(__MACOSX|\._)/.test(name) || (how !== 0 && how !== 8)) continue;
      const from = at + 30 + v.getUint16(at + 26, true) + v.getUint16(at + 28, true), raw = new Blob([b.subarray(from, from + size)]).stream();
      out.push(await limited(how ? raw.pipeThrough(new DecompressionStream('deflate-raw')) : raw));
    }
    return out;
  }
  async function read(files) {
    for (const f of files) {
      try {
        const head = new Uint8Array(await f.slice(0, 2).arrayBuffer());
        emit('import', { file: f.name, texts: head[0] === 0x50 && head[1] === 0x4b ? await unzip(f) : [await limited(f.stream())] });
      } catch (e) { emit('importError', '“' + f.name + '” could not be read.'); }
    }
  }
  function pick() {
    const i = document.createElement('input');
    i.type = 'file'; i.multiple = true;
    // phones do not know these endings and would grey the files out
    if (!matchMedia('(pointer:coarse)').matches) i.accept = '.gpx,.kml,.kmz,.zip,.json';
    i.onchange = () => read([...i.files]);
    i.click();
  }
  const TYPES = { gpx: ['GPX track', 'application/gpx+xml'], kml: ['KML for Google', 'application/vnd.google-earth.kml+xml'], json: ['Wolf Trail backup', 'application/json'] };
  async function store({ name, text }) {
    const ext = name.split('.').pop(), [description, type] = TYPES[ext];
    if (window.showSaveFilePicker) try {
      const f = await showSaveFilePicker({ suggestedName: name, types: [{ description, accept: { [type]: ['.' + ext] } }] }), w = await f.createWritable();
      await w.write(text); await w.close(); return true;
    } catch (e) { if (e.name === 'AbortError') return false; /* otherwise as a plain download */ }
    const a = document.createElement('a'), url = URL.createObjectURL(new Blob([text], { type }));
    a.href = url; a.download = name; document.body.append(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 60000);
    return true;
  }

  const here = {
    load: ({ key }) => stored('readonly', s => s.get(key)).then(t => t || null), save, route, geocode, import: pick, read: a => read(a.files), export: store,
    locate: () => locate(true),
    async ready() {
      // never ask for the location at the start: only the location button does. Once it is allowed, the position is shown right away
      try { if ((await navigator.permissions.query({ name: 'geolocation' })).state === 'granted') locate(false); } catch (e) { /* the button still works */ }
      if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => { });
    }
  };
  return { async call(method, args) { if (!here[method]) throw new Error('unknown'); return here[method](args); } };
})();
