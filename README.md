# ATLAS — Interactive World Explorer

*Discover the world. One country at a time.*

ATLAS is a frontend-only educational geography platform built with HTML5, CSS3 and vanilla ES6 JavaScript. All data is bundled in the repository; no backend, API keys or accounts are needed.

> **Status:** under active development. Phases 1 to 8 are implemented. The app is waiting for the real country dataset and world map file described below.

## Run locally

ES modules and `fetch()` need an HTTP server (opening `index.html` via `file://` will not work):

```bash
cd ATLAS
python3 -m http.server 8000
# or: npx serve .
```

Then open <http://localhost:8000>.

## Deploy to GitHub Pages

1. Create a GitHub repository and push this folder to the `main` branch.
2. In **Settings → Pages**, set **Source** to **GitHub Actions**.
3. The included workflow (`.github/workflows/deploy.yml`) publishes the site on every push.
4. Open the published URL (`https://<user>.github.io/<repo>/`).

All asset paths are relative and routing uses the URL hash (`#/home`), so the app works under a repository subpath.

## Your data and LocalStorage

Favorites, explored countries, quiz history, settings and progress are stored in your browser's LocalStorage. This data belongs to the **current browser and device** and is **not synchronized across devices**. Use *Settings → Export data* to move it manually. If LocalStorage is unavailable (for example in some private modes), ATLAS falls back to in-memory storage for the session.

## Data and map files

**Bundled data (built from three open sources).** `data/countries.json`, `continents.json` and `meta.json` come from `tools/enrich-countries.mjs`, which joins on the ISO 3166-1 alpha-3 code:

| Source | Used for | Licence |
| --- | --- | --- |
| Your supplied `countries.json` (kept at `tools/source/countries.source.json`) | which 249 entries exist, ISO codes, names, flags | not stated in the file; add it to `data/meta.json` |
| [mledoze/countries](https://github.com/mledoze/countries), commit `5d15c0f` (2026-11-17) | official names, capitals, region, area, currencies, official languages, calling codes, land borders, coordinates | ODbL 1.0 (credit required) |
| World Bank SP.POP.TOTL via [datasets/population](https://github.com/datasets/population), commit `d4b1a4a` | population, latest year per country (2025) | ODC-PDDL 1.0 |
| IANA time zone database 2026e (`zone.tab`) | time zones per country | public domain |

Rebuild: `node tools/enrich-countries.mjs --base tools/source/countries.source.json --src <mledoze>/dist/countries.json --population <datasets/population>/data/population.csv --zone-tab /usr/share/zoneinfo/zone.tab --zone-tab-version 2026e` (see the tool's header for all options). The list has 249 entries including territories, not only sovereign states.

Coverage: continent 249, capital 244, area 248, population 215, time zones 247, languages 248, currencies 245, borders 163 (the rest have no land border). Time zones (247) come from the IANA time zone database (`zone.tab`, version 2026e, public domain) via `--zone-tab`, shown with the standard (non-daylight-saving) UTC offset; countries with many zones collapse into a summary. The 34 countries without a population and the 5 without a capital have no value in the sources, so they also show "Data unavailable". Continents are derived from the source region (the Americas split at subregion "South America"). Languages are the official ones, not all spoken. One one-sided border entry in the source (Sri Lanka listing India) was removed and is recorded in `meta.json`.

Geometry: `data/globe-countries.json` (727 KB, about 238k triangles) is built from Natural Earth 1:10m admin-0 (public domain) via [datasets/geo-countries](https://github.com/datasets/geo-countries) (commit `ca3b715`) with `tools/build-globe-data.mjs`. Touch devices load `data/globe-countries-lite.json` instead (279 KB, about 117k triangles; the full file is used if the lite one is missing). Simplification is adaptive, so small islands and microstates keep their shape. `maps/world-map.svg` (equirectangular) is generated from the full file by `tools/build-map-svg.mjs`, so the 2D map and the globe share one source. **238 of 249 countries have a shape.** The other 11 (BES, BVT, CXR, CCK, GUF, GLP, MTQ, MYT, REU, SJM, TKL) are folded into a parent country in Natural Earth (for example French Guiana into France, Svalbard into Norway) or have no polygon. They stay searchable and are listed as "not drawn". Natural Earth's boundaries reflect its own choices on disputed territory.

## Quiz Arena

- Eight categories, 10/15/20 questions, three difficulty levels and an optional per-question timer (faster correct answers earn up to 50% bonus points). Best scores are kept per category, difficulty and length; the last 10 results appear on the quiz page.
- Flag, capital, identification, continent, currency and map questions are **generated from `data/countries.json`**, so answers cannot drift from the data. Transcontinental countries (for example Russia and Türkiye) are skipped in the continent category because either answer can be defended. World-fact questions live in `data/quizzes.json`.
- `node tests/validation.js` builds every possible question at every difficulty, re-derives each answer independently from the dataset, rejects duplicate options, and requires at least 300 distinct questions.
- **Flags on Windows:** some Windows browsers draw flag emoji as two letters. ATLAS detects this and disables the flag category with an explanation. Everything else still works. Bundled flag images would remove the limitation.
- The facts in `data/quizzes.json` were written for ATLAS from widely documented geography; spot-check them against a reference before publishing.

## 3D globe

The **3D Globe** page (`#/globe`, `#/globe/IND`) draws the countries as genuinely raised 3D land geometry (extruded polygons with side walls and raised border lines, not a texture on a sphere) using Three.js. Drag or touch to rotate, wheel or pinch to zoom, hover for a name tooltip, click or tap to select. The info panel shows flag, name, capital, continent and population from `data/countries.json` and links to the normal country profile. Favorites and "explored" use the same LocalStorage state as the rest of the app, and the camera flies to a selected country. Keyboard: arrows rotate, `+`/`-` zoom, `0` resets, Space pauses or resumes rotation.

Bundled: **Three.js r187** (MIT) in `assets/vendor/three/` (installed with `node tools/vendor-three.mjs --from=<three checkout or node_modules/three>`) and the country geometry above. To use a different detail level run `node tools/build-globe-data.mjs --input=countries.geojson --dataset=data/countries.json --out=data/globe-countries.json --tolerance=0.05 --min-area=0.05 --source="..."` (flags use `--name=value`); the full file builds a mesh in about 0.5 s. The tool prints countries it could not match and countries with no shape.

If those files are removed the page shows an explanatory fallback (country search and the info panel still work) and the rest of ATLAS is unaffected. The same fallback appears when WebGL is unavailable, the geometry file is invalid, or the GPU context is lost (with a retry button).

Notes: relief height is stylised (about 3% of the radius) and does not represent elevation. Shadows are on for desktop and off on touch devices, which also use a lower-detail mesh and pixel ratio. All geometries, materials, listeners and the renderer are disposed when you leave the page. Run `node tests/globe-geometry.test.mjs` and `node tests/globe-data.test.mjs` for the unit tests.

## Project structure

```
index.html
css/        style.css · themes.css · components.css · map.css · countries.css · compare.css · quiz.css · learn.css · library.css · globe.css · responsive.css
js/         app.js · navigation.js · storage.js · search.js · icons.js · settings.js
            globe.js · globe-view.js · globe-geometry.js · globe-math.js · globe-pick.js · globe-data.js · earcut.js
            data.js · map.js · map-view.js · countries.js · country-details.js · comparison.js · quiz.js · quiz-bank.js · home.js · ui.js
data/       countries.json · continents.json · meta.json (generated, see above)
            quizzes.json (hand-written world-fact questions)
maps/       world-map.svg
tools/      normalize-countries.mjs · convert-countries.mjs · build-globe-data.mjs · globe-data-lib.mjs · vendor-three.mjs (offline developer tools)
tests/      validation.js (datasets and quiz questions) · globe-geometry.test.mjs · globe-data.test.mjs
assets/vendor/three/   (added by tools/vendor-three.mjs)
```

## Third-party libraries

Icons are an inline SVG set in `js/icons.js` (Lucide-style, ISC licensed shapes), so no CDN is required. Charts are built from accessible HTML/CSS bars, so no charting library is needed. (Chart.js was not available offline when this was built; it can be vendored under `assets/vendor/` later if richer charts are wanted.)

Three.js r187 (MIT, © three.js authors) is vendored in `assets/vendor/three/` and loaded on demand for the 3D globe. `js/earcut.js` is a port of the earcut polygon triangulation algorithm (ISC, Mapbox). Natural Earth data, if you use it, is public domain.

## Status

All nine sections are implemented. What still depends on you is the **source data** (see "Data and map files"): until `data/countries.json`, `data/continents.json`, `data/meta.json` and a world map SVG are in place, the country-based pages show a clear "data not available" state and `npm`-free validation (`node tests/validation.js --expected=195`) fails by design, so a deployment cannot go out with missing data.

## Known limitations

- **No real dataset or map is bundled.** The app was tested with a synthetic 195-country fixture and a toy SVG map. Run the converter and validator, then spot-check real pages before publishing.
- **Hand-written content is not individually cited.** `data/quizzes.json`, `data/learning-content.json`, `data/landmarks.json` were written without per-fact citations; spot-check them. Country-based quiz questions are generated from the dataset and re-verified by `js/quiz-bank.js`.
- **3D globe was checked in software WebGL only** (headless Chromium with SwiftShader): rendering, picking, themes, mobile layout and cleanup were verified there. Frame rate on real GPUs, Safari, Firefox and physical phones has not been measured. Touch devices use the lite geometry (about 117k triangles), a lower pixel ratio and no shadows; if a phone still struggles, rebuild the lite file with a larger `--tolerance` (for example 0.25).
- **Flag emoji.** Some Windows browsers draw flag emoji as two letters. ATLAS detects this and disables the flag quiz category rather than showing a broken one.
- **Charts are HTML/CSS bars**, not Chart.js (see above).
- **Progress is per browser and device.** Use Settings → Export / Import to move it.
- **Automated tests only cover Chromium.** No screen-reader, real-phone or contrast audit has been done.

## License

MIT
