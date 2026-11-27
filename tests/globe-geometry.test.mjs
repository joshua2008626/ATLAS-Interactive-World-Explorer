// Unit tests for the globe geometry pipeline. Run: node tests/globe-geometry.test.mjs
import { earcut, trianglesArea } from '../js/earcut.js';
import { buildLandMesh, preparePolygon, tessellatePolygon, ringArea } from '../js/globe-geometry.js';
import { createPickIndex, pick, countryFocus } from '../js/globe-pick.js';
import { lonLatToVec, vecToLonLat, screenRay, raySphere, orbit, sunPosition, slerpVec, length, dot, cross, sub, normalize, mulberry32, wrapLon, basisFromMatrix, framingDistance } from '../js/globe-math.js';

let passed = 0;
let failed = 0;
function check(name, cond, detail = '') {
  if (cond) passed++;
  else {
    failed++;
    console.log(`FAIL ${name}${detail ? ' — ' + detail : ''}`);
  }
}
const near = (a, b, tol) => Math.abs(a - b) <= tol;
const FL = 2e-4; // positions are Float32, so lon/lat read back from them are good to ~1e-5 degrees
const R = 1;
const H = 0.03;
const TOP = R + H;
const box = (x0, y0, x1, y1) => [x0, y0, x1, y0, x1, y1, x0, y1];
const boxCW = (x0, y0, x1, y1) => [x0, y0, x0, y1, x1, y1, x1, y0];
/** Spherical area of a lat/lon box at radius r. */
const sphBox = (lon0, lon1, lat0, lat1, r) => r * r * ((lon1 - lon0) * Math.PI / 180) * (Math.sin(lat1 * Math.PI / 180) - Math.sin(lat0 * Math.PI / 180));

function meshOf(polygons, id = 'T') {
  return buildLandMesh([{ id, polygons }], { radius: R, height: H });
}
function vtx(m, i) {
  return [m.positions[3 * i], m.positions[3 * i + 1], m.positions[3 * i + 2]];
}
/** Area and orientation stats of the TOP triangles (shade === 1 on all three vertices). */
function topStats(m) {
  let area = 0;
  let wrong = 0;
  let count = 0;
  for (let i = 0; i < m.indices.length; i += 3) {
    const [a, b, c] = [m.indices[i], m.indices[i + 1], m.indices[i + 2]];
    if (m.shade[a] !== 1 || m.shade[b] !== 1 || m.shade[c] !== 1) continue;
    const [pa, pb, pc] = [vtx(m, a), vtx(m, b), vtx(m, c)];
    const n = cross(sub(pb, pa), sub(pc, pa));
    area += length(n) / 2;
    if (length(n) / 2 < 1e-5) continue; // chord slivers along straight boundaries (area ~1e-6 vs ~1e-3 for real triangles) have no observable facing
    const out = normalize([pa[0] + pb[0] + pc[0], pa[1] + pb[1] + pc[1], pa[2] + pb[2] + pc[2]]);
    if (dot(n, out) <= 0) wrong++;
    count++;
  }
  return { area, wrong, count };
}

/* ---------- earcut ---------- */
{
  const rnd = mulberry32(11);
  let bad = 0;
  for (let k = 0; k < 200; k++) {
    const m = 5 + Math.floor(rnd() * 50);
    const pts = [];
    for (let i = 0; i < m; i++) {
      const a = (i / m) * 2 * Math.PI;
      const r = 3 + rnd() * 7;
      pts.push(r * Math.cos(a), r * Math.sin(a));
    }
    const rings = [pts];
    if (rnd() < 0.6) {
      const h = [];
      const mh = 3 + Math.floor(rnd() * 6);
      for (let i = 0; i < mh; i++) {
        const a = (-i / mh) * 2 * Math.PI;
        const r = 0.5 + rnd() * 1.8;
        h.push(r * Math.cos(a) + 0.3, r * Math.sin(a));
      }
      rings.push(h);
    }
    const data = [];
    const holes = [];
    rings.forEach((r, i) => {
      if (i) holes.push(data.length / 2);
      data.push(...r);
    });
    const expect = Math.abs(ringArea(rings[0])) - (rings[1] ? Math.abs(ringArea(rings[1])) : 0);
    if (!near(trianglesArea(data, earcut(data, holes)), expect, 1e-7 * expect)) bad++;
  }
  check('earcut: area of 200 random polygons (60% with holes) equals the polygon area', bad === 0, `${bad} wrong`);
}

