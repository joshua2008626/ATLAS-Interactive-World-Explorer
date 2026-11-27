// Tests for the GeoJSON converter and the globe data validator. Run: node tests/globe-data.test.mjs [path/to/globe-countries.json]
import { readFileSync, existsSync } from 'node:fs';
import { convert, resolveId, simplifyRing } from '../tools/globe-data-lib.mjs';
import { validateGlobeData } from '../js/globe-data.js';
import { buildLandMesh } from '../js/globe-geometry.js';
import { createPickIndex, pick } from '../js/globe-pick.js';

let passed = 0;
let failed = 0;
const check = (name, cond, detail = '') => {
  if (cond) passed++;
  else {
    failed++;
    console.log(`FAIL ${name}${detail ? ' — ' + detail : ''}`);
  }
};
const known = new Set(['AAA', 'BBB', 'CCC', 'DDD', 'EEE']);
const sq = (x, y, s) => [[x, y], [x + s, y], [x + s, y + s], [x, y + s], [x, y]];

/* id resolution */
check('resolveId: ISO_A3', resolveId({ properties: { ISO_A3: 'AAA' } }, known) === 'AAA');
check('resolveId: Natural Earth -99 falls back to ADM0_A3', resolveId({ properties: { ISO_A3: '-99', ADM0_A3: 'BBB' } }, known) === 'BBB');
check('resolveId: ISO_A3_EH preferred when valid', resolveId({ properties: { ISO_A3_EH: 'CCC', ISO_A3: '-99' } }, known) === 'CCC');
check('resolveId: top-level feature id and lowercase codes', resolveId({ id: 'ddd', properties: {} }, known) === 'DDD' && resolveId({ properties: { iso_a3: 'eee' } }, known) === 'EEE');
check('resolveId: unknown codes are not guessed', resolveId({ properties: { ISO_A3: 'XXX', NAME: 'Aaa' } }, known) === null);

/* simplification */
{
  const ring = [];
  for (let i = 0; i < 100; i++) ring.push([i, 0]); // a long straight edge
  ring.push([99, 10], [0, 10]);
  const s = simplifyRing(ring, 0.01);
  check('simplify: collinear points removed, corners kept', s.length === 4 && s.some((p) => p[0] === 0 && p[1] === 10), JSON.stringify(s));
  const tri = [[0, 0], [10, 0], [5, 8]];
  check('simplify: small rings are untouched', simplifyRing(tri, 5).length === 3);
}

/* conversion */
{
  const gj = {
    type: 'FeatureCollection',
    features: [
      { type: 'Feature', properties: { ISO_A3: 'AAA' }, geometry: { type: 'MultiPolygon', coordinates: [[sq(0, 0, 10)], [sq(30, 0, 0.1)], [sq(40, 0, 6)]] } },
      { type: 'Feature', properties: { ISO_A3: 'AAA' }, geometry: { type: 'Polygon', coordinates: [sq(60, 0, 8)] } }, // same country again: merged
      { type: 'Feature', properties: { ISO_A3: '-99', ADM0_A3: 'BBB' }, geometry: { type: 'Polygon', coordinates: [sq(-30, 0, 0.2)] } }, // tiny but the only landmass: kept
      { type: 'Feature', properties: { ISO_A3: 'CCC' }, geometry: { type: 'Polygon', coordinates: [sq(0, 20, 20), sq(5, 25, 5).reverse()] } }, // with hole
      { type: 'Feature', properties: { ISO_A3: 'ZZZ', NAME: 'Nowhere' }, geometry: { type: 'Polygon', coordinates: [sq(0, 0, 5)] } },
      { type: 'Feature', properties: { ISO_A3: 'DDD' }, geometry: { type: 'Point', coordinates: [1, 2] } },
    ],
  };
  const r = convert(gj, known, { tolerance: 0, minArea: 0.5 });
  const by = Object.fromEntries(r.features.map((f) => [f.id, f]));
  check('convert: only known countries, sorted by id', r.features.map((f) => f.id).join() === 'AAA,BBB,CCC');
  check('convert: duplicate features for one country are merged', by.AAA.polygons.length === 3, String(by.AAA.polygons.length));
  check('convert: tiny islands dropped, but a country keeps its largest landmass', r.dropped.tinyPolygons === 1 && by.BBB.polygons.length === 1);
  check('convert: closing points are removed (4 corners, not 5)', by.AAA.polygons[0][0].length === 8);
  check('convert: holes are kept as extra rings', by.CCC.polygons[0].length === 2);
  check('convert: unmatched GeoJSON features and missing dataset countries are reported', r.unmatched.includes('Nowhere') && r.missing.join() === 'DDD,EEE', JSON.stringify([r.unmatched, r.missing]));
  check('convert: unsupported geometry (Point) is counted, not crashed on', r.dropped.unsupported === 1);
  let threw = false;
  try {
    convert({ type: 'Feature' }, known);
  } catch {
    threw = true;
  }
  check('convert: rejects input that is not a FeatureCollection', threw);
  const v = validateGlobeData({ version: 1, features: r.features });
  check('convert output passes the runtime validator', v.ok, v.errors.join('; '));
  const mesh = buildLandMesh(r.features);
  check('convert output builds a mesh with no skipped countries', mesh.skipped.length === 0 && mesh.stats.triangles > 0);
  const idx = createPickIndex(r.features);
  check('convert output: hole in CCC is picked as ocean, ring body as CCC', pick(idx, 7, 27) === null && pick(idx, 2, 22) === 'CCC');
}

