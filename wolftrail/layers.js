'use strict';
/** kind: map, sat, topo. paths: streets, paths and names on top of the satellite picture. relief: 3D */
function trailStyle(kind, night, tiles, paths, relief) {
  const raster = (id, max, by) => ({ type: 'raster', tiles: CONFIG[id].includes('{s}') ? ['a', 'b', 'c'].map(s => CONFIG[id].replace('{s}', s)) : [CONFIG[id]], tileSize: 256, maxzoom: max, attribution: by });
  const s = wolfStyle(kind === 'sat' || night, tiles);
  if (kind === 'map') { // paths matter more here than on a road map
    const p = s.layers.find(l => l.id === 'small');
    p.minzoom = 12;
    Object.assign(p.paint, { 'line-color': night ? '#c08a5a' : '#9a5b2c', 'line-width': ['interpolate', ['exponential', 1.5], ['zoom'], 12, .7, 15, 1.8, 18, 5] });
  }
  if (kind === 'sat') {
    s.sources.pic = raster('sat', 18, 'Powered by Esri | Esri, Vantor, Earthstar Geographics, and the GIS User Community');
    const top = !paths ? [] : s.layers.filter(l => (l.type === 'symbol' && l.id !== 't-house') || l.id.startsWith('road-') || l.id === 'small' || l.id === 'borders');
    for (const l of top) if (l.type === 'line' && l.id !== 'borders') Object.assign(l.paint, l.id === 'small' ? { 'line-color': '#ffe9a8', 'line-opacity': .9 } : { 'line-color': '#fff', 'line-opacity': .35 });
    s.layers = [{ id: 'bg', type: 'background', paint: { 'background-color': '#1b2624' } }, { id: 'pic', type: 'raster', source: 'pic' }, ...top];
    if (!paths) delete s.sources.wolf;
  }
  if (kind === 'topo') {
    s.sources = { pic: raster('topo', 16, 'Map data: © OpenStreetMap contributors, SRTM | Map style: © OpenTopoMap.org (CC-BY-SA)') };
    s.layers = [{ id: 'bg', type: 'background', paint: { 'background-color': '#e8ecdf' } }, { id: 'pic', type: 'raster', source: 'pic' }];
  }
  if (relief) {
    const dem = () => ({ type: 'raster-dem', tiles: [CONFIG.dem], tileSize: 256, maxzoom: 13, encoding: 'terrarium' });
    s.sources.dem = dem();
    s.terrain = { source: 'dem', exaggeration: 1.3 };
    if (kind === 'map') { s.sources.shade = dem(); s.layers.splice(s.layers.findIndex(l => l.id === 'buildings'), 0, { id: 'shade', type: 'hillshade', source: 'shade', paint: { 'hillshade-exaggeration': .45 } }); }
  }
  return s;
}
