'use strict';
const $ = id => document.getElementById(id);

// ---- bridge ----
const native = (method, args) => WolfNative.call(method, args || {});
window.wolfEvent = (name, data) => { if (events[name]) events[name](data); };

// ---- state ----
// A path: points [{ lon, lat, name }] and legs. legs[i] leads from point i to i + 1: { kind, pts, todo, miss }
// miss: data (no path network there), far (no path nearby), net (route server not reached)
// kind way: along mapped paths, line: straight, off-road, track: fixed geometry from a file. miss: why no mapped path was found
const blank = () => ({ id: '', key: '', name: '', note: '', points: [], legs: [] });
let path = blank(), dirty = false, undo = [], redo = [], prof = null, chosen = -1, tab = 'plan';
const state = { index: [], fix: null, set: { mode: 'way', trails: true, speed: 4.5, base: 'map', paths: true, relief: false, marks: true, view: null } };
const NOSAVE = 'Saving failed. The browser does not allow storage here, or it is full.';
const put = (key, v) => native('save', { key, text: v === null ? '' : JSON.stringify(v) }).catch(() => toast(NOSAVE));
const get = async key => { try { const t = await native('load', { key }); return t ? JSON.parse(t) : null; } catch (e) { return null; } };
const saveSet = () => put('settings', state.set);

// ---- helpers ----
function h(tag, props, ...kids) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(props || {})) k.startsWith('on') ? e.addEventListener(k.slice(2), v) : k === 'class' ? e.className = v : typeof v === 'boolean' && k in e ? e[k] = v : e.setAttribute(k, v);
  for (const c of kids.flat()) if (c || c === 0) e.append(c);
  return e;
}
function svg(d) { const t = document.createElement('template'); t.innerHTML = `<svg viewBox="0 0 24 24">${d}</svg>`; return t.content.firstChild; }
const I = { undo: '<path d="M9 7 4 12l5 5M4 12h10a6 6 0 0 1 0 12"/>', redo: '<path d="m15 7 5 5-5 5M20 12H10a6 6 0 0 0 0 12"/>', flip: '<path d="M7 4v15M3.500 8 7 4l3.500 4M17 20V5M13.500 16l3.500 4 3.500-4"/>', loop: '<path d="M20 12a8 8 0 1 1-3-6.200M20 3v4h-4"/>', back: '<path d="M4 8h13a3.500 3.500 0 0 1 0 8H5M8 12l-4 4 4 4"/>', fit: '<path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5"/>', x: '<path d="M6 6l12 12M18 6 6 18"/>', trash: '<path d="M5 7h14M10 7V4h4v3M7 7l1 13h8l1-13"/>' };
I.copy = '<path d="M9 9h11v11H9zM5 15H4V4h11v1"/>'; I.edit = '<path d="M4 20l1-4L16 5l3 3L8 19z"/>';
I.undo = '<path d="M9 5 4 10l5 5M4 10h10a5 5 0 0 1 0 10h-3"/>'; I.redo = '<path d="m15 5 5 5-5 5M20 10H10a5 5 0 0 0 0 10h3"/>';
const btn = (label, fn, cls, off) => h('button', { class: 'btn ' + (cls || ''), onclick: fn, disabled: !!off }, label);
let toastTimer;
function toast(t, ms) { $('toast').textContent = t; $('toast').hidden = !t; clearTimeout(toastTimer); toastTimer = setTimeout(() => $('toast').hidden = true, ms || 5000); }
const km = m => m < 1000 ? Math.round(m) + ' m' : (m / 1000).toFixed(m < 99950 ? 2 : 0) + ' km';
const clock = min => { const m = Math.round(min); return m < 60 ? m + ' min' : Math.floor(m / 60) + ':' + String(m % 60).padStart(2, '0') + ' h'; };
const speedText = v => +v.toFixed(1) + ' km/h';
const fold = s => s.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
const newId = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
const newKey = () => 'path' + Array.from(crypto.getRandomValues(new Uint8Array(14)), b => String.fromCharCode(97 + b % 26)).join(''); // storage keys may only contain a-z
const ll = p => [p.lon, p.lat];
const line = () => path.legs.reduce((o, l, i) => { for (let j = i ? 1 : 0; j < l.pts.length; j++) o.push(l.pts[j]); return o; }, []);

// ---- map ----
const style = () => trailStyle(state.set.base, false, CONFIG.map, state.set.paths, state.set.relief);
const map = new maplibregl.Map({ container: 'map', style: style(), center: CONFIG.start.slice(0, 2), zoom: CONFIG.start[2], maxZoom: 19, maxPitch: 75, attributionControl: false, fadeDuration: 100 });
map.addControl(new maplibregl.AttributionControl({ compact: innerWidth <= 820, customAttribution: 'Routing: BRouter | Elevation: Terrain Tiles (Mapzen, AWS)' }), 'bottom-right');
map.addControl(new maplibregl.ScaleControl(), 'bottom-left');
map.on('error', () => { }); // tiles missing offline are normal
map.on('moveend', () => { const c = map.getCenter(); state.set.view = [c.lng, c.lat, map.getZoom()]; clearTimeout(map.timer); map.timer = setTimeout(saveSet, 1500); });
map.on('rotate', () => { $('north').firstChild.style.transform = `rotate(${-map.getBearing()}deg)`; });

