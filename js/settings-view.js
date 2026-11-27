// Settings page: appearance, preferences, data export/import and resets.
import { icon } from './icons.js';
import { ACCENT_HUES } from './settings.js';
import { getState, subscribe, updateSettings, exportData, validateImport, importData, resetProgress, resetFavorites, resetSettings, isPersistent, STORAGE_VERSION } from './storage.js';
import { escapeHtml, toast, confirmDialog } from './ui.js';
import { tryLoadCountries } from './data.js';

const MAX_IMPORT_BYTES = 2 * 1024 * 1024;
const ACCENTS = [['blue', 'Blue'], ['teal', 'Teal'], ['violet', 'Violet'], ['rose', 'Rose'], ['amber', 'Amber']];
const MOTION = [['system', 'Follow system'], ['on', 'Reduce'], ['off', 'Allow']];

function download(filename, text) {
  const url = URL.createObjectURL(new Blob([text], { type: 'application/json' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

const summary = (d) =>
  `${d.explored.length} explored, ${d.favorites.length} favorites, ${d.collections.length} collections, ${d.quizHistory.length} quizzes, ${d.learning.completedTopics.length} completed topics`;

export async function settingsView() {
  const data = await tryLoadCountries();
  const el = document.createElement('section');
  el.className = 'view settings';
  let unsubscribe = null;
  let importMsg = null; // { ok, text }

  function toggleRow(key, title, hint, on) {
    return `<div class="set-row"><div class="set-row__text"><strong id="lbl-${key}">${title}</strong><span class="fineprint">${hint}</span></div>
      <button class="switch" type="button" role="switch" aria-checked="${on}" aria-labelledby="lbl-${key}" data-switch="${key}" data-focus="sw-${key}"><span class="switch__knob"></span></button></div>`;
  }

  function render() {
    const s = getState();
    const st = s.settings;
    const focusKey = document.activeElement?.dataset?.focus;
    el.innerHTML = `
      <header class="page-head"><span class="eyebrow">Preferences</span><h1>Settings</h1>
        <p>Changes apply immediately and are saved in this browser.</p></header>

      <section class="card set-card" aria-labelledby="set-app"><h2 id="set-app">Appearance</h2>
        <div class="set-row"><div class="set-row__text"><strong id="lbl-theme">Theme</strong><span class="fineprint">Dark is the default.</span></div>
          <div class="seg seg--text" role="group" aria-labelledby="lbl-theme">
            ${[['dark', 'moon', 'Dark'], ['light', 'sun', 'Light']].map(([v, ic, l]) => `<button type="button" aria-pressed="${st.theme === v}" data-theme-set="${v}" data-focus="theme-${v}">${icon(ic, { size: 16 })} ${l}</button>`).join('')}
          </div></div>
        <div class="set-row"><div class="set-row__text"><strong id="lbl-accent">Accent colour</strong><span class="fineprint">Used for buttons, links and highlights.</span></div>
          <div class="swatches" role="group" aria-labelledby="lbl-accent">
            ${ACCENTS.map(([v, l]) => `<button type="button" class="swatch" style="--sw:hsl(${ACCENT_HUES[v]} 85% 52%)" aria-pressed="${st.accent === v}" aria-label="${l}" title="${l}" data-accent-set="${v}" data-focus="accent-${v}">${st.accent === v ? icon('check', { size: 16 }) : ''}</button>`).join('')}
          </div></div>
        <div class="set-row"><div class="set-row__text"><strong id="lbl-motion">Reduced motion</strong><span class="fineprint">Limits transitions and animation. “Follow system” uses your device setting.</span></div>
          <div class="seg seg--text" role="group" aria-labelledby="lbl-motion">
            ${MOTION.map(([v, l]) => `<button type="button" aria-pressed="${st.reducedMotion === v}" data-motion-set="${v}" data-focus="motion-${v}">${l}</button>`).join('')}
          </div></div>
      </section>

      <section class="card set-card" aria-labelledby="set-pref"><h2 id="set-pref">Quiz and sound</h2>
        ${toggleRow('sound', 'Sound effects', 'Short tones for correct and wrong answers in Quiz Arena.', st.sound)}
        ${toggleRow('quizTimer', 'Timer on by default', 'New quizzes start with the countdown timer switched on. You can still change it per quiz.', st.quizTimer)}
      </section>

      <section class="card set-card" aria-labelledby="set-data"><h2 id="set-data">Your data</h2>
        <p class="fineprint" style="margin-top:0">Your progress is stored in this browser's LocalStorage. It is not synced between browsers or devices. Use export and import to move it.${isPersistent() ? '' : ' <strong>Browser storage is currently unavailable, so changes are kept only until this tab closes.</strong>'}</p>
        <p class="set-summary">${escapeHtml(summary(s))}</p>
        <div class="set-actions">
          <button class="btn btn--primary" type="button" data-export data-focus="export">${icon('arrow-right', { size: 16 })} Export data (JSON)</button>
          <label class="btn" tabindex="0" data-focus="import-label" for="import-file" role="button">${icon('plus', { size: 16 })} Import data…</label>
          <input id="import-file" class="sr-only" tabindex="-1" type="file" accept="application/json,.json" data-import />
        </div>
        <div class="notice ${importMsg ? (importMsg.ok ? 'notice--ok' : 'notice--bad') : ''}" role="status" aria-live="polite" ${importMsg ? '' : 'hidden'}>${importMsg ? escapeHtml(importMsg.text) : ''}</div>
      </section>

      <section class="card set-card" aria-labelledby="set-reset"><h2 id="set-reset">Reset</h2>
        <div class="set-row"><div class="set-row__text"><strong>Clear progress</strong><span class="fineprint">Removes explored countries, recent views, quiz history and scores, achievements and completed lessons. Keeps settings and favorites.</span></div>
          <button class="btn btn--danger" type="button" data-reset="progress" data-focus="r-progress">Clear progress</button></div>
        <div class="set-row"><div class="set-row__text"><strong>Reset favorites</strong><span class="fineprint">Removes all favorites and collections.</span></div>
          <button class="btn btn--danger" type="button" data-reset="favorites" data-focus="r-favorites">Reset favorites</button></div>
        <div class="set-row"><div class="set-row__text"><strong>Restore default settings</strong><span class="fineprint">Theme, accent, sound, timer and motion go back to their defaults. Your data is kept.</span></div>
          <button class="btn btn--danger" type="button" data-reset="settings" data-focus="r-settings">Restore defaults</button></div>
      </section>

      <section class="card set-card" aria-labelledby="set-about"><h2 id="set-about">About this data</h2>
        <p class="fineprint" style="margin-top:0">ATLAS runs entirely in your browser. There is no account, server or tracking. Data format version ${STORAGE_VERSION}.</p>
        ${data?.meta ? `<p class="fineprint">Country dataset: ${escapeHtml(String(data.countries.length))} countries${data.meta.generatedAt ? `, generated ${escapeHtml(String(data.meta.generatedAt))}` : ''}. Missing values are shown as "Data unavailable".</p>
        ${Array.isArray(data.meta.sources) ? `<ul class="fineprint credits">${data.meta.sources.map((src) => `<li>${src.url && /^https:\/\//.test(src.url) ? `<a href="${escapeHtml(src.url)}" target="_blank" rel="noopener noreferrer">${escapeHtml(src.name)}</a>` : escapeHtml(src.name)}${src.license ? ` — ${escapeHtml(src.license)}` : ''}${src.version ? `, ${escapeHtml(src.version)}` : ''}</li>`).join('')}<li>Three.js (3D globe) — MIT licence</li></ul>` : ''}` : ''}
        <p class="fineprint">Keyboard shortcuts: <kbd>/</kbd> or <kbd>Ctrl</kbd>+<kbd>K</kbd> opens search; in Quiz Arena, keys <kbd>1</kbd>–<kbd>4</kbd> pick an answer.</p>
      </section>`;
    if (focusKey) el.querySelector(`[data-focus="${focusKey}"]`)?.focus();
  }

  async function runReset(kind) {
    const copy = {
      progress: ['Clear all progress?', 'Explored countries, quiz history, scores, achievements and completed lessons will be removed. This cannot be undone. Export your data first if you want a backup.', 'Clear progress', resetProgress, 'Progress cleared.'],
      favorites: ['Reset favorites?', 'All favorites and collections will be removed. This cannot be undone.', 'Reset favorites', resetFavorites, 'Favorites reset.'],
      settings: ['Restore default settings?', 'Theme, accent, sound, timer and motion settings will return to their defaults. Your progress and favorites are kept.', 'Restore defaults', resetSettings, 'Default settings restored.'],
    }[kind];
    if (await confirmDialog({ title: copy[0], message: copy[1], confirmLabel: copy[2], danger: true })) {
      copy[3]();
      toast(copy[4]);
    }
  }

  async function runImport(file) {
    importMsg = null;
    if (file.size > MAX_IMPORT_BYTES) importMsg = { ok: false, text: 'This file is too large to be an ATLAS export (limit 2 MB).' };
    else {
      let parsed;
      try {
        parsed = JSON.parse(await file.text());
      } catch {
        importMsg = { ok: false, text: 'This file is not valid JSON. Nothing was imported.' };
      }
      if (parsed !== undefined) {
        const result = validateImport(parsed);
        if (!result.ok) importMsg = { ok: false, text: `${result.errors.join(' ')} Nothing was imported.` };
        else {
          const ok = await confirmDialog({
            title: 'Replace your data with this file?',
            message: `The file contains: ${summary(result.data)}. Importing replaces everything currently saved in this browser (${summary(getState())}).`,
            confirmLabel: 'Import and replace',
            danger: true,
          });
          if (ok) {
            importData(parsed);
            importMsg = { ok: true, text: `Import complete: ${summary(getState())}.` };
          } else importMsg = { ok: false, text: 'Import cancelled. Nothing was changed.' };
        }
      }
    }
    render();
  }

  el.addEventListener('click', (e) => {
    const t = e.target.closest('button');
    if (!t) return;
    if (t.dataset.themeSet) updateSettings({ theme: t.dataset.themeSet });
    else if (t.dataset.accentSet) updateSettings({ accent: t.dataset.accentSet });
    else if (t.dataset.motionSet) updateSettings({ reducedMotion: t.dataset.motionSet });
    else if (t.dataset.switch) updateSettings({ [t.dataset.switch]: !getState().settings[t.dataset.switch] });
    else if (t.hasAttribute('data-export')) {
      download(`atlas-backup-${new Date().toISOString().slice(0, 10)}.json`, JSON.stringify(exportData(), null, 2));
      toast('Export downloaded.');
    } else if (t.dataset.reset) runReset(t.dataset.reset);
  });
  el.addEventListener('keydown', (e) => {
    if ((e.key === 'Enter' || e.key === ' ') && e.target.matches('label[for="import-file"]')) {
      e.preventDefault();
      el.querySelector('#import-file').click();
    }
  });
  el.addEventListener('change', (e) => {
    if (e.target.matches('[data-import]')) {
      const f = e.target.files?.[0];
      if (f) runImport(f);
    }
  });

  render();
  return {
    node: el,
    title: 'Settings',
    afterMount() {
      unsubscribe?.();
      unsubscribe = subscribe(() => (el.isConnected ? render() : unsubscribe?.()));
    },
  };
}
