// Country profile page (#/country/<ISO3>). Everything shown comes from the
// bundled datasets; sections without data are omitted rather than invented.
import { icon } from './icons.js';
import { href } from './navigation.js';
import {
  loadCountries, loadExtras, rankBy, formatPopulation, formatArea, formatDensity, formatCoordinates, orUnavailable, UNAVAILABLE, zoneRange,
} from './data.js';
import { createWorldMap } from './map.js';
import { getState, toggleFavorite, toggleExplored, recordView } from './storage.js';
import { escapeHtml } from './ui.js';

function messageView(heading, text) {
  const el = document.createElement('section');
  el.className = 'view';
  el.innerHTML = `<div class="empty">${icon('compass', { size: 40 })}<h1>${escapeHtml(heading)}</h1><p>${escapeHtml(text)}</p>
    <a class="btn btn--primary" href="${href('countries')}">Back to Country Explorer</a></div>`;
  return { node: el, title: heading };
}

const row = (label, value) => `<div><dt>${escapeHtml(label)}</dt><dd>${value}</dd></div>`;
const text = (v) => escapeHtml(orUnavailable(v));
const zones = (arr) => {
  if (!Array.isArray(arr) || !arr.length) return UNAVAILABLE;
  if (arr.length <= 3) return escapeHtml(arr.join(', '));
  return `<details class="tz-details"><summary>${arr.length} time zones${zoneRange(arr) ? ', ' + escapeHtml(zoneRange(arr)) : ''}</summary><ul>${arr.map((z) => `<li>${escapeHtml(z)}</li>`).join('')}</ul></details>`;
};
const list = (arr) => (Array.isArray(arr) && arr.length ? escapeHtml(arr.join(', ')) : UNAVAILABLE);

function sizeBar(label, share, caption) {
  if (share === null) return '';
  const pct = Math.max(share * 100, 0.5);
  return `<div class="sizebar"><div class="sizebar__head"><span>${escapeHtml(label)}</span><span>${escapeHtml(caption)}</span></div>
    <div class="progress" role="img" aria-label="${escapeHtml(label)}: ${escapeHtml(caption)}"><div class="progress__bar" style="width:${pct.toFixed(2)}%"></div></div></div>`;
}