const features = () => ({ type: 'FeatureCollection', features: path.legs.map((l, i) => ({ type: 'Feature', properties: { i, off: l.kind === 'line' || !!l.miss || !!l.todo }, geometry: { type: 'LineString', coordinates: l.pts } })) });
map.on('style.load', () => {
  if (map.getSource('path')) return;
  map.addSource('path', { type: 'geojson', data: features(), tolerance: .1 });
  const w = (a, b) => ['interpolate', ['linear'], ['zoom'], 8, a, 16, b], round = { 'line-cap': 'round', 'line-join': 'round' };
  map.addLayer({ id: 'p-case', type: 'line', source: 'path', layout: round, paint: { 'line-color': '#fff', 'line-width': w(5, 9), 'line-opacity': .9 } });
  map.addLayer({ id: 'p-way', type: 'line', source: 'path', filter: ['!', ['get', 'off']], layout: round, paint: { 'line-color': '#ff4d2e', 'line-width': w(3, 5) } });
  map.addLayer({ id: 'p-off', type: 'line', source: 'path', filter: ['get', 'off'], paint: { 'line-color': '#ff4d2e', 'line-width': w(3, 5), 'line-dasharray': [1.6, 1.1] } });
});
function restyle() { map.setStyle(style(), { diff: false }); drawLayers(); }
function drawLayers() {
  document.querySelectorAll('[data-base]').forEach(b => b.classList.toggle('on', b.dataset.base === state.set.base));
  $('l-paths').hidden = state.set.base !== 'sat'; $('l-paths').classList.toggle('on', state.set.paths); $('l-3d').classList.toggle('on', state.set.relief);
  $('l-marks').classList.toggle('on', state.set.marks); $('l-marks').setAttribute('aria-pressed', String(state.set.marks)); $('map').classList.toggle('bare', !state.set.marks);
}
/** Hidden markers: the map is for looking only, so that no click adds one unseen. */
function showMarks(on) { if (state.set.marks === on) return; if (!on) popup(-1); state.set.marks = on; saveSet(); drawLayers(); }
$('l-marks').onclick = () => showMarks(!state.set.marks);
document.querySelectorAll('[data-base]').forEach(b => b.onclick = () => { state.set.base = b.dataset.base; saveSet(); restyle(); });
for (const b of ['sat', 'topo']) document.querySelector(`[data-base=${b}]`).hidden = !CONFIG[b];
$('l-paths').onclick = () => { state.set.paths = !state.set.paths; saveSet(); restyle(); };
$('l-3d').onclick = () => { state.set.relief = !state.set.relief; saveSet(); restyle(); map.easeTo({ pitch: state.set.relief ? 60 : 0, duration: 800 }); };
$('zoom-in').onclick = () => map.zoomIn(); $('zoom-out').onclick = () => map.zoomOut(); $('north').onclick = () => map.easeTo({ bearing: 0, pitch: 0 });
function fit(pts) {
  if (!pts.length) return;
  const b = new maplibregl.LngLatBounds(); pts.forEach(p => b.extend([p[0], p[1]]));
  map.fitBounds(b, { padding: { top: 80, bottom: 60, left: 60, right: 80 }, maxZoom: 16, duration: 700 });
}

// ---- editing ----
const P = p => Object.assign({}, p), straight = (a, b) => [ll(a), ll(b)];
const leg = (kind, a, b) => ({ kind, pts: straight(a, b), todo: kind === 'way' });
const snap = () => ({ points: path.points.slice(), legs: path.legs.slice() });
/** Every edit replaces point and leg objects instead of changing them, so that older versions stay intact for undo. */
function edit(fn) {
  undo.push(snap()); if (undo.length > 200) undo.shift();
  redo = []; fn(); changed();
}
function changed() { dirty = true; popup(-1); draw(); work(); }
function step(from, to) { if (!from.length) return; to.push(snap()); Object.assign(path, from.pop()); changed(); }

function add(at, name) {
  showMarks(true);
  edit(() => { const p = { lon: at[0], lat: at[1], name: name || '' }, l = path.points[path.points.length - 1]; path.points.push(p); if (l) path.legs.push(leg(state.set.mode, l, p)); });
}
function insert(i, at) {
  edit(() => {
    const l = path.legs[i], n = Geo.nearest(at, l.pts), [a, b] = Geo.split(l.pts, n);
    path.points.splice(i + 1, 0, { lon: n.at[0], lat: n.at[1], name: '' });
    path.legs.splice(i, 1, Object.assign({}, l, { pts: a }), Object.assign({}, l, { pts: b }));
  });
}
function move(i, at) {
  edit(() => {
    const p = Object.assign({}, path.points[i], { lon: at[0], lat: at[1] }), kind = l => l.kind === 'track' ? state.set.mode : l.kind;
    path.points[i] = p;
    if (i) path.legs[i - 1] = leg(kind(path.legs[i - 1]), path.points[i - 1], p);
    if (i < path.legs.length) path.legs[i] = leg(kind(path.legs[i]), p, path.points[i + 1]);
  });
}
function remove(i) {
  edit(() => {
    path.points.splice(i, 1);
    const a = path.legs[i - 1], b = path.legs[i];
    if (!a || !b) { path.legs.splice(a ? i - 1 : 0, 1); return; }
    path.legs.splice(i - 1, 2, a.kind === 'track' && b.kind === 'track' ? { kind: 'track', pts: [...a.pts, ...b.pts.slice(1)] } : leg(a.kind === 'line' && b.kind === 'line' ? 'line' : 'way', path.points[i - 1], path.points[i]));
  });
}
function setLeg(i, kind) { edit(() => { path.points[i] = P(path.points[i]); path.points[i + 1] = P(path.points[i + 1]); path.legs[i] = leg(kind, path.points[i], path.points[i + 1]); }); }
const turned = () => path.legs.slice().reverse().map(l => Object.assign({}, l, { pts: l.pts.slice().reverse() }));
const reverse = () => edit(() => { path.legs = turned(); path.points = path.points.slice().reverse(); });
const thereAndBack = () => edit(() => { const l = turned(), p = path.points.slice(0, -1).reverse().map(q => Object.assign(P(q), { name: '' })); path.legs = [...path.legs, ...l]; path.points = [...path.points, ...p]; });
const isLoop = () => path.points.length > 2 && Geo.dist(ll(path.points[0]), ll(path.points[path.points.length - 1])) < 5;

/** Asks the route server again for the sections it did not answer. */
function retry() { path.points = path.points.map(P); path.legs = path.legs.map((l, i) => l.miss === 'net' ? leg('way', path.points[i], path.points[i + 1]) : l); draw(); work(); }
addEventListener('online', () => { if (path.legs.some(l => l.miss === 'net')) retry(); });

