#!/usr/bin/env node
// Converts a country-boundaries GeoJSON (for example Natural Earth "admin 0 - countries",
// 1:110m or 1:50m) into the compact data/globe-countries.json used by the 3D globe.
//
//   node tools/build-globe-data.mjs --input=ne_110m_admin_0_countries.geojson \
//        --source="Natural Earth 1:110m admin-0 countries (public domain)"
//
// Options: --dataset=data/countries.json  --out=data/globe-countries.json
//          --tolerance=0.05 (simplification, degrees)  --min-area=0.05 (drop islands smaller than this, deg²)
import { readFileSync, writeFileSync } from 'node:fs';
import { convert } from './globe-data-lib.mjs';

const args = Object.fromEntries(process.argv.slice(2).filter((a) => a.startsWith('--')).map((a) => {
  const [k, ...v] = a.slice(2).split('=');
  return [k, v.join('=') || 'true'];
}));
if (!args.input) {
  console.error('Usage: node tools/build-globe-data.mjs --input=countries.geojson [--source="…"] [--dataset=…] [--out=…] [--tolerance=0.05] [--min-area=0.05]');
  process.exit(2);
}
const datasetPath = args.dataset ?? 'data/countries.json';
const outPath = args.out ?? 'data/globe-countries.json';
const countries = JSON.parse(readFileSync(datasetPath, 'utf8'));
const knownIds = new Set(countries.map((c) => c.id));
const geo = JSON.parse(readFileSync(args.input, 'utf8'));
const result = convert(geo, knownIds, { tolerance: Number(args.tolerance ?? 0.05), minArea: Number(args['min-area'] ?? 0.05) });

const body = result.features.map((f) => `  ${JSON.stringify(f)}`).join(',\n');
const header = JSON.stringify({
  version: 1,
  source: { name: args.source ?? 'unspecified', input: args.input.split('/').pop(), generated: new Date().toISOString().slice(0, 10), tolerance: Number(args.tolerance ?? 0.05) },
}).slice(0, -1);
writeFileSync(outPath, `${header},"features":[\n${body}\n]}\n`);

const kb = (readFileSync(outPath).length / 1024).toFixed(0);
console.log(`Wrote ${outPath}: ${result.features.length} countries, ${kb} KB.`);
console.log(`Dropped: ${result.dropped.tinyPolygons} tiny islands, ${result.dropped.degenerateRings} degenerate rings, ${result.dropped.unsupported} unsupported geometries.`);
if (result.unmatched.length) console.log(`GeoJSON features with no matching ISO3 id in ${datasetPath} (${result.unmatched.length}): ${result.unmatched.join(', ')}`);
if (result.missing.length) console.log(`Countries in ${datasetPath} with no shape on the globe (${result.missing.length}): ${result.missing.join(', ')}\nThey stay searchable and keep full profiles; they are listed under the globe as "not drawn".`);
