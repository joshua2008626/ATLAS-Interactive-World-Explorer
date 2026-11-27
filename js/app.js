// ATLAS bootstrap: wires storage, theme, sidebar, search and the router.
import { icon } from './icons.js';
import { applySettings } from './settings.js';
import { getState, subscribe, updateSettings, isPersistent } from './storage.js';
import { buildSidebarNav, registerView, startRouter } from './navigation.js';
import { initSearch, openSearch, registerSearchProvider } from './search.js';
import { homeView } from './home.js';
import { toast } from './ui.js';
import { tryLoadCountries } from './data.js';
import { mapView } from './map-view.js';
import { countriesView } from './countries.js';
import { countryView } from './country-details.js';
import { compareView } from './comparison.js';
import { quizView } from './quiz.js';
import { learnView, topicSearchResults } from './learning.js';
import { globeView } from './globe-view.js';
import { settingsView } from './settings-view.js';
import { favoritesView } from './favorites.js';
import { progressView } from './progress.js';
import { startAchievements, setAchievementContext } from './achievements.js';
import { href } from './navigation.js';

// Specification target for the primary collection; replaced by the real dataset
// length as soon as data/countries.json has loaded.
let totalCountries = 195;
const MOBILE_QUERY = window.matchMedia('(max-width: 960px)');

const app = document.getElementById('app');
const sidebar = document.getElementById('sidebar');
const scrim = document.getElementById('scrim');
const menuBtn = document.getElementById('menu-btn');
const themeBtn = document.getElementById('theme-btn');
const collapseBtn = document.getElementById('collapse-btn');

/* ---------- Settings-driven UI ---------- */
function syncSettings() {
  const { settings } = getState();
  applySettings(settings);
  app.classList.toggle('is-collapsed', settings.sidebarCollapsed);
  collapseBtn.setAttribute('aria-pressed', String(settings.sidebarCollapsed));
  const light = settings.theme === 'light';
  themeBtn.innerHTML = icon(light ? 'moon' : 'sun');
  themeBtn.setAttribute('aria-label', light ? 'Switch to dark theme' : 'Switch to light theme');
  themeBtn.title = themeBtn.getAttribute('aria-label');
}

function syncProgress() {
  const explored = getState().explored.length;
  const pct = Math.min(100, Math.round((explored / totalCountries) * 100));
  const circ = 2 * Math.PI * 17;
  document.getElementById('profile-ring').innerHTML = `
    <svg viewBox="0 0 40 40" aria-hidden="true">
      <circle cx="20" cy="20" r="17" fill="none" stroke="var(--surface-2)" stroke-width="4"/>
      <circle cx="20" cy="20" r="17" fill="none" stroke="var(--accent)" stroke-width="4" stroke-linecap="round"
        stroke-dasharray="${((pct / 100) * circ).toFixed(1)} ${circ.toFixed(1)}"/>
    </svg><span class="profile__ring-label">${pct}%</span>`;
  document.getElementById('profile-sub').textContent = `${explored} of ${totalCountries} explored`;
}

/* ---------- Drawer (mobile) and collapse (desktop) ---------- */
function setDrawer(open) {
  app.classList.toggle('is-drawer-open', open);
  scrim.classList.toggle('is-visible', open);
  menuBtn.setAttribute('aria-expanded', String(open));
  syncInert();
  if (open) sidebar.querySelector('[aria-current], .nav-link')?.focus();
}

function syncInert() {
  // Off-canvas sidebar must not be reachable by keyboard or screen reader.
  sidebar.inert = MOBILE_QUERY.matches && !app.classList.contains('is-drawer-open');
}

function wireChrome() {
  menuBtn.addEventListener('click', () => setDrawer(!app.classList.contains('is-drawer-open')));
  scrim.addEventListener('click', () => setDrawer(false));
  document.getElementById('drawer-close').addEventListener('click', () => {
    setDrawer(false);
    menuBtn.focus();
  });
  sidebar.addEventListener('click', (e) => {
    if (e.target.closest('a')) setDrawer(false);
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && app.classList.contains('is-drawer-open')) {
      setDrawer(false);
      menuBtn.focus();
    }
  });
  MOBILE_QUERY.addEventListener('change', () => {
    if (!MOBILE_QUERY.matches) setDrawer(false);
    syncInert();
  });

  themeBtn.addEventListener('click', () => {
    updateSettings({ theme: getState().settings.theme === 'light' ? 'dark' : 'light' });
  });
  collapseBtn.addEventListener('click', () => {
    updateSettings({ sidebarCollapsed: !getState().settings.sidebarCollapsed });
  });
  document.getElementById('search-btn').addEventListener('click', openSearch);
}

/* ---------- Dataset-dependent wiring (non-blocking) ---------- */
async function connectCountryData() {
  const data = await tryLoadCountries();
  if (!data) {
    startAchievements(); // achievements that need no country data still work
    return;
  }
  totalCountries = data.countries.length;
  setAchievementContext(data);
  startAchievements();
  syncProgress();
  registerSearchProvider((query) => {
    const q = query.trim().toLowerCase();
    if (!q) return [];
    const rank = (c) => (c.name.toLowerCase().startsWith(q) ? 0 : (c.capital ?? '').toLowerCase().startsWith(q) ? 1 : c.name.toLowerCase().includes(q) ? 2 : (c.capital ?? '').toLowerCase().includes(q) || c.id.toLowerCase() === q ? 3 : 9);
    return data.countries
      .filter((c) => rank(c) < 9)
      .sort((a, b) => rank(a) - rank(b) || a.name.localeCompare(b.name))
      .slice(0, 8)
      .map((c) => ({ group: 'Countries', label: `${c.flag ?? ''} ${c.name}`.trim(), sub: c.capital ?? '', icon: 'globe', href: href('country', c.id) }));
  });
}

/* ---------- Boot ---------- */
function boot() {
  buildSidebarNav(document.getElementById('sidebar-nav'));
  document.getElementById('collapse-icon').innerHTML = icon('panel-left');
  document.getElementById('logo-mark').innerHTML = icon('globe');
  document.getElementById('menu-btn').innerHTML = icon('menu');
  document.getElementById('drawer-close').innerHTML = icon('x');
  document.getElementById('search-icon').innerHTML = icon('search');

  registerView('home', homeView);
  registerView('map', mapView);
  registerView('countries', countriesView);
  registerView('country', countryView);
  registerView('compare', compareView);
  registerView('quiz', quizView);
  registerView('learn', learnView);
  registerView('favorites', favoritesView);
  registerView('progress', progressView);
  registerView('settings', settingsView);
  registerView('globe', globeView);

  syncSettings();
  syncProgress();
  subscribe(() => {
    syncSettings();
    syncProgress();
  });

  wireChrome();
  syncInert();
  initSearch();
  connectCountryData();
  topicSearchResults().then((p) => p && registerSearchProvider(p));
  startRouter(document.getElementById('view-root'));

  if (!isPersistent()) {
    toast('Browser storage is unavailable. Progress will not be saved after you close this tab.', { duration: 6000 });
  }
}

boot();
