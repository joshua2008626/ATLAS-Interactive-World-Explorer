#!/usr/bin/env node
// Developer tool (not part of the website). Builds the ATLAS data files by joining
//   --base   the user-supplied country list (ISO codes, names, flags)   [defines WHICH countries exist]
//   --src    mledoze/countries dist/countries.json (ODbL 1.0)           [capital, region, area, currencies, ...]
//   --zone-tab  optional IANA zone.tab (e.g. /usr/share/zoneinfo/zone.tab) for time zones, with --zone-tab-version 2026e
//   --population  optional CSV with columns "Country Code","Year","Value" (World Bank style, e.g. datasets/population)
// on the ISO 3166-1 alpha-3 code.  Output: data/countries.json, continents.json, meta.json.
//
//   node tools/enrich-countries.mjs --base tools/source/countries.source.json \
//        --src /path/to/mledoze/countries/dist/countries.json \
//        [--population path/to/population.csv --population-source "World Bank via datasets/population"] \
//        [--src-commit <sha> --src-date <yyyy-mm-dd>] [--out data]
//
// Nothing is invented: a value absent from every source stays null ("Data unavailable").
// Names, ISO2 codes and flags always come from the base file.
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';

const arg = (n) => {
  const i = process.argv.indexOf(`--${n}`);
  return i > -1 ? process.argv[i + 1] : null;
};
const basePath = arg('base');
const srcPath = arg('src');
if (!basePath || !srcPath) {
  console.error('Usage: node tools/enrich-countries.mjs --base base.json --src mledoze-countries.json [--population pop.csv] [--out data]');
  process.exit(1);
}
const outDir = arg('out') ?? 'data';
const CONTINENT_ORDER = ['Africa', 'Antarctica', 'Asia', 'Europe', 'North America', 'Oceania', 'South America'];

const base = JSON.parse(readFileSync(basePath, 'utf8'));
const src = new Map(JSON.parse(readFileSync(srcPath, 'utf8')).map((c) => [c.cca3, c]));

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
const callingCode = (idd) => {
  if (!idd?.root) return null;
  const s = idd.suffixes ?? [];
  return s.length === 1 ? `${idd.root}${s[0]}` : idd.root;
};
const num = (v) => (Number.isFinite(v) && v >= 0 ? v : null);
const str = (v) => (typeof v === 'string' && v.trim() ? v.trim() : null);

// ---- optional population table: latest non-empty year per ISO3 code ----
const population = new Map();
const popPath = arg('population');
if (popPath) {
  const lines = readFileSync(popPath, 'utf8').split(/\r?\n/).filter(Boolean);
  const split = (l) => l.match(/("([^"]*)"|[^,]*)(,|$)/g).map((x) => x.replace(/,$/, '').replace(/^"|"$/g, ''));
  const head = split(lines[0]);
  const iCode = head.indexOf('Country Code'), iYear = head.indexOf('Year'), iVal = head.indexOf('Value');
  if (iCode < 0 || iYear < 0 || iVal < 0) throw new Error('population CSV needs columns: Country Code, Year, Value');
  for (const l of lines.slice(1)) {
    const f = split(l);
    const year = Number(f[iYear]), value = Number(f[iVal]);
    if (!Number.isInteger(year) || !Number.isFinite(value) || value < 0) continue;
    const prev = population.get(f[iCode]);
    if (!prev || year > prev.year) population.set(f[iCode], { year, value: Math.round(value) });
  }
}

let geometrySource = null;
try { geometrySource = JSON.parse(readFileSync(join(outDir, 'globe-countries.json'), 'utf8')).source?.name ?? null; } catch { /* geometry not built yet */ }

// ---- optional IANA zone.tab: ISO2 -> zone ids; shown as "Zone/Name (UTC+hh:mm)" using the standard (non-DST) offset ----
const zonesByIso2 = new Map();
const zoneTabPath = arg('zone-tab');
function standardOffset(zone) {
  const off = (month) => {
    const part = new Intl.DateTimeFormat('en-US', { timeZone: zone, timeZoneName: 'longOffset' })
      .formatToParts(new Date(Date.UTC(2026, month, 1, 12)))
      .find((p) => p.type === 'timeZoneName').value;
    const m = part.match(/GMT([+-])(\d\d):(\d\d)/);
    return m ? (m[1] === '-' ? -1 : 1) * (Number(m[2]) * 60 + Number(m[3])) : 0;
  };
  const min = Math.min(off(0), off(6)); // the smaller offset is standard time (no DST) in practice
  const a = Math.abs(min);
  return `UTC${min < 0 ? '-' : '+'}${String(Math.floor(a / 60)).padStart(2, '0')}:${String(a % 60).padStart(2, '0')}`;
}
if (zoneTabPath) {
  for (const line of readFileSync(zoneTabPath, 'utf8').split(/\r?\n/)) {
    if (!line || line.startsWith('#')) continue;
    const [cc, , zone] = line.split('\t');
    if (!cc || !zone) continue;
    if (!zonesByIso2.has(cc)) zonesByIso2.set(cc, []);
    zonesByIso2.get(cc).push(`${zone} (${standardOffset(zone)})`);
  }
}

