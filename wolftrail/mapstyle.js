// Map look for the Shortbread tile schema
function wolfStyle(night, tiles) {
  const c = night
    ? { land: '#1b2624', wood: '#1c2f27', park: '#20352a', urban: '#22302d', water: '#0f2a3a', build: '#2a3835', case: '#131b1a', minor: '#40514c', mid: '#566860', big: '#8a7440', motor: '#b48a35', rail: '#4a5955', text: '#dbe5e0', halo: '#16211f', dim: '#9bb0a8', border: '#7b8f87', waterText: '#7fb0cc' }
    : { land: '#f3f4ee', wood: '#cfe3c8', park: '#d9ebcd', urban: '#e9eae4', water: '#a9d0e6', build: '#dcdbd2', case: '#b9bdb4', minor: '#ffffff', mid: '#fff6d6', big: '#ffe08a', motor: '#ffb84d', rail: '#a5aaa4', text: '#22302c', halo: '#ffffff', dim: '#55665f', border: '#8b8499', waterText: '#33708f' };
  const src = 'wolf', f = (...k) => ['match', ['get', 'kind'], k, true, false], w = (...s) => ['interpolate', ['exponential', 1.5], ['zoom'], ...s];
  const name = ['coalesce', ['get', 'name'], ['get', 'name_en'], ''];
  const line = (id, filter, color, width, min, extra) => ({ id, type: 'line', source: src, 'source-layer': 'streets', filter, minzoom: min || 0, layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: Object.assign({ 'line-color': color, 'line-width': width }, extra) });
  const road = ['all', ['!=', ['get', 'rail'], true]];
  const text = (id, layer, filter, size, color, min, extra) => ({ id, type: 'symbol', source: src, 'source-layer': layer, filter, minzoom: min, layout: Object.assign({ 'text-field': name, 'text-font': ['Roboto', 'sans-serif'], 'text-size': size, 'text-max-width': 8 }, extra), paint: { 'text-color': color, 'text-halo-color': c.halo, 'text-halo-width': 1.6 } });
  const set = { minor: f('unclassified', 'residential', 'living_street', 'service', 'pedestrian', 'busway', 'bus_guideway'), small: f('track', 'path', 'footway', 'steps', 'cycleway', 'bridleway'), mid: f('tertiary', 'secondary'), big: f('primary', 'trunk'), motor: f('motorway') };
  const roads = [];
  const widths = { minor: [w(12, .5, 15, 4, 18, 18), 12], mid: [w(8, .6, 13, 3, 15, 7, 18, 24), 8], big: [w(6, .7, 11, 2.5, 15, 9, 18, 28), 6], motor: [w(5, .9, 10, 3, 15, 10, 18, 32), 5] };
  const cases = { minor: w(12, .8, 15, 5.5, 18, 21), mid: w(8, 1, 13, 4.5, 15, 9, 18, 27), big: w(6, 1.2, 11, 4, 15, 11.5, 18, 32), motor: w(5, 1.6, 10, 4.6, 15, 13, 18, 36) };
  for (const k of Object.keys(widths)) roads.push(line('case-' + k, ['all', road, set[k]], c.case, cases[k], widths[k][1] + 1));
  for (const k of Object.keys(widths)) roads.push(line('road-' + k, ['all', road, set[k]], c[k], widths[k][0], widths[k][1]));
  return {
    version: 8,
    sources: { wolf: { type: 'vector', tiles: [tiles], minzoom: 0, maxzoom: 14, attribution: '© OpenStreetMap contributors' } },
    layers: [
      { id: 'bg', type: 'background', paint: { 'background-color': c.land } },
      { id: 'wood', type: 'fill', source: src, 'source-layer': 'land', filter: f('forest', 'scrub', 'wood', 'swamp', 'marsh', 'bog', 'wet_meadow', 'string_bog'), paint: { 'fill-color': c.wood } },
      { id: 'park', type: 'fill', source: src, 'source-layer': 'land', filter: f('park', 'grass', 'meadow', 'garden', 'golf_course', 'recreation_ground', 'village_green', 'grassland', 'cemetery', 'grave_yard', 'playground', 'orchard', 'vineyard'), paint: { 'fill-color': c.park } },
      { id: 'urban', type: 'fill', source: src, 'source-layer': 'land', filter: f('residential', 'commercial', 'industrial', 'retail', 'garages', 'railway'), paint: { 'fill-color': c.urban } },
      { id: 'ocean', type: 'fill', source: src, 'source-layer': 'ocean', paint: { 'fill-color': c.water } },
      { id: 'water', type: 'fill', source: src, 'source-layer': 'water_polygons', paint: { 'fill-color': c.water } },
      { id: 'rivers', type: 'line', source: src, 'source-layer': 'water_lines', paint: { 'line-color': c.water, 'line-width': w(9, 1, 14, 2.5, 18, 10) } },
      { id: 'buildings', type: 'fill', source: src, 'source-layer': 'buildings', minzoom: 14, paint: { 'fill-color': c.build } },
      { id: 'ferries', type: 'line', source: src, 'source-layer': 'ferries', paint: { 'line-color': c.waterText, 'line-width': 1.2, 'line-dasharray': [4, 3] } },
      line('small', ['all', road, set.small], c.rail, w(13, .7, 18, 4), 13, { 'line-dasharray': [2, 1.5] }),
      line('rail', ['==', ['get', 'rail'], true], c.rail, w(10, .6, 18, 4), 10),
      ...roads,
      { id: 'borders', type: 'line', source: src, 'source-layer': 'boundaries', filter: ['<=', ['to-number', ['get', 'admin_level'], 9], 4], paint: { 'line-color': c.border, 'line-width': ['match', ['to-number', ['get', 'admin_level'], 9], 2, 1.6, .8], 'line-dasharray': [4, 2] } },
      text('t-house', 'addresses', ['has', 'housenumber'], 11, c.dim, 17, { 'text-field': ['get', 'housenumber'] }),
      text('t-poi', 'pois', ['all', ['has', 'name'], ['!=', ['get', 'name'], '']], 12, c.dim, 15.5, { 'text-padding': 8 }),
      text('t-water', 'water_polygons_labels', ['has', 'name'], 12, c.waterText, 10),
      text('t-street', 'street_labels', ['has', 'name'], ['interpolate', ['linear'], ['zoom'], 13, 11, 18, 16], c.text, 13, { 'symbol-placement': 'line', 'text-max-angle': 35, 'symbol-spacing': 350 }),
      text('t-ref', 'street_labels', ['all', ['has', 'ref'], ['!=', ['get', 'ref'], ''], f('motorway', 'trunk', 'primary', 'secondary')], 11, c.dim, 9, { 'text-field': ['get', 'ref'], 'symbol-placement': 'line', 'text-rotation-alignment': 'viewport', 'symbol-spacing': 420 }),
      text('t-small', 'place_labels', f('suburb', 'quarter', 'neighbourhood', 'hamlet', 'locality', 'farm', 'isolated_dwelling'), 12, c.dim, 12.5),
      text('t-village', 'place_labels', f('village', 'island'), ['interpolate', ['linear'], ['zoom'], 10, 11, 15, 16], c.text, 10.5),
      text('t-town', 'place_labels', f('town'), ['interpolate', ['linear'], ['zoom'], 7, 11, 14, 19], c.text, 8),
      text('t-city', 'place_labels', f('city', 'capital', 'state_capital'), ['interpolate', ['linear'], ['zoom'], 4, 12, 12, 23], c.text, 4),
      text('t-country', 'boundary_labels', ['==', ['to-number', ['get', 'admin_level'], 9], 2], 14, c.dim, 2)
    ]
  };
}