/* ---------- coordinates ---------- */
{
  let worst = 0;
  for (const [lon, lat] of [[0, 0], [90, 0], [-90, 0], [179, 10], [-179, -45], [12.5, 78.2], [0, 89]]) {
    const v = lonLatToVec(lon, lat, 2);
    const b = vecToLonLat(...v);
    worst = Math.max(worst, Math.abs(wrapLon(b.lon - lon)), Math.abs(b.lat - lat));
    if (!near(length(v), 2, 1e-12)) worst = 9;
  }
  check('lon/lat <-> vector round trip, radius preserved', worst < 1e-9, String(worst));
  const east = lonLatToVec(90, 0);
  check('east is +X, north is +Y, lon 0 is +Z', near(east[0], 1, 1e-12) && near(lonLatToVec(0, 90)[1], 1, 1e-12) && near(lonLatToVec(0, 0)[2], 1, 1e-12));
}

/* ---------- plain box: area, heights, orientation ---------- */
{
  const m = meshOf([[box(10, 10, 40, 35)]]);
  const s = topStats(m);
  const analytic = sphBox(10, 40, 10, 35, TOP);
  check('box: top surface area matches spherical area within 0.3%', near(s.area / analytic, 1, 0.003), `${s.area} vs ${analytic}`);
  check('box: every top triangle faces outwards', s.wrong === 0 && s.count > 20, `${s.wrong} wrong of ${s.count}`);
  let topOk = true;
  let radii = new Set();
  for (let i = 0; i < m.shade.length; i++) {
    const r = length(vtx(m, i));
    if (m.shade[i] === 1 && !near(r, TOP, 1e-6)) topOk = false;
    if (Math.abs(m.shade[i] - 0.35) < 1e-6) radii.add(r.toFixed(4));
  }
  check('box: top vertices lie exactly on the raised sphere', topOk);
  check('box: wall bottoms sit just below ocean level (radius 0.998)', radii.size === 1 && radii.has('0.9980'), [...radii].join());
  check('box: land is raised above the ocean (height 0.03 = 3% of radius)', m.stats.height === H && TOP > R);
  const finite = [...m.positions, ...m.normals].every(Number.isFinite);
  check('box: no NaN/Infinity in positions or normals', finite);
  check('box: indices in range', Math.max(...m.indices) < m.positions.length / 3);
  // wall normals point away from the land
  let outward = 0;
  let total = 0;
  const centre = lonLatToVec(25, 22.5, 1);
  for (let i = 0; i < m.indices.length; i += 3) {
    const [a, b, c] = [m.indices[i], m.indices[i + 1], m.indices[i + 2]];
    if (m.shade[a] === 1 && m.shade[b] === 1 && m.shade[c] === 1) continue;
    const [pa, pb, pc] = [vtx(m, a), vtx(m, b), vtx(m, c)];
    const fn = cross(sub(pb, pa), sub(pc, pa));
    if (length(fn) < 1e-12) continue;
    total++;
    const nrm = [m.normals[3 * a], m.normals[3 * a + 1], m.normals[3 * a + 2]];
    const away = dot(nrm, normalize(sub(pa, scaleTo(centre, length(pa)))));
    if (dot(fn, nrm) > 0 && away > 0) outward++;
  }
  check('box: every wall triangle is wound to match its normal and faces away from the land', total > 0 && outward === total, `${outward}/${total}`);
  check('box: border segments match the walls one-to-one', m.borders.length / 6 === m.stats.wallQuads && m.stats.wallQuads > 20);
}
function scaleTo(v, r) {
  const l = length(v);
  return [(v[0] / l) * r, (v[1] / l) * r, (v[2] / l) * r];
}

/* ---------- curvature: a big polygon must follow the sphere, not cut through it ---------- */
{
  const m = meshOf([[box(-60, -40, 60, 40)]]);
  let minR = Infinity;
  for (let i = 0; i < m.indices.length; i += 3) {
    const [a, b, c] = [m.indices[i], m.indices[i + 1], m.indices[i + 2]];
    if (m.shade[a] !== 1) continue;
    for (const [u, v] of [[a, b], [b, c], [c, a]]) {
      const [pu, pv] = [vtx(m, u), vtx(m, v)];
      minR = Math.min(minR, length([(pu[0] + pv[0]) / 2, (pu[1] + pv[1]) / 2, (pu[2] + pv[2]) / 2]));
    }
  }
  check('large polygon (120°x80°): no edge dips more than 0.2% below the raised surface', minR > TOP * 0.998, String(minR));
  const s = topStats(m);
  check('large polygon: area within 1% of the analytic spherical area', near(s.area / sphBox(-60, 60, -40, 40, TOP), 1, 0.01), String(s.area / sphBox(-60, 60, -40, 40, TOP)));
}