/* validator */
{
  const good = { version: 1, features: [{ id: 'AAA', polygons: [[[0, 0, 1, 0, 1, 1]]] }] };
  check('validator: accepts a minimal valid file', validateGlobeData(good).ok);
  const bads = {
    'wrong version': { version: 2, features: good.features },
    'no features': { version: 1, features: [] },
    'lowercase id': { version: 1, features: [{ id: 'aaa', polygons: good.features[0].polygons }] },
    'duplicate ids': { version: 1, features: [good.features[0], good.features[0]] },
    'ring too short': { version: 1, features: [{ id: 'AAA', polygons: [[[0, 0, 1, 1]]] }] },
    'odd-length ring': { version: 1, features: [{ id: 'AAA', polygons: [[[0, 0, 1, 0, 1, 1, 5]]] }] },
    'latitude out of range': { version: 1, features: [{ id: 'AAA', polygons: [[[0, 0, 1, 0, 1, 95]]] }] },
    'NaN coordinate': { version: 1, features: [{ id: 'AAA', polygons: [[[0, 0, 1, 0, null, 1]]] }] },
    'polygon without rings': { version: 1, features: [{ id: 'AAA', polygons: [[]] }] },
    'not an object': 'hello',
  };
  for (const [name, data] of Object.entries(bads)) check(`validator rejects: ${name}`, !validateGlobeData(data).ok);
}

/* optional: a real or fixture file given on the command line */
const file = process.argv[2];
if (file && existsSync(file)) {
  const json = JSON.parse(readFileSync(file, 'utf8'));
  const v = validateGlobeData(json);
  check(`${file}: passes validation`, v.ok, v.errors.join('; '));
  if (v.ok) {
    const t0 = performance.now();
    const m = buildLandMesh(v.features);
    const ms = performance.now() - t0;
    console.log(`  ${v.features.length} countries -> ${m.stats.vertices} vertices, ${m.stats.triangles} triangles, ${m.stats.borderSegments} border segments in ${ms.toFixed(0)} ms`);
    check(`${file}: builds without skipped countries`, m.skipped.length === 0, m.skipped.join());
    check(`${file}: mesh within mobile budget (<400k triangles) and build under 5 s`, m.stats.triangles < 400000 && ms < 5000);
    const idx = createPickIndex(v.features);
    let missed = 0;
    for (const f of v.features) {
      // every country must be pickable at a point inside its own largest polygon's outline bounds
      const ring = f.polygons[0][0];
      let hit = false;
      for (let i = 0; i < ring.length && !hit; i += 2) {
        const nx = ring[i] + (ring[(i + 2) % ring.length] - ring[i]) * 0.5;
        const ny = ring[i + 1] + (ring[(i + 3) % ring.length] - ring[i + 1]) * 0.5;
        const cx = (nx + ring.reduce((a, v, k) => (k % 2 ? a : a + v), 0) / (ring.length / 2)) / 2;
        const cy = (ny + ring.reduce((a, v, k) => (k % 2 ? a + v : a), 0) / (ring.length / 2)) / 2;
        if (pick(idx, cx, cy) === f.id) hit = true;
      }
      if (!hit) missed++;
    }
    check(`${file}: most countries can be picked from an interior point (${missed} concave/odd shapes missed)`, missed <= Math.ceil(v.features.length * 0.1), String(missed));
  }
}

console.log(`${passed}/${passed + failed} globe data tests passed`);
process.exit(failed ? 1 : 0);
