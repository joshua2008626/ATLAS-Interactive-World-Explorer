// Builds the raised-continent mesh data for the globe from country polygons.
// Pure JavaScript (no DOM, no Three.js): returns typed arrays that the scene turns into a BufferGeometry.
//
// Input feature:  { id, polygons: [ [ outerRing, hole, hole... ], ... ] }
//                 each ring is a flat [lon, lat, lon, lat, ...] array (closing point not repeated).
// Every polygon becomes:
//   * a TOP surface at radius (R + height): the polygon is triangulated in lon/lat, then edges are
//     subdivided until they are short enough to follow the sphere's curvature, and projected outwards;
//   * WALLS from the ocean surface (radius R) up to the top along every ring, so the land is a solid
//     slab that visibly rises out of the water;
//   * BORDER line segments along every ring just above the top surface.
import { earcut } from './earcut.js';
import { lonLatToVec, cross, normalize, scale, sub, length } from './globe-math.js';

export const DEFAULTS = Object.freeze({ radius: 1, height: 0.03, maxEdgeDeg: 2.5, wallSink: 0.002, borderLift: 0.0015 });

/* ---------- ring preparation ---------- */

/** Make longitudes continuous along the ring (no ±360 jumps). Returns [lon, lat, ...] as a plain array. */
export function unwrapRing(input) {
  let ring = input;
  if (ring.length >= 8 && ring[0] === ring[ring.length - 2] && ring[1] === ring[ring.length - 1]) ring = ring.slice(0, -2); // drop repeated closing point
  const out = new Array(ring.length);
  let prev = ring[0];
  out[0] = prev;
  out[1] = ring[1];
  for (let i = 2; i < ring.length; i += 2) {
    let lon = ring[i];
    while (lon - prev > 180) lon -= 360;
    while (lon - prev < -180) lon += 360;
    out[i] = lon;
    out[i + 1] = ring[i + 1];
    prev = lon;
  }
  // A ring that goes all the way around a pole ends ~360° away from where it started:
  // close it along the pole so it is a proper planar polygon.
  const n = out.length;
  const gap = out[n - 2] - out[0];
  if (Math.abs(gap) > 180) {
    let meanLat = 0;
    for (let i = 1; i < n; i += 2) meanLat += out[i];
    const pole = meanLat < 0 ? -90 : 90;
    out.push(out[n - 2], pole, out[0], pole);
  }
  return out;
}

export function ringArea(r) {
  let s = 0;
  for (let i = 0; i < r.length; i += 2) {
    const j = (i + 2) % r.length;
    s += r[i] * r[j + 1] - r[j] * r[i + 1];
  }
  return s / 2;
}

function reversed(r) {
  const out = new Array(r.length);
  for (let i = 0, j = r.length - 2; i < r.length; i += 2, j -= 2) {
    out[i] = r[j];
    out[i + 1] = r[j + 1];
  }
  return out;
}

function meanLon(r) {
  let s = 0;
  for (let i = 0; i < r.length; i += 2) s += r[i];
  return s / (r.length / 2);
}

function shiftLon(r, d) {
  if (!d) return r;
  const out = r.slice();
  for (let i = 0; i < out.length; i += 2) out[i] += d;
  return out;
}

/** Densify: insert points so no edge is longer than maxEdge degrees (measured as max(|dlon|, |dlat|)). */
export function densifyRing(r, maxEdge) {
  const out = [];
  const n = r.length / 2;
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n;
    const x0 = r[2 * i];
    const y0 = r[2 * i + 1];
    const dx = r[2 * j] - x0;
    const dy = r[2 * j + 1] - y0;
    const steps = Math.max(1, Math.ceil(Math.max(Math.abs(dx), Math.abs(dy)) / maxEdge));
    for (let k = 0; k < steps; k++) out.push(x0 + (dx * k) / steps, y0 + (dy * k) / steps);
  }
  return out;
}

/**
 * Unwraps and orients a polygon's rings in lon/lat: outer ring counter-clockwise, holes clockwise
 * (so land is always on the left of the direction of travel). Holes are moved onto the same
 * longitude branch as the outer ring. Returns null for degenerate polygons.
 */