// ---- finding the way, one leg after the other ----
let working = false;
async function work() {
  clearTimeout(work.timer); work.timer = setTimeout(measure, 150);
  if (working) return;
  working = true;
  try {
    for (;;) {
      const i = path.legs.findIndex(l => l.todo);
      if (i < 0) break;
      const l = path.legs[i], a = path.points[i], b = path.points[i + 1];
      let r = null, miss = '';
      if (Geo.dist(ll(a), ll(b)) < 2) r = { pts: straight(a, b) };
      else try { r = await native('route', { points: [ll(a), ll(b)], trails: state.set.trails }); }
      catch (e) { miss = e.message === 'net' ? 'net' : /datafile .* not found/.test(e.message) ? 'data' : 'far'; }
      // the router accepts paths kilometres away; such a marker is off-road in truth
      if (r && (Geo.dist(ll(a), r.pts[0]) > 100 || Geo.dist(ll(b), r.pts[r.pts.length - 1]) > 100)) { r = null; miss = 'far'; }
      const j = path.legs.indexOf(l);
      if (j < 0) continue; // edited meanwhile
      if (miss === 'net') { path.legs = path.legs.map(x => x.todo ? { kind: 'way', pts: x.pts, miss } : x); draw(); break; } // no use in asking for the others
      if (!r) { path.legs[j] = { kind: 'way', pts: straight(a, b), miss }; draw(); continue; }
      // markers close to a path are pulled onto it, unless a finished leg already ends there
      const pts = r.pts.slice(), prev = path.legs[j - 1], next = path.legs[j + 1], free = n => !n || n.todo || n.kind === 'line', near = (p, q) => Geo.dist(ll(p), q) < 80;
      const first = pts[0], last = pts[pts.length - 1];
      if (free(prev) && near(a, first)) { Object.assign(a, { lon: first[0], lat: first[1] }); if (prev) path.legs[j - 1] = Object.assign({}, prev, { pts: [...prev.pts.slice(0, -1), first] }); }
      else if (Geo.dist(ll(a), first) > 1) pts.unshift(ll(a));
      if (free(next) && near(b, last)) { Object.assign(b, { lon: last[0], lat: last[1] }); if (next) path.legs[j + 1] = Object.assign({}, next, { pts: [last, ...next.pts.slice(1)] }); }
      else if (Geo.dist(ll(b), last) > 1) pts.push(ll(b));
      path.legs[j] = { kind: 'way', pts };
      draw();
    }
  } finally { working = false; }
  clearTimeout(work.timer); measure();
}
let measuring = 0;
async function measure() {
  const my = ++measuring, pts = line();
  put('draft', path.points.length ? Object.assign({}, path, { dirty }) : null);
  if (pts.length < 2) { prof = null; drawProfile(); drawStats(); return; }
  const p = await Terrain.profile(pts);
  if (my !== measuring) return;
  prof = Object.assign(p, Geo.climb(p.e)); prof.ok = p.e.some(e => e !== null);
  drawProfile(); drawStats();
}

// ---- drawing ----
let markers = [], pop = null;
function draw() {
  const s = map.getSource('path'); if (s) s.setData(features());
  const n = path.points.length;
  while (markers.length > n) markers.pop().remove();
  path.points.forEach((p, i) => {
    let m = markers[i];
    if (!m) {
      const el = h('div', { onclick: e => { e.stopPropagation(); popup(i); } });
      m = markers[i] = new maplibregl.Marker({ element: el, draggable: true }).setLngLat(ll(p)).addTo(map);
      m.on('dragend', () => { const c = m.getLngLat(); move(i, [c.lng, c.lat]); });
    }
    m.setLngLat(ll(p));
    const c = i === 0 ? 'a' : i === n - 1 ? 'z' : n > 60 ? 'small' : '';
    m.getElement().classList.add('pt'); for (const k of ['a', 'z', 'small']) m.getElement().classList.toggle(k, k === c);
    m.getElement().classList.toggle('sel', i === chosen);
    m.getElement().textContent = i === 0 ? 'S' : i === n - 1 ? (isLoop() ? 'S/F' : 'F') : i; m.getElement().title = p.name || '';
  });
  if (tab === 'plan' && !$('q').value) planTab();
}
function popup(i) {
  if (pop) { const p = pop; pop = null; p.remove(); }
  chosen = i;
  markers.forEach((m, j) => m.getElement().classList.toggle('sel', j === i));
  if (i < 0) return;
  const p = path.points[i], l = path.legs[i - 1], at = p.lat.toFixed(6) + ', ' + p.lon.toFixed(6);
  const box = h('div', {}, p.name ? h('b', {}, p.name) : null,
    h('button', { class: 'coords num', title: 'Click to copy', onclick: () => navigator.clipboard.writeText(at).then(() => toast('Coordinates copied.', 2000), () => toast('Copying is not possible.')) }, h('span', {}, at), svg(I.copy)),
    l ? h('div', { class: 'seg' }, [['way', 'Follow paths'], ['line', 'Off-road']].map(([k, t]) => h('button', { class: l.kind === k ? 'on' : '', title: 'How to get here from the marker before', onclick: () => setLeg(i - 1, k) }, t))) : null,
    h('div', { class: 'row' }, btn('Delete marker', () => remove(i), 'red')));
  pop = new maplibregl.Popup({ offset: 16, closeButton: false, closeOnClick: false, focusAfterOpen: false }).setLngLat(ll(p)).setDOMContent(box).addTo(map);
}
/** The name is edited in the marker list. Named markers become waypoints in GPX and KML. */
function rename(i) {
  popup(-1);
  const p = path.points[i], name = h('input', { class: 'field', placeholder: 'Marker name', maxlength: 80 });
  name.value = p.name;
  const ok = () => { if (path.points[i] === p && name.value.trim() !== p.name) { undo.push(snap()); redo = []; path.points[i] = Object.assign({}, p, { name: name.value.trim() }); dirty = true; draw(); measure(); } planTab(); };
  name.onkeydown = e => { if (e.key === 'Enter') ok(); };
  fill(h('h3', {}, 'Name of the marker'), name, h('div', { class: 'row' }, btn('Cancel', planTab), btn('Apply', ok, 'go'))); name.focus();
}
const overLine = e => { const l = ['p-way', 'p-off'].filter(x => map.getLayer(x)); return l.length ? map.queryRenderedFeatures([[e.point.x - 7, e.point.y - 7], [e.point.x + 7, e.point.y + 7]], { layers: l })[0] : null; };
map.on('click', e => {
  if (e.originalEvent.target.closest('.maplibregl-marker,.maplibregl-popup')) return;
  if (pop) return popup(-1); // first click only closes
  if (!state.set.marks) return toast('The markers are hidden. Click “Markers” or press M to edit the path.');
  if (tab !== 'plan' || $('q').value) show('plan');
  const at = [e.lngLat.lng, e.lngLat.lat], f = overLine(e);
  f ? insert(f.properties.i, at) : add(at);
});
map.on('mousemove', e => $('map').classList.toggle('over', state.set.marks && !!overLine(e)));

