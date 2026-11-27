// Pure helpers for converting a country-boundaries GeoJSON into data/globe-countries.json.
// Used by tools/build-globe-data.mjs and by the tests.

const ID_KEYS = ['ISO_A3_EH', 'ISO_A3', 'ADM0_A3', 'iso_a3', 'ISO3166-1-Alpha-3', 'ISO3', 'iso3', 'shapeGroup', 'A3', 'id'];

/** Finds a feature's ISO3 id that exists in the dataset. Handles Natural Earth's "-99" placeholders. */
export function resolveId(feature, knownIds) {
  const candidates = [feature.id, ...ID_KEYS.map((k) => feature.properties?.[k])];
  for (const c of candidates) {
    if (typeof c === 'string' && /^[A-Za-z]{3}$/.test(c) && knownIds.has(c.toUpperCase())) return c.toUpperCase();
  }
  return null;
}

const perpDist = (p, a, b) => {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const len2 = dx * dx + dy * dy;
  if (!len2) return Math.hypot(p[0] - a[0], p[1] - a[1]);
  const t = Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / len2));
  return Math.hypot(p[0] - (a[0] + t * dx), p[1] - (a[1] + t * dy));
};

function dp(points, tol, lo, hi, keep) {
  let maxD = 0;
  let idx = -1;
  for (let i = lo + 1; i < hi; i++) {
    const d = perpDist(points[i], points[lo], points[hi]);
    if (d > maxD) {
      maxD = d;
      idx = i;
    }
  }
  if (maxD > tol) {
    keep[idx] = true;
    dp(points, tol, lo, idx, keep);
    dp(points, tol, idx, hi, keep);
  }
}

/** Tolerance actually used for a ring: never more than 3% of the ring's own extent, so small islands and microstates keep their shape. */
export function adaptiveTolerance(points, tol) {
  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
  for (const [x, y] of points) {
    if (x < minX) minX = x;
    if (x > maxX) maxX = x;
    if (y < minY) minY = y;
    if (y > maxY) maxY = y;
  }
  return Math.min(tol, Math.max(maxX - minX, maxY - minY) * 0.03);
}

/** Douglas-Peucker for a closed ring (points as [lon, lat], closing point not repeated). */
export function simplifyRing(points, tol) {
  if (tol <= 0 || points.length <= 4) return points;
  // split the ring at its first point and the point farthest from it
  let far = 0;
  let best = -1;
  for (let i = 1; i < points.length; i++) {
    const d = Math.hypot(points[i][0] - points[0][0], points[i][1] - points[0][1]);
    if (d > best) {
      best = d;
      far = i;
    }
  }
  const keep = new Array(points.length).fill(false);
  keep[0] = true;
  keep[far] = true;
  dp(points, tol, 0, far, keep);
  const second = points.slice(far).concat([points[0]]);
  const keep2 = new Array(second.length).fill(false);
  dp(second, tol, 0, second.length - 1, keep2);
  const out = [];
  for (let i = 0; i < far; i++) if (keep[i]) out.push(points[i]);
  out.push(points[far]);
  for (let i = 1; i < second.length - 1; i++) if (keep2[i]) out.push(second[i]);
  return out;
}

const area = (ring) => {
  let s = 0;
  for (let i = 0; i < ring.length; i++) {
    const j = (i + 1) % ring.length;
    s += ring[i][0] * ring[j][1] - ring[j][0] * ring[i][1];
  }
  return Math.abs(s / 2);
};

const stripClosing = (ring) => {
  const n = ring.length;
  return n > 1 && ring[0][0] === ring[n - 1][0] && ring[0][1] === ring[n - 1][1] ? ring.slice(0, -1) : ring;
};

const round = (v, d) => Math.round(v * 10 ** d) / 10 ** d;

/**
 * @param geojson   FeatureCollection with Polygon / MultiPolygon features
 * @param knownIds  Set of ISO3 ids from data/countries.json
 * @returns {{ features, unmatched: string[], missing: string[], dropped: object }}
 */
export function convert(geojson, knownIds, { tolerance = 0.05, minArea = 0.05, decimals = 3 } = {}) {
  if (!geojson || geojson.type !== 'FeatureCollection' || !Array.isArray(geojson.features)) throw new Error('Input must be a GeoJSON FeatureCollection.');
  const byId = new Map();
  const unmatched = [];
  const stats = { rings: 0, tinyPolygons: 0, degenerateRings: 0, unsupported: 0 };
  for (const feature of geojson.features) {
    const id = resolveId(feature, knownIds);
    if (!id) {
      unmatched.push(feature.properties?.NAME ?? feature.properties?.name ?? feature.properties?.ADMIN ?? '(unnamed)');
      continue;
    }
    const g = feature.geometry;
    const polys = g?.type === 'Polygon' ? [g.coordinates] : g?.type === 'MultiPolygon' ? g.coordinates : null;
    if (!polys) {
      stats.unsupported++;
      continue;
    }
    const list = byId.get(id) ?? [];
    for (const rings of polys) {
      const outerRaw = stripClosing(rings[0].map((p) => [p[0], p[1]]));
      const outer = simplifyRing(outerRaw, adaptiveTolerance(outerRaw, tolerance));
      if (outer.length < 3 || area(outer) < 1e-9) {
        stats.degenerateRings++;
        continue;
      }
      const holes = [];
      for (const h of rings.slice(1)) {
        const holeRaw = stripClosing(h.map((p) => [p[0], p[1]]));
        const sh = simplifyRing(holeRaw, adaptiveTolerance(holeRaw, tolerance));
        if (sh.length >= 3 && area(sh) > minArea / 4) holes.push(sh);
        else stats.degenerateRings++;
      }
      list.push({ outer, holes, size: area(outer) });
    }
    byId.set(id, list);
  }
  const features = [];
  for (const [id, list] of [...byId.entries()].sort((a, b) => a[0].localeCompare(b[0]))) {
    if (!list.length) continue;
    const largest = Math.max(...list.map((p) => p.size));
    const kept = list.filter((p) => p.size >= minArea || p.size === largest);
    stats.tinyPolygons += list.length - kept.length;
    features.push({
      id,
      polygons: kept.map((p) => [p.outer, ...p.holes].map((r) => r.flatMap(([x, y]) => [round(x, decimals), round(y, decimals)]))),
    });
  }
  const have = new Set(features.map((f) => f.id));
  const missing = [...knownIds].filter((id) => !have.has(id)).sort();
  return { features, unmatched, missing, dropped: stats };
}
