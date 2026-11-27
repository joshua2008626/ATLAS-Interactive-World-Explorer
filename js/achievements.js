// Achievement rules. Every value comes from recorded activity in storage (and,
// for continents, the country dataset). Nothing is unlocked by opening a page.
import { getState, subscribe, unlockAchievements, mutate } from './storage.js';
import { toast } from './ui.js';

const ROOT = new URL('../', import.meta.url);
let defsPromise = null;
let ctx = { byId: null, continentTotal: 0 };

export function loadAchievements() {
  if (!defsPromise) {
    defsPromise = fetch(new URL('data/achievements.json', ROOT))
      .then((r) => {
        if (!r.ok) throw new Error(`achievements.json returned HTTP ${r.status}`);
        return r.json();
      })
      .then((j) => j.achievements);
    defsPromise.catch(() => {
      defsPromise = null;
    });
  }
  return defsPromise;
}

/** Gives the evaluator the country dataset (needed for continent-based achievements). */
export function setAchievementContext(data) {
  const continents = new Set(data.countries.map((c) => c.continent).filter(Boolean));
  ctx = { byId: data.byId, continentTotal: continents.size };
}

export function exploredContinents(state, byId = ctx.byId) {
  if (!byId) return null;
  return new Set(state.explored.map((id) => byId.get(id)?.continent).filter(Boolean));
}

/** -> { value, target } or null when the needed data is not available (never "0 of 0"). */
export function progressFor(def, state) {
  switch (def.metric) {
    case 'explored':
      return { value: state.explored.length, target: def.target };
    case 'continentsExplored': {
      const set = exploredContinents(state);
      return set && ctx.continentTotal ? { value: set.size, target: ctx.continentTotal } : null;
    }
    case 'quizzes':
      return { value: state.quizHistory.length, target: def.target };
    case 'points':
      return { value: state.quizHistory.reduce((s, q) => s + (Number.isFinite(q.points) ? q.points : 0), 0), target: def.target };
    case 'topics':
      return { value: state.learning.completedTopics.length, target: def.target };
    case 'quizPass': {
      const ok = state.quizHistory.some((q) => q.category === def.category && q.total >= def.minQuestions && q.percent >= def.minPercent);
      return { value: ok ? 1 : 0, target: 1 };
    }
    default:
      return null;
  }
}

export const isMet = (p) => p !== null && p.value >= p.target;

let evaluating = false;
async function evaluate() {
  if (evaluating) return;
  evaluating = true;
  try {
    const defs = await loadAchievements();
    const state = getState();
    // Drop unlocks that the recorded activity does not support (e.g. edited or imported files).
    const bogus = defs.filter((d) => state.achievements[d.id] && progressFor(d, state) !== null && !isMet(progressFor(d, state)));
    const known = new Set(defs.map((d) => d.id));
    const unknown = Object.keys(state.achievements).filter((id) => !known.has(id));
    if (bogus.length || unknown.length) {
      mutate((s) => {
        for (const d of bogus) delete s.achievements[d.id];
        for (const id of unknown) delete s.achievements[id];
      });
    }
    const cur = getState();
    const fresh = defs.filter((d) => !cur.achievements[d.id] && isMet(progressFor(d, cur)));
    if (fresh.length) {
      unlockAchievements(fresh.map((d) => d.id));
      fresh.forEach((d) => toast(`Achievement unlocked: ${d.title}`, { duration: 4500 }));
    }
  } catch (err) {
    console.warn('ATLAS: achievements unavailable —', err.message);
  } finally {
    evaluating = false;
  }
}

export function startAchievements() {
  subscribe(evaluate);
  evaluate();
}
