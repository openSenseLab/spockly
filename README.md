# spockly

Data science with blocks: learners build **data journals** that mix narrative text,
data inspection and block-based analyses, similar to a Jupyter notebook or R Markdown
document, but without writing code. Finished journals are shared as an interactive web
page through a link.

## Workflow

1. **Load data**: data blocks are Blockly workspaces too. Load blocks fetch an example
   dataset, an uploaded CSV/GeoJSON file or a URL (e.g. openSenseMap) under a dataset name.
2. **Look at the data**: every dataset gets a *Preview* of its rows as they are (no
   ready-made statistics, charts or maps: learners explore the data themselves; JSON files
   also show their *Structure*).
   Select blocks in the data block make a new, smaller table from what is actually needed;
   the original stays as it is (run the data block once so their pickers know the columns):
   - `select createdAt, temperature, humidity from raw as dataset measurements`
     generates `measurements = raw[["createdAt", "temperature", "humidity"]].copy()`.
     This is also how to clean up a table with many empty or unneeded columns: they are
     simply not selected (`remove column` in an analysis removes a single column)
   - `select from raw the list boxes, fields name, lastMeasurementAt as dataset boxes` turns a
     list inside a JSON file into a table; text columns holding ISO dates become dates
   - for a list inside another list the fields of the outer items can be kept in every row:
     `select from station the list sensors › each › lastMeasurements, fields createdAt, value,
     sensors_title as dataset measurements` (openSenseMap `/boxes/<id>/sensors?count=…`) gives
     one row per measurement with its sensor. Colour a chart by `sensors_title` for one line per
     sensor, or turn it into one column per sensor with the analysis step
     `one column per sensors_title with values of value for each createdAt` (`pivot_table`)
   - `select value meta.total from raw as total` keeps a single JSON value (*Values* category)

   Each new table gets its own preview ("Selected from raw") and is used with *use dataset*.
   A pipeline is **a table that its steps change**: a column block is a column name of the
   table it sits in (`temperature` inside `use dataset measurements` generates `df["temperature"]`).
   The *Data* category of the analysis toolbox lists the columns of the table at the end of
   each `use dataset` block in that workspace, including columns its steps add (`new column`,
   `group by`, …), once the data block has run; a map layer or "… within" step that reads
   another dataset also lists that dataset's columns. A column the table doesn't have at that
   point (e.g. after `group by`) gets a warning, so does a column outside a pipeline (it makes
   no code). *Values* has the values taken with `select value` and a colour block.
   Column, dataset and value blocks plug into analysis blocks instead of dropdown menus.
   Charts and key figures take them as external inputs (`createdAt` on the x axis,
   `temperature` and `humidity` on two y axes). The colour gap of charts and maps takes a
   column (colour by value) or a colour block (one fixed colour, chosen from a palette).
   Gaps are type-checked from the table's column types: a column only fits column gaps, a
   dataset only dataset gaps, a number value only number gaps; numeric columns also fit
   calculations and the filter's value. Option menus such as operators or aggregations stay
   menus; typed-in numbers stay possible.
3. **Analyse**: each analysis block holds its own Blockly workspace. A pipeline
   starts with `use dataset …`, stacks steps (filter, group, compute, spatial
   operations) and ends with outputs (table, chart, map, key figure).
   `save as new dataset` makes a result available to later workspaces, which is
   how several workspaces connect.
4. **Tell the story**: Markdown text blocks plus interpretation notes per block.
5. **Share**: the preview shows the reader view; *Share* publishes the journal under a
   short link. Sharing again updates the same link; *Stop sharing* deletes it.

## Examples

The journal menu opens two example journals (synthetic data in `public/data`). Both ask
questions instead of giving answers; learners look, decide and write down what they find.

- **Temperature and humidity** (use case 1, the starting point for a workshop): a week of
  readings from one measuring device (`measurements.csv`: temperature, humidity, air pressure, light,
  every 10 minutes, with a few sensor glitches and dropped readings). Load, select the
  needed columns, look at the summary and a two-panel line chart, remove the outliers with
  filters, compare. With their own measuring device, learners drop the CSV from the SD card (or the
  phyphox export) into the data block instead.
