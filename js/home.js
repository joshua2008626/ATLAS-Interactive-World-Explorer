// Home dashboard. Every number comes from the bundled dataset or from local
// activity; widgets that need data are omitted when the data is not present.
import { icon } from './icons.js';
import { NAV_ITEMS, href, navigate } from './navigation.js';
import { getState } from './storage.js';
import { escapeHtml } from './ui.js';
import { tryLoadCountries, loadExtras, formatPopulation, orUnavailable } from './data.js';
import { createWorldMap } from './map.js';
import { setExplorerFilter } from './countries.js';

function greeting() {
  const hour = new Date().getHours();
  if (hour < 12) return 'Good morning';
  if (hour < 18) return 'Good afternoon';
  return 'Good evening';
}

/** Stable pick for the current local date, so "of the day" stays the same all day. */
function dailyIndex(length) {
  const d = new Date();
  const key = `${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()}`;
  let h = 2166136261;
  for (const ch of key) h = Math.imul(h ^ ch.charCodeAt(0), 16777619);
  return (h >>> 0) % length;
}

const countryChip = (c) => `<a class="chip-link" href="${href('country', c.id)}"><span aria-hidden="true">${escapeHtml(c.flag ?? '')}</span>${escapeHtml(c.name)}</a>`;

export async function homeView() {
  const s = getState();
  const data = await tryLoadCountries(); // null if the datasets are not bundled yet
  const extras = data ? await loadExtras() : null;
  const returning = s.explored.length + s.quizHistory.length + s.favorites.length > 0;
  const quickLinks = NAV_ITEMS.filter((i) => i.id !== 'home');

  let widgets = '';
  if (data) {
    const { countries, continents, byId } = data;
    const featured = countries[dailyIndex(countries.length)];
    const recent = s.recent.map((id) => byId.get(id)).filter(Boolean).slice(0, 8);
    const withPop = countries.filter((c) => Number.isFinite(c.population));
    const popular = withPop.length >= 10 ? [...withPop].sort((a, b) => b.population - a.population).slice(0, 6) : [];
    const worldFacts = extras?.facts?.world ?? [];
    const fact = worldFacts.length ? worldFacts[dailyIndex(worldFacts.length)] : null;

    widgets = `
    <div class="grid grid--two section">
      <section class="card feature" aria-labelledby="feat-h">
        <div class="feature__flag" aria-hidden="true">${escapeHtml(featured.flag ?? '🏳')}</div>
        <div>
          <span class="eyebrow">Country of the day</span>
          <h2 id="feat-h" style="margin-bottom:2px">${escapeHtml(featured.name)}</h2>
          <p style="margin:0;color:var(--text-muted)">${featured.continent ? escapeHtml(featured.continent) + ' · ' : ''}Capital: ${escapeHtml(orUnavailable(featured.capital))}</p>
        </div>
        <a class="btn" href="${href('country', featured.id)}">${icon('arrow-right')} Explore</a>
      </section>
      <section class="card" aria-labelledby="rand-h">
        <span class="eyebrow">Random discovery</span>
        <h2 id="rand-h">Feeling curious?</h2>
        <p style="color:var(--text-muted)">Jump to a randomly chosen country from the ${countries.length} in the dataset.</p>
        <button class="btn btn--primary" type="button" data-random>${icon('shuffle')} Surprise me</button>
      </section>
    </div>

    <div class="grid grid--two section">
      <section class="card" aria-labelledby="map-h">
        <div class="section__head"><h2 id="map-h" style="margin:0">World map</h2><a href="${href('map')}">Open full map</a></div>
        <div class="mini-map" data-preview style="pointer-events:auto;margin:0" role="group" aria-label="World map preview. Click a country to open it on the map."></div>
      </section>
      <section class="card" aria-labelledby="cont-h">
        <h2 id="cont-h">Explore continents</h2>
        ${continents.length ? '' : '<p style="margin:0;color:var(--text-muted)">Continent data is unavailable in the current dataset.</p>'}
        <div class="chip-row">
          ${continents.map((c) => `<a class="chip-link" href="${href('countries')}" data-continent="${escapeHtml(c.name)}">${escapeHtml(c.name)} <span class="chip">${c.countryIds.length}</span></a>`).join('')}
        </div>
        ${fact ? `<h3 style="margin-top:var(--space-5)">Geography fact of the day</h3><p style="margin:0;color:var(--text-muted)">${escapeHtml(fact)}</p>` : ''}
      </section>
    </div>

    ${
      recent.length
        ? `<section class="section" aria-labelledby="recent-h"><div class="section__head"><h2 id="recent-h">Recently explored</h2></div><div class="chip-row">${recent.map(countryChip).join('')}</div></section>`
        : ''
    }
    ${
      popular.length
        ? `<section class="section" aria-labelledby="pop-h"><div class="section__head"><h2 id="pop-h">Most populous countries</h2></div>
          <div class="chip-row">${popular.map((c) => `<a class="chip-link" href="${href('country', c.id)}"><span aria-hidden="true">${escapeHtml(c.flag ?? '')}</span>${escapeHtml(c.name)} <span class="chip">${escapeHtml(formatPopulation(c))}</span></a>`).join('')}</div></section>`
        : ''
    }`;
  }

  const el = document.createElement('section');
  el.className = 'view';
  el.innerHTML = `
    <header class="hero">
      <span class="eyebrow">${returning ? greeting() : 'Welcome to ATLAS'}</span>
      <h1>Discover the world. One country at a time.</h1>
      <p>Explore real borders, compare countries, test your knowledge and track your journey, all in your browser.</p>
      ${
        data
          ? `<div class="field" style="max-width:520px;margin-top:var(--space-4)"><span class="field__icon">${icon('search')}</span>
          <input class="field__input" type="search" data-home-search placeholder="Search countries or capitals…" aria-label="Search countries" autocomplete="off" /></div>`
          : ''
      }
      <div class="hero__actions">
        <a class="btn btn--primary" href="${href('map')}">${icon('map')} Open the world map</a>
        <a class="btn" href="${href('globe')}">${icon('globe')} Explore the 3D globe</a>
        <a class="btn" href="${href('quiz')}">${icon('trophy')} Try a quiz</a>
      </div>
    </header>

    <div class="grid grid--stats" aria-label="Your activity">
      ${
        data
          ? `<div class="card stat"><span class="stat__label">Countries available</span><span class="stat__value">${data.countries.length}</span><span class="stat__hint">From the bundled dataset</span></div>
      <div class="card stat"><span class="stat__label">Continents covered</span><span class="stat__value">${data.continents.length || 'Data unavailable'}</span><span class="stat__hint">Counted from the data</span></div>`
          : ''
      }
      <div class="card stat"><span class="stat__label">Countries explored</span><span class="stat__value">${s.explored.length}</span><span class="stat__hint">Saved on this device</span></div>
      <div class="card stat"><span class="stat__label">Favorites</span><span class="stat__value">${s.favorites.length}</span><span class="stat__hint">Countries you saved</span></div>
      <div class="card stat"><span class="stat__label">Quizzes completed</span><span class="stat__value">${s.quizHistory.length}</span><span class="stat__hint">From your quiz history</span></div>
    </div>
    ${widgets}

    <section class="section" aria-labelledby="jump-heading">
      <div class="section__head"><h2 id="jump-heading">Jump to</h2></div>
      <div class="grid grid--cards">
        ${quickLinks
          .map(
            (i) => `
          <a class="card card--interactive" href="${href(i.id)}">
            <div class="card__icon">${icon(i.icon)}</div>
            <h3>${escapeHtml(i.label)}</h3>
            <p>${escapeHtml(i.blurb)}</p>
          </a>`
          )
          .join('')}
      </div>
    </section>`;

  if (data) {
    const { countries } = data;
    el.querySelector('[data-random]')?.addEventListener('click', () => {
      const pick = countries[Math.floor(Math.random() * countries.length)];
      navigate('country', pick.id);
    });
    el.addEventListener('click', (e) => {
      const link = e.target.closest('[data-continent]');
      if (link) setExplorerFilter({ continent: link.dataset.continent });
    });
    const search = el.querySelector('[data-home-search]');
    search?.addEventListener('keydown', (e) => {
      if (e.key !== 'Enter' || !search.value.trim()) return;
      setExplorerFilter({ q: search.value.trim() });
      navigate('countries');
    });
  }

  return {
    node: el,
    title: 'Home',
    async afterMount() {
      const host = el.querySelector('[data-preview]');
      if (!host || !data) return;
      try {
        await createWorldMap(host, { countries: data.countries, wheelZoom: false, onSelect: (c) => c && navigate('map', c.id) });
      } catch {
        host.closest('section')?.remove(); // map file missing: hide the preview card
      }
    },
  };
}
