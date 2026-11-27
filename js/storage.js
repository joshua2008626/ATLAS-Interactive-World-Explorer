// ATLAS storage layer: safe LocalStorage access with defaults, versioning,
// validation, export/import and reset. Falls back to memory if LocalStorage
// is unavailable, so the app never crashes because of storage.

const KEY = 'atlas:data';
export const STORAGE_VERSION = 1;
const MAX_LOG = 200;

export const DEFAULT_SETTINGS = Object.freeze({
  theme: 'dark',            // 'dark' | 'light'
  accent: 'blue',           // see ACCENT_HUES in settings.js
  sound: true,
  quizTimer: false,
  reducedMotion: 'system',  // 'system' | 'on' | 'off'
  sidebarCollapsed: false,
});

const SETTING_RULES = {
  theme: (v) => v === 'dark' || v === 'light',
  accent: (v) => typeof v === 'string' && /^[a-z]{2,20}$/.test(v),
  sound: (v) => typeof v === 'boolean',
  quizTimer: (v) => typeof v === 'boolean',
  reducedMotion: (v) => v === 'system' || v === 'on' || v === 'off',
  sidebarCollapsed: (v) => typeof v === 'boolean',
};

export function createDefaults() {
  return {
    version: STORAGE_VERSION,
    settings: { ...DEFAULT_SETTINGS },
    favorites: [],
    explored: [],
    recent: [],
    collections: [],
    quizHistory: [],
    bestScores: {},
    achievements: {},
    learning: { completedTopics: [], activity: [] },
  };
}

/* ---------- Backend (LocalStorage or in-memory fallback) ---------- */
const memory = new Map();
let persistent = probe();

function probe() {
  try {
    const k = '__atlas_probe__';
    window.localStorage.setItem(k, '1');
    window.localStorage.removeItem(k);
    return true;
  } catch {
    return false;
  }
}

function readRaw() {
  try {
    return persistent ? window.localStorage.getItem(KEY) : memory.get(KEY) ?? null;
  } catch {
    persistent = false;
    return memory.get(KEY) ?? null;
  }
}

function writeRaw(text) {
  if (persistent) {
    try {
      window.localStorage.setItem(KEY, text);
      return;
    } catch {
      persistent = false; // quota exceeded or blocked: continue in memory
    }
  }
  memory.set(KEY, text);
}

export function isPersistent() {
  return persistent;
}

/* ---------- Sanitising ---------- */
const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const strings = (v) => (Array.isArray(v) ? [...new Set(v.filter((x) => typeof x === 'string'))] : []);
const objects = (v) => (Array.isArray(v) ? v.filter(isObj).slice(-MAX_LOG) : []);

export function sanitize(raw) {
  const out = createDefaults();
  if (!isObj(raw)) return out;

  if (isObj(raw.settings)) {
    for (const [key, valid] of Object.entries(SETTING_RULES)) {
      if (valid(raw.settings[key])) out.settings[key] = raw.settings[key];
    }
  }
  out.favorites = strings(raw.favorites);
  out.explored = strings(raw.explored);
  out.recent = strings(raw.recent).slice(0, 20);
  out.collections = Array.isArray(raw.collections)
    ? raw.collections
        .filter((c) => isObj(c) && typeof c.id === 'string' && typeof c.name === 'string')
        .map((c) => ({ id: c.id, name: c.name.slice(0, 60), countries: strings(c.countries) }))
    : [];
  out.quizHistory = objects(raw.quizHistory);
  if (isObj(raw.bestScores)) {
    for (const [k, v] of Object.entries(raw.bestScores)) {
      if (Number.isFinite(v)) out.bestScores[k] = v;
    }
  }
  if (isObj(raw.achievements)) {
    for (const [k, v] of Object.entries(raw.achievements)) {
      if (typeof v === 'string') out.achievements[k] = v;
    }
  }
  if (isObj(raw.learning)) {
    out.learning.completedTopics = strings(raw.learning.completedTopics);
    out.learning.activity = objects(raw.learning.activity);
  }
  return out;
}

/* ---------- State ---------- */
let state = load();
const listeners = new Set();

function load() {
  const text = readRaw();
  if (!text) return createDefaults();
  try {
    return sanitize(JSON.parse(text));
  } catch {
    return createDefaults(); // corrupt data: start clean instead of crashing
  }
}

function persist() {
  writeRaw(JSON.stringify(state));
}

function notify() {
  listeners.forEach((fn) => {
    try {
      fn(state);
    } catch (err) {
      console.error('ATLAS storage listener failed', err);
    }
  });
}

export function getState() {
  return state;
}

/** Mutate state inside `fn`, then save and notify subscribers. */
export function mutate(fn) {
  fn(state);
  state = sanitize(state);
  persist();
  notify();
}