export async function countryView({ params }) {
  const id = (params[0] ?? '').toUpperCase();
  let data;
  try {
    data = await loadCountries();
  } catch {
    return messageView('Country data is not available', 'data/countries.json could not be loaded.');
  }
  const c = data.byId.get(id);
  if (!c) return messageView('Country not found', `There is no country with the code "${params[0] ?? ''}".`);
  const extras = await loadExtras();
  const { countries } = data;

  const state = getState();
  const isFav = state.favorites.includes(c.id);
  const isExplored = state.explored.includes(c.id);

  const popRank = rankBy(countries, c, 'population');
  const areaRank = rankBy(countries, c, 'areaKm2');
  const maxArea = countries.reduce((m, x) => (Number.isFinite(x.areaKm2) && x.areaKm2 > (m?.areaKm2 ?? 0) ? x : m), null);
  const maxPop = countries.reduce((m, x) => (Number.isFinite(x.population) && x.population > (m?.population ?? 0) ? x : m), null);
  const pct = (v) => (v >= 10 ? Math.round(v) : v >= 0.1 ? v.toFixed(1) : '<0.1');

  const bordersKnown = Array.isArray(c.borders);
  const neighbours = bordersKnown ? c.borders.map((b) => data.byId.get(b)).filter(Boolean) : [];
  const landmarks = extras.landmarks?.[c.id] ?? [];
  const facts = extras.facts?.countries?.[c.id] ?? [];

  const currencies = c.currencies?.length
    ? escapeHtml(c.currencies.map((x) => `${x.name ?? x.code} (${x.code}${x.symbol ? `, ${x.symbol}` : ''})`).join('; '))
    : UNAVAILABLE;
  const driving = c.drivingSide ? escapeHtml(c.drivingSide[0].toUpperCase() + c.drivingSide.slice(1)) : UNAVAILABLE;
  const popLabel = c.populationYear ? `Population (${c.populationYear})` : 'Population';

  const el = document.createElement('section');
  el.className = 'view';
  el.innerHTML = `
    <a class="back-link" href="${href('countries')}">${icon('arrow-left', { size: 16 })} Country Explorer</a>

    <header class="profile-head card">
      <div class="profile-head__flag" aria-hidden="true">${escapeHtml(c.flag ?? '🏳')}</div>
      <div class="profile-head__text">
        <span class="eyebrow">${[c.continent, c.subregion].filter(Boolean).map(escapeHtml).join(' · ') || 'Country'}</span>
        <h1>${escapeHtml(c.name)}</h1>
        <p>${text(c.officialName)}</p>
      </div>
      <div class="profile-head__actions">
        <button class="btn ${isFav ? '' : 'btn--primary'}" type="button" data-act="fav" aria-pressed="${isFav}">${icon('heart')}<span>${isFav ? 'Remove favorite' : 'Add to favorites'}</span></button>
        <button class="btn" type="button" data-act="explored" aria-pressed="${isExplored}">${icon(isExplored ? 'check' : 'compass')}<span>${isExplored ? 'Explored' : 'Mark as explored'}</span></button>
        <a class="btn" href="${href('compare', c.id)}">${icon('columns')} Compare</a>
        <a class="btn" href="${href('map', c.id)}">${icon('map')} On the map</a>
      </div>
    </header>

    <div class="profile-grid">
      <section class="card" aria-labelledby="h-basic">
        <h2 id="h-basic">Basic information</h2>
        <dl class="facts">
          ${row('Capital', text(c.capital))}
          ${row('Continent', text(c.continent))}
          ${row('Region', text(c.region))}
          ${row('Subregion', text(c.subregion))}
          ${row(popLabel, escapeHtml(formatPopulation(c)))}
          ${row('Total area', escapeHtml(formatArea(c)))}
          ${row('Population density', escapeHtml(formatDensity(c)))}
          ${row('Currency', currencies)}
          ${row('Official languages', list(c.languages))}
          ${row('Calling code', text(c.callingCode))}
          ${row('Time zones', zones(c.timezones))}
          ${row('Driving side', driving)}
          ${row('Internet domain', text(c.domain))}
        </dl>
        <p class="fineprint">Languages listed are those recorded as official in the source data. They are not the full set of languages spoken in the country.</p>
      </section>

      <div class="profile-side">
        <section class="card" aria-labelledby="h-loc">
          <h2 id="h-loc">Location</h2>
          <div class="mini-map" data-mini aria-label="${escapeHtml(c.name)} highlighted on the world map" role="img"></div>
          <dl class="facts">
            ${row('Coordinates', escapeHtml(formatCoordinates(c)))}
            ${row('Landlocked', c.landlocked === null ? UNAVAILABLE : c.landlocked ? 'Yes' : 'No')}
            ${row('Coastline', c.coastlineKm === null ? UNAVAILABLE : escapeHtml(new Intl.NumberFormat('en-US').format(c.coastlineKm) + ' km'))}
          </dl>
        </section>

        ${
          maxArea || maxPop
            ? `<section class="card" aria-labelledby="h-size"><h2 id="h-size">How it compares</h2>
          ${Number.isFinite(c.areaKm2) && maxArea ? sizeBar('Area', c.areaKm2 / maxArea.areaKm2, `${pct((c.areaKm2 / maxArea.areaKm2) * 100)}% of ${maxArea.name}${areaRank ? ` · #${areaRank.rank} of ${areaRank.of}` : ''}`) : ''}
          ${Number.isFinite(c.population) && maxPop ? sizeBar('Population', c.population / maxPop.population, `${pct((c.population / maxPop.population) * 100)}% of ${maxPop.name}${popRank ? ` · #${popRank.rank} of ${popRank.of}` : ''}`) : ''}
          ${!Number.isFinite(c.population) ? `<p class="fineprint">Population: ${UNAVAILABLE}.</p>` : ''}
        </section>`
            : ''
        }
      </div>
    </div>

    <section class="section card" aria-labelledby="h-nb">
      <h2 id="h-nb">Neighbouring countries</h2>
      ${
        neighbours.length
          ? `<ul class="neighbours">${neighbours.map((n) => `<li><a class="neighbour" href="${href('country', n.id)}"><span aria-hidden="true">${escapeHtml(n.flag ?? '')}</span> ${escapeHtml(n.name)}</a></li>`).join('')}</ul>`
          : bordersKnown
            ? `<p class="fineprint" style="margin:0">No land borders are recorded for ${escapeHtml(c.name)}.</p>`
            : `<p class="fineprint" style="margin:0">${UNAVAILABLE}: border data was not supplied for ${escapeHtml(c.name)}.</p>`
      }
    </section>

    ${
      facts.length
        ? `<section class="section card" aria-labelledby="h-facts"><h2 id="h-facts">Interesting facts</h2><ul class="bullets">${facts.map((f) => `<li>${escapeHtml(f)}</li>`).join('')}</ul></section>`
        : ''
    }
    ${
      landmarks.length
        ? `<section class="section card" aria-labelledby="h-lm"><h2 id="h-lm">Major landmarks</h2><ul class="bullets">${landmarks.map((l) => `<li><strong>${escapeHtml(l.name)}</strong>${l.description ? ' — ' + escapeHtml(l.description) : ''}</li>`).join('')}</ul></section>`
        : ''
    }

    <p class="fineprint section">${data.meta ? `Data: ${escapeHtml(data.meta.sources.map((s) => s.name).join(', '))}. Generated ${escapeHtml(data.meta.generatedAt)}.` : 'Source documentation is not available.'}</p>`;

  /* ----- actions ----- */
  const favBtn = el.querySelector('[data-act="fav"]');
  const expBtn = el.querySelector('[data-act="explored"]');
  favBtn.addEventListener('click', () => {
    const on = toggleFavorite(c.id);
    favBtn.setAttribute('aria-pressed', String(on));
    favBtn.classList.toggle('btn--primary', !on);
    favBtn.querySelector('span').textContent = on ? 'Remove favorite' : 'Add to favorites';
  });
  expBtn.addEventListener('click', () => {
    const on = toggleExplored(c.id);
    expBtn.setAttribute('aria-pressed', String(on));
    expBtn.innerHTML = `${icon(on ? 'check' : 'compass')}<span>${on ? 'Explored' : 'Mark as explored'}</span>`;
  });

  return {
    node: el,
    title: c.name,
    async afterMount() {
      recordView(c.id);
      const host = el.querySelector('[data-mini]');
      try {
        const engine = await createWorldMap(host, { countries });
        if (engine.has(c.id)) engine.select(c.id, { zoom: true, notify: false });
        else host.closest('section').querySelector('[data-mini]').remove();
      } catch {
        host.remove(); // map unavailable: the facts remain
      }
    },
  };
}
