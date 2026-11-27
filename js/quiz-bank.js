// Quiz question bank. This module has no DOM or network access, so the browser
// app and tests/validation.js (Node) use exactly the same code.
//
// Questions are generated from the bundled country dataset, so a correct
// answer can never drift away from the data. Every generated question is also
// re-checked by verifyQuestion(), which re-derives the answer independently.
// World-fact questions come from data/quizzes.json.

export const CATEGORIES = [
  { id: 'flag', title: 'Guess the Flag', icon: 'flag', blurb: 'Name the country from its national flag.' },
  { id: 'capital', title: 'Capital Challenge', icon: 'landmark', blurb: 'Match countries with their capital cities.' },
  { id: 'identify', title: 'Country Identification', icon: 'crosshair', blurb: 'Work out which country fits a set of clues.' },
  { id: 'continent', title: 'Continent Challenge', icon: 'globe', blurb: 'Place countries on the right continent.' },
  { id: 'currency', title: 'Currency Quiz', icon: 'coins', blurb: 'Which currency is used where?' },
  { id: 'map', title: 'Map Identification', icon: 'map', blurb: 'Recognise a highlighted country on the world map.' },
  { id: 'mixed', title: 'Mixed Geography Quiz', icon: 'shuffle', blurb: 'A balanced mix of every category.' },
  { id: 'facts', title: 'World Facts Quiz', icon: 'lightbulb', blurb: 'Mountains, rivers, oceans and other geography facts.' },
];

export const DIFFICULTIES = {
  easy: { label: 'Easy', points: 10, seconds: 25, blurb: 'Larger, better-known countries and clearly different answer choices.' },
  medium: { label: 'Medium', points: 15, seconds: 20, blurb: 'Any country, with a mix of answer choices.' },
  hard: { label: 'Hard', points: 20, seconds: 15, blurb: 'Smaller countries and look-alike answer choices from the same region.' },
};

export const COUNTS = [10, 15, 20];

// Countries that straddle two continents are skipped in the continent
// category, because either answer can be defended.
const TRANSCONTINENTAL = new Set(['RUS', 'TUR', 'EGY', 'KAZ', 'AZE', 'GEO', 'ARM', 'CYP', 'PAN', 'IDN']);

const CLUE_KEYS = ['capital', 'subregion', 'currency', 'callingCode', 'drivingSide'];
const CLUE_LABELS = { capital: 'Capital', subregion: 'Region', currency: 'Currency', callingCode: 'Calling code', drivingSide: 'Drives on the' };

