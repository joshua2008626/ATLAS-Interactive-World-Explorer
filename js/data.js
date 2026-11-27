// Loads the bundled datasets. URLs resolve relative to this module, so the app
// works at a domain root and under a GitHub Pages repository subpath.
export const UNAVAILABLE = 'Data unavailable';
export const CONTINENT_ORDER = ['Africa', 'Antarctica', 'Asia', 'Europe', 'North America', 'Oceania', 'South America'];

const ROOT = new URL('../', import.meta.url);
let cache = null;

async function fetchJson(relPath) {
  const res = await fetch(new URL(relPath, ROOT));
  if (!res.ok) throw new Error(`${relPath} returned HTTP ${res.status}`);
  return res.json();
}

/** Resolves to { countries, byId, byIso2, continents, meta }. Rejects if data is missing. */
export function loadCountries() {
  if (!cache) {
    cache = (async () => {
      const [countries, continents, meta] = await Promise.all([
        fetchJson('data/countries.json'),
        fetchJson('data/continents.json'),
        fetchJson('data/meta.json').catch(() => null),
      ]);
      return {
        countries,
        continents,
        meta,
        byId: new Map(countries.map((c) => [c.id, c])),
        byIso2: new Map(countries.map((c) => [c.iso2, c])),
      };
    })();
    cache.catch(() => {
      cache = null; // allow a retry on the next call
    });
  }
  return cache;
}

/** Like loadCountries, but resolves to null instead of rejecting. */
export async function tryLoadCountries() {
  try {
    return await loadCountries();
  } catch (err) {
    console.warn('ATLAS: country data not available —', err.message);
    return null;
  }
}

/* ---------- Formatting that never turns missing data into zero ---------- */
export function formatPopulation(c) {
  return Number.isFinite(c.population) ? new Intl.NumberFormat('en-US').format(c.population) : UNAVAILABLE;
}

export function formatArea(c) {
  return Number.isFinite(c.areaKm2) ? `${new Intl.NumberFormat('en-US').format(c.areaKm2)} km²` : UNAVAILABLE;
}

export function density(c) {
  return Number.isFinite(c.population) && Number.isFinite(c.areaKm2) && c.areaKm2 > 0 ? c.population / c.areaKm2 : null;
}

export function formatDensity(c) {
  const d = density(c);
  return d === null ? UNAVAILABLE : `${new Intl.NumberFormat('en-US', { maximumFractionDigits: d < 10 ? 1 : 0 }).format(d)} per km²`;
}

/** "UTC-10:00 to UTC-05:00" from entries like "Pacific/Honolulu (UTC-10:00)"; null if no offsets can be read. */
export function zoneRange(zones) {
  const mins = (zones ?? [])
    .map((z) => /\(UTC([+-])(\d\d):(\d\d)\)/.exec(z))
    .filter(Boolean)
    .map((m) => (m[1] === '-' ? -1 : 1) * (Number(m[2]) * 60 + Number(m[3])));
  if (!mins.length) return null;
  const fmt = (v) => `UTC${v < 0 ? '-' : '+'}${String(Math.floor(Math.abs(v) / 60)).padStart(2, '0')}:${String(Math.abs(v) % 60).padStart(2, '0')}`;
  const lo = Math.min(...mins), hi = Math.max(...mins);
  return lo === hi ? fmt(lo) : `${fmt(lo)} to ${fmt(hi)}`;
}

export function orUnavailable(value) {
  return value === null || value === undefined || value === '' ? UNAVAILABLE : value;
}

/* ---------- Optional enrichment datasets ---------- */
// data/facts.json     -> { "world": ["…"], "countries": { "IND": ["…"] } }
// data/landmarks.json -> { "IND": [ { "name": "…", "description": "…" } ] }
// Both are optional: when a file or a country entry is absent, nothing is shown.
let extrasCache = null;
export function loadExtras() {
  if (!extrasCache) {
    extrasCache = (async () => {
      const [facts, landmarks] = await Promise.all([
        fetchJson('data/facts.json').catch(() => null),
        fetchJson('data/landmarks.json').catch(() => null),
      ]);
      return { facts: facts ?? { world: [], countries: {} }, landmarks: landmarks ?? {} };
    })();
  }
  return extrasCache;
}

/** Rank (1 = highest) among countries that have a value for `key`; null if the country has none. */
export function rankBy(countries, country, key) {
  if (!Number.isFinite(country[key])) return null;
  const valued = countries.filter((c) => Number.isFinite(c[key]));
  return { rank: valued.filter((c) => c[key] > country[key]).length + 1, of: valued.length };
}

export function formatCoordinates(c) {
  if (!c.coordinates) return UNAVAILABLE;
  const { latitude: lat, longitude: lon } = c.coordinates;
  return `${Math.abs(lat).toFixed(2)}° ${lat >= 0 ? 'N' : 'S'}, ${Math.abs(lon).toFixed(2)}° ${lon >= 0 ? 'E' : 'W'}`;
}

let factsCache = null;
/** Hand-written world-fact questions (data/quizzes.json); an empty list if the file is missing. */
export function loadQuizFacts() {
  if (!factsCache) factsCache = fetchJson('data/quizzes.json').then((j) => (Array.isArray(j.facts) ? j.facts : [])).catch(() => []);
  return factsCache;
}

let learningCache = null;
/** Learning Hub topics (data/learning-content.json); rejects if the file is missing or invalid. */
export function loadLearning() {
  if (!learningCache) {
    learningCache = fetchJson('data/learning-content.json').then((j) => {
      if (!Array.isArray(j.topics) || !j.topics.length) throw new Error('learning-content.json has no topics');
      return j;
    });
    learningCache.catch(() => {
      learningCache = null;
    });
  }
  return learningCache;
}