/* ---------- holes ---------- */
{
  const m = meshOf([[box(0, 0, 40, 30), boxCW(15, 10, 25, 20)]]);
  const s = topStats(m);
  const analytic = sphBox(0, 40, 0, 30, TOP) - sphBox(15, 25, 10, 20, TOP);
  check('polygon with a hole: area excludes the hole', near(s.area / analytic, 1, 0.004), `${s.area} vs ${analytic}`);
  check('polygon with a hole: all top triangles face outwards', s.wrong === 0);
  // hole walls face into the hole (towards the hole centre)
  const hc = lonLatToVec(20, 15, 1);
  let inward = 0;
  let n = 0;
  for (let i = 0; i < m.positions.length / 3; i++) {
    if (Math.abs(m.shade[i] - 0.85) > 1e-6) continue;
    const p = vtx(m, i);
    const ll = vecToLonLat(...p);
    if (ll.lon > 14 && ll.lon < 26 && ll.lat > 9 && ll.lat < 21) {
      n++;
      if (dot([m.normals[3 * i], m.normals[3 * i + 1], m.normals[3 * i + 2]], normalize(sub(hc, normalize(p)))) > 0) inward++;
    }
  }
  check('polygon with a hole: hole walls are lit as facing into the hole', n > 0 && inward === n, `${inward}/${n}`);
  const idx = createPickIndex([{ id: 'D', polygons: [[box(0, 0, 40, 30), boxCW(15, 10, 25, 20)]] }, { id: 'E', polygons: [[box(15, 10, 25, 20)]] }]);
  check('pick: point in the hole belongs to the enclave, not the surrounding country', pick(idx, 20, 15) === 'E' && pick(idx, 5, 5) === 'D' && pick(idx, 60, 5) === null);
}

/* ---------- antimeridian ---------- */
{
  const crossing = [170, 0, -170, 0, -170, 20, 170, 20]; // jumps from +170 to -170
  const m = meshOf([[crossing]]);
  const s = topStats(m);
  check('antimeridian: ring crossing ±180 is one 20°-wide polygon (area within 0.3%)', near(s.area / sphBox(170, 190, 0, 20, TOP), 1, 0.003), `${s.area}`);
  const idx = createPickIndex([{ id: 'F', polygons: [[crossing]] }]);
  check('antimeridian: picking works on both sides of ±180', pick(idx, 175, 10) === 'F' && pick(idx, -175, 10) === 'F' && pick(idx, 180, 10) === 'F' && pick(idx, 160, 10) === null && pick(idx, -160, 10) === null);
  const wide = [170, 0, 190, 0, 190, 20, 170, 20]; // already unwrapped coordinates
  check('antimeridian: coordinates beyond 180 are accepted', near(topStats(meshOf([[wide]])).area / sphBox(170, 190, 0, 20, TOP), 1, 0.003));
}

/* ---------- pole ---------- */
{
  const cap = [-180, -60, -90, -60, 0, -60, 90, -60, 180, -60, 180, -90, -180, -90];
  const m = meshOf([[cap]]);
  const s = topStats(m);
  const analytic = 2 * Math.PI * TOP * TOP * (1 - Math.cos((30 * Math.PI) / 180));
  check('polar cap (Antarctica-style ring): area within 1% of the spherical cap', near(s.area / analytic, 1, 0.01), `${s.area} vs ${analytic}`);
  const open = [-180, -60, -90, -60, 0, -60, 90, -60, 180, -60]; // ring without pole points
  check('polar ring that only touches lat -60 gets closed along the pole', near(topStats(meshOf([[open]])).area / analytic, 1, 0.01));
  const idx = createPickIndex([{ id: 'A', polygons: [[cap]] }]);
  check('pick: polar cap covers every longitude south of -60', pick(idx, 0, -75) === 'A' && pick(idx, 179, -80) === 'A' && pick(idx, -179, -89) === 'A' && pick(idx, 10, -50) === null);
}

