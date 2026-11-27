#!/usr/bin/env node
// Developer tool (not part of the website). Converts a user-supplied country list
// in the snake_case "ATLAS skeleton" schema
//   { id, iso2, iso3, name, flag, capital, continent, population, population_year,
//     area_km2, currency_codes[], languages[], timezones[], borders[] }
// into the schema the ATLAS pages read (data/countries.json + continents.json + meta.json).
//
//   node tools/normalize-countries.mjs --src tools/source/countries.source.json [--out data] [--source-name "..."]
//
// Nothing is invented. A value that the source leaves null/empty stays null, and the
// pages show "Data unavailable". In particular:
//  * continent is NOT derived from outside knowledge; countries without one are listed
//    under no continent, and continents.json only contains continents that really occur.
//  * an empty list in the source (borders, timezones, currencies, languages) cannot be
//    told apart from "not collected", so timezones and borders become null (= unknown).
//    languages and currencies stay empty lists, which the pages already show as unavailable.
//    A non-empty list is kept as given.
//  * `id` and `iso3` must agree and are the key used to join the 3D globe geometry.
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';

const arg = (n) => {
  const i = process.argv.indexOf(`--${n}`);
  return i > -1 ? process.argv[i + 1] : null;
};
const src = arg('src');
if (!src) {
  console.error('Usage: node tools/normalize-countries.mjs --src countries.json [--out data] [--source-name "..."]');
  process.exit(1);
}
const outDir = arg('out') ?? 'data';
const sourceName = arg('source-name') ?? 'User-supplied countries.json';
const CONTINENT_ORDER = ['Africa', 'Antarctica', 'Asia', 'Europe', 'North America', 'Oceania', 'South America'];

const raw = JSON.parse(readFileSync(src, 'utf8'));
if (!Array.isArray(raw)) throw new Error('source must be a JSON array');

const problems = [];
const seen = new Set();
const str = (v) => (typeof v === 'string' && v.trim() ? v.trim() : null);
const num = (v) => (Number.isFinite(v) && v >= 0 ? v : null);
const list = (v) => (Array.isArray(v) ? v.filter((x) => typeof x === 'string' && x) : []);

const countries = raw.map((r, i) => {
  const id = str(r.id) ?? str(r.iso3);
  if (!/^[A-Z]{3}$/.test(id ?? '')) problems.push(`record ${i}: invalid ISO3 id "${id}"`);
  if (r.iso3 && r.id && r.iso3 !== r.id) problems.push(`${id}: id and iso3 differ (${r.id} vs ${r.iso3})`);
  if (seen.has(id)) problems.push(`${id}: duplicate id`);
  seen.add(id);
  const continent = str(r.continent);
  if (continent && !CONTINENT_ORDER.includes(continent)) problems.push(`${id}: unknown continent "${continent}"`);
  const population = num(r.population);
  const codes = list(r.currency_codes);
  const tz = list(r.timezones);
  const borders = list(r.borders);
  return {
    id,
    iso2: str(r.iso2),
    name: str(r.name),
    officialName: str(r.official_name),
    capital: str(r.capital),
    continent: CONTINENT_ORDER.includes(continent) ? continent : null,
    region: str(r.region),
    subregion: str(r.subregion),
    population,
    populationYear: population !== null && Number.isInteger(r.population_year) ? r.population_year : null,
    areaKm2: num(r.area_km2),
    currency: null,
    currencyCode: codes[0] ?? null,
    currencies: codes.map((code) => ({ code, name: null, symbol: null })),
    languages: list(r.languages),
    callingCode: str(r.calling_code),
    timezones: tz.length ? tz : null,
    coordinates: null,
    borders: borders.length ? borders : null,
    landlocked: typeof r.landlocked === 'boolean' ? r.landlocked : null,
    coastlineKm: null,
    drivingSide: null,
    domain: null,
    flag: str(r.flag),
  };
}).sort((a, b) => (a.name ?? '').localeCompare(b.name ?? '', 'en'));

for (const c of countries) {
  if (!c.name) problems.push(`${c.id}: missing name`);
  if (!/^[A-Z]{2}$/.test(c.iso2 ?? '')) problems.push(`${c.id}: invalid iso2`);
  if (c.borders) {
    const unknown = c.borders.filter((b) => !seen.has(b));
    if (unknown.length) problems.push(`${c.id}: borders not in dataset: ${unknown.join(', ')}`);
  }
}
if (problems.length) {
  console.error('Source problems:\n - ' + problems.join('\n - '));
  process.exit(1);
}

const continents = CONTINENT_ORDER.map((name) => ({
  id: name.toLowerCase().replace(/\s+/g, '-'),
  name,
  countryIds: countries.filter((c) => c.continent === name).map((c) => c.id),
})).filter((c) => c.countryIds.length);

const filled = (k) => countries.filter((c) => (Array.isArray(c[k]) ? c[k].length : c[k] !== null && c[k] !== undefined)).length;
const fields = ['capital', 'continent', 'population', 'areaKm2', 'currencies', 'languages', 'timezones', 'borders'];
const coverage = Object.fromEntries(fields.map((k) => [k, filled(k)]));

const meta = {
  generatedAt: new Date().toISOString().slice(0, 10),
  countryCount: countries.length,
  sources: [
    {
      name: sourceName,
      covers: 'ISO 3166-1 alpha-2/alpha-3 codes, country names and flag emoji. Other fields are included only where the source supplied a value.',
      note: 'The supplied file did not state its own origin, licence or date; add them here before publishing.',
    },
  ],
  coverage,
  notes: [
    'The list contains every record of the supplied file (including territories), not only sovereign states.',
    'Missing values are null and are shown as "Data unavailable". Continents, capitals, population, area, currencies, languages, time zones and borders are not derived from any other source.',
  ],
};

mkdirSync(outDir, { recursive: true });
writeFileSync(join(outDir, 'countries.json'), JSON.stringify(countries, null, 1));
writeFileSync(join(outDir, 'continents.json'), JSON.stringify(continents, null, 1));
writeFileSync(join(outDir, 'meta.json'), JSON.stringify(meta, null, 1));
console.log(`Wrote ${countries.length} countries, ${continents.length} continents, meta.json to ${outDir}/`);
console.log('Fields with at least one value (of ' + countries.length + '):', JSON.stringify(coverage));
