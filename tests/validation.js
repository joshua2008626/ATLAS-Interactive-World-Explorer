#!/usr/bin/env node
// Dataset validation (Node, CommonJS): node tests/validation.js [--expected=195]
// Exits non-zero if any check fails. Also used by the GitHub Actions workflow.
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..');
const expectedArg = process.argv.find((a) => a.startsWith('--expected='));
// Expected country count: --expected=N wins, otherwise the count recorded in data/meta.json, otherwise 195.
let EXPECTED = expectedArg ? Number(expectedArg.split('=')[1]) : null;
const CONTINENTS = ['Africa', 'Antarctica', 'Asia', 'Europe', 'North America', 'Oceania', 'South America'];

const errors = [];
const notes = [];
const fail = (msg) => errors.push(msg);

function readJson(rel) {
  const file = path.join(root, rel);
  if (!fs.existsSync(file)) {
    fail(`${rel} is missing`);
    return null;
  }
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch (e) {
    fail(`${rel} is not valid JSON: ${e.message}`);
    return null;
  }
}

const countries = readJson('data/countries.json');
const metaEarly = fs.existsSync(path.join(root, 'data/meta.json')) ? readJson('data/meta.json') : null;
if (EXPECTED === null) EXPECTED = Number.isInteger(metaEarly?.countryCount) ? metaEarly.countryCount : 195;
if (Array.isArray(countries)) {
  if (countries.length !== EXPECTED) fail(`country count is ${countries.length}, expected ${EXPECTED}`);

  const ids = new Set();
  const iso2 = new Set();
  for (const c of countries) {
    const tag = c && c.id ? c.id : '(no id)';
    if (!/^[A-Z]{3}$/.test(c.id || '')) fail(`${tag}: id must be ISO 3166-1 alpha-3`);
    if (ids.has(c.id)) fail(`${tag}: duplicate id`);
    ids.add(c.id);
    if (!/^[A-Z]{2}$/.test(c.iso2 || '')) fail(`${tag}: iso2 must be two capital letters`);
    if (iso2.has(c.iso2)) fail(`${tag}: duplicate iso2 ${c.iso2}`);
    iso2.add(c.iso2);
    if (!c.name) fail(`${tag}: name is required`);
    if (c.continent !== null && !CONTINENTS.includes(c.continent)) fail(`${tag}: invalid continent "${c.continent}" (use null when unknown)`);
    for (const key of ['population', 'areaKm2']) {
      if (c[key] !== null && !(Number.isFinite(c[key]) && c[key] >= 0)) fail(`${tag}: ${key} must be null or a non-negative number`);
    }
    if (c.population !== null && !Number.isInteger(c.populationYear)) fail(`${tag}: population needs a populationYear`);
    if (c.borders !== null && !Array.isArray(c.borders)) fail(`${tag}: borders must be null (unknown) or an array`);
    if (!Array.isArray(c.languages)) fail(`${tag}: languages must be an array`);
    if (c.coordinates !== null && !(Number.isFinite(c.coordinates?.latitude) && Number.isFinite(c.coordinates?.longitude))) fail(`${tag}: invalid coordinates`);
  }
  for (const c of countries) {
    for (const b of c.borders || []) {
      if (!ids.has(b)) fail(`${c.id}: border ${b} is not in the dataset`);
      const other = countries.find((x) => x.id === b);
      if (other && Array.isArray(other.borders) && !other.borders.includes(c.id)) fail(`${c.id}: border ${b} is not reciprocal`);
    }
  }
  notes.push(`${countries.length} countries checked`);

  const continents = readJson('data/continents.json');
  if (Array.isArray(continents)) {
    const listed = continents.flatMap((c) => c.countryIds);
    if (new Set(listed).size !== listed.length) fail('continents.json lists a country more than once');
    for (const id of listed) if (!ids.has(id)) fail(`continents.json references unknown country ${id}`);
    const withContinent = countries.filter((c) => c.continent !== null).length;
    if (listed.length !== withContinent) fail('continents.json must list every country that has a continent exactly once');
    for (const c of continents) for (const id of c.countryIds) if (countries.find((x) => x.id === id)?.continent !== c.name) fail(`continents.json: ${id} is listed under ${c.name} but its continent differs`);
    if (withContinent < countries.length) notes.push(`continent unavailable for ${countries.length - withContinent} of ${countries.length} countries`);
  }

  const svgPath = path.join(root, 'maps/world-map.svg');
  if (fs.existsSync(svgPath)) {
    const svg = fs.readFileSync(svgPath, 'utf8');
    const svgIds = new Set([...svg.matchAll(/\sid="([^"]+)"/g)].map((m) => m[1].toUpperCase()));
    const missing = countries.filter((c) => !svgIds.has(c.id) && !svgIds.has(c.iso2)).map((c) => c.id);
    notes.push(`map: ${countries.length - missing.length}/${countries.length} countries have geometry` + (missing.length ? ` (no shape: ${missing.join(', ')})` : ''));
  } else {
    fail('maps/world-map.svg is missing');
  }
}

readJson('data/meta.json');

async function checkQuizzes() {
  const { pathToFileURL } = require('url');
  const bank = await import(pathToFileURL(path.join(root, 'js/quiz-bank.js')).href);
  const quizFile = readJson('data/quizzes.json');
  const facts = quizFile && Array.isArray(quizFile.facts) ? quizFile.facts : [];
  bank.validateFacts(facts).forEach((e) => fail('quizzes.json: ' + e));
  notes.push(`${facts.length} world-fact questions checked`);
  if (!Array.isArray(countries)) return;

  const svgPath = path.join(root, 'maps/world-map.svg');
  const svgIds = fs.existsSync(svgPath) ? new Set([...fs.readFileSync(svgPath, 'utf8').matchAll(/\sid="([^"]+)"/g)].map((m) => m[1].toUpperCase())) : new Set();
  const ctx = {
    countries,
    byId: new Map(countries.map((c) => [c.id, c])),
    facts,
    mapIds: new Set(countries.filter((c) => svgIds.has(c.id) || svgIds.has(c.iso2)).map((c) => c.id)),
    flagsOk: true,
  };
  const distinct = new Set();
  let built = 0;
  const bad = [];
  for (const cat of bank.CATEGORIES.filter((c) => c.id !== 'mixed')) {
    for (const seed of bank.buildSeeds(cat.id, ctx)) {
      distinct.add(seed.key);
      for (const difficulty of Object.keys(bank.DIFFICULTIES)) {
        for (let r = 0; r < 3; r++) {
          const q = bank.makeQuestion(seed, ctx, difficulty, bank.mulberry32(seed.key.length * 131 + r * 7 + difficulty.length));
          const problems = bank.verifyQuestion(q, ctx);
          built++;
          if (problems.length) bad.push(`${seed.key} (${difficulty}): ${problems.join('; ')}`);
        }
      }
    }
  }
  bad.slice(0, 40).forEach((b) => fail('quiz question invalid: ' + b));
  if (bad.length > 40) fail(`... and ${bad.length - 40} more invalid quiz questions`);
  if (countries.length >= 195 && distinct.size < 300) fail(`only ${distinct.size} distinct quiz questions, at least 300 required`);
  notes.push(`${distinct.size} distinct quiz questions available; ${built} variants built and independently verified`);
}


function checkLearning() {
  const lc = readJson('data/learning-content.json');
  if (!lc) return;
  const topics = Array.isArray(lc.topics) ? lc.topics : [];
  if (topics.length !== 12) fail(`learning-content.json has ${topics.length} topics, expected 12`);
  const VIZ = ['bars', 'timezones', 'bands', 'table', 'landmarks', 'capitals'];
  const ids = new Set();
  let checks = 0;
  topics.forEach((t, n) => {
    const tag = `learning topic #${n + 1} (${t.id})`;
    if (!/^[a-z-]+$/.test(t.id || '')) fail(`${tag}: invalid id`);
    if (ids.has(t.id)) fail(`${tag}: duplicate id`);
    ids.add(t.id);
    for (const k of ['title', 'icon', 'summary', 'intro']) if (typeof t[k] !== 'string' || !t[k].trim()) fail(`${tag}: ${k} is required`);
    if (!Array.isArray(t.sections) || !t.sections.length) fail(`${tag}: needs sections`);
    (t.sections || []).forEach((s) => {
      if (!s.heading || !Array.isArray(s.body) || !s.body.length || s.body.some((b) => typeof b !== 'string' || !b.trim())) fail(`${tag}: empty section "${s.heading}"`);
    });
    if (!Array.isArray(t.viz) || !t.viz.length) fail(`${tag}: needs a visualization`);
    (t.viz || []).forEach((v) => {
      if (!VIZ.includes(v.type)) return fail(`${tag}: unknown viz type ${v.type}`);
      if (!v.title) fail(`${tag}: viz needs a title`);
      if (v.type === 'bars') {
        if (!Array.isArray(v.items) || !v.items.length || !v.unit) fail(`${tag}: bars need items and unit`);
        (v.items || []).forEach((i) => { if (!i.label || !Number.isFinite(i.value) || i.value < 0) fail(`${tag}: bad bar "${i.label}"`); });
      } else if (v.type === 'timezones') {
        (v.items || []).forEach((i) => { if (!i.label || !i.text || !(i.offset >= -12 && i.offset <= 14)) fail(`${tag}: bad timezone "${i.label}"`); });
      } else if (v.type === 'bands') {
        const sum = (v.items || []).reduce((a, i) => a + i.degrees, 0);
        if (sum !== 180) fail(`${tag}: band degrees sum to ${sum}, expected 180`);
      } else if (v.type === 'table') {
        if (!Array.isArray(v.columns) || !Array.isArray(v.rows) || !v.rows.length || v.rows.some((r) => r.length !== v.columns.length)) fail(`${tag}: malformed table`);
      }
    });
    for (const k of ['facts', 'takeaways']) if (!Array.isArray(t[k]) || t[k].length < 3) fail(`${tag}: needs at least 3 ${k}`);
    if (!Array.isArray(t.check) || t.check.length < 3) fail(`${tag}: needs at least 3 knowledge-check questions`);
    (t.check || []).forEach((q, qi) => {
      checks++;
      const qt = `${tag} check ${qi + 1}`;
      if (!q.prompt || !q.explanation) fail(`${qt}: prompt and explanation required`);
      if (!Array.isArray(q.options) || q.options.length !== 4 || new Set(q.options).size !== 4) fail(`${qt}: needs 4 distinct options`);
      else if (q.options.filter((o) => o === q.answer).length !== 1) fail(`${qt}: answer must match exactly one option`);
    });
  });
  notes.push(`${topics.length} learning topics, ${checks} knowledge-check questions validated`);
  const lm = readJson('data/landmarks.json');
  if (lm) {
    let n = 0;
    for (const [id, list] of Object.entries(lm)) {
      if (!/^[A-Z]{3}$/.test(id)) fail(`landmarks.json: bad id ${id}`);
      (Array.isArray(list) ? list : []).forEach((l) => { n++; if (!l.name || !l.description) fail(`landmarks.json: incomplete entry for ${id}`); });
    }
    notes.push(`${n} landmarks validated`);
  }
}


function checkAchievements() {
  const a = readJson('data/achievements.json');
  if (!a) return;
  const list = Array.isArray(a.achievements) ? a.achievements : [];
  const METRICS = ['explored', 'continentsExplored', 'quizzes', 'points', 'topics', 'quizPass'];
  const ids = new Set();
  list.forEach((d) => {
    const tag = `achievement ${d.id}`;
    if (!d.id || ids.has(d.id)) fail(`${tag}: missing or duplicate id`);
    ids.add(d.id);
    if (!d.title || !d.description || !d.icon) fail(`${tag}: title, description and icon required`);
    if (!METRICS.includes(d.metric)) fail(`${tag}: unknown metric ${d.metric}`);
    if (!(Number.isFinite(d.target) && d.target > 0) && d.target !== 'allContinents') fail(`${tag}: invalid target`);
    if (d.metric === 'quizPass' && !(d.category && d.minPercent > 0 && d.minQuestions > 0)) fail(`${tag}: quizPass needs category, minPercent, minQuestions`);
  });
  for (const need of ['first-discovery', 'flag-master', 'capital-expert', 'world-explorer', 'geography-champion', 'continent-collector', 'quiz-specialist']) {
    if (!ids.has(need)) fail(`achievements.json is missing required achievement ${need}`);
  }
  notes.push(`${list.length} achievements validated`);
}

(async () => {
  checkLearning();
  checkAchievements();
  try {
    await checkQuizzes();
  } catch (e) {
    fail('quiz validation crashed: ' + e.message);
  }
  report();
})();

function report() {

notes.forEach((n) => console.log('ok  ', n));
if (errors.length) {
  console.error(`\n${errors.length} problem(s) found:`);
  errors.slice(0, 60).forEach((e) => console.error(' -', e));
  if (errors.length > 60) console.error(` ... and ${errors.length - 60} more`);
  process.exit(1);
}
console.log('Validation passed.');
}
