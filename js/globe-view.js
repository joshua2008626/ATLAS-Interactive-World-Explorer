// 3D Globe page (#/globe, #/globe/IND): the Three.js globe, a country search, an info panel
// and graceful fallbacks (no WebGL, missing Three.js files, missing geometry file).
import { icon } from './icons.js';
import { href } from './navigation.js';
import { loadCountries, formatPopulation, formatArea, orUnavailable } from './data.js';
import { getState, subscribe, toggleExplored, toggleFavorite } from './storage.js';
import { escapeHtml } from './ui.js';
import { loadGlobeData } from './globe-data.js';
import { webglSupported, loadThree, createGlobe } from './globe.js';

function messageView(heading, text) {
  const el = document.createElement('section');
  el.className = 'view';
  el.innerHTML = `
    <header class="page-head"><span class="eyebrow">Explore</span><h1>3D Globe</h1></header>
    <div class="empty">${icon('alert-triangle', { size: 40 })}<h3>${escapeHtml(heading)}</h3><p>${escapeHtml(text)}</p><a class="btn" href="${href('home')}">Back to Home</a></div>`;
  return { node: el, title: '3D Globe' };
}

export async function globeView({ params }) {
  let data;
  try {
    data = await loadCountries();
  } catch {
    return messageView('Country data is not available', 'The data files (data/countries.json, data/continents.json) could not be loaded, so the globe has nothing to link to.');
  }
  const { countries, byId } = data;
  const initialId = byId.has((params[0] ?? '').toUpperCase()) ? params[0].toUpperCase() : null;

  const el = document.createElement('section');
  el.className = 'view';
  el.innerHTML = `
    <header class="page-head">
      <span class="eyebrow">Explore</span>
      <h1>3D Globe</h1>
      <p>Drag to rotate, scroll or pinch to zoom, and click a country to see its details. The continents are raised above the ocean as real 3D shapes.</p>
    </header>

    <div class="map-toolbar">
      <form class="field" data-find role="search">
        <span class="field__icon">${icon('search')}</span>
        <input class="field__input" type="search" list="globe-countries" placeholder="Find a country…" autocomplete="off" spellcheck="false" aria-label="Find a country on the globe" />
        <datalist id="globe-countries">${[...countries].sort((a, b) => a.name.localeCompare(b.name, 'en')).map((c) => `<option value="${escapeHtml(c.name)}"></option>`).join('')}</datalist>
      </form>
      <a class="btn" href="${href('map')}">${icon('map')} 2D map</a>
    </div>

    <div class="map-layout">
      <div>
        <div class="globe-card" data-card>
          <div class="globe-stage" data-stage></div>
          <div class="globe-loading" data-loading role="status"><span class="spinner" aria-hidden="true"></span><span>Building the 3D globe…</span></div>
          <div class="globe-tip" data-tip hidden></div>
          <div class="globe-controls" data-controls hidden>
            <button class="icon-btn" type="button" data-act="rotate" aria-pressed="false" aria-label="Pause rotation" title="Pause rotation">${icon('pause')}</button>
            <button class="icon-btn" type="button" data-act="in" aria-label="Zoom in" title="Zoom in">${icon('plus')}</button>
            <button class="icon-btn" type="button" data-act="out" aria-label="Zoom out" title="Zoom out">${icon('minus')}</button>
            <button class="icon-btn" type="button" data-act="reset" aria-label="Reset view" title="Reset view">${icon('rotate-ccw')}</button>
          </div>
        </div>
        <div class="map-legend" aria-label="Legend">
          <span><i class="lg-land"></i>Country</span><span><i class="lg-explored"></i>Explored</span><span><i class="lg-fav"></i>Favorite</span><span><i class="lg-selected"></i>Selected</span>
        </div>
        <p class="fineprint globe-hint">Keyboard: focus the globe, then use the arrow keys to rotate, <kbd>+</kbd> / <kbd>-</kbd> to zoom, <kbd>0</kbd> to reset and <kbd>Space</kbd> to pause rotation. Heights are stylised, not real elevation.</p>
        <div class="map-note" data-note></div>
      </div>
      <aside class="card info-panel" aria-live="polite" data-panel></aside>
    </div>`;

  const card = el.querySelector('[data-card]');
  const stage = el.querySelector('[data-stage]');
  const loading = el.querySelector('[data-loading]');
  const tip = el.querySelector('[data-tip]');
  const controlsBar = el.querySelector('[data-controls]');
  const panel = el.querySelector('[data-panel]');
  const note = el.querySelector('[data-note]');
  const input = el.querySelector('.field__input');
  const rotateBtn = el.querySelector('[data-act="rotate"]');

  let globe = null;
  let current = null;
  let disposed = false;
  let unsubscribe = null;

  /* ----- info panel ----- */
  function renderPanel() {
    const c = current;
    if (!c) {
      panel.innerHTML = `<div class="empty" style="border:0;padding:var(--space-5) 0">${icon('globe', { size: 36 })}<h3>Select a country</h3><p>Click a country on the globe or search for one to see its details here.</p></div>`;
      return;
    }
    const s = getState();
    const explored = s.explored.includes(c.id);
    const fav = s.favorites.includes(c.id);
    const drawn = !globe || globe.has(c.id);
    panel.innerHTML = `
      <div class="info-panel__flag" aria-hidden="true">${escapeHtml(c.flag ?? '')}</div>
      <h2>${escapeHtml(c.name)}</h2>
      <p class="info-panel__official">${escapeHtml(orUnavailable(c.officialName))}</p>
      <dl class="facts">
        <div><dt>Capital</dt><dd>${escapeHtml(orUnavailable(c.capital))}</dd></div>
        <div><dt>Continent</dt><dd>${escapeHtml(orUnavailable(c.continent))}</dd></div>
        <div><dt>${c.populationYear ? `Population (${escapeHtml(String(c.populationYear))})` : 'Population'}</dt><dd>${escapeHtml(formatPopulation(c))}</dd></div>
        <div><dt>Area</dt><dd>${escapeHtml(formatArea(c))}</dd></div>
      </dl>
      ${drawn ? '' : `<p class="notice">${icon('info')}<span>This country has no shape on the globe's geometry file, so it cannot be highlighted.</span></p>`}
      <div class="info-panel__actions">
        <a class="btn btn--primary" href="${href('country', c.id)}">${icon('arrow-right')} View full profile</a>
        <button class="btn" type="button" data-act="fav" aria-pressed="${fav}">${icon('heart')} ${fav ? 'In favorites · tap to remove' : 'Add to favorites'}</button>
        <button class="btn" type="button" data-act="explore" aria-pressed="${explored}">${icon(explored ? 'check' : 'compass')} ${explored ? 'Explored · tap to undo' : 'Mark as explored'}</button>
        <a class="btn" href="${href('compare', c.id)}">${icon('columns')} Compare</a>
        <a class="btn" href="${href('map', c.id)}">${icon('map')} Show on 2D map</a>
      </div>`;
  }

  function choose(country, { fly = true } = {}) {
    current = country;
    globe?.select(country?.id ?? null, { fly });
    renderPanel();
  }

  panel.addEventListener('click', (e) => {
    const b = e.target.closest('[data-act]');
    if (!b || !current) return;
    if (b.dataset.act === 'fav') toggleFavorite(current.id);
    else if (b.dataset.act === 'explore') toggleExplored(current.id);
  });

  /* ----- search ----- */
  function findCountry(text) {
    const q = text.trim().toLowerCase();
    if (!q) return null;
    return (
      countries.find((c) => c.name.toLowerCase() === q) ??
      countries.find((c) => c.id.toLowerCase() === q || c.iso2.toLowerCase() === q) ??
      countries.find((c) => c.name.toLowerCase().startsWith(q)) ??
      countries.find((c) => (c.capital ?? '').toLowerCase() === q) ??
      countries.find((c) => c.name.toLowerCase().includes(q))
    );
  }
  input.addEventListener('input', () => {
    const exact = countries.find((c) => c.name.toLowerCase() === input.value.trim().toLowerCase());
    if (exact) choose(exact);
  });
  el.querySelector('[data-find]').addEventListener('submit', (e) => {
    e.preventDefault();
    const c = findCountry(input.value);
    if (c) {
      input.value = c.name;
      choose(c);
    } else if (input.value.trim()) {
      panel.innerHTML = `<div class="empty" style="border:0;padding:var(--space-5) 0"><h3>No match</h3><p>No country matches “${escapeHtml(input.value.trim())}”.</p></div>`;
    }
  });

  /* ----- fallback ----- */
  function showFallback(reason, { retry = false } = {}) {
    globe?.dispose();
    globe = null;
    controlsBar.hidden = true;
    tip.hidden = true;
    card.classList.add('globe-card--fallback');
    card.innerHTML = `<div class="empty globe-fallback" role="alert">${icon('globe', { size: 40 })}<h3>3D globe unavailable</h3><p>${escapeHtml(reason)}</p>
      <div class="empty__actions"><a class="btn btn--primary" href="${href('map')}">${icon('map')} Open the 2D world map</a><a class="btn" href="${href('countries')}">${icon('compass')} Browse countries</a>${retry ? `<button class="btn" type="button" data-retry>${icon('rotate-ccw')} Try again</button>` : ''}</div>
      <p class="fineprint">Country search and details still work above.</p></div>`;
    card.querySelector('[data-retry]')?.addEventListener('click', () => {
      card.classList.remove('globe-card--fallback');
      card.innerHTML = `<div class="globe-stage" data-stage></div><div class="globe-loading" data-loading role="status"><span class="spinner" aria-hidden="true"></span><span>Building the 3D globe…</span></div>`;
      boot(card.querySelector('[data-stage]'), card.querySelector('[data-loading]'));
    });
  }

  /* ----- boot ----- */
  async function boot(stageEl, loadingEl) {
    if (!webglSupported()) return showFallback('This browser or device does not support WebGL, which the 3D globe needs.');
    const [three, geo] = await Promise.allSettled([loadThree(), loadGlobeData({ lite: window.matchMedia?.('(pointer: coarse)').matches ?? false })]);
    if (disposed) return;
    if (three.status === 'rejected') {
      console.warn('ATLAS globe: Three.js could not be loaded —', three.reason?.message);
      return showFallback('The Three.js files were not found in assets/vendor/three. Run tools/vendor-three.mjs (see the README, section "3D globe").');
    }
    if (geo.status === 'rejected') return showFallback(geo.reason?.message ?? 'The globe geometry could not be loaded.');
    try {
      const instance = await createGlobe(stageEl, {
        three: three.value,
        features: geo.value.features,
        countries: byId,
        theme: document.documentElement.dataset.theme === 'light' ? 'light' : 'dark',
        onReady: () => {
          loadingEl.hidden = true;
        },
        onHover: (h) => {
          if (!h) {
            tip.hidden = true;
            return;
          }
          const c = byId.get(h.id);
          tip.textContent = `${c?.flag ?? ''} ${c?.name ?? h.id}`.trim();
          tip.hidden = false;
          const pad = 12;
          const w = tip.offsetWidth;
          const x = Math.min(h.x + pad, card.clientWidth - w - 6);
          tip.style.transform = `translate(${Math.max(6, x)}px, ${Math.max(6, h.y - 36)}px)`;
        },
        onSelect: (id) => {
          choose(id ? byId.get(id) ?? null : null, { fly: Boolean(id) });
          if (id) input.value = byId.get(id)?.name ?? '';
        },
        onAutoRotateChange: syncRotateButton,
        onKeyboardChange: syncRotateButton,
        onContextLost: () => showFallback('The graphics context was lost. This can happen when the device runs low on memory.', { retry: true }),
      });
      if (disposed) return instance.dispose();
      globe = instance;
      controlsBar.hidden = false;
      syncRotateButton();
      globe.setExplored(getState().explored);
      globe.setFavorites(getState().favorites);
      const notDrawn = countries.filter((c) => !globe.has(c.id));
      if (notDrawn.length) {
        note.innerHTML = `<details class="map-missing"><summary>${notDrawn.length} of ${countries.length} countries are not drawn on the globe</summary><p>They remain searchable and have full profiles: ${escapeHtml(notDrawn.map((c) => c.name).join(', '))}.</p></details>`;
      }
      if (initialId) choose(byId.get(initialId));
      else renderPanel();
    } catch (err) {
      console.error('ATLAS globe failed', err);
      showFallback('The 3D globe could not be started on this device.');
    }
  }

  function syncRotateButton() {
    const on = globe?.isAutoRotating() ?? false;
    rotateBtn.setAttribute('aria-pressed', String(on));
    rotateBtn.setAttribute('aria-label', on ? 'Pause rotation' : 'Resume rotation');
    rotateBtn.title = on ? 'Pause rotation' : 'Resume rotation';
    rotateBtn.innerHTML = icon(on ? 'pause' : 'play');
  }

  controlsBar.addEventListener('click', (e) => {
    const b = e.target.closest('[data-act]');
    if (!b || !globe) return;
    const act = b.dataset.act;
    if (act === 'rotate') globe.setAutoRotate(!globe.isAutoRotating());
    else if (act === 'in') globe.zoomIn();
    else if (act === 'out') globe.zoomOut();
    else globe.resetView();
  });

  renderPanel();
  if (initialId) {
    current = byId.get(initialId);
    renderPanel();
  }

  return {
    node: el,
    title: '3D Globe',
    afterMount() {
      boot(stage, loading);
      unsubscribe = subscribe(() => {
        if (disposed) return;
        globe?.setExplored(getState().explored);
        globe?.setFavorites(getState().favorites);
        if (current) renderPanel();
      });
    },
    cleanup() {
      disposed = true;
      unsubscribe?.();
      globe?.dispose();
      globe = null;
    },
  };
}
