#!/usr/bin/env node
// Developer tool (not part of the website): converts the open-source
// mledoze/countries dataset (ODbL 1.0, https://github.com/mledoze/countries)
// into ATLAS's data files. Run it once, offline:
//
//   node tools/convert-countries.mjs --src path/to/countries.json \
//        [--supplement path/to/supplement.json --supplement-source "UN WPP 2024"] \
//        [--out data/countries.json]
//
// Output: data/countries.json, data/continents.json, data/meta.json
//
// The optional supplement is a JSON object keyed by ISO 3166-1 alpha-3 code:
//   { "IND": { "population": 1428627663, "populationYear": 2023,
//              "timezones": ["UTC+05:30"], "coastlineKm": 7000 } }
// Fields that are not supplied stay null and the app shows "Data unavailable".
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';

function arg(name) {
  const i = process.argv.indexOf(`--${name}`);
  return i > -1 ? process.argv[i + 1] : null;
}

const srcPath = arg('src');
if (!srcPath) {
  console.error('Usage: node tools/convert-countries.mjs --src countries.json [--supplement file.json] [--out data/countries.json]');
  process.exit(1);
}
const outPath = arg('out') ?? 'data/countries.json';
const supplementPath = arg('supplement');
const supplementSource = arg('supplement-source') ?? 'user-supplied supplement file';

const raw = JSON.parse(readFileSync(srcPath, 'utf8'));
const supplement = supplementPath ? JSON.parse(readFileSync(supplementPath, 'utf8')) : {};

const CONTINENT_ORDER = ['Africa', 'Antarctica', 'Asia', 'Europe', 'North America', 'Oceania', 'South America'];

function continentOf(c) {
  switch (c.region) {
    case 'Africa': return 'Africa';
    case 'Asia': return 'Asia';
    case 'Europe': return 'Europe';
    case 'Oceania': return 'Oceania';
    case 'Antarctic': return 'Antarctica';
    case 'Americas': return c.subregion === 'South America' ? 'South America' : 'North America';
    default: return null;
  }
}

function callingCode(idd) {
  if (!idd?.root) return null;
  const suffixes = idd.suffixes ?? [];
  return suffixes.length === 1 ? `${idd.root}${suffixes[0]}` : idd.root;
}

const num = (v) => (Number.isFinite(v) && v >= 0 ? v : null);
const warnings = [];

const countries = raw
  .filter((c) => c.independent === true)
  .map((c) => {
    const id = c.cca3;
    const extra = supplement[id] ?? {};
    const continent = continentOf(c);
    if (!continent) warnings.push(`${id}: unknown region "${c.region}"`);
    const currencies = Object.entries(c.currencies ?? {}).map(([code, v]) => ({ code, name: v.name ?? null, symbol: v.symbol ?? null }));
    return {
      id,
      iso2: c.cca2,
      name: c.name.common,
      officialName: c.name.official ?? null,
      capital: c.capital?.[0] ?? null,
      continent,
      region: c.region ?? null,
      subregion: c.subregion ?? null,
      population: num(extra.population),
      populationYear: Number.isInteger(extra.populationYear) ? extra.populationYear : null,
      areaKm2: num(c.area),
      currency: currencies[0]?.name ?? null,
      currencyCode: currencies[0]?.code ?? null,
      currencies,
      languages: Object.values(c.languages ?? {}),
      callingCode: callingCode(c.idd),
      timezones: Array.isArray(extra.timezones) ? extra.timezones.filter((t) => typeof t === 'string') : null,
      coordinates: Array.isArray(c.latlng) && c.latlng.length === 2 ? { latitude: c.latlng[0], longitude: c.latlng[1] } : null,
      borders: c.borders ?? [],
      landlocked: typeof c.landlocked === 'boolean' ? c.landlocked : null,
      coastlineKm: num(extra.coastlineKm),
      drivingSide: c.car?.side ?? null,
      domain: c.tld?.[0] ?? null,
      flag: c.flag ?? null,
    };
  })
  .sort((a, b) => a.name.localeCompare(b.name, 'en'));

const known = new Set(countries.map((c) => c.id));
for (const c of countries) {
  const missing = c.borders.filter((b) => !known.has(b));
  if (missing.length) {
    warnings.push(`${c.id}: border(s) not in the sovereign list were dropped: ${missing.join(', ')}`);
    c.borders = c.borders.filter((b) => known.has(b));
  }
}

const continents = CONTINENT_ORDER.map((name) => ({
  id: name.toLowerCase().replace(/\s+/g, '-'),
  name,
  countryIds: countries.filter((c) => c.continent === name).map((c) => c.id),
})).filter((c) => c.countryIds.length > 0);

const meta = {
  generatedAt: new Date().toISOString().slice(0, 10),
  countryCount: countries.length,
  sources: [
    {
      name: 'mledoze/countries',
      url: 'https://github.com/mledoze/countries',
      license: 'ODbL 1.0',
      covers: 'names, ISO codes, capitals, regions, currencies, official languages, calling codes, borders, area, coordinates, driving side, domain, flag',
    },
    ...(supplementPath ? [{ name: supplementSource, covers: 'population, population year, time zones, coastline length (where supplied)' }] : []),
  ],
  notes: [
    'Continent is derived from the source region; the Americas are split at the subregion "South America".',
    'Only entries marked independent are kept. Missing values are null and shown as "Data unavailable".',
    'Languages listed are those recorded as official in the source; they are not a count of languages commonly spoken.',
  ],
};

mkdirSync(dirname(outPath), { recursive: true });
writeFileSync(outPath, JSON.stringify(countries, null, 1));
writeFileSync(join(dirname(outPath), 'continents.json'), JSON.stringify(continents, null, 1));
writeFileSync(join(dirname(outPath), 'meta.json'), JSON.stringify(meta, null, 1));

console.log(`Wrote ${countries.length} countries, ${continents.length} continents, meta.json to ${dirname(outPath)}/`);
const nullPop = countries.filter((c) => c.population === null).length;
console.log(`Population missing for ${nullPop} countries; time zones missing for ${countries.filter((c) => c.timezones === null).length}.`);
warnings.forEach((w) => console.warn('warning:', w));