export function preparePolygon(rings) {
  if (!rings?.length || rings[0].length < 6) return null;
  let outer = unwrapRing(rings[0]);
  if (ringArea(outer) < 0) outer = reversed(outer);
  if (Math.abs(ringArea(outer)) < 1e-9) return null;
  const mid = meanLon(outer);
  const holes = [];
  for (let k = 1; k < rings.length; k++) {
    if (!rings[k] || rings[k].length < 6) continue;
    let h = unwrapRing(rings[k]);
    h = shiftLon(h, 360 * Math.round((mid - meanLon(h)) / 360));
    if (ringArea(h) > 0) h = reversed(h);
    if (Math.abs(ringArea(h)) > 1e-9) holes.push(h);
  }
  return { outer, holes };
}

/* ---------- triangulation + curvature-following subdivision ---------- */

/** Triangulate a prepared polygon and subdivide so every edge is <= maxEdge degrees. Returns { pts, tris } (planar lon/lat). */
export function tessellatePolygon(poly, maxEdge) {
  const outer = densifyRing(poly.outer, maxEdge);
  const holes = poly.holes.map((h) => densifyRing(h, maxEdge));
  const data = [...outer];
  const holeIdx = [];
  for (const h of holes) {
    holeIdx.push(data.length / 2);
    data.push(...h);
  }
  // Earcut drops exactly-collinear points, which would leave the outline and the surface disagreeing
  // (T-junctions, stray walls along hole bridges). A deterministic nanodegree jitter, used only for
  // the triangulation and for orientation tests, keeps every point.
  const jit = data.map((v, i) => v + (((Math.imul(i + 1, 2654435761) >>> 0) / 4294967296) - 0.5) * 4e-7);
  const base = earcut(jit, holeIdx);
  const pts = data.slice();
  const jpts = jit.slice();
  const midCache = new Map();
  const mid = (a, b) => {
    const lo = a < b ? a : b;
    const hi = a < b ? b : a;
    const key = lo * 4194304 + hi;
    let m = midCache.get(key);
    if (m === undefined) {
      m = pts.length / 2;
      pts.push((pts[2 * a] + pts[2 * b]) / 2, (pts[2 * a + 1] + pts[2 * b + 1]) / 2);
      jpts.push((jpts[2 * a] + jpts[2 * b]) / 2, (jpts[2 * a + 1] + jpts[2 * b + 1]) / 2);
      midCache.set(key, m);
    }
    return m;
  };
  const long = (a, b) => Math.max(Math.abs(pts[2 * a] - pts[2 * b]), Math.abs(pts[2 * a + 1] - pts[2 * b + 1])) > maxEdge;

  const tris = [];
  const stack = [];
  for (let i = 0; i < base.length; i += 3) stack.push([base[i], base[i + 1], base[i + 2]]);
  while (stack.length) {
    let [a, b, c] = stack.pop();
    const f = [long(a, b), long(b, c), long(c, a)];
    const count = f[0] + f[1] + f[2];
    if (!count) {
      tris.push(a, b, c);
      continue;
    }
    if (count === 3) {
      const ab = mid(a, b);
      const bc = mid(b, c);
      const ca = mid(c, a);
      stack.push([a, ab, ca], [ab, b, bc], [ca, bc, c], [ab, bc, ca]);
    } else if (count === 1) {
      // rotate so the long edge is (a, b)
      if (f[1]) [a, b, c] = [b, c, a];
      else if (f[2]) [a, b, c] = [c, a, b];
      const m = mid(a, b);
      stack.push([a, m, c], [m, b, c]);
    } else {
      // two long edges: rotate so the short edge is (c, a)
      if (!f[0]) [a, b, c] = [b, c, a];
      else if (!f[1]) [a, b, c] = [c, a, b];
      const m0 = mid(a, b);
      const m1 = mid(b, c);
      stack.push([m0, b, m1], [a, m0, c], [m0, m1, c]);
    }
  }
  return { pts, jpts, tris, rings: [outer, ...holes] };
}

/* ---------- mesh assembly ---------- */

/**
 * @returns {{
 *   positions: Float32Array, normals: Float32Array, shade: Float32Array, indices: Uint16Array|Uint32Array,
 *   borders: Float32Array,
 *   ranges: {id: string, vertexStart: number, vertexCount: number}[],
 *   skipped: string[], stats: object }}
 */
