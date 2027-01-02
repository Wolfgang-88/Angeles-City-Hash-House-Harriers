# Wolf Trail for the web

Plans running paths, on and off mapped ways. A static page: no server, no build step, no keys. Made from Wolf Trail for Windows.

## Publish on GitHub Pages
1. Put all files of this folder into the root of a repository, including the empty file `.nojekyll`.
2. Settings > Pages > Source "Deploy from a branch", branch `main`, folder `/ (root)`.
3. After a minute or two the page is at `https://NAME.github.io/REPOSITORY/`.

To keep it in the same repository as the Windows version, put the files into a folder `docs` and choose `/docs` in step 2.

To try it on your own computer: `python3 -m http.server` in this folder, then open `http://localhost:8000`. Opening `index.html` by double click does not work fully.

## Different from the Windows version
- "Follow paths" asks the public BRouter server instead of a downloaded path network. It uses the server's `hiking-mountain` profile with the values of `foot.brf`.
- No offline map and no offline search. The page itself and saved paths also open without internet.
- Paths are stored in the browser. Use **Data > Save backup** to keep or move them. To bring paths over from Windows, export them there as GPX.
- Short Google links and shared My Maps links cannot be read by a web page. Long route links, KML and KMZ work.
- Google links that hold only place names are looked up in OpenStreetMap, so check the positions.

## Services (`config.js`)
All of them are free services run by others, without any guarantee. Each address can be changed, Satellite, Terrain and the search can be switched off with an empty address.
- **brouter.de**: routing. For many visitors, run a BRouter server of your own.
- **vector.openstreetmap.org**: map. Policy: https://operations.osmfoundation.org/policies/vector/
- **nominatim.openstreetmap.org**: search, one request per second, no suggestions while typing. Policy: https://operations.osmfoundation.org/policies/nominatim/
- **Esri World Imagery**: satellite, used without a key. Check Esri's terms before you publish the page.
- **OpenTopoMap**: donation-funded. Ask them first for bigger projects.
- **Terrain Tiles** (AWS Open Data): elevation.

## Code
`app.js` planner, `bridge.js` storage, routing, search and files, `geo.js` geometry, GPX and KML, `terrain.js` elevation, `layers.js` and `mapstyle.js` map look, `importer.js` Google links, `sw.js` opens the page without internet.

## Credits
Map data © OpenStreetMap contributors (ODbL). Routing: BRouter. MapLibre GL JS (BSD, see `LICENSE-maplibre.txt`). Elevation: Terrain Tiles (Mapzen, AWS Open Data).