- **Air quality in the city**: stations, zones and the spatial blocks (maps, counts within
  areas, hexagon grid).

## Spatial analysis and maps

The *Spatial* category groups typical GIS operations:

- **Create**: points from lon/lat columns, centre points, centre coordinates
- **Measure**: distance to a location, distance to the nearest feature of another dataset, area, length
- **Select**: features near a location, features inside/outside the areas of another dataset
- **Combine datasets**: spatial join (attributes of the containing area), count points per area, statistic of points per area
- **Geoprocessing**: buffer (metres), dissolve, convex hull, square/hexagon grid with counts

Spatial blocks generate GeoPandas code. Measurements (distance, area, buffer, grids) are
done in the UTM zone estimated from the data (`df.to_crs(df.estimate_utm_crs())`).
GeoPandas is installed on first use without fiona (GeoJSON is read with
`GeoDataFrame.from_features`), folium comes from PyPI (pinned 0.20.0).

*Show map* draws several layers (the current data or other datasets) as points,
proportional circles, areas or lines, with colour, size and labels per layer, a choice of
basemap (Esri grey canvas, OpenStreetMap, OpenTopoMap, Esri imagery), a layer switcher
and a scale bar.

## Reusing analyses

- **My blocks**: right-click any block or pipeline → *Save to my blocks*. Saved blocks are
  kept in the browser (independent of journals) and appear in the *My blocks* toolbox
  category of every workspace, ready to drag in. *My blocks…* in the ⋮ menu renames,
  deletes, exports and imports them, e.g. to hand prepared steps to a class.
- **Duplicate**: the ⋯ menu of a journal block copies it, with all its blocks, right below.
- Within a page, Blockly's copy/paste (Ctrl/Cmd+C, Ctrl/Cmd+V) also works across workspaces.

### GIS files

*Load GIS file* (upload) and *Load GIS file from web address* read files with
`gpd.read_file`. In the browser this works for **zipped Shapefiles** (.zip with .shp,
.dbf, .shx, .prj; a zip may hold several layers) and **FlatGeobuf** (.fgb); GeoJSON is
read with `GeoDataFrame.from_features`. After the first run, the layer field lists all
layers of the file.

Example: the administrative boundaries of NRW,
`https://www.opengeodata.nrw.de/produkte/geobasis/vkg/dvg/dvg2/dvg2_EPSG25832_Shape.zip`
(layers: state `dvg2bld_nw`, districts `dvg2krs_nw`, …). The centre of the state:
*use dataset* → *turn features into centroids* → *add centre coordinates*.

