#!/usr/bin/env node
// Copies the Three.js files the globe needs from an npm install into assets/vendor/three/,
// so the site stays fully static (no CDN) and works on GitHub Pages.
//
//   npm install three            (anywhere, for example in a temporary folder)
//   node tools/vendor-three.mjs --from=/path/to/node_modules/three
//
// Copies: build/three.module.js, build/three.core.js (newer releases), the OrbitControls addon and LICENSE.
import { existsSync, mkdirSync, copyFileSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const from = (process.argv.find((a) => a.startsWith('--from=')) ?? '--from=node_modules/three').slice(7);
const dest = 'assets/vendor/three';
if (!existsSync(join(from, 'package.json'))) {
  console.error(`No Three.js package found at "${from}". Run "npm install three" first and pass --from=<path to node_modules/three>.`);
  process.exit(1);
}
const pkg = JSON.parse(readFileSync(join(from, 'package.json'), 'utf8'));
const files = [
  ['build/three.module.js', 'three.module.js', true],
  ['build/three.core.js', 'three.core.js', false],
  ['examples/jsm/controls/OrbitControls.js', 'addons/controls/OrbitControls.js', true],
  ['LICENSE', 'LICENSE', true],
];
mkdirSync(join(dest, 'addons/controls'), { recursive: true });
for (const [src, out, required] of files) {
  const s = join(from, src);
  if (!existsSync(s)) {
    if (required) {
      console.error(`Missing ${s}`);
      process.exit(1);
    }
    continue;
  }
  copyFileSync(s, join(dest, out));
  console.log(`copied ${src} -> ${join(dest, out)}`);
}
console.log(`Three.js r${pkg.version} is now in ${dest}/. Commit the folder.`);