export function subscribe(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

// Keep several open tabs consistent.
window.addEventListener('storage', (event) => {
  if (event.key === KEY) {
    state = load();
    notify();
  }
});

/* ---------- Export / import / reset ---------- */
export function exportData() {
  return {
    app: 'ATLAS',
    version: STORAGE_VERSION,
    exportedAt: new Date().toISOString(),
    data: state,
  };
}

/** Validate an imported object without touching current data. */
export function validateImport(payload) {
  const errors = [];
  if (!isObj(payload)) return { ok: false, errors: ['File does not contain a JSON object.'] };
  if (payload.app !== 'ATLAS') errors.push('This file was not exported from ATLAS.');
  if (!Number.isInteger(payload.version) || payload.version < 1) errors.push('Missing or invalid version number.');
  else if (payload.version > STORAGE_VERSION) errors.push('This file comes from a newer version of ATLAS.');
  if (!isObj(payload.data)) errors.push('Missing data section.');
  if (errors.length) return { ok: false, errors };
  return { ok: true, errors: [], data: sanitize(payload.data) };
}

export function importData(payload) {
  const result = validateImport(payload);
  if (!result.ok) return result;
  state = result.data;
  persist();
  notify();
  return result;
}

/** Clears explored/recent/quiz/achievement/learning data. Keeps settings and favorites. */
export function resetProgress() {
  mutate((s) => {
    const d = createDefaults();
    s.explored = d.explored;
    s.recent = d.recent;
    s.quizHistory = d.quizHistory;
    s.bestScores = d.bestScores;
    s.achievements = d.achievements;
    s.learning = d.learning;
  });
}

export function resetFavorites() {
  mutate((s) => {
    s.favorites = [];
    s.collections = [];
  });
}

export function resetSettings() {
  mutate((s) => {
    s.settings = { ...DEFAULT_SETTINGS };
  });
}

export function resetAll() {
  state = createDefaults();
  persist();
  notify();
}

export function updateSettings(patch) {
  mutate((s) => {
    Object.assign(s.settings, patch);
  });
}

/** Marks a country explored (and most-recent) or removes it from the explored list. Returns the new state. */
export function toggleExplored(id) {
  let nowExplored = false;
  mutate((s) => {
    if (s.explored.includes(id)) {
      s.explored = s.explored.filter((x) => x !== id);
    } else {
      s.explored.push(id);
      nowExplored = true;
    }
    if (nowExplored) s.recent = [id, ...s.recent.filter((x) => x !== id)].slice(0, 20);
  });
  return nowExplored;
}

/** Adds or removes a country from favorites. Returns true if it is now a favorite. */
export function toggleFavorite(id) {
  let nowFavorite = false;
  mutate((s) => {
    if (s.favorites.includes(id)) {
      s.favorites = s.favorites.filter((x) => x !== id);
    } else {
      s.favorites.push(id);
      nowFavorite = true;
    }
  });
  return nowFavorite;
}

/** Moves a country to the front of the recently viewed list (max 20). */
export function recordView(id) {
  mutate((s) => {
    s.recent = [id, ...s.recent.filter((x) => x !== id)].slice(0, 20);
  });
}

/**
 * Records a finished knowledge check. A topic is marked complete once any
 * attempt reaches the passing score, and stays complete after later attempts.
 * Returns true if this attempt newly completed the topic.
 */
export function recordLesson(topicId, correct, total, passed) {
  let newlyCompleted = false;
  mutate((s) => {
    s.learning.activity.push({ type: 'learn', topicId, correct, total, date: new Date().toISOString() });
    if (passed && !s.learning.completedTopics.includes(topicId)) {
      s.learning.completedTopics.push(topicId);
      newlyCompleted = true;
    }
  });
  return newlyCompleted;
}

/* ---------- Collections ---------- */
export const MAX_COLLECTIONS = 30;

/** Creates a collection. Returns its id, or null if the name is empty, a duplicate, or the limit is reached. */
export function createCollection(name) {
  const clean = String(name ?? '').trim().replace(/\s+/g, ' ').slice(0, 60);
  if (!clean) return null;
  let id = null;
  mutate((s) => {
    if (s.collections.length >= MAX_COLLECTIONS) return;
    if (s.collections.some((c) => c.name.toLowerCase() === clean.toLowerCase())) return;
    id = `c${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
    s.collections.push({ id, name: clean, countries: [] });
  });
  return id;
}

export function deleteCollection(id) {
  mutate((s) => {
    s.collections = s.collections.filter((c) => c.id !== id);
  });
}

export function addToCollection(id, countryId) {
  mutate((s) => {
    const c = s.collections.find((x) => x.id === id);
    if (c && !c.countries.includes(countryId)) c.countries.push(countryId);
  });
}

export function removeFromCollection(id, countryId) {
  mutate((s) => {
    const c = s.collections.find((x) => x.id === id);
    if (c) c.countries = c.countries.filter((x) => x !== countryId);
  });
}

/** Stores newly earned achievement ids with today's timestamp. Existing unlocks are never changed. */
export function unlockAchievements(ids) {
  if (!ids.length) return;
  mutate((s) => {
    const now = new Date().toISOString();
    for (const id of ids) if (!s.achievements[id]) s.achievements[id] = now;
  });
}