export function buildLandMesh(features, options = {}) {
  const { radius, height, maxEdgeDeg, wallSink, borderLift } = { ...DEFAULTS, ...options };
  const top = radius + height;
  const positions = [];
  const normals = [];
  const shade = [];
  const indices = [];
  const borders = [];
  const ranges = [];
  const skipped = [];
  let topTris = 0;
  let wallQuads = 0;

  const pushVertex = (p, n, s) => {
    positions.push(p[0], p[1], p[2]);
    normals.push(n[0], n[1], n[2]);
    shade.push(s);
    return positions.length / 3 - 1;
  };

  for (const feature of features) {
    const vertexStart = positions.length / 3;
    let drawn = 0;
    for (const rings of feature.polygons) {
      const poly = preparePolygon(rings);
      if (!poly) continue;
      const { pts, jpts, tris } = tessellatePolygon(poly, maxEdgeDeg);
      if (!tris.length) {
        skipped.push(feature.id);
        continue;
      }
      // top surface
      const base = new Array(pts.length / 2);
      for (let i = 0; i < pts.length / 2; i++) {
        const p = lonLatToVec(pts[2 * i], pts[2 * i + 1], top);
        base[i] = pushVertex(p, normalize(p), 1);
      }
      const oriented = [];
      for (let i = 0; i < tris.length; i += 3) {
        let [a, b, c] = [tris[i], tris[i + 1], tris[i + 2]];
        const area2 = (jpts[2 * b] - jpts[2 * a]) * (jpts[2 * c + 1] - jpts[2 * a + 1]) - (jpts[2 * c] - jpts[2 * a]) * (jpts[2 * b + 1] - jpts[2 * a + 1]);
        if (area2 < 0) [b, c] = [c, b]; // counter-clockwise seen from outside
        indices.push(base[a], base[b], base[c]);
        oriented.push(a, b, c);
        topTris++;
      }
      // Outline = directed triangle edges that have no opposite partner. Building the walls and
      // border lines from the surface's own outline guarantees they meet the top surface exactly.
      // Triangles are counter-clockwise, so land is on the left of each outline edge and the
      // outward direction is to the right.
      const K = 4194304;
      const directed = new Set();
      for (let i = 0; i < oriented.length; i += 3) {
        for (let e = 0; e < 3; e++) directed.add(oriented[i + e] * K + oriented[i + ((e + 1) % 3)]);
      }
      for (let i = 0; i < oriented.length; i += 3) {
        for (let e = 0; e < 3; e++) {
          const ia = oriented[i + e];
          const ib = oriented[i + ((e + 1) % 3)];
          if (directed.has(ib * K + ia)) continue;
          const [x0, y0, x1, y1] = [pts[2 * ia], pts[2 * ia + 1], pts[2 * ib], pts[2 * ib + 1]];
          const at = lonLatToVec(x0, y0, top);
          const bt = lonLatToVec(x1, y1, top);
          const ab = lonLatToVec(x0, y0, radius - wallSink);
          const bb = lonLatToVec(x1, y1, radius - wallSink);
          const t = sub(bt, at);
          const r = normalize(scale(at, 0.5));
          let nrm = cross(t, r);
          nrm = length(nrm) < 1e-12 ? normalize(at) : normalize(nrm);
          const v0 = pushVertex(ab, nrm, 0.35);
          const v1 = pushVertex(bb, nrm, 0.35);
          const v2 = pushVertex(bt, nrm, 0.85);
          const v3 = pushVertex(at, nrm, 0.85);
          indices.push(v0, v1, v2, v0, v2, v3);
          wallQuads++;
          const la = lonLatToVec(x0, y0, top + borderLift);
          const lb = lonLatToVec(x1, y1, top + borderLift);
          borders.push(la[0], la[1], la[2], lb[0], lb[1], lb[2]);
        }
      }
      drawn++;
    }
    if (!drawn) skipped.push(feature.id);
    ranges.push({ id: feature.id, vertexStart, vertexCount: positions.length / 3 - vertexStart });
  }

  const vertexTotal = positions.length / 3;
  const IndexArray = vertexTotal < 65535 ? Uint16Array : Uint32Array;
  return {
    positions: new Float32Array(positions),
    normals: new Float32Array(normals),
    shade: new Float32Array(shade),
    indices: new IndexArray(indices),
    borders: new Float32Array(borders),
    ranges,
    skipped,
    stats: { vertices: vertexTotal, triangles: indices.length / 3, topTriangles: topTris, wallQuads, borderSegments: borders.length / 6, radius, height },
  };
}