const warnings = [];
const known = new Set(base.map((b) => b.id));
const countries = base
  .map((b) => {
    const s = src.get(b.id);
    if (!s) warnings.push(`${b.id}: not found in the ${srcPath} source, detail fields stay null`);
    const pop = population.get(b.id) ?? null;
    const currencies = Object.entries(s?.currencies ?? {}).map(([code, v]) => ({ code, name: v.name ?? null, symbol: v.symbol ?? null }));
    const rawBorders = s ? (s.borders ?? []) : null;
    const droppedBorders = (rawBorders ?? []).filter((x) => !known.has(x));
    if (droppedBorders.length) warnings.push(`${b.id}: border(s) outside the base list dropped: ${droppedBorders.join(', ')}`);
    return {
      id: b.id,
      iso2: b.iso2,
      name: b.name,
      officialName: str(s?.name?.official),
      capital: str(s?.capital?.[0]),
      continent: s ? continentOf(s) : null,
      region: str(s?.region),
      subregion: str(s?.subregion),
      population: pop ? pop.value : null,
      populationYear: pop ? pop.year : null,
      areaKm2: num(s?.area),
      currency: currencies[0]?.name ?? null,
      currencyCode: currencies[0]?.code ?? null,
      currencies,
      languages: s ? Object.values(s.languages ?? {}) : [],
      callingCode: s ? callingCode(s.idd) : null,
      timezones: zonesByIso2.get(b.iso2)?.length ? zonesByIso2.get(b.iso2) : null,
      coordinates: Array.isArray(s?.latlng) && s.latlng.length === 2 ? { latitude: s.latlng[0], longitude: s.latlng[1] } : null,
      borders: rawBorders ? rawBorders.filter((x) => known.has(x)) : null,
      landlocked: typeof s?.landlocked === 'boolean' ? s.landlocked : null,
      coastlineKm: null,
      drivingSide: str(s?.car?.side),
      domain: str(s?.tld?.[0]),
      flag: b.flag,
    };
  })
  .sort((a, b) => a.name.localeCompare(b.name, 'en'));

// Borders must be reciprocal (A lists B <=> B lists A). A one-sided entry in the source is removed and
// recorded in meta.json, because a land border cannot be one-directional.
const byId = new Map(countries.map((c) => [c.id, c]));
const removedBorders = [];
for (const c of countries) {
  if (!c.borders) continue;
  c.borders = c.borders.filter((b) => {
    const o = byId.get(b);
    if (o.borders && !o.borders.includes(c.id)) {
      removedBorders.push(`${c.id}->${b}`);
      return false;
    }
    return true;
  });
}
removedBorders.forEach((r) => warnings.push(`one-sided border entry removed: ${r}`));

const continents = CONTINENT_ORDER.map((name) => ({
  id: name.toLowerCase().replace(/\s+/g, '-'),
  name,
  countryIds: countries.filter((c) => c.continent === name).map((c) => c.id),
})).filter((c) => c.countryIds.length);

const has = (k) => countries.filter((c) => (Array.isArray(c[k]) ? c[k].length : c[k] !== null)).length;
const coverage = Object.fromEntries(['capital', 'continent', 'population', 'areaKm2', 'currencies', 'languages', 'timezones', 'borders', 'coordinates'].map((k) => [k, has(k)]));

const meta = {
  generatedAt: new Date().toISOString().slice(0, 10),
  countryCount: countries.length,
  sources: [
    { name: 'User-supplied countries.json', covers: 'which countries are listed; ISO 3166-1 alpha-2/alpha-3 codes, names, flag emoji' },
    {
      name: 'mledoze/countries',
      url: 'https://github.com/mledoze/countries',
      license: 'Open Database License (ODbL) 1.0',
      version: [arg('src-commit') && `commit ${arg('src-commit')}`, arg('src-date')].filter(Boolean).join(', ') || undefined,
      covers: 'official names, capitals, region/subregion, area, currencies, official languages, calling codes, land borders, coordinates, landlocked flag, driving side, internet domain',
    },
    ...(zoneTabPath ? [{ name: `IANA time zone database zone.tab${arg('zone-tab-version') ? ' version ' + arg('zone-tab-version') : ''}`, license: 'public domain', covers: 'time zones per country' }] : []),
    ...(geometrySource ? [{ name: geometrySource, covers: 'country shapes for the 3D globe (data/globe-countries.json) and the 2D map (maps/world-map.svg)' }] : []),
    ...(popPath ? [{ name: arg('population-source') ?? 'population table', covers: 'population (latest year available per country in that table)' }] : []),
  ],
  coverage,
  notes: [
    'The list contains every entry of the supplied file (including territories), not only sovereign states.',
    'Continent is derived from the source region; the Americas are split at the subregion "South America". Antarctica is the source region "Antarctic".',
    'Languages are those recorded as official in the source, not all languages spoken. Territories have no land borders unless the source lists them.',
    ...(removedBorders.length ? [`One-sided border entries in the source were removed (the other country does not list them back): ${removedBorders.join(', ')}.`] : []),
    ...(zoneTabPath ? ['Time zones are the IANA zones assigned to each country, shown with the standard (non-daylight-saving) UTC offset computed for 2026. Countries without an IANA entry keep null.'] : ['Time zones are not in any bundled source and stay null.']),
    'Coastline length is not in any bundled source and stays null ("Data unavailable").',
    ...(popPath ? ['Population is the latest year found in the population table; each value carries its own year. Countries absent from that table keep null.'] : ['Population is not in any bundled source and stays null.']),
  ],
};

mkdirSync(outDir, { recursive: true });
writeFileSync(join(outDir, 'countries.json'), JSON.stringify(countries, null, 1));
writeFileSync(join(outDir, 'continents.json'), JSON.stringify(continents, null, 1));
writeFileSync(join(outDir, 'meta.json'), JSON.stringify(meta, null, 1));
console.log(`Wrote ${countries.length} countries, ${continents.length} continents, meta.json to ${outDir}/`);
console.log('Fields with a value:', JSON.stringify(coverage));
warnings.forEach((w) => console.warn('warning:', w));
