// Country picking for the globe without touching the GPU or the mesh:
// a ray is intersected with the (raised) sphere and the hit's longitude/latitude is tested
// against the country polygons. Pure JavaScript.
import { preparePolygon } from './globe-geometry.js';
import { wrapLon } from './globe-math.js';

function inRing(r, x, y) {
  let inside = false;
  for (let i = 0, j = r.length - 2; i < r.length; j = i, i += 2) {
    const xi = r[i];
    const yi = r[i + 1];
    const xj = r[j];
    const yj = r[j + 1];
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

function bbox(r) {
  let [x0, x1, y0, y1] = [Infinity, -Infinity, Infinity, -Infinity];
  for (let i = 0; i < r.length; i += 2) {
    if (r[i] < x0) x0 = r[i];
    if (r[i] > x1) x1 = r[i];
    if (r[i + 1] < y0) y0 = r[i + 1];
    if (r[i + 1] > y1) y1 = r[i + 1];
  }
  return { x0, x1, y0, y1 };
}

/** features: [{ id, polygons }] -> index used by pick(). */
export function createPickIndex(features) {
  const items = [];
  for (const f of features) {
    for (const rings of f.polygons) {
      const poly = preparePolygon(rings);
      if (!poly) continue;
      items.push({ id: f.id, outer: poly.outer, holes: poly.holes, box: bbox(poly.outer) });
    }
  }
  return { items };
}

/** Returns the id of the country containing (lon, lat), or null (ocean). */
export function pick(index, lon, lat) {
  const base = wrapLon(lon);
  for (const it of index.items) {
    const b = it.box;
    if (lat < b.y0 || lat > b.y1) continue;
    for (const k of [0, -360, 360]) {
      const x = base + k;
      if (x < b.x0 || x > b.x1) continue;
      if (!inRing(it.outer, x, lat)) continue;
      let inHole = false;
      for (const h of it.holes) if (inRing(h, x, lat)) inHole = true;
      if (!inHole) return it.id;
    }
  }
  return null;
}

/** Spherical-ish area proxy (planar lon/lat area of the outer rings) used to choose a country's main landmass. */
export function largestPolygon(feature) {
  let best = null;
  let bestArea = -1;
  for (const rings of feature.polygons) {
    const poly = preparePolygon(rings);
    if (!poly) continue;
    let a = 0;
    const r = poly.outer;
    for (let i = 0; i < r.length; i += 2) {
      const j = (i + 2) % r.length;
      a += r[i] * r[j + 1] - r[j] * r[i + 1];
    }
    a = Math.abs(a / 2);
    if (a > bestArea) {
      bestArea = a;
      best = poly;
    }
  }
  return best;
}

/** { lon, lat, spanDeg } of the main landmass: area centroid plus angular size, for camera framing. */
export function countryFocus(feature) {
  const poly = largestPolygon(feature);
  if (!poly) return null;
  const r = poly.outer;
  let a = 0;
  let cx = 0;
  let cy = 0;
  for (let i = 0; i < r.length; i += 2) {
    const j = (i + 2) % r.length;
    const f = r[i] * r[j + 1] - r[j] * r[i + 1];
    a += f;
    cx += (r[i] + r[j]) * f;
    cy += (r[i + 1] + r[j + 1]) * f;
  }
  const b = bbox(r);
  let lon;
  let lat;
  if (Math.abs(a) < 1e-9) {
    lon = (b.x0 + b.x1) / 2;
    lat = (b.y0 + b.y1) / 2;
  } else {
    lon = cx / (3 * a);
    lat = cy / (3 * a);
  }
  const latc = (b.y0 + b.y1) / 2;
  const span = Math.max((b.x1 - b.x0) * Math.cos((latc * Math.PI) / 180), b.y1 - b.y0);
  return { lon: wrapLon(lon), lat: Math.max(-89, Math.min(89, lat)), spanDeg: span };
}