// ---- elevation profile ----
let cursor = null;
function drawProfile() {
  const was = $('profile').hidden;
  $('profile').hidden = !prof;
  if (was === !!prof) map.resize();
  if (!prof) return;
  const total = prof.d[prof.d.length - 1] || 1, e = prof.e.filter(x => x !== null);
  if (!e.length) { $('chart').innerHTML = ''; $('p-max').textContent = 'No elevation data. It needs internet once for every area.'; $('p-min').textContent = ''; return; }
  const lo = Math.min(...e), hi = Math.max(...e), span = Math.max(hi - lo, 20), y = v => 100 - (v - lo) / span * 94, c = [];
  prof.d.forEach((d, i) => { if (prof.e[i] !== null) c.push((d / total * 1000).toFixed(1) + ' ' + y(prof.e[i]).toFixed(1)); });
  $('chart').setAttribute('viewBox', '0 0 1000 100');
  $('chart').innerHTML = `<path d="M${c[0].split(' ')[0]} 100L${c.join('L')}L${c[c.length - 1].split(' ')[0]} 100Z" fill="#ff4d2e33" stroke="none"/><path d="M${c.join('L')}" stroke="#ff4d2e" vector-effect="non-scaling-stroke"/>`;
  $('p-max').textContent = Math.round(hi) + ' m'; $('p-min').textContent = Math.round(lo) + ' m';
}
$('profile').onmousemove = e => {
  if (!prof) return;
  const r = $('chart').getBoundingClientRect(), t = Math.max(0, Math.min(1, (e.clientX - r.left) / r.width)), total = prof.d[prof.d.length - 1];
  let i = prof.d.findIndex(d => d >= t * total); if (i < 0) i = prof.d.length - 1;
  if (!cursor) cursor = new maplibregl.Marker({ element: h('div', { class: 'cursor' }) });
  cursor.setLngLat(prof.pts[i]).addTo(map);
  $('p-tip').hidden = false; $('p-tip').style.left = Math.max(70, Math.min($('profile').clientWidth - 70, e.clientX - $('profile').getBoundingClientRect().left)) + 'px';
  $('p-tip').textContent = km(prof.d[i]) + (prof.e[i] === null ? '' : ' · ' + Math.round(prof.e[i]) + ' m');
};
$('profile').onmouseleave = () => { $('p-tip').hidden = true; if (cursor) cursor.remove(); };

// ---- tabs ----
function show(t) { tab = t; $('q').value = ''; pin(null); document.querySelectorAll('[data-tab]').forEach(b => b.classList.toggle('on', b.dataset.tab === t)); $('body').scrollTop = 0; ({ plan: planTab, paths: pathsTab, data: dataTab })[t](); }
document.querySelectorAll('[data-tab]').forEach(b => b.onclick = () => show(b.dataset.tab));
const fill = (...kids) => { const y = $('body').scrollTop; $('body').replaceChildren(...kids.flat().filter(Boolean)); $('body').scrollTop = y; };
const toggle = (label, sub, on, fn) => h('button', { class: 'switch', role: 'switch', 'aria-checked': String(on), onclick: fn }, h('span', {}, label, sub ? h('small', {}, sub) : null), h('i'));
const tool = (icon, label, fn, off, title) => h('button', { class: 'tool', onclick: fn, disabled: !!off, title: title || label }, svg(I[icon]), label);

function planTab() {
  if (document.activeElement && document.activeElement.classList.contains('title')) document.activeElement.onchange();
  const n = path.points.length, title = h('input', { class: 'field title', placeholder: 'New path', maxlength: 120, 'aria-label': 'Name of the path' });
  title.value = path.name; title.onchange = () => { if (path.name !== title.value.trim()) { path.name = title.value.trim(); dirty = true; measure(); } }; title.onkeydown = e => { if (e.key === 'Enter') title.blur(); };
  const mode = (k, t) => h('button', { class: state.set.mode === k ? 'on' : '', onclick: () => { state.set.mode = k; saveSet(); planTab(); } }, t);
  const body = [title,
    h('div', { class: 'seg', role: 'group', 'aria-label': 'Next section' }, mode('way', 'Follow paths'), mode('line', 'Off-road')),
    h('div', { class: 'tools' }, tool('undo', 'Undo', () => step(undo, redo), !undo.length, 'Undo (Ctrl+Z)'), tool('redo', 'Redo', () => step(redo, undo), !redo.length, 'Redo (Ctrl+Y)'), tool('flip', 'Reverse', reverse, n < 2), tool('loop', 'Loop', () => add(ll(path.points[0])), n < 3 || isLoop(), 'Back to the start'), tool('back', 'Return', thereAndBack, n < 2 || isLoop(), 'Return the same way'), tool('fit', 'Show all', () => fit(line()), n < 2))];
  if (!n) body.push(h('p', { class: 'dim', style: 'margin-top:14px' }, state.set.mode === 'way' ? 'Click the map to set the start, then set markers along your run. The sections follow mapped paths and roads.' : 'Click the map to set the start, then set markers along your run. The sections are straight lines and need no mapped path.'), h('p', { class: 'dim' }, 'You can switch between both at any time. Drag markers to move them, click the line to add one in between.'), btn('Import GPX, KML or Google Maps', importSheet));
  else {
    body.push(h('div', { class: 'stats', id: 'stats' }));
    const miss = path.legs.some(l => l.miss === 'data'), net = path.legs.some(l => l.miss === 'net'), far = path.legs.some(l => l.miss === 'far'), todo = path.legs.some(l => l.todo);
    if (net) body.push(h('div', { class: 'note' }, h('p', {}, 'The route server could not be reached. These sections are straight for now.'), btn('Try again', retry, 'go')));
    if (miss) body.push(h('div', { class: 'note' }, h('p', {}, 'There is no path network for this area. These sections are straight.')));
    if (far) body.push(h('div', { class: 'note' }, h('p', {}, 'No mapped path connects some markers. The dashed sections are straight.')));
    if (todo) body.push(h('p', { class: 'dim' }, 'Finding paths …'));
    body.push(h('div', { class: 'row' }, btn(path.id && !dirty ? 'Saved' : 'Save', save, 'go', n < 2 || (path.id && !dirty)), btn('New path', () => leave(() => openPath(blank())))), h('div', { class: 'row' }, btn('Import', importSheet), btn('Export', exportSheet, '', n < 2)));
    const rows = path.points.map((p, i) => {
      const l = path.legs[i - 1];
      return h('li', {}, h('span', { class: 'n' + (i === 0 ? ' a' : i === n - 1 ? ' z' : '') }, i === 0 ? 'S' : i === n - 1 ? 'F' : i), h('button', { class: 'hit', onclick: () => { showMarks(true); map.easeTo({ center: ll(p) }); popup(i); } }, h('b', {}, p.name || (i === 0 ? 'Start' : i === n - 1 ? 'Finish' : 'Marker ' + i))),
        l ? (l.kind === 'track' ? h('span', { class: 'leg' }, 'imported') : h('button', { class: 'leg' + (l.kind === 'line' || l.miss ? ' line' : ''), title: 'Section leading here. Click to change', onclick: () => setLeg(i - 1, l.kind === 'way' ? 'line' : 'way') }, l.kind === 'line' ? 'off-road' : l.miss ? 'no path' : 'path')) : null,
        h('button', { class: 'ico', 'aria-label': 'Name marker', title: 'Name', onclick: () => rename(i) }, svg(I.edit)),
        h('button', { class: 'ico', 'aria-label': 'Delete marker', onclick: () => remove(i) }, svg(I.x)));
    });
    body.push(h('h3', {}, 'Markers'), h('ul', { class: 'list' }, rows.slice(0, 150)), rows.length > 150 ? h('p', { class: 'dim' }, rows.length - 150 + ' more on the map') : null);
  }
  body.push(h('h3', {}, 'Following paths'), toggle('Prefer trails', 'Unpaved paths rather than roads, even if longer', state.set.trails, () => { state.set.trails = !state.set.trails; saveSet(); planTab(); if (path.legs.some(l => l.kind === 'way')) edit(() => { path.points = path.points.map(P); path.legs = path.legs.map((l, i) => l.kind === 'way' ? leg('way', path.points[i], path.points[i + 1]) : l); }); }));
  fill(body); drawStats();
}
/** Time in minutes: every 100 m of ascent count like one more kilometre on the flat. */
const minutes = (d, up) => (d + 10 * up) / 1000 / state.set.speed * 60;
function drawStats() {
  const s = $('stats'); if (!s) return;
  const d = Geo.length(line()), cell = (b, t) => h('div', {}, h('b', { class: 'num' }, b), h('span', {}, t)), ok = prof && prof.ok;
  s.replaceChildren(cell(km(d), 'distance'), cell(ok ? prof.up + ' m' : '–', 'ascent'), cell(ok ? prof.down + ' m' : '–', 'descent'),
    h('button', { title: 'Change speed', onclick: speedSheet }, h('b', { class: 'num' }, clock(minutes(d, ok ? prof.up : 0))), h('span', {}, speedText(state.set.speed))));
}
function speedSheet() {
  const i = h('input', { class: 'field', value: String(+state.set.speed.toFixed(1)), inputmode: 'decimal', 'aria-label': 'Speed in km/h' });
  const ok = () => { const s = i.value.trim().replace(/\s*km\/h$/i, '').replace(',', '.'), v = /^\d+(\.\d+)?$/.test(s) ? Math.round(s * 10) / 10 : 0; if (v < 1 || v > 30) return toast('Enter a speed from 1 to 30 km/h, for example 4.5.'); state.set.speed = v; saveSet(); planTab(); };
  i.onkeydown = e => { if (e.key === 'Enter') ok(); };
  fill(h('h3', {}, 'Your speed on flat ground, km/h'), i, h('p', { class: 'dim' }, 'Every 100 m of ascent count like one more kilometre.'), h('div', { class: 'row' }, btn('Cancel', planTab), btn('Apply', ok, 'go'))); i.select();
}

