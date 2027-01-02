'use strict';
// The services this page uses. An empty address ('') switches Satellite, Terrain or the search off.
const CONFIG = {
  /** Route server (BRouter). To use one of your own, put its address here. */
  router: 'https://brouter.de/brouter',
  /** Vector tiles in the Shortbread schema */
  map: 'https://vector.openstreetmap.org/shortbread_v1/{z}/{x}/{y}.mvt',
  /** Satellite pictures. Check Esri's terms for your own use, see README. */
  sat: 'https://services.arcgisonline.com/arcgis/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}',
  /** Topographic map. {s} becomes a, b or c */
  topo: 'https://{s}.tile.opentopomap.org/{z}/{x}/{y}.png',
  /** Elevation, Terrarium encoding */
  dem: 'https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png',
  /** Place search (Nominatim) */
  search: 'https://nominatim.openstreetmap.org/search',
  /** What the map shows on the first visit: longitude, latitude, zoom */
  start: [120.59, 15.15, 10]
};
