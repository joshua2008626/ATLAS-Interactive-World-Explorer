// World Map page: search, continent filter, zoom controls, map and info panel.
import { icon } from './icons.js';
import { href } from './navigation.js';
import { loadCountries, CONTINENT_ORDER, formatPopulation, formatArea, formatDensity, orUnavailable } from './data.js';
import { createWorldMap, MapAssetError } from './map.js';
import { getState, subscribe, toggleExplored } from './storage.js';
import { escapeHtml } from './ui.js';

function notice(heading, text) {
  const el = document.createElement('section');
  el.className = 'view';
  el.innerHTML = `
    <header class="page-head"><span class="eyebrow">Explore</span><h1>World Map</h1></header>
    <div class="empty">${icon('alert-triangle', { size: 40 })}<h3>${escapeHtml(heading)}</h3><p>${escapeHtml(text)}</p>
    <a class="btn" href="${href('home')}">Back to Home</a></div>`;
  return { node: el, title: 'World Map' };
}

export async function mapView() {
  let data;
  try {
    data = await loadCountries();
  } catch {
    return notice('Country data is not available', 'The data files (data/countries.json, data/continents.json) could not be loaded, so the map has nothing to link to.');
  }
  const { countries, continents, byId } = data;

  const el = document.createElement('section');
  el.className = 'view';
  el.innerHTML = `
    <header class="page-head">
      <span class="eyebrow">Explore</span>
      <h1>World Map</h1>
      <p>Click a country to see its details. Scroll or pinch to zoom, and drag to pan.</p>
      <p><a class="btn btn--sm" href="${href('globe')}">${icon('globe', { size: 16 })} View in 3D</a></p>
    </header>

    <div class="map-toolbar">
      <div class="field">
        <span class="field__icon">${icon('search')}</span>
        <input class="field__input" type="search" placeholder="Find a country or capital…" autocomplete="off" spellcheck="false"
          role="combobox" aria-expanded="false" aria-controls="map-suggest" aria-label="Find a country on the map" />
        <ul class="suggest" id="map-suggest" role="listbox" hidden></ul>
      </div>
      <div class="field" style="flex:0 1 220px">
        <select class="field__select" aria-label="Filter by continent">
          <option value="">All continents</option>
          ${CONTINENT_ORDER.filter((n) => continents.some((c) => c.name === n)).map((n) => `<option>${escapeHtml(n)}</option>`).join('')}
        </select>
      </div>
    </div>

    <div class="map-layout">
      <div>
        <div class="map-card" tabindex="0" aria-label="Interactive world map. Use plus and minus to zoom, arrow keys to pan, zero to reset.">
          <div class="map-zoom">
            <button class="icon-btn" type="button" data-act="in" aria-label="Zoom in">${icon('plus')}</button>
            <button class="icon-btn" type="button" data-act="out" aria-label="Zoom out">${icon('minus')}</button>
            <button class="icon-btn" type="button" data-act="reset" aria-label="Reset view">${icon('rotate-ccw')}</button>
          </div>
          <div class="map-host" style="position:absolute;inset:0"></div>
        </div>
        <div class="map-legend" aria-label="Legend">
          <span><i class="lg-land"></i>Country</span><span><i class="lg-explored"></i>Explored</span><span><i class="lg-selected"></i>Selected</span>
        </div>
        <div class="map-note"></div>
      </div>
      <aside class="card info-panel" aria-live="polite"></aside>
    </div>`;

  const input = el.querySelector('.field__input');
  const suggest = el.querySelector('.suggest');
  const select = el.querySelector('.field__select');
  const host = el.querySelector('.map-host');
  const panel = el.querySelector('.info-panel');
  const note = el.querySelector('.map-note');

  let engine = null;
  let current = null;
  let currentOnMap = false;

  /* ----- Info panel ----- */
  function renderPanel() {
    const c = current;
    if (!c) {
      panel.innerHTML = `<div class="empty" style="border:0;padding:var(--space-5) 0">${icon('map', { size: 36 })}<h3>Select a country</h3><p>Click any country on the map or search for one to see its details here.</p></div>`;
      return;
    }
    const explored = getState().explored.includes(c.id);
    const popLabel = c.populationYear ? `Population (${c.populationYear})` : 'Population';
    panel.innerHTML = `
      <div class="info-panel__flag" aria-hidden="true">${escapeHtml(c.flag ?? '')}</div>
      <h2>${escapeHtml(c.name)}</h2>
      <p class="info-panel__official">${escapeHtml(orUnavailable(c.officialName))}</p>
      <dl class="facts">
        <div><dt>Capital</dt><dd>${escapeHtml(orUnavailable(c.capital))}</dd></div>
        <div><dt>Continent</dt><dd>${escapeHtml(orUnavailable(c.continent))}</dd></div>
        <div><dt>Region</dt><dd>${escapeHtml(orUnavailable(c.subregion ?? c.region))}</dd></div>
        <div><dt>${popLabel}</dt><dd>${escapeHtml(formatPopulation(c))}</dd></div>
        <div><dt>Area</dt><dd>${escapeHtml(formatArea(c))}</dd></div>
        <div><dt>Density</dt><dd>${escapeHtml(formatDensity(c))}</dd></div>
      </dl>
      ${currentOnMap ? '' : '<p class="notice">' + icon('info') + '<span>This country has no shape on the current map file, so it cannot be highlighted.</span></p>'}
      <div class="info-panel__actions">
        <button class="btn ${explored ? '' : 'btn--primary'}" type="button" data-act="explore" aria-pressed="${explored}">
          ${icon(explored ? 'check' : 'compass')} ${explored ? 'Explored · tap to undo' : 'Mark as explored'}
        </button>
        <a class="btn" href="${href('country', c.id)}">${icon('arrow-right')} View full profile</a>
      </div>`;
  }

  function onSelect(country, { onMap } = {}) {
    current = country;
    currentOnMap = Boolean(onMap);
    renderPanel();
  }

  panel.addEventListener('click', (e) => {
    if (e.target.closest('[data-act="explore"]') && current) toggleExplored(current.id);
  });

  /* ----- Map ----- */
  try {
    engine = await createWorldMap(host, { countries, onSelect, keyTarget: el.querySelector('.map-card') });
    engine.setExplored(getState().explored);
    if (engine.missing.length) {
      note.innerHTML = `<details class="map-missing"><summary>${engine.missing.length} of ${countries.length} countries are not drawn on this map file</summary>
        <p>They remain searchable and have full profiles: ${escapeHtml(engine.missing.map((c) => c.name).join(', '))}.</p></details>`;
    }
  } catch (err) {
    console.error('ATLAS map failed', err);
    const message = err instanceof MapAssetError ? err.message : 'The map could not be drawn.';
    host.innerHTML = `<div class="empty" style="height:100%;border:0">${icon('alert-triangle', { size: 36 })}<h3>Map unavailable</h3><p>${escapeHtml(message)} Country search still works.</p></div>`;
  }

  el.querySelectorAll('.map-zoom [data-act]').forEach((btn) =>
    btn.addEventListener('click', () => {
      const act = btn.dataset.act;
      if (act === 'in') engine?.zoomIn();
      else if (act === 'out') engine?.zoomOut();
      else engine?.reset();
    })
  );
  select.addEventListener('change', () => engine?.setContinent(select.value));

  const unsubscribe = subscribe(() => {
    if (!el.isConnected) return unsubscribe();
    engine?.setExplored(getState().explored);
    if (current) renderPanel();
  });

  /* ----- Search suggestions ----- */
  let matches = [];
  let active = -1;

  function chooseCountry(country) {
    input.value = country.name;
    closeSuggest();
    if (engine) engine.select(country.id, { zoom: true });
    else onSelect(country, { onMap: false });
  }

  function closeSuggest() {
    suggest.hidden = true;
    input.setAttribute('aria-expanded', 'false');
    input.removeAttribute('aria-activedescendant');
    active = -1;
  }

  function renderSuggest() {
    const q = input.value.trim().toLowerCase();
    if (!q) return closeSuggest();
    const score = (c) => {
      const n = c.name.toLowerCase();
      const cap = (c.capital ?? '').toLowerCase();
      if (n.startsWith(q)) return 0;
      if (cap.startsWith(q)) return 1;
      if (n.includes(q)) return 2;
      if (cap.includes(q) || c.id.toLowerCase() === q || c.iso2.toLowerCase() === q) return 3;
      return 9;
    };
    matches = countries.filter((c) => score(c) < 9).sort((a, b) => score(a) - score(b) || a.name.localeCompare(b.name)).slice(0, 8);
    suggest.hidden = false;
    input.setAttribute('aria-expanded', 'true');
    suggest.innerHTML = matches.length
      ? matches
          .map(
            (c, i) => `<li role="presentation"><button type="button" class="suggest__item" role="option" id="map-opt-${i}" data-i="${i}" aria-selected="${i === active}">
              <span class="suggest__flag" aria-hidden="true">${escapeHtml(c.flag ?? '')}</span><span>${escapeHtml(c.name)}</span><small>${escapeHtml(c.capital ?? '')}</small></button></li>`
          )
          .join('')
      : `<li class="palette__empty">No country matches “${escapeHtml(input.value.trim())}”.</li>`;
  }

  input.addEventListener('input', () => {
    active = -1;
    renderSuggest();
  });
  input.addEventListener('keydown', (e) => {
    if (suggest.hidden && e.key !== 'ArrowDown') return;
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      if (suggest.hidden) renderSuggest();
      if (!matches.length) return;
      active = (active + (e.key === 'ArrowDown' ? 1 : -1) + matches.length) % matches.length;
      suggest.querySelectorAll('[role="option"]').forEach((o, i) => o.setAttribute('aria-selected', String(i === active)));
      input.setAttribute('aria-activedescendant', `map-opt-${active}`);
    } else if (e.key === 'Enter') {
      e.preventDefault();
      const pick = matches[active >= 0 ? active : 0];
      if (pick) chooseCountry(pick);
    } else if (e.key === 'Escape') {
      closeSuggest();
    }
  });
  suggest.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-i]');
    if (btn) chooseCountry(matches[Number(btn.dataset.i)]);
  });
  input.addEventListener('blur', () => setTimeout(closeSuggest, 150));

  // Deep link: #/map/IND opens with that country selected.
  renderPanel();
  return {
    node: el,
    title: 'World Map',
    afterMount(params) {
      const id = params?.[0]?.toUpperCase();
      if (id && byId.has(id)) chooseCountry(byId.get(id));
    },
  };
}
