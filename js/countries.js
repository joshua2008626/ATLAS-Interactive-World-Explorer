// Country Explorer: searchable, filterable, sortable directory with grid/list
// views and incremental rendering. Filter state survives navigation within the
// session so "back" from a profile returns to the same results.
import { icon } from './icons.js';
import { href } from './navigation.js';
import { loadCountries, CONTINENT_ORDER, formatPopulation, formatArea, orUnavailable } from './data.js';
import { getState, toggleFavorite } from './storage.js';
import { escapeHtml } from './ui.js';

const PAGE_SIZE = 36;
const SORTS = {
  'name-asc': { label: 'Name (A–Z)', key: 'name', dir: 1 },
  'name-desc': { label: 'Name (Z–A)', key: 'name', dir: -1 },
  'pop-desc': { label: 'Population (high to low)', key: 'population', dir: -1 },
  'pop-asc': { label: 'Population (low to high)', key: 'population', dir: 1 },
  'area-desc': { label: 'Area (large to small)', key: 'areaKm2', dir: -1 },
  'area-asc': { label: 'Area (small to large)', key: 'areaKm2', dir: 1 },
};

const DEFAULTS = { q: '', continent: '', region: '', sort: 'name-asc', view: 'grid', favOnly: false };
const prefs = { ...DEFAULTS };
let shown = PAGE_SIZE;

/** Lets other pages (e.g. Home) open the explorer with a filter applied. */
export function setExplorerFilter(patch) {
  Object.assign(prefs, DEFAULTS, patch);
  shown = PAGE_SIZE;
}

function matches(c, q) {
  if (!q) return true;
  return (
    c.name.toLowerCase().includes(q) ||
    (c.officialName ?? '').toLowerCase().includes(q) ||
    (c.capital ?? '').toLowerCase().includes(q) ||
    c.id.toLowerCase() === q ||
    c.iso2.toLowerCase() === q
  );
}

function sortList(list, sortKey) {
  const { key, dir } = SORTS[sortKey] ?? SORTS['name-asc'];
  return [...list].sort((a, b) => {
    if (key === 'name') return dir * a.name.localeCompare(b.name, 'en');
    const av = a[key];
    const bv = b[key];
    const aMissing = !Number.isFinite(av);
    const bMissing = !Number.isFinite(bv);
    if (aMissing || bMissing) return aMissing === bMissing ? a.name.localeCompare(b.name, 'en') : aMissing ? 1 : -1; // missing values always last
    return dir * (av - bv) || a.name.localeCompare(b.name, 'en');
  });
}