/* ---------- topology: no cracks inside a country ---------- */
{
  const m = meshOf([[box(0, 0, 30, 20), boxCW(10, 5, 18, 12)]]);
  const edge = new Map();
  for (let i = 0; i < m.indices.length; i += 3) {
    const t = [m.indices[i], m.indices[i + 1], m.indices[i + 2]];
    if (t.some((v) => m.shade[v] !== 1)) continue;
    for (const [a, b] of [[t[0], t[1]], [t[1], t[2]], [t[2], t[0]]]) {
      const k = a < b ? `${a}_${b}` : `${b}_${a}`;
      edge.set(k, (edge.get(k) ?? 0) + 1);
    }
  }
  let interiorBad = 0;
  let boundary = 0;
  for (const [k, c] of edge) {
    if (c === 2) continue;
    const [a, b] = k.split('_').map(Number);
    const onOutline = (i) => {
      const { lon, lat } = vecToLonLat(...vtx(m, i));
      const onOuter = near(lon, 0, FL) || near(lon, 30, FL) || near(lat, 0, FL) || near(lat, 20, FL);
      const onHole = (near(lon, 10, FL) || near(lon, 18, FL)) && lat >= 5 - FL && lat <= 12 + FL || (near(lat, 5, FL) || near(lat, 12, FL)) && lon >= 10 - FL && lon <= 18 + FL;
      return onOuter || onHole;
    };
    if (c === 1 && onOutline(a) && onOutline(b)) boundary++;
    else interiorBad++;
  }
  check('top surface is watertight: every edge is shared by two triangles except outline edges', interiorBad === 0 && boundary > 20, `bad ${interiorBad}, boundary ${boundary}`);
}

/* ---------- multipolygons, degenerate input, ranges ---------- */
{
  const m = buildLandMesh(
    [
      { id: 'AAA', polygons: [[box(0, 0, 10, 10)], [box(20, 0, 30, 10)], [box(0, 0, 0, 0)]] },
      { id: 'BBB', polygons: [[[1, 1, 2, 2]]] },
      { id: 'CCC', polygons: [[box(-50, 20, -40, 30)]] },
    ],
    { radius: R, height: H }
  );
  check('multipolygon: both islands built, degenerate polygons ignored', m.ranges.length === 3 && m.ranges[0].vertexCount > 0 && m.ranges[2].vertexCount > 0);
  check('degenerate-only country is reported as skipped, not silently dropped', m.skipped.includes('BBB') && !m.skipped.includes('AAA'), m.skipped.join());
  check('ranges are contiguous and cover every vertex', m.ranges[0].vertexStart === 0 && m.ranges[1].vertexStart === m.ranges[0].vertexCount && m.ranges[2].vertexStart + m.ranges[2].vertexCount === m.positions.length / 3);
  check('small meshes use 16-bit indices', m.indices instanceof Uint16Array);
}

/* ---------- picking by ray ---------- */
{
  const idx = createPickIndex([{ id: 'X', polygons: [[box(-10, -10, 10, 10)]] }, { id: 'Y', polygons: [[box(20, -10, 40, 10)]] }]);
  const basis = basisFromMatrix([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 3, 1]); // camera at +Z looking at the origin
  const cam = [0, 0, 3];
  const hit = (nx, ny) => {
    const { origin, dir } = screenRay(cam, basis, 45, 1.5, nx, ny);
    const p = raySphere(origin, dir, TOP);
    return p && pick(idx, ...Object.values(vecToLonLat(...p)));
  };
  check('ray through the screen centre hits lon 0 / lat 0', hit(0, 0) === 'X');
  check('ray far off the globe misses', raySphere(...Object.values(screenRay(cam, basis, 45, 1.5, 1, 1)), TOP) === null);
  check('screen right is east (hits Y at 30°E)', hit(0.45, 0) === 'Y');
  // Every sample point, viewed from a camera above it, picks itself.
  let wrong = 0;
  for (const [lon, lat] of [[0, 0], [5, 5], [-8, 9], [30, 0], [35, -8], [25, 8]]) {
    const camPos = lonLatToVec(lon, lat, 3);
    const back = normalize(camPos);
    let right = normalize(cross([0, 1, 0], back));
    const up = cross(back, right);
    const { origin, dir } = screenRay(camPos, { right, up, back }, 45, 1, 0, 0);
    const p = raySphere(origin, dir, TOP);
    const expect = pick(idx, lon, lat);
    if (!p || pick(idx, ...Object.values(vecToLonLat(...p))) !== expect) wrong++;
  }
  check('ray picking agrees with direct lon/lat picking from six viewpoints', wrong === 0);
}

