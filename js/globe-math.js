// Small pure vector / geo / colour helpers for the globe. No DOM, no Three.js.
export const DEG = Math.PI / 180;

/** lon/lat in degrees -> point on a sphere. Lon 0, lat 0 is +Z; east (+lon) is +X; north is +Y. */
export function lonLatToVec(lon, lat, r = 1) {
  const phi = lat * DEG;
  const lam = lon * DEG;
  const c = Math.cos(phi);
  return [r * c * Math.sin(lam), r * Math.sin(phi), r * c * Math.cos(lam)];
}

export function vecToLonLat(x, y, z) {
  const r = Math.hypot(x, y, z) || 1;
  return { lon: Math.atan2(x, z) / DEG, lat: Math.asin(Math.max(-1, Math.min(1, y / r))) / DEG };
}

export const add = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
export const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
export const scale = (a, s) => [a[0] * s, a[1] * s, a[2] * s];
export const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
export const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
export const length = (a) => Math.hypot(a[0], a[1], a[2]);
export function normalize(a) {
  const l = length(a) || 1;
  return [a[0] / l, a[1] / l, a[2] / l];
}

/** Normalise a longitude to [-180, 180). */
export const wrapLon = (lon) => ((((lon + 180) % 360) + 360) % 360) - 180;

/** Camera basis from a column-major 4x4 matrixWorld (Three.js layout). */
export function basisFromMatrix(e) {
  return { right: [e[0], e[1], e[2]], up: [e[4], e[5], e[6]], back: [e[8], e[9], e[10]] };
}

/** Ray through a point of the screen (ndc in [-1, 1], y up) for a perspective camera. */
export function screenRay(position, basis, fovDeg, aspect, ndcX, ndcY) {
  const t = Math.tan((fovDeg * DEG) / 2);
  const dir = normalize(add(add(scale(basis.back, -1), scale(basis.right, ndcX * t * aspect)), scale(basis.up, ndcY * t)));
  return { origin: position, dir };
}

/** Nearest intersection of a ray with a sphere centred at the origin, or null. */
export function raySphere(origin, dir, radius) {
  const b = dot(origin, dir);
  const c = dot(origin, origin) - radius * radius;
  const disc = b * b - c;
  if (disc < 0) return null;
  const s = Math.sqrt(disc);
  const t = -b - s > 0 ? -b - s : -b + s > 0 ? -b + s : null;
  if (t === null) return null;
  return add(origin, scale(dir, t));
}

/** Rotate a camera position around the origin: dAz about +Y, dPolar towards/away from the poles (radians). */
export function orbit(pos, dAz, dPolar, minPolar = 0.08, maxPolar = Math.PI - 0.08) {
  const r = length(pos);
  let polar = Math.acos(Math.max(-1, Math.min(1, pos[1] / r)));
  const az = Math.atan2(pos[0], pos[2]) + dAz;
  polar = Math.max(minPolar, Math.min(maxPolar, polar + dPolar));
  return [r * Math.sin(polar) * Math.sin(az), r * Math.cos(polar), r * Math.sin(polar) * Math.cos(az)];
}

/** Light position that stays upper-left of the viewer, so relief is lit the same way from every angle. */
export function sunPosition(camPos, distance = 6) {
  const back = normalize(camPos);
  let right = cross([0, 1, 0], back);
  if (length(right) < 1e-6) right = [1, 0, 0];
  right = normalize(right);
  const up = normalize(cross(back, right));
  return scale(normalize(add(add(scale(back, 1), scale(right, -0.75)), scale(up, 0.55))), distance);
}

/** Camera distance that frames a country of the given angular size (degrees). */
/**
 * Camera distance (from the globe centre) at which a feature spanning `spanDeg` of arc fills about
 * `fill` of the stage's shorter side, for a vertical field of view of `fovDeg`.
 * Visible length at the surface is 2 * (distance - 1) * tan(fov / 2).
 */
export function framingDistance(spanDeg, min = 1.3, max = 3.4, fovDeg = 38, fill = 0.6) {
  const d = 1 + (spanDeg * DEG) / (2 * fill * Math.tan((fovDeg * DEG) / 2));
  return Math.max(min, Math.min(max, d));
}

export function lerp(a, b, t) {
  return a + (b - a) * t;
}
export const easeInOut = (t) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);

/** Spherical interpolation between two directions, scaled to a linearly interpolated radius. */
export function slerpVec(a, b, t) {
  const ra = length(a);
  const rb = length(b);
  const na = scale(a, 1 / ra);
  const nb = scale(b, 1 / rb);
  const d = Math.max(-1, Math.min(1, dot(na, nb)));
  const om = Math.acos(d);
  const r = lerp(ra, rb, t);
  if (om < 1e-6) return scale(nb, r);
  if (Math.PI - om < 1e-4) {
    // opposite directions: go around via a perpendicular axis
    const perp = normalize(cross(na, Math.abs(na[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0]));
    const ang = Math.PI * t;
    return scale(add(scale(na, Math.cos(ang)), scale(perp, Math.sin(ang))), r);
  }
  const s = Math.sin(om);
  return scale(add(scale(na, Math.sin((1 - t) * om) / s), scale(nb, Math.sin(t * om) / s)), r);
}

/* ---------- colour ---------- */
export function srgbToLinear(c) {
  return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
}
/** '#rrggbb' -> [r, g, b] in linear space (what Three.js expects for vertex colours). */
export function hexToLinear(hex) {
  const n = parseInt(hex.slice(1), 16);
  return [srgbToLinear(((n >> 16) & 255) / 255), srgbToLinear(((n >> 8) & 255) / 255), srgbToLinear((n & 255) / 255)];
}
export const mixRgb = (a, b, t) => [lerp(a[0], b[0], t), lerp(a[1], b[1], t), lerp(a[2], b[2], t)];

export function hashString(s) {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

export function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