export async function countriesView() {
  let data;
  try {
    data = await loadCountries();
  } catch {
    const el = document.createElement('section');
    el.className = 'view';
    el.innerHTML = `<header class="page-head"><span class="eyebrow">Explore</span><h1>Country Explorer</h1></header>
      <div class="empty">${icon('alert-triangle', { size: 40 })}<h3>Country data is not available</h3>
      <p>data/countries.json could not be loaded, so there is nothing to list yet.</p><a class="btn" href="${href('home')}">Back to Home</a></div>`;
    return { node: el, title: 'Country Explorer' };
  }
  const { countries } = data;
  const continentNames = CONTINENT_ORDER.filter((n) => countries.some((c) => c.continent === n));

  const el = document.createElement('section');
  el.className = 'view';
  el.innerHTML = `
    <header class="page-head">
      <span class="eyebrow">Explore</span>
      <h1>Country Explorer</h1>
      <p>Search every country by name or capital, then narrow the list and sort it your way.</p>
    </header>

    <div class="explorer-controls">
      <div class="field explorer-search">
        <span class="field__icon">${icon('search')}</span>
        <input class="field__input" data-ctl="q" type="search" placeholder="Search by country or capital…" autocomplete="off" spellcheck="false" aria-label="Search countries by name or capital" />
      </div>
      <select class="field__select" data-ctl="continent" aria-label="Filter by continent"></select>
      <select class="field__select" data-ctl="region" aria-label="Filter by region"></select>
      <select class="field__select" data-ctl="sort" aria-label="Sort countries">
        ${Object.entries(SORTS).map(([k, v]) => `<option value="${k}">${escapeHtml(v.label)}</option>`).join('')}
      </select>
    </div>

    <div class="explorer-bar">
      <p class="explorer-count" data-count role="status" aria-live="polite"></p>
      <div class="explorer-bar__actions">
        <button class="btn" type="button" data-ctl="favOnly" aria-pressed="false">${icon('heart')} Favorites only</button>
        <button class="btn btn--ghost" type="button" data-act="clear">${icon('x')} Clear filters</button>
        <div class="seg" role="group" aria-label="Layout">
          <button type="button" data-view="grid" aria-label="Grid view" aria-pressed="true">${icon('grid')}</button>
          <button type="button" data-view="list" aria-label="List view" aria-pressed="false">${icon('list')}</button>
        </div>
      </div>
    </div>

    <div data-results></div>
    <div class="explorer-more" data-more></div>`;

  const $ = (s) => el.querySelector(s);
  const q = $('[data-ctl="q"]');
  const continentSel = $('[data-ctl="continent"]');
  const regionSel = $('[data-ctl="region"]');
  const sortSel = $('[data-ctl="sort"]');
  const favBtn = $('[data-ctl="favOnly"]');
  const results = $('[data-results]');
  const more = $('[data-more]');
  const countEl = $('[data-count]');

  function fillRegionOptions() {
    const pool = prefs.continent ? countries.filter((c) => c.continent === prefs.continent) : countries;
    const regions = [...new Set(pool.map((c) => c.subregion).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'en'));
    if (prefs.region && !regions.includes(prefs.region)) prefs.region = '';
    regionSel.innerHTML = `<option value="">All regions</option>` + regions.map((r) => `<option value="${escapeHtml(r)}">${escapeHtml(r)}</option>`).join('');
    regionSel.value = prefs.region;
  }

  function syncControls() {
    q.value = prefs.q;
    continentSel.innerHTML = `<option value="">All continents</option>` + continentNames.map((n) => `<option value="${escapeHtml(n)}">${escapeHtml(n)}</option>`).join('');
    continentSel.value = prefs.continent;
    fillRegionOptions();
    sortSel.value = prefs.sort;
    favBtn.setAttribute('aria-pressed', String(prefs.favOnly));
    el.querySelectorAll('[data-view]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.view === prefs.view)));
  }

  function filtered() {
    const needle = prefs.q.trim().toLowerCase();
    const favs = new Set(getState().favorites);
    return sortList(
      countries.filter(
        (c) =>
          matches(c, needle) &&
          (!prefs.continent || c.continent === prefs.continent) &&
          (!prefs.region || c.subregion === prefs.region) &&
          (!prefs.favOnly || favs.has(c.id))
      ),
      prefs.sort
    );
  }

  function cardHtml(c, favs) {
    const fav = favs.has(c.id);
    return `
      <article class="country-card">
        <a class="country-card__link" href="${href('country', c.id)}" aria-label="${escapeHtml(c.name)}, open profile">
          <span class="country-card__flag" aria-hidden="true">${escapeHtml(c.flag ?? '🏳')}</span>
          <span class="country-card__main">
            <span class="country-card__name">${escapeHtml(c.name)}</span>
            <span class="country-card__capital">${escapeHtml(orUnavailable(c.capital))}</span>
          </span>
          <span class="country-card__meta">
            ${c.continent ? `<span class="chip chip--accent">${escapeHtml(c.continent)}</span>` : ''}
            <span><b>Population</b> ${escapeHtml(formatPopulation(c))}</span>
            <span><b>Area</b> ${escapeHtml(formatArea(c))}</span>
          </span>
        </a>
        <button class="fav-btn ${fav ? 'is-fav' : ''}" type="button" data-fav="${c.id}" aria-pressed="${fav}"
          aria-label="${fav ? 'Remove' : 'Add'} ${escapeHtml(c.name)} ${fav ? 'from' : 'to'} favorites">${icon('heart')}</button>
      </article>`;
  }

  function render() {
    const list = filtered();
    const favs = new Set(getState().favorites);
    const visible = list.slice(0, shown);
    countEl.textContent = list.length === countries.length ? `${countries.length} countries` : `${list.length} of ${countries.length} countries`;

    if (!list.length) {
      results.innerHTML = `<div class="empty">${icon('search', { size: 40 })}<h3>No countries match</h3>
        <p>${prefs.favOnly && !getState().favorites.length ? 'You have not saved any favorites yet. Use the heart on a country card to add one.' : 'Try a different spelling or clear some filters.'}</p>
        <button class="btn" type="button" data-act="clear">Clear filters</button></div>`;
      more.innerHTML = '';
      return;
    }
    results.innerHTML = `<div class="country-${prefs.view}" role="list">${visible.map((c) => `<div role="listitem">${cardHtml(c, favs)}</div>`).join('')}</div>`;
    more.innerHTML =
      list.length > visible.length
        ? `<button class="btn" type="button" data-act="more">Show more (${list.length - visible.length} remaining)</button>`
        : '';
  }

  function refreshAll() {
    shown = PAGE_SIZE;
    render();
  }

  q.addEventListener('input', () => {
    prefs.q = q.value;
    refreshAll();
  });
  continentSel.addEventListener('change', () => {
    prefs.continent = continentSel.value;
    fillRegionOptions();
    refreshAll();
  });
  regionSel.addEventListener('change', () => {
    prefs.region = regionSel.value;
    refreshAll();
  });
  sortSel.addEventListener('change', () => {
    prefs.sort = sortSel.value;
    refreshAll();
  });
  favBtn.addEventListener('click', () => {
    prefs.favOnly = !prefs.favOnly;
    favBtn.setAttribute('aria-pressed', String(prefs.favOnly));
    refreshAll();
  });
  el.querySelectorAll('[data-view]').forEach((b) =>
    b.addEventListener('click', () => {
      prefs.view = b.dataset.view;
      el.querySelectorAll('[data-view]').forEach((x) => x.setAttribute('aria-pressed', String(x.dataset.view === prefs.view)));
      render();
    })
  );
  el.addEventListener('click', (e) => {
    const act = e.target.closest('[data-act]')?.dataset.act;
    if (act === 'clear') {
      Object.assign(prefs, { q: '', continent: '', region: '', favOnly: false });
      syncControls();
      refreshAll();
    } else if (act === 'more') {
      shown += PAGE_SIZE;
      render();
    }
    const favBtnEl = e.target.closest('[data-fav]');
    if (favBtnEl) {
      toggleFavorite(favBtnEl.dataset.fav);
      if (prefs.favOnly) {
        render(); // an un-favorited card must leave the favorites-only list
      } else {
        const on = getState().favorites.includes(favBtnEl.dataset.fav);
        const name = byName(favBtnEl.dataset.fav);
        favBtnEl.classList.toggle('is-fav', on);
        favBtnEl.setAttribute('aria-pressed', String(on));
        favBtnEl.setAttribute('aria-label', `${on ? 'Remove' : 'Add'} ${name} ${on ? 'from' : 'to'} favorites`);
      }
    }
  });
  const byName = (id) => data.byId.get(id)?.name ?? id;

  syncControls();
  render();
  return { node: el, title: 'Country Explorer' };
}