// ---- saved paths ----
function openPath(p, view) { popup(-1); path = p; undo = []; redo = []; dirty = false; prof = null; drawProfile(); show('plan'); draw(); work(); if (view) fit(line()); }
/** Asks before unsaved changes are lost. */
function leave(then) {
  if (!dirty || path.points.length < 2) return then();
  show('plan');
  fill(h('h3', {}, 'Unsaved path'), h('p', {}, 'Save “' + (path.name || 'New path') + '” first?'), btn('Save', async () => { if (await save()) then(); }, 'go'), h('div', { class: 'row' }, btn('Cancel', planTab), btn('Discard changes', then, 'red')));
}
const defaultName = () => { const a = path.points[0].name, z = path.points[path.points.length - 1].name; return a && z && a !== z ? a + ' – ' + z : 'Path of ' + new Date().toLocaleDateString('en-GB'); };
const round = l => Object.assign({}, l, { pts: l.pts.map(p => [+p[0].toFixed(6), +p[1].toFixed(6)]) });
/** The page can be open in several tabs, so the list is read again before it is changed. */
const reindex = async () => { state.index = await get('paths') || state.index; };
async function save() {
  const old = path.key, key = newKey(), p = path, d = Geo.length(line());
  if (!p.name) p.name = defaultName();
  try { await native('save', { key, text: JSON.stringify({ points: p.points, legs: p.legs.map(round) }) }); } catch (e) { toast(NOSAVE); return false; }
  await reindex();
  p.id = p.id || newId(); p.key = key;
  const e = { id: p.id, key, name: p.name, note: p.note, dist: Math.round(d), up: prof && prof.ok ? prof.up : null, loop: isLoop(), date: new Date().toISOString() }, i = state.index.findIndex(x => x.id === p.id);
  if (i < 0) state.index.unshift(e); else state.index[i] = e;
  try { await native('save', { key: 'paths', text: JSON.stringify(state.index) }); } catch (x) { toast(NOSAVE); return false; }
  if (old) native('save', { key: old, text: '' }).catch(() => { }); // the former version, only after the list points to the new one
  dirty = false; measure(); planTab(); toast('Saved under “My paths”.'); return true;
}
function pathsTab() {
  const f = h('input', { class: 'field', type: 'search', placeholder: 'Search ' + state.index.length + (state.index.length === 1 ? ' path' : ' paths') }), ul = h('ul', { class: 'list' });
  const list = () => { const w = fold(f.value).split(/\s+/).filter(Boolean); ul.replaceChildren(...state.index.filter(p => w.every(x => fold(p.name).includes(x))).map(p => h('li', {},
    h('button', { class: 'hit', onclick: () => leave(() => load(p)) }, h('b', {}, p.name), h('span', {}, [km(p.dist), p.up === null ? '' : p.up + ' m ascent', p.loop ? 'loop' : '', new Date(p.date).toLocaleDateString('en-GB')].filter(Boolean).join(' · '))),
    h('button', { class: 'ico', 'aria-label': 'Delete ' + p.name, onclick: () => erase(p) }, svg(I.trash))))); };
  f.oninput = list; list();
  fill(state.index.length ? f : h('p', { class: 'dim' }, 'No saved paths yet. Plan one and click “Save”, or import a file.'), ul, h('div', { class: 'row' }, btn('Import GPX, KML or Google Maps', importSheet)));
}
async function load(p) {
  const d = await get(p.key);
  if (!d || !Array.isArray(d.points)) return toast('This path could not be read.');
  openPath({ id: p.id, key: p.key, name: p.name, note: p.note || '', points: d.points, legs: d.legs }, true);
}
function erase(p) {
  fill(h('h3', {}, 'Delete path'), h('p', {}, 'Delete “' + p.name + '”? This cannot be undone.'), h('div', { class: 'row' }, btn('Cancel', pathsTab), btn('Delete', async () => {
    await reindex(); state.index = state.index.filter(x => x.id !== p.id); await put('paths', state.index); native('save', { key: p.key, text: '' }).catch(() => { });
    if (path.id === p.id) { path.id = path.key = ''; dirty = true; measure(); }
    pathsTab(); toast('Deleted.');
  }, 'red')));
}