Not yet supported in the browser: GeoPackage (crashes Pyodide's GDAL build), KML, GML
and GPX (no driver). The app explains this instead of running the code. GDAL comes with
fiona (11 MB), loaded only when a block reads a GIS file. Spatial steps that combine
datasets convert the other dataset to the current coordinate system; maps show
everything in WGS 84.

## Lab mode

`#/lab` (the *Journal | Lab* switch in the top bar) is a plain block-based data science
workspace: one Blockly workspace with every block (loading and analysis), results and the
generated Python beside it, no journal around it. Each run starts from a clean Python
state. *Add to journal* moves the blocks into the journal as a data block and an
analysis block.

## Architecture

| Concern | Choice |
| --- | --- |
| UI | React 19, Tailwind CSS 4, Radix primitives (`radix-ui`, unstyled) wrapped in `src/components/ui`, lucide icons, Zustand |
| Blocks | Blockly 13 (custom blocks generate Python) |
| Execution | Pyodide in a Web Worker, one shared namespace like a Jupyter kernel. No server, data stays in the browser |
| Generated code | Plain Python: pandas, GeoPandas, Altair (charts), folium (maps). Results are shown with `display()`, as in Jupyter |
| Rendering | Altair charts through vega-embed; folium maps in a sandboxed frame; Leaflet for maps |
| Persistence | IndexedDB (journal autosave, including uploaded files), `.spockly.json` export/import |
| Sharing | Short links `/s/<id>`: the published journal (texts, outputs, blocks, no raw data or files) is stored by a tiny Node server (`server/`, no dependencies). Without a server it falls back to the whole journal in the URL fragment `#/view/…` |
| i18n | Typed dictionaries in `src/i18n` (`en.ts`, `de.ts`); Blockly's own texts via `blockly/msg/*` |

```
src/
  blockly/      block definitions, Python generators, toolbox (columns of the current table), migrations
  kernel/       Pyodide worker, kernel client, runtime.py (display(), print capture, dataset profiles; never called by generated code)
  journal/      types, store, runner (executes cells in order), sharing, samples, example journals, markdown
  lab/          lab mode: single workspace, its store and the add-to-journal conversion
  components/   ui (small Tailwind kit), editor (cells, workflow), inspect (data preview, JSON structure), outputs, viewer
  i18n/         en / de messages
public/data/    synthetic sample datasets (regenerate with python3 scripts/make_samples.py)
```

### Adding a block

1. Define it in `src/blockly/blocks.ts` (texts come from `blocks` in both dictionaries).
2. Add a generator in `src/blockly/generators.ts` that writes plain pandas/GeoPandas code
   (register imports with `addImports`; inside pipelines the data is the variable `df`).
3. If the step changes columns, teach `applyStep` in `src/blockly/schema.ts` about it.
4. Add it to the toolbox in `src/blockly/toolbox.ts`.

## Deployment

```bash
npm ci && npm run build
PORT=8787 SPOCKLY_DATA_DIR=/var/lib/spockly npm start   # app + short-link API
```

`server/index.ts` runs directly with Node 24 (no build step for the server) and serves
`dist/` plus the API. Put it behind a reverse proxy with HTTPS. Shared journals are gzip
files in `SPOCKLY_DATA_DIR`, one per link, plus a small metadata file with the hash of
the edit token. Back up or clean up that folder as needed; there is no expiry yet.

### Docker

The image is published as `ghcr.io/opensenselab/spockly` (amd64 and arm64):

```bash
docker compose pull && docker compose up -d   # published image, http://localhost:8787
docker compose up -d --build                  # or build it from this checkout
```

`SPOCKLY_PORT` changes the port on the host, `SPOCKLY_VERSION` selects an image tag
(default `latest`). Without Compose:

```bash
docker run -d --init --restart unless-stopped -p 8787:8787 -v spockly-data:/data ghcr.io/opensenselab/spockly
```

The image (Node 24 Alpine) holds only `dist/` and `server/` and runs as the unprivileged
`node` user. Shared journals live in the volume mounted at `/data`; back it up with the
host's volume tools. Put the container behind a reverse proxy with HTTPS as above.

`.github/workflows/docker.yml` builds the image for every pull request and publishes it
from `main` (tags `latest`, `main`, `sha-…`) and from version tags (`v1.2.3` → `1.2.3`, `1.2`).

API (also available in `npm run dev` and `npm run preview`):

| Method | Path | |
| --- | --- | --- |
| `POST` | `/api/journals` | publish, returns `{ id, token }` (rate-limited per IP) |
| `GET` | `/api/journals/:id` | read a published journal |
| `PUT` | `/api/journals/:id` | update, needs `Authorization: Bearer <token>` |
| `DELETE` | `/api/journals/:id` | delete, needs the token |

### In the local network

- Development: `npm run dev:lan` (Vite prints the network address, e.g. `http://192.168.2.154:5173/`).
- Production: `npm start` already listens on all network interfaces (port 8787).

Open spockly via that network address (not `localhost`) before sharing, because short
links use the address the app was opened with. On macOS, allow incoming connections for
Node if the firewall asks. Over plain `http://` the app works fully (no HTTPS-only browser
APIs are required); students' browsers still need internet access for Pyodide and the
map tiles.

## Scripts

- `npm run dev`: start the dev server
- `npm run dev:lan`: dev server reachable from other devices in the local network
- `npm run build`: type-check and build
- `npm run lint`: run oxlint
- `npm start`: production server (after `npm run build`)
