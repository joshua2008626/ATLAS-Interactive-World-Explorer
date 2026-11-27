#!/usr/bin/env node
// Developer tool (not part of the website). Writes maps/world-map.svg for the 2D World Map from the
// same bundled geometry as the 3D globe (data/globe-countries.json), so both views share one source
// and one set of ISO 3166-1 alpha-3 ids.
//
//   node tools/build-map-svg.mjs [--in=data/globe-countries.json] [--out=maps/world-map.svg]
//
// Projection: equirectangular (plate carree). x = (lon + 180) * 4, y = (90 - lat) * 4, so the viewBox is 1440 x 720.
// Countries without geometry have no shape; the map page lists them.
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { dirname } from 'node:path';

const opt = (n, d) => {
  const a = process.argv.find((x) => x.startsWith(`--${n}=`));
  return a ? a.slice(n.length + 3) : d;
};
const inPath = opt('in', 'data/globe-countries.json');
const outPath = opt('out', 'maps/world-map.svg');
const SCALE = 4;

const json = JSON.parse(readFileSync(inPath, 'utf8'));
if (!Array.isArray(json.features)) throw new Error('input has no features');
const f1 = (v) => (Math.round(v * 10) / 10).toString();

const paths = [];
for (const feat of json.features) {
  if (!/^[A-Z]{3}$/.test(feat.id)) continue;
  let d = '';
  for (const polygon of feat.polygons) {
    for (const ring of polygon) {
      let part = '';
      for (let i = 0; i < ring.length; i += 2) {
        part += `${i ? 'L' : 'M'}${f1((ring[i] + 180) * SCALE)} ${f1((90 - ring[i + 1]) * SCALE)}`;
      }
      d += part + 'Z';
    }
  }
  if (d) paths.push(`<path id="${feat.id}" d="${d}"/>`);
}

const svg =
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${360 * SCALE} ${180 * SCALE}" fill-rule="evenodd">` +
  `<title>World map (equirectangular) built from ${json.source?.name ?? 'bundled country geometry'}</title>` +
  paths.join('') +
  '</svg>\n';
mkdirSync(dirname(outPath), { recursive: true });
writeFileSync(outPath, svg);
console.log(`Wrote ${outPath}: ${paths.length} countries, ${Math.round(svg.length / 1024)} KB`);