// ---- export ----
const fileName = ext => ((path.name || defaultName()).replace(/[^\p{L}\p{N} ._-]+/gu, '').trim() || 'Path') + '.' + ext;
function content() {
  const n = path.points.length;
  return { name: path.name || defaultName(), note: path.note, marks: path.points.filter((p, i) => p.name && !(i === n - 1 && isLoop())) };
}
async function exportFile(ext) {
  const o = content();
  if (ext === 'gpx') {
    const pts = Geo.dense(line(), 50); let pos = 0, j = 0;
    o.pts = pts.map((p, i) => { // elevation at this distance from the profile
      if (i) pos += Geo.dist(pts[i - 1], p);
      if (!prof || !prof.ok) return p;
      while (j < prof.d.length - 2 && prof.d[j + 1] < pos) j++;
      const a = prof.e[j], b = prof.e[j + 1], t = Math.max(0, Math.min(1, (pos - prof.d[j]) / ((prof.d[j + 1] - prof.d[j]) || 1)));
      return [p[0], p[1], a === null || b === null || b === undefined ? a : a + (b - a) * t];
    });
  } else o.pts = line();
  try { const ok = await native('export', { name: fileName(ext), text: Geo[ext](o) }); if (ok) toast(ext.toUpperCase() + ' file saved.'); return ok; } catch (e) { toast(e.message); return false; }
}
const browse = url => window.open(url, '_blank', 'noopener');
function exportSheet() {
  popup(-1);
  const off = path.legs.some(l => l.kind !== 'way' || l.miss);
  fill(h('h3', {}, 'Save as a file'), h('p', { class: 'dim' }, 'GPX is for running watches and apps, KML for Google Earth and Google My Maps.'), h('div', { class: 'row' }, btn('GPX', () => exportFile('gpx'), 'go'), btn('KML', () => exportFile('kml'), 'go')),
    h('h3', {}, 'Google My Maps: the exact path'), h('p', { class: 'dim' }, 'Save the KML file, then choose “Import” in a new map and pick that file. The map then also appears in Google Maps on your phone.'), h('div', { class: 'row' }, btn('Save KML', () => exportFile('kml')), btn('Open My Maps', () => browse('https://www.google.com/maps/d/'))),
    h('h3', {}, 'Google Maps: walking directions'), h('p', { class: 'dim' }, 'Google takes up to nine points in between and looks for its own way between them' + (off ? ', so off-road sections will not match.' : '. It can differ.')), btn('Open in Google Maps', () => browse(Geo.googleUrl(line(), path.points))),
    h('div', { class: 'row' }, btn('Back', () => show('plan'))));
}