/* ---------- camera helpers ---------- */
{
  const p = orbit([0, 0, 3], Math.PI / 2, 0);
  check('orbit: +90° azimuth moves the camera from +Z to +X, keeping its distance', near(p[0], 3, 1e-9) && near(length(p), 3, 1e-9));
  const poleLimited = orbit([0, 0, 3], 0, -10);
  check('orbit: polar angle is clamped away from the pole', poleLimited[1] < 3 && poleLimited[1] > 2.9 && Number.isFinite(poleLimited[0]));
  const mid = slerpVec([0, 0, 3], [3, 0, 0], 0.5);
  check('slerp: halfway between +Z and +X stays on the sphere', near(length(mid), 3, 1e-9) && near(mid[0], mid[2], 1e-9));
  const opp = slerpVec([0, 0, 3], [0, 0, -3], 0.5);
  check('slerp: opposite directions do not collapse to zero', length(opp) > 2.99);
  for (const cam of [[0, 0, 3], [3, 0, 0], [0, 3, 0.0001], [-2, 1, 2]]) {
    const sun = sunPosition(cam);
    check(`sun position is finite and in front of the viewer (camera ${cam})`, sun.every(Number.isFinite) && dot(normalize(sun), normalize(cam)) > 0.3);
  }
  { // a 30 degree feature should fill about 60% of the stage height at the computed distance
    const d = framingDistance(30), visible = 2 * (d - 1) * Math.tan((38 * Math.PI) / 360);
    check('framing distance makes a 30 degree feature fill ~60% of the stage', Math.abs((30 * Math.PI / 180) / visible - 0.6) < 0.01, { d, ratio: (30 * Math.PI / 180) / visible });
  }
  check('framing distance grows with country size and stays within limits', framingDistance(2) < framingDistance(60) && framingDistance(0) >= 1.3 && framingDistance(500) <= 3.4);
}

/* ---------- country focus ---------- */
{
  const f = countryFocus({ id: 'Z', polygons: [[box(10, 20, 30, 40)], [box(100, 0, 101, 1)]] });
  check('focus: centroid of the largest landmass, with its angular size', f && near(f.lon, 20, 1e-6) && near(f.lat, 30, 1e-6) && f.spanDeg > 17 && f.spanDeg < 21, JSON.stringify(f));
  const g = countryFocus({ id: 'Z', polygons: [[[170, 0, -170, 0, -170, 20, 170, 20]]] });
  check('focus: antimeridian country is centred on ±180, not 0', g && Math.abs(Math.abs(g.lon) - 180) < 1e-6, JSON.stringify(g));
}

/* ---------- performance and size on a world-sized synthetic input ---------- */
{
  const rnd = mulberry32(5);
  const feats = [];
  for (let c = 0; c < 180; c++) {
    const cx = (rnd() * 340 - 170) | 0;
    const cy = (rnd() * 120 - 60) | 0;
    const n = 40 + Math.floor(rnd() * 60);
    const ring = [];
    const rr = 2 + rnd() * 14;
    for (let i = 0; i < n; i++) {
      const a = (i / n) * 2 * Math.PI;
      const r = rr * (0.7 + rnd() * 0.3);
      ring.push(cx + r * Math.cos(a), Math.max(-85, Math.min(85, cy + r * Math.sin(a) * 0.7)));
    }
    feats.push({ id: 'C' + c, polygons: [[ring]] });
  }
  const t0 = performance.now();
  const m = buildLandMesh(feats, { radius: R, height: H });
  const ms = performance.now() - t0;
  check(`performance: 180 synthetic countries (~9k points) build in under 3 s (took ${ms.toFixed(0)} ms)`, ms < 3000);
  check(`size: ${m.stats.vertices} vertices, ${m.stats.triangles} triangles stays within a mobile-friendly budget (<400k triangles)`, m.stats.triangles < 400000);
  check('synthetic world: nothing skipped, all numbers finite', m.skipped.length === 0 && m.positions.every(Number.isFinite));
}

console.log(`${passed}/${passed + failed} globe geometry tests passed`);
process.exit(failed ? 1 : 0);