/* ---------- helpers ---------- */
export const norm = (s) => String(s ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim();
const present = (v) => v !== null && v !== undefined && String(v).trim() !== '';

export function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function shuffle(list, rng = Math.random) {
  const a = [...list];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

/** How alike two countries are (higher = more similar). Drives distractor choice. */
function closeness(a, b) {
  return (a.subregion && a.subregion === b.subregion ? 2 : 0) + (a.continent === b.continent ? 1 : 0);
}

/**
 * Picks up to n distractors with distinct labels (all different from the
 * correct label). Easy prefers dissimilar countries, hard prefers similar ones.
 */
function distractors({ candidates, n, label, correct, difficulty, rng, ref }) {
  let list = shuffle(candidates, rng);
  if (ref && difficulty !== 'medium') {
    const sign = difficulty === 'hard' ? -1 : 1;
    list = list.sort((x, y) => sign * (closeness(ref, x) - closeness(ref, y))); // stable sort keeps the shuffle inside ties
  }
  const seen = new Set([norm(correct)]);
  const out = [];
  for (const item of list) {
    const l = label(item);
    if (!present(l) || seen.has(norm(l))) continue;
    seen.add(norm(l));
    out.push({ item, label: l });
    if (out.length === n) break;
  }
  return out;
}

function assemble(correct, others, rng) {
  const options = shuffle([correct, ...others], rng);
  return { options, answerIndex: options.indexOf(correct) };
}

/* ---------- pools ---------- */
function matchCount(countries, subject, keys) {
  return countries.filter((x) => keys.every((k) => norm(x[k]) === norm(subject[k]))).length;
}

function clueKeysFor(c) {
  return CLUE_KEYS.filter((k) => present(c[k]));
}

function popularityRanks(countries) {
  const score = (c) => (Number.isFinite(c.population) ? c.population : Number.isFinite(c.areaKm2) ? c.areaKm2 * 1 : -1);
  const sorted = [...countries].sort((a, b) => score(b) - score(a));
  return new Map(sorted.map((c, i) => [c.id, i / Math.max(1, sorted.length - 1)])); // 0 = most prominent
}

/** Every question that can be asked in a category, as lightweight seeds. */
export function buildSeeds(category, ctx) {
  const { countries, facts = [], mapIds = new Set(), flagsOk = true } = ctx;
  const seeds = [];
  const push = (cat, kind, id) => seeds.push({ key: `${kind}:${id}`, cat, kind, id });

  if (category === 'flag' && flagsOk) for (const c of countries) if (present(c.flag)) push('flag', 'flag', c.id);
  if (category === 'capital') for (const c of countries) if (present(c.capital)) push('capital', 'capital', c.id);
  if (category === 'identify') {
    for (const c of countries) {
      const keys = clueKeysFor(c);
      if (keys.length >= 2 && matchCount(countries, c, keys) === 1) push('identify', 'identify', c.id);
    }
  }
  if (category === 'continent') for (const c of countries) if (present(c.continent) && !TRANSCONTINENTAL.has(c.id)) push('continent', 'continent', c.id);
  if (category === 'currency') {
    const usage = new Map();
    for (const c of countries) for (const cur of c.currencies ?? []) usage.set(cur.code, (usage.get(cur.code) ?? 0) + 1);
    for (const c of countries) {
      if (!(c.currencies?.length && present(c.currencies[0].name))) continue;
      push('currency', 'currency', c.id);
      if (c.currencies.some((cur) => usage.get(cur.code) === 1)) push('currency', 'currency-rev', c.id);
    }
  }
  if (category === 'map') for (const c of countries) if (mapIds.has(c.id)) push('map', 'map', c.id);
  if (category === 'facts') for (const f of facts) seeds.push({ key: `fact:${f.id}`, cat: 'facts', kind: 'fact', id: f.id, difficulty: f.difficulty });
  return seeds;
}

export function allSeeds(ctx) {
  return CATEGORIES.filter((c) => c.id !== 'mixed').flatMap((c) => buildSeeds(c.id, ctx));
}

/* ---------- question construction ---------- */
function countryNameOptions(c, ctx, difficulty, rng, extraFilter = () => true) {
  const pool = ctx.countries.filter((x) => x.id !== c.id && extraFilter(x));
  const others = distractors({ candidates: pool, n: 3, label: (x) => x.name, correct: c.name, difficulty, rng, ref: c });
  return assemble(c.name, others.map((o) => o.label), rng);
}

export function makeQuestion(seed, ctx, difficulty = 'medium', rng = Math.random) {
  if (seed.kind === 'fact') {
    const f = ctx.facts.find((x) => x.id === seed.id);
    const { options, answerIndex } = assemble(f.answer, f.options.filter((o) => o !== f.answer), rng);
    return { id: seed.key, category: 'facts', kind: 'fact', prompt: f.prompt, summary: f.prompt, visual: null, options, answerIndex, explanation: f.explanation };
  }

  const c = ctx.byId ? ctx.byId.get(seed.id) : ctx.countries.find((x) => x.id === seed.id);
  const base = { id: seed.key, category: seed.cat, kind: seed.kind, countryId: c.id };
  const where = c.subregion || c.continent;

  switch (seed.kind) {
    case 'flag': {
      const { options, answerIndex } = countryNameOptions(c, ctx, difficulty, rng, (x) => present(x.flag) && x.flag !== c.flag);
      return { ...base, prompt: 'Which country does this flag belong to?', summary: `Flag ${c.flag}`, visual: { type: 'flag', flag: c.flag }, options, answerIndex, explanation: `This is the flag of ${c.name}${present(c.capital) ? `, whose capital is ${c.capital}` : ''}.` };
    }
    case 'capital': {
      const others = distractors({ candidates: ctx.countries.filter((x) => x.id !== c.id && present(x.capital)), n: 3, label: (x) => x.capital, correct: c.capital, difficulty, rng, ref: c });
      const { options, answerIndex } = assemble(c.capital, others.map((o) => o.label), rng);
      return { ...base, prompt: `What is the capital of ${c.name}?`, summary: `Capital of ${c.name}`, visual: null, options, answerIndex, explanation: `${c.capital} is the capital of ${c.name}, in ${where}.` };
    }
    case 'identify': {
      const all = clueKeysFor(c);
      const wanted = { easy: 4, medium: 3, hard: 2 }[difficulty] ?? 3;
      let order = shuffle(all, rng);
      if (difficulty === 'easy') order = ['capital', ...order.filter((k) => k !== 'capital')].filter((k) => all.includes(k));
      if (difficulty === 'hard') order = [...order.filter((k) => k !== 'capital'), ...order.filter((k) => k === 'capital')];
      let keys = order.slice(0, Math.max(2, Math.min(wanted, order.length)));
      for (const k of order) {
        if (matchCount(ctx.countries, c, keys) === 1) break;
        if (!keys.includes(k)) keys = [...keys, k];
      }
      const clues = keys.map((k) => ({ label: CLUE_LABELS[k], value: String(c[k]) }));
      const { options, answerIndex } = countryNameOptions(c, ctx, difficulty, rng);
      return { ...base, prompt: 'Which country matches these clues?', summary: clues.map((x) => `${x.label}: ${x.value}`).join(' · '), visual: { type: 'clues', clues, keys }, options, answerIndex, explanation: `${c.name}: capital ${c.capital ?? 'not recorded'}, in ${where}${present(c.currency) ? `, currency ${c.currency}` : ''}.` };
    }
    case 'continent': {
      const names = [...new Set(ctx.countries.map((x) => x.continent).filter(present))].filter((n) => n !== c.continent);
      const others = shuffle(names, rng).slice(0, 3);
      const { options, answerIndex } = assemble(c.continent, others, rng);
      return { ...base, prompt: `On which continent is ${c.name} located?`, summary: `Continent of ${c.name}`, visual: null, options, answerIndex, explanation: `${c.name} is in ${c.continent}${c.subregion ? ` (${c.subregion})` : ''}.` };
    }
    case 'currency': {
      const own = new Set(c.currencies.map((x) => norm(x.name)));
      const correct = c.currencies[0].name;
      const pool = ctx.countries.filter((x) => x.id !== c.id && x.currencies?.length && !own.has(norm(x.currencies[0].name)));
      const others = distractors({ candidates: pool, n: 3, label: (x) => x.currencies[0].name, correct, difficulty, rng, ref: c });
      const { options, answerIndex } = assemble(correct, others.map((o) => o.label), rng);
      return { ...base, prompt: `Which of these currencies is used in ${c.name}?`, summary: `Currency of ${c.name}`, visual: null, options, answerIndex, explanation: `${c.name} uses the ${correct} (${c.currencies[0].code}).` };
    }
    case 'currency-rev': {
      const usage = new Map();
      for (const x of ctx.countries) for (const cur of x.currencies ?? []) usage.set(cur.code, (usage.get(cur.code) ?? 0) + 1);
      const cur = c.currencies.find((x) => usage.get(x.code) === 1);
      const { options, answerIndex } = countryNameOptions(c, ctx, difficulty, rng, (x) => !(x.currencies ?? []).some((y) => y.code === cur.code));
      return { ...base, prompt: `Which country uses the ${cur.name} (${cur.code})?`, summary: `Country using ${cur.code}`, visual: null, options, answerIndex, explanation: `The ${cur.name} (${cur.code}) is the currency of ${c.name}.` };
    }
    case 'map': {
      const { options, answerIndex } = countryNameOptions(c, ctx, difficulty, rng);
      return { ...base, prompt: 'Which country is highlighted on the map?', summary: 'Highlighted country on the map', visual: { type: 'map', countryId: c.id, zoom: difficulty === 'easy' }, options, answerIndex, explanation: `The highlighted country is ${c.name}, in ${where}.` };
    }
    default:
      throw new Error(`Unknown question kind "${seed.kind}"`);
  }
}

/* ---------- selecting a quiz ---------- */
function withinDifficulty(seed, ctx, ranks, difficulty) {
  if (seed.kind === 'fact') {
    const order = { easy: 0, medium: 1, hard: 2 };
    return (order[seed.difficulty] ?? 1) <= order[difficulty];
  }
  const r = ranks.get(seed.id) ?? 0.5;
  if (difficulty === 'easy') return r <= 0.35;
  if (difficulty === 'hard') return r > 0.35;
  return true;
}

/**
 * Builds a quiz of up to `count` questions (never repeating a seed or a
 * country). Returns { questions, requested, note }.
 */
export function generateQuiz(ctx, { category, difficulty = 'medium', count = 10, rng = Math.random }) {
  const ranks = popularityRanks(ctx.countries);
  const cats = category === 'mixed' ? CATEGORIES.filter((c) => c.id !== 'mixed').map((c) => c.id) : [category];
  const byCat = cats.map((cat) => buildSeeds(cat, ctx)).filter((s) => s.length);

  const preferred = byCat.map((seeds) => shuffle(seeds.filter((s) => withinDifficulty(s, ctx, ranks, difficulty)), rng));
  const fallback = byCat.map((seeds) => shuffle(seeds, rng));

  const chosen = [];
  const usedKeys = new Set();
  const usedCountries = new Set();
  const take = (lists) => {
    let progressed = true;
    while (chosen.length < count && progressed) {
      progressed = false;
      for (const list of lists) {
        while (list.length) {
          const s = list.pop();
          if (usedKeys.has(s.key) || (s.kind !== 'fact' && usedCountries.has(s.id))) continue;
          usedKeys.add(s.key);
          if (s.kind !== 'fact') usedCountries.add(s.id);
          chosen.push(s);
          progressed = true;
          break;
        }
        if (chosen.length >= count) break;
      }
    }
  };
  take(preferred);
  let widened = false;
  if (chosen.length < count) {
    widened = true;
    take(fallback);
  }

  const questions = shuffle(chosen, rng).map((s) => makeQuestion(s, ctx, difficulty, rng));
  let note = '';
  if (questions.length < count) note = `Only ${questions.length} questions are available for this combination.`;
  else if (widened) note = 'Some questions come from outside this difficulty level because there were not enough of them.';
  return { questions, requested: count, note };
}

/* ---------- validation ---------- */
const countryByName = (ctx, name) => ctx.countries.find((c) => c.name === name);

/** Structural checks that apply to every question. */
export function validateQuestion(q) {
  const errors = [];
  if (!present(q.prompt)) errors.push('missing prompt');
  if (!Array.isArray(q.options) || q.options.length < 2 || q.options.length > 6) errors.push('needs 2 to 6 options');
  else {
    if (q.options.some((o) => !present(o))) errors.push('empty option');
    const seen = new Set(q.options.map(norm));
    if (seen.size !== q.options.length) errors.push('duplicate options');
    if (!Number.isInteger(q.answerIndex) || q.answerIndex < 0 || q.answerIndex >= q.options.length) errors.push('answerIndex out of range');
  }
  if (!present(q.explanation)) errors.push('missing explanation');
  return errors;
}

/** Re-derives the correct answer from the dataset and checks that no other option is also correct. */
export function verifyQuestion(q, ctx) {
  const errors = validateQuestion(q);
  if (errors.length) return errors;
  const answer = q.options[q.answerIndex];
  const others = q.options.filter((_, i) => i !== q.answerIndex);
  const c = q.countryId ? (ctx.byId ?? new Map(ctx.countries.map((x) => [x.id, x]))).get(q.countryId) : null;
  if (q.kind !== 'fact' && !c) return ['unknown country'];

  switch (q.kind) {
    case 'flag':
      if (answer !== c.name) errors.push('answer is not the flag owner');
      if (q.visual?.flag !== c.flag) errors.push('flag shown does not match the country');
      if (others.some((o) => countryByName(ctx, o)?.flag === c.flag)) errors.push('another option has the same flag');
      break;
    case 'capital':
      if (answer !== c.capital) errors.push('answer is not the capital');
      if (!q.prompt.includes(c.name)) errors.push('prompt names a different country');
      if (others.some((o) => norm(o) === norm(c.capital))) errors.push('another option is also the capital');
      break;
    case 'identify': {
      const fits = (x) => q.visual.keys.every((k) => norm(x[k]) === norm(c[k]));
      if (answer !== c.name) errors.push('answer is not the described country');
      if (q.visual.clues.length < 2) errors.push('fewer than two clues');
      if (ctx.countries.filter(fits).length !== 1) errors.push('clues do not identify one country');
      break;
    }
    case 'continent':
      if (answer !== c.continent) errors.push('wrong continent');
      if (others.includes(c.continent)) errors.push('correct continent repeated');
      break;
    case 'currency': {
      const own = new Set(c.currencies.map((x) => norm(x.name)));
      if (!own.has(norm(answer))) errors.push('answer is not a currency of the country');
      if (others.some((o) => own.has(norm(o)))) errors.push('another option is also a currency of the country');
      break;
    }
    case 'currency-rev': {
      const code = (q.prompt.match(/\(([A-Z]{3})\)/) ?? [])[1];
      const uses = (x) => (x?.currencies ?? []).some((y) => y.code === code);
      if (!code || answer !== c.name || !uses(c)) errors.push('answer does not use the currency');
      if (others.some((o) => uses(countryByName(ctx, o)))) errors.push('another option also uses the currency');
      break;
    }
    case 'map':
      if (answer !== c.name || q.visual?.countryId !== c.id) errors.push('map answer mismatch');
      if (!ctx.mapIds?.has(c.id)) errors.push('country has no shape on the map');
      break;
    case 'fact':
      break;
    default:
      errors.push(`unknown kind ${q.kind}`);
  }
  return errors;
}

/** Checks the hand-written facts file; returns a list of problems. */
export function validateFacts(facts) {
  const errors = [];
  const ids = new Set();
  const prompts = new Set();
  if (!Array.isArray(facts)) return ['facts must be an array'];
  for (const f of facts) {
    const tag = f?.id ?? '(no id)';
    if (!present(f.id) || ids.has(f.id)) errors.push(`${tag}: missing or duplicate id`);
    ids.add(f.id);
    if (!present(f.prompt) || prompts.has(norm(f.prompt))) errors.push(`${tag}: missing or duplicate prompt`);
    prompts.add(norm(f.prompt));
    if (!['easy', 'medium', 'hard'].includes(f.difficulty)) errors.push(`${tag}: invalid difficulty`);
    if (!Array.isArray(f.options) || f.options.length !== 4) errors.push(`${tag}: needs exactly 4 options`);
    else {
      if (new Set(f.options.map(norm)).size !== 4) errors.push(`${tag}: duplicate options`);
      if (f.options.filter((o) => o === f.answer).length !== 1) errors.push(`${tag}: answer must match exactly one option`);
    }
    if (!present(f.explanation)) errors.push(`${tag}: missing explanation`);
  }
  return errors;
}

export function bestKey(category, difficulty, count) {
  return `${category}:${difficulty}:${count}`;
}

export function pointsFor(difficulty, { timed = false, remainingFraction = 0 } = {}) {
  const base = DIFFICULTIES[difficulty]?.points ?? 10;
  return base + (timed ? Math.round(base * 0.5 * Math.min(1, Math.max(0, remainingFraction))) : 0);
}