// ---- import ----
function importSheet() {
  popup(-1);
  const i = h('input', { class: 'field', placeholder: 'https://www.google.com/maps/dir/…', 'aria-label': 'Google Maps link' });
  i.onkeydown = e => { if (e.key === 'Enter') link(i.value); };
  fill(h('h3', {}, 'From a file'), h('p', { class: 'dim' }, 'GPX, KML or KMZ. On a computer you can also drop files anywhere on this page.'), btn('Choose files', () => native('import'), 'go'),
    h('h3', {}, 'From Google Maps'), h('p', { class: 'dim' }, 'The long link of a route, as shown in the address bar. Short links (maps.app.goo.gl) have to be opened first. For a map in Google My Maps, choose “Export to KML/KMZ” there and import the file.'), i, btn('Import link', () => link(i.value)), h('div', { class: 'row' }, btn('Back', () => show('plan'))));
}
/** A path from a file: the line stays as it is, named points near it become markers. */
function fromTrack(t, marks, name) {
  const p = Object.assign(blank(), { name: (t.name || name || '').slice(0, 120), note: t.note || '' });
  if (t.marked) {
    p.points = t.pts.map(q => ({ lon: q[0], lat: q[1], name: '' })); p.legs = p.points.slice(1).map((q, i) => leg('line', p.points[i], q));
    return p;
  }
  let pts = t.pts.length > 3000 ? Geo.simplify(t.pts, 1) : t.pts;
  const total = Geo.length(pts), A = { lon: pts[0][0], lat: pts[0][1], name: '' }, Z = { lon: pts[pts.length - 1][0], lat: pts[pts.length - 1][1], name: '' };
  const on = marks.map(m => Object.assign(Geo.nearest([m.lon, m.lat], pts), { name: m.name })).filter(m => m.d < 40).sort((a, b) => a.pos - b.pos).slice(0, 100);
  p.points = [A]; let cut = 0;
  for (const m of on) {
    if (m.pos < 10) { A.name = A.name || m.name; continue; }
    if (m.pos > total - 10) { Z.name = Z.name || m.name; continue; }
    if (m.pos - cut < 1) continue;
    const s = Geo.split(pts, Geo.nearest(m.at, pts)); p.legs.push({ kind: 'track', pts: s[0] }); pts = s[1]; cut = m.pos;
    p.points.push({ lon: m.at[0], lat: m.at[1], name: m.name });
  }
  p.legs.push({ kind: 'track', pts }); p.points.push(Z);
  return p;
}
function takeFiles(f) {
  const b = f.texts.map(backup).find(Boolean); if (b) return restore(b);
  const tracks = [], marks = []; let known = false;
  for (const t of f.texts) { let r = null; try { r = Geo.parse(t); } catch (e) { /* not a map file */ } if (!r) continue; known = true; tracks.push(...r.tracks); marks.push(...r.marks); }
  const base = f.file.replace(/\.[^.]+$/, '');
  if (!known) return toast('“' + f.file + '” is not a GPX or KML file.');
  let joined = false;
  if (!tracks.length && marks.length > 1) { joined = true; tracks.push({ name: base, note: '', pts: marks.slice(0, 200).map(m => [m.lon, m.lat]), marked: true }); }
  if (!tracks.length) return toast('“' + f.file + '” contains no path.');
  const list = tracks.slice(0, 200).map((t, i) => fromTrack(t, joined ? [] : marks, base + (tracks.length > 1 ? ' ' + (i + 1) : '')));
  if (joined) list[0].points.forEach((p, i) => p.name = marks[i].name || '');
  leave(async () => {
    if (list.length === 1) { openPath(list[0], true); dirty = true; planTab(); return toast(joined ? 'The file held only single points. They are connected in their order.' : 'Imported. Click “Save” to keep it.'); }
    for (const p of list) { openPath(p); await measure(); if (!await save()) return; }
    openPath(blank()); show('paths'); toast(list.length + ' paths imported.');
  });
}
let token = 0;
async function link(text) {
  const my = ++token, map1 = String(text).match(/google\.[a-z.]+\/maps\/d\/[^\s]*[?&]mid=([\w.-]+)/), url0 = Importer.link(text);
  if (map1) {
    return toast('Google does not let web pages read My Maps. Open the map, choose “Export to KML/KMZ” in its menu and import that file here.', 12000);
  }
  if (!url0) return toast('There is no Google Maps link in this text.');
  const url = url0;
  if (/^https:\/\/[^/]*(goo\.gl|g\.co)\//i.test(url)) return toast('Web pages cannot open short Google links. Open it in your browser, then copy the long address from the address bar and paste it here.', 12000);
  const r = Importer.route(url);
  if (!r) return place(url, my);
  const all = [r.start, ...r.stops].filter(Boolean), open1 = () => all.filter(s => s.lat === undefined);
  if (open1().length) toast('Looking up the places …', 60000); // the link holds only names
  for (const s of open1()) {
    let hit; try { hit = (await native('geocode', { q: s.query }))[0]; } catch (e) { return toast('No connection. “' + s.name + '” has to be looked up online.'); }
    if (!hit) return toast('“' + s.name + '” was not found, so the route was not imported.');
    Object.assign(s, { lat: hit.lat, lon: hit.lon });
  }
  if (my !== token) return;
  toast('');
  if (all.length < 2) return toast('The route has no fixed start. Set the start in Google Maps, then copy the link again.');
  const p = blank(); p.points = all.map(s => ({ lon: s.lon, lat: s.lat, name: s.via ? '' : s.name || '' })); p.legs = p.points.slice(1).map((q, i) => leg('way', p.points[i], q));
  leave(() => { openPath(p, true); dirty = true; planTab(); });
}
async function place(url, my) {
  const c = Importer.fromUrl(url);
  if (my !== token) return;
  toast('');
  if (c.lat !== undefined) { map.jumpTo({ center: [c.lon, c.lat], zoom: 15 }); show('plan'); return pin([c.lon, c.lat]); }
  if (c.query) { $('q').value = c.query; return search(true); }
  toast('This link contains neither a route nor a place.');
}

// ---- search ----
let hitPin = null, searching = 0, searchTimer;
function pin(at) { if (hitPin) { hitPin.remove(); hitPin = null; } if (at) hitPin = new maplibregl.Marker({ color: '#ffb21a' }).setLngLat(at).addTo(map); }
async function search(online) {
  const q = $('q').value.trim(), my = ++searching;
  if (!q) return show(tab);
  if (q.length < 2) return;
  if (Importer.link(q) || /google\.[a-z.]+\/maps\/d\//.test(q)) { $('q').value = ''; show('plan'); return link(q); }
  const go = (at, name) => { map.flyTo({ center: at, zoom: 15, duration: 900 }); pin(at); fill(h('h3', {}, name), h('p', { class: 'dim' }, at[1].toFixed(5) + ', ' + at[0].toFixed(5)), btn(path.points.length ? 'Add as next marker' : 'Start here', () => { show('plan'); add(at, name); }, 'go'), h('div', { class: 'row' }, btn('Back to the path', () => show('plan')))); };
  const c = Importer.coords(q); if (c) return go([c.lon, c.lat], 'Coordinates');
  let err = '';
  const list = (t, l) => l.length ? [h('h3', {}, t), h('ul', { class: 'list' }, l.map(p => h('li', {}, h('button', { class: 'hit', onclick: () => go([p.lon, p.lat], p.name) }, h('b', {}, p.name), h('span', {}, [p.kind.replace(/_/g, ' '), p.near].filter(Boolean).join(' · '))))))] : [];
  if (!CONFIG.search) return fill(h('p', { class: 'dim' }, 'The place search is switched off. Coordinates and Google Maps links still work.'));
  if (!online) return fill(btn('Search for “' + q + '”', () => search(true), 'go'), h('p', { class: 'dim', style: 'margin-top:12px' }, 'Or press Enter.'));
  fill(h('p', { class: 'dim' }, 'Searching …'));
  let web = []; try { web = await native('geocode', { q }); } catch (e) { err = 'The search could not be reached. Please try again.'; }
  if (my === searching) fill(list('Places', web), web.length ? null : h('p', { class: 'dim' }, err || 'Nothing found.'));
}
$('q').oninput = () => { clearTimeout(searchTimer); searchTimer = setTimeout(() => search(false), 250); };
$('q').onkeydown = e => { if (e.key === 'Enter') { clearTimeout(searchTimer); search(true); } else if (e.key === 'Escape') { show(tab); $('q').blur(); } };

// ---- data: backup and where things are kept ----
function dataTab() {
  const n = state.index.length;
  fill(h('h3', { style: 'margin-top:0' }, 'Backup'), h('p', {}, 'Your paths are stored only in this browser on this device. Clearing the browser data deletes them, and other devices do not see them.'),
    h('p', { class: 'dim' }, 'A backup is one file with all saved paths. Use it to keep them safe or to move them to another device.'),
    h('div', { class: 'row' }, btn('Save backup', saveBackup, 'go', !n), btn('Restore backup', () => native('import'))),
    h('h3', {}, 'Who receives what'), h('p', { class: 'dim' }, 'This page has no server of its own and no tracking. It asks these services directly, and they see your IP address:'),
    h('ul', { class: 'who' }, [['Positions of your markers', CONFIG.router], ['Map area', CONFIG.map], ['Satellite area', CONFIG.sat], ['Terrain map area', CONFIG.topo], ['Elevation area', CONFIG.dem], ['Search words', CONFIG.search]].filter(x => x[1]).map(([t, u]) => h('li', {}, t, h('span', {}, u.replace(/^https?:\/\/(\{s\}\.)?/, '').split('/')[0])))),
    h('h3', {}, 'Without internet'), h('p', { class: 'dim' }, 'The page opens and your saved paths can be shown, edited and exported. “Follow paths”, the search and new map areas need internet.'));
}
async function saveBackup() {
  await reindex(); const paths = [];
  for (const p of state.index) { const d = await get(p.key); if (d) paths.push(Object.assign({}, p, { key: undefined, points: d.points, legs: d.legs })); }
  try { if (await native('export', { name: 'Wolf Trail backup ' + new Date().toISOString().slice(0, 10) + '.json', text: JSON.stringify({ app: 'wolf-trail', version: 1, paths }) })) toast('Backup with ' + paths.length + (paths.length === 1 ? ' path' : ' paths') + ' saved.'); } catch (e) { toast(e.message); }
}
/** The sound paths of a backup file, or null if the text is something else. */
function backup(text) {
  if (!/^\s*\{\s*"app"/.test(text)) return null;
  let j; try { j = JSON.parse(text); } catch (e) { return null; }
  if (j.app !== 'wolf-trail' || !Array.isArray(j.paths)) return null;
  const num = (x, y) => Number.isFinite(x) && Number.isFinite(y) && Math.abs(x) <= 180 && Math.abs(y) <= 90;
  return j.paths.filter(p => p && typeof p.id === 'string' && Array.isArray(p.points) && Array.isArray(p.legs) && p.points.length > 1 && p.legs.length === p.points.length - 1
    && p.points.every(q => q && num(q.lon, q.lat)) && p.legs.every(l => l && ['way', 'line', 'track'].includes(l.kind) && Array.isArray(l.pts) && l.pts.length > 1 && l.pts.every(q => Array.isArray(q) && num(q[0], q[1]))));
}
/** Adds the paths of a backup. Of a path that exists already, the newer version stays. */
async function restore(paths) {
  await reindex(); let n = 0;
  for (const p of paths) {
    const i = state.index.findIndex(x => x.id === p.id), old = state.index[i], key = newKey(), time = Date.parse(p.date) || 0;
    if (old && Date.parse(old.date) >= time) continue;
    try { await native('save', { key, text: JSON.stringify({ points: p.points.map(q => ({ lon: q.lon, lat: q.lat, name: String(q.name || '').slice(0, 120) })), legs: p.legs }) }); } catch (e) { return toast(NOSAVE); }
    const e = { id: p.id, key, name: String(p.name || 'Path').slice(0, 120), note: String(p.note || ''), dist: +p.dist || Math.round(Geo.length(p.legs.flatMap(l => l.pts))), up: Number.isFinite(p.up) ? p.up : null, loop: !!p.loop, date: new Date(time).toISOString() };
    if (old) { state.index[i] = e; native('save', { key: old.key, text: '' }).catch(() => { }); if (path.id === p.id) path.key = key; } else state.index.push(e);
    n++;
  }
  state.index.sort((a, b) => b.date.localeCompare(a.date));
  await put('paths', state.index);
  show('paths'); toast(n ? n + (n === 1 ? ' path' : ' paths') + ' restored.' : 'All paths of this backup are here already.');
}

// ---- events ----
const events = {
  gps(f) {
    const first = !state.fix; state.fix = f;
    if (!events.me) events.me = new maplibregl.Marker({ element: h('div', { class: 'me' }) });
    events.me.setLngLat(ll(f)).addTo(map);
    if (events.want || (first && !state.set.view && !path.points.length)) { events.want = false; toast(''); map.flyTo({ center: ll(f), zoom: Math.max(14, map.getZoom()), duration: 900 }); }
  },
  gpsOff() { events.want = false; toast('Your location was not found. Check that location is switched on for this device.'); },
  gpsDenied() { events.want = false; toast('Location is blocked. Allow it for this page in the browser settings.', 8000); },
  import: takeFiles, importError: t => toast(t)
};
$('locate').onclick = () => { if (state.fix) return map.flyTo({ center: ll(state.fix), zoom: Math.max(15, map.getZoom()), duration: 900 }); events.want = true; toast('Finding your location …', 20000); native('locate'); };

// ---- full screen on phones and tablets ----
// Browsers allow it only after a tap, so the first one starts it. Opened from the home screen, the manifest does it. iPhones know only the latter.
if (document.fullscreenEnabled && matchMedia('(pointer:coarse)').matches && !matchMedia('(display-mode:fullscreen),(display-mode:standalone)').matches) {
  const b = $('full'), enter = () => document.documentElement.requestFullscreen({ navigationUI: 'hide' }).catch(() => { });
  const look = () => { const on = !!document.fullscreenElement; b.querySelector('path').setAttribute('d', on ? 'M9 4v5H4M15 4v5h5M9 20v-5H4M15 20v-5h5' : 'M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5'); b.setAttribute('aria-label', on ? 'Leave full screen' : 'Full screen'); map.resize(); };
  b.hidden = false; b.onclick = () => document.fullscreenElement ? document.exitFullscreen() : enter();
  document.addEventListener('fullscreenchange', look); look();
  const first = e => { if (e.target.closest('a,input')) return; removeEventListener('click', first, true); if (!e.target.closest('#full')) enter(); }; // only once: whoever leaves it is left alone
  addEventListener('click', first, true);
}

const typing = e => e.target.matches && e.target.matches('input');
addEventListener('keydown', e => {
  const k = e.key.toLowerCase();
  if (k === 'escape') return popup(-1);
  if (k === 'm' && !e.ctrlKey && !e.metaKey && !e.altKey && !typing(e)) return showMarks(!state.set.marks);
  if (!e.ctrlKey && !e.metaKey) return;
  if (k === 's') { e.preventDefault(); if (path.points.length > 1) save(); }
  else if (k === 'f') { e.preventDefault(); $('q').focus(); }
  else if (typing(e)) return;
  else if (k === 'z' && !e.shiftKey) { e.preventDefault(); step(undo, redo); }
  else if (k === 'y' || k === 'z') { e.preventDefault(); step(redo, undo); }
});
addEventListener('paste', e => { const t = e.clipboardData.getData('text'); if (!typing(e) && /google\.|goo\.gl/.test(t)) { e.preventDefault(); link(t); } });
addEventListener('contextmenu', e => { if (!typing(e)) e.preventDefault(); });
let over = 0;
addEventListener('dragenter', e => { if (e.dataTransfer.types.includes('Files')) { over++; document.body.classList.add('drop'); } });
addEventListener('dragleave', () => { if (over && !--over) document.body.classList.remove('drop'); });
addEventListener('dragover', e => e.preventDefault());
addEventListener('drop', e => { e.preventDefault(); over = 0; document.body.classList.remove('drop'); if (e.dataTransfer.files.length) native('read', { files: [...e.dataTransfer.files] }); });

(async () => {
  const [s, i, d] = [await get('settings'), await get('paths'), await get('draft')];
  if (s) { delete s.pace; Object.assign(state.set, s); } // pace: unit of the first version
  if (i) state.index = i;
  if (state.set.view) map.jumpTo({ center: state.set.view.slice(0, 2), zoom: state.set.view[2], pitch: state.set.relief ? 60 : 0 });
  if (s) restyle(); else drawLayers();
  if (d && d.points) { openPath(Object.assign(blank(), d)); dirty = !!d.dirty; }
  show('plan');
  await native('ready');
})();
