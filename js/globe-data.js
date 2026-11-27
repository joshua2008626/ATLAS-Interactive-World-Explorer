// Loads and validates the compact globe geometry (data/globe-countries.json).
// Format: { version: 1, source: {...}, features: [ { id: "FRA", polygons: [ [ outerRing, holeRing... ], ... ] } ] }
// A ring is a flat [lon, lat, lon, lat, ...] array; the closing point is not repeated.
const ROOT = new URL('../', import.meta.url);
const MAX_ERRORS = 20;

export class GlobeDataError extends Error {}

/** Checks the structure of the file. Returns { ok, errors, features }. */
export function validateGlobeData(json) {
  const errors = [];
  const fail = (msg) => {
    if (errors.length < MAX_ERRORS) errors.push(msg);
  };
  if (!json || typeof json !== 'object') return { ok: false, errors: ['File is not a JSON object.'], features: [] };
  if (json.version !== 1) fail(`Unsupported version ${json.version}.`);
  if (!Array.isArray(json.features) || !json.features.length) {
    fail('No features.');
    return { ok: false, errors, features: [] };
  }
  const seen = new Set();
  for (const f of json.features) {
    const tag = `feature ${f?.id}`;
    if (!f || !/^[A-Z]{3}$/.test(f.id ?? '')) {
      fail(`${tag}: id must be an ISO 3166-1 alpha-3 code.`);
      continue;
    }
    if (seen.has(f.id)) fail(`${tag}: duplicate id.`);
    seen.add(f.id);
    if (!Array.isArray(f.polygons) || !f.polygons.length) {
      fail(`${tag}: needs at least one polygon.`);
      continue;
    }
    f.polygons.forEach((rings, pi) => {
      if (!Array.isArray(rings) || !rings.length) return fail(`${tag}: polygon ${pi} has no rings.`);
      rings.forEach((r, ri) => {
        if (!Array.isArray(r) || r.length < 6 || r.length % 2) return fail(`${tag}: polygon ${pi} ring ${ri} needs at least 3 points.`);
        for (let i = 0; i < r.length; i += 2) {
          if (!Number.isFinite(r[i]) || !Number.isFinite(r[i + 1]) || Math.abs(r[i + 1]) > 90 || Math.abs(r[i]) > 540) {
            return fail(`${tag}: polygon ${pi} ring ${ri} has an invalid coordinate at point ${i / 2}.`);
          }
        }
      });
    });
  }
  return { ok: errors.length === 0, errors, features: errors.length ? [] : json.features };
}

const cache = new Map();

async function fetchGlobeFile(name) {
  let res;
  try {
    res = await fetch(new URL(`data/${name}`, ROOT));
  } catch {
    throw new GlobeDataError(`The globe geometry file (data/${name}) could not be loaded.`);
  }
  if (!res.ok) throw new GlobeDataError(`The globe geometry file (data/${name}) was not found. See the README, section "3D globe".`);
  let json;
  try {
    json = await res.json();
  } catch {
    throw new GlobeDataError(`data/${name} is not valid JSON.`);
  }
  const result = validateGlobeData(json);
  if (!result.ok) throw new GlobeDataError(`data/${name} is invalid: ${result.errors[0]}`);
  return { features: result.features, source: json.source ?? null, file: name };
}

/**
 * Resolves to { features, source, file }. With { lite: true } the coarser data/globe-countries-lite.json is tried
 * first (for touch devices) and the full file is used if the lite one is absent. Rejects with GlobeDataError
 * if no usable file exists.
 */
export function loadGlobeData({ lite = false } = {}) {
  const key = lite ? 'lite' : 'full';
  if (!cache.has(key)) {
    const p = (async () => {
      if (lite) {
        try {
          return await fetchGlobeFile('globe-countries-lite.json');
        } catch {
          /* fall through to the full file */
        }
      }
      return fetchGlobeFile('globe-countries.json');
    })();
    cache.set(key, p);
    p.catch(() => cache.delete(key));
  }
  return cache.get(key);
}
