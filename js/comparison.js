// Compare Countries: two or three countries side by side. Selection lives in
// the URL (#/compare/AAA/BBB/CCC) so a comparison can be refreshed, shared and
// reached from a country profile. Missing values are never treated as zero.
import { icon } from './icons.js';
import { href } from './navigation.js';
import { loadCountries, density, formatPopulation, formatArea, formatDensity, orUnavailable, UNAVAILABLE, zoneRange } from './data.js';
import { escapeHtml } from './ui.js';

const MAX = 3;

const METRICS = [
  { key: 'population', label: 'Population', get: (c) => (Number.isFinite(c.population) ? c.population : null), fmt: formatPopulation, noun: 'people', yearNote: true },
  { key: 'areaKm2', label: 'Total area', get: (c) => (Number.isFinite(c.areaKm2) ? c.areaKm2 : null), fmt: formatArea, noun: 'land and water area' },
  { key: 'density', label: 'Population density', get: (c) => density(c), fmt: formatDensity, noun: 'density' },
];

const fmtNum = (n) => new Intl.NumberFormat('en-US', { maximumFractionDigits: 1 }).format(n);
const fmtRatio = (r) => (r >= 10 ? Math.round(r).toString() : r.toFixed(1).replace(/\.0$/, ''));

function messageView(heading, text) {
  const el = document.createElement('section');
  el.className = 'view';
  el.innerHTML = `<header class="page-head"><span class="eyebrow">Explore</span><h1>Compare Countries</h1></header>
    <div class="empty">${icon('alert-triangle', { size: 40 })}<h3>${escapeHtml(heading)}</h3><p>${escapeHtml(text)}</p><a class="btn" href="${href('home')}">Back to Home</a></div>`;
  return { node: el, title: 'Compare Countries' };
}

/** Plain-language difference between the countries for one numeric metric. */
function differences(metric, entries) {
  const known = entries.filter((e) => e.value !== null);
  if (known.length < 2) return [];
  const top = known.reduce((a, b) => (b.value > a.value ? b : a));
  const lines = [];
  for (const e of known) {
    if (e === top) continue;
    if (e.value === 0 || top.value === top.value * 0) {
      lines.push(`${top.country.name} and ${e.country.name} cannot be compared as a ratio here.`);
      continue;
    }
    const ratio = top.value / e.value;
    if (Math.abs(ratio - 1) < 0.005) lines.push(`${top.country.name} and ${e.country.name} are practically equal.`);
    else lines.push(`${top.country.name} is ${fmtRatio(ratio)}× ${e.country.name} (difference: ${fmtNum(top.value - e.value)}).`);
  }
  return lines;
}

function chartHtml(metric, entries) {
  const known = entries.filter((e) => e.value !== null);
  const max = known.length ? Math.max(...known.map((e) => e.value)) : 0;
  const min = known.length > 1 ? Math.min(...known.map((e) => e.value)) : null;
  const allEqual = known.length > 1 && max === min;
  const lines = differences(metric, entries);
  const missing = entries.filter((e) => e.value === null);

  return `
  <section class="card cmp-chart" aria-labelledby="chart-${metric.key}">
    <h3 id="chart-${metric.key}">${escapeHtml(metric.label)}</h3>
    <ul class="bars">
      ${entries
        .map((e) => {
          const has = e.value !== null;
          const pct = has && max > 0 ? Math.max((e.value / max) * 100, 1.5) : 0;
          const badge = !has || allEqual || known.length < 2 ? '' : e.value === max ? '<span class="chip chip--teal">Highest</span>' : e.value === min ? '<span class="chip">Lowest</span>' : '';
          const year = metric.yearNote && has && e.country.populationYear ? ` (${e.country.populationYear})` : '';
          return `<li class="bars__row">
            <div class="bars__label"><span aria-hidden="true">${escapeHtml(e.country.flag ?? '')}</span> ${escapeHtml(e.country.name)} ${badge}</div>
            ${
              has
                ? `<div class="bars__track" role="img" aria-label="${escapeHtml(e.country.name)}: ${escapeHtml(metric.fmt(e.country))}"><div class="bars__fill bars__fill--${e.index}" style="width:${pct.toFixed(2)}%"></div></div>
                   <div class="bars__value">${escapeHtml(metric.fmt(e.country))}${escapeHtml(year)}</div>`
                : `<div class="bars__track bars__track--empty"></div><div class="bars__value bars__value--na">${UNAVAILABLE}</div>`
            }
          </li>`;
        })
        .join('')}
    </ul>
    ${lines.length ? `<ul class="diff">${lines.map((l) => `<li>${escapeHtml(l)}</li>`).join('')}</ul>` : ''}
    ${missing.length && known.length ? `<p class="fineprint">No bar is drawn for ${escapeHtml(missing.map((m) => m.country.name).join(', '))}: the value is unavailable, which is not the same as zero.</p>` : ''}
    ${known.length < 2 && !missing.length ? '' : known.length < 2 ? `<p class="fineprint">At least two countries with data are needed for a difference.</p>` : ''}
  </section>`;
}

export async function compareView({ params }) {
  let data;
  try {
    data = await loadCountries();
  } catch {
    return messageView('Country data is not available', 'data/countries.json could not be loaded.');
  }
  const { countries, byId, meta } = data;

  // Selection from the URL: unknown and duplicate codes are ignored.
  let selected = [];
  for (const raw of params) {
    const id = raw.toUpperCase();
    if (byId.has(id) && !selected.includes(id) && selected.length < MAX) selected.push(id);
  }

  const el = document.createElement('section');
  el.className = 'view';
  el.innerHTML = `
    <header class="page-head">
      <span class="eyebrow">Explore</span>
      <h1>Compare Countries</h1>
      <p>Pick two or three countries to compare their size, population and basic facts side by side.</p>
    </header>
    <div class="cmp-picker" data-picker></div>
    <div data-output></div>`;

  const picker = el.querySelector('[data-picker]');
  const output = el.querySelector('[data-output]');

  function syncUrl() {
    const target = href('compare', ...selected);
    if (location.hash !== target) history.replaceState(null, '', target);
  }

  /* ----- picker ----- */
  function slotHtml(i) {
    const c = selected[i] ? byId.get(selected[i]) : null;
    if (c) {
      return `<div class="cmp-slot is-filled" data-slot="${i}">
        <span class="cmp-slot__flag" aria-hidden="true">${escapeHtml(c.flag ?? '🏳')}</span>
        <span class="cmp-slot__name">${escapeHtml(c.name)}<small>${escapeHtml(orUnavailable(c.capital))}</small></span>
        <button class="icon-btn" type="button" data-remove="${i}" aria-label="Remove ${escapeHtml(c.name)} from comparison">${icon('x')}</button>
      </div>`;
    }
    const label = i < 2 ? `Country ${i + 1}` : 'Third country (optional)';
    return `<div class="cmp-slot field" data-slot="${i}">
      <span class="field__icon">${icon('search')}</span>
      <input class="field__input" type="search" placeholder="${label}…" autocomplete="off" spellcheck="false"
        role="combobox" aria-expanded="false" aria-label="${label}: search for a country" data-input="${i}" />
      <ul class="suggest" role="listbox" hidden></ul>
    </div>`;
  }

  function renderPicker() {
    const slots = Math.min(MAX, Math.max(2, selected.length + 1));
    picker.innerHTML =
      `<div class="cmp-slots">${Array.from({ length: slots }, (_, i) => slotHtml(i)).join('')}</div>
       <div class="cmp-picker__actions"><button class="btn btn--ghost" type="button" data-reset ${selected.length ? '' : 'disabled'}>${icon('rotate-ccw')} Reset comparison</button></div>`;
  }

  function addCountry(id) {
    if (selected.includes(id) || selected.length >= MAX) return;
    selected.push(id);
    update(`slot-${selected.length - 1}`);
  }

  function update(focusKey) {
    syncUrl();
    renderPicker();
    renderOutput();
    if (focusKey) {
      // Keep keyboard users oriented: focus the next empty input, else the reset button.
      (picker.querySelector('[data-input]') ?? picker.querySelector('[data-reset]'))?.focus();
    }
  }

  function wireSuggest(input) {
    const list = input.parentElement.querySelector('.suggest');
    let matches = [];
    let active = -1;
    const close = () => {
      list.hidden = true;
      input.setAttribute('aria-expanded', 'false');
      input.removeAttribute('aria-activedescendant');
      active = -1;
    };
    const rank = (c, q) => {
      const n = c.name.toLowerCase();
      const cap = (c.capital ?? '').toLowerCase();
      if (n.startsWith(q)) return 0;
      if (cap.startsWith(q)) return 1;
      if (n.includes(q)) return 2;
      if (cap.includes(q) || c.id.toLowerCase() === q || c.iso2.toLowerCase() === q) return 3;
      return 9;
    };
    function render() {
      const q = input.value.trim().toLowerCase();
      if (!q) return close();
      matches = countries
        .filter((c) => !selected.includes(c.id) && rank(c, q) < 9)
        .sort((a, b) => rank(a, q) - rank(b, q) || a.name.localeCompare(b.name))
        .slice(0, 8);
      list.hidden = false;
      input.setAttribute('aria-expanded', 'true');
      list.innerHTML = matches.length
        ? matches
            .map(
              (c, i) => `<li role="presentation"><button type="button" class="suggest__item" role="option" id="${input.dataset.input}-opt-${i}" data-i="${i}" aria-selected="${i === active}">
                <span class="suggest__flag" aria-hidden="true">${escapeHtml(c.flag ?? '')}</span><span>${escapeHtml(c.name)}</span><small>${escapeHtml(c.capital ?? '')}</small></button></li>`
            )
            .join('')
        : `<li class="palette__empty">No country matches “${escapeHtml(input.value.trim())}”.</li>`;
    }
    input.addEventListener('input', () => {
      active = -1;
      render();
    });
    input.addEventListener('focus', render);
    input.addEventListener('keydown', (e) => {
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault();
        if (list.hidden) render();
        if (!matches.length) return;
        active = (active + (e.key === 'ArrowDown' ? 1 : -1) + matches.length) % matches.length;
        list.querySelectorAll('[role="option"]').forEach((o, i) => o.setAttribute('aria-selected', String(i === active)));
        input.setAttribute('aria-activedescendant', `${input.dataset.input}-opt-${active}`);
      } else if (e.key === 'Enter') {
        e.preventDefault();
        const pick = matches[active >= 0 ? active : 0];
        if (pick) addCountry(pick.id);
      } else if (e.key === 'Escape') {
        close();
      }
    });
    list.addEventListener('mousedown', (e) => e.preventDefault()); // keep input focus so the click registers
    list.addEventListener('click', (e) => {
      const btn = e.target.closest('[data-i]');
      if (btn) addCountry(matches[Number(btn.dataset.i)].id);
    });
    input.addEventListener('blur', close);
  }

  picker.addEventListener('click', (e) => {
    const rm = e.target.closest('[data-remove]');
    if (rm) {
      selected.splice(Number(rm.dataset.remove), 1);
      update();
      (picker.querySelector('[data-input]') ?? picker.querySelector('[data-reset]'))?.focus();
    } else if (e.target.closest('[data-reset]')) {
      selected = [];
      update();
      picker.querySelector('[data-input]')?.focus();
    }
  });
  const observer = new MutationObserver(() => picker.querySelectorAll('[data-input]:not([data-wired])').forEach((i) => {
    i.dataset.wired = '1';
    wireSuggest(i);
  }));
  observer.observe(picker, { childList: true, subtree: true });

  /* ----- output ----- */
  function renderOutput() {
    if (selected.length < 2) {
      output.innerHTML = `<div class="empty">${icon('columns', { size: 40 })}<h3>${selected.length ? 'Add one more country' : 'Choose countries to compare'}</h3>
        <p>${selected.length ? 'Select at least one more country to see the comparison.' : 'Search for two or three countries above, or open a country profile and press Compare.'}</p>
        <a class="btn" href="${href('countries')}">Browse countries</a></div>`;
      return;
    }
    const cs = selected.map((id) => byId.get(id));
    const n = cs.length;

    const header = `
      <div class="cmp-cards" style="--n:${n}">
        ${cs
          .map(
            (c, i) => `<article class="card cmp-card cmp-card--${i}">
            <div class="cmp-card__flag" aria-hidden="true">${escapeHtml(c.flag ?? '🏳')}</div>
            <h2><a href="${href('country', c.id)}">${escapeHtml(c.name)}</a></h2>
            <p>${escapeHtml(orUnavailable(c.capital))} · ${escapeHtml(orUnavailable(c.continent))}</p>
          </article>`
          )
          .join('')}
      </div>`;

    const metricEntries = (m) => cs.map((c, i) => ({ country: c, index: i, value: m.get(c) }));
    const charts = `<div class="cmp-charts">${METRICS.map((m) => chartHtml(m, metricEntries(m))).join('')}</div>`;

    const rows = [
      ['Capital', (c) => escapeHtml(orUnavailable(c.capital))],
      ['Continent', (c) => escapeHtml(orUnavailable(c.continent))],
      ['Subregion', (c) => escapeHtml(orUnavailable(c.subregion))],
      ['Population', (c) => escapeHtml(formatPopulation(c)) + (c.populationYear && Number.isFinite(c.population) ? ` <small>(${c.populationYear})</small>` : '')],
      ['Total area', (c) => escapeHtml(formatArea(c))],
      ['Population density', (c) => escapeHtml(formatDensity(c))],
      ['Currency', (c) => escapeHtml(c.currencies?.length ? c.currencies.map((x) => `${x.name ?? x.code} (${x.code})`).join('; ') : UNAVAILABLE)],
      ['Official languages', (c) => escapeHtml(c.languages?.length ? c.languages.join(', ') : UNAVAILABLE)],
      ['Calling code', (c) => escapeHtml(orUnavailable(c.callingCode))],
      ['Time zones', (c) => escapeHtml(!Array.isArray(c.timezones) || !c.timezones.length ? UNAVAILABLE : c.timezones.length <= 3 ? c.timezones.join(', ') : `${c.timezones.length} zones, ${zoneRange(c.timezones) ?? 'offsets unavailable'}`)],
    ];
    const table = `
      <section class="card" aria-labelledby="cmp-facts-h">
        <h2 id="cmp-facts-h" style="font-size:1.1rem">Side by side</h2>
        <div class="cmp-table" role="table" aria-label="Country facts" style="--n:${n}">
          <div class="cmp-row cmp-row--head" role="row"><div class="cmp-label" role="columnheader"><span class="sr-only">Fact</span></div>${cs.map((c, i) => `<div class="cmp-cell cmp-cell--head cmp-cell--${i}" role="columnheader">${escapeHtml(c.name)}</div>`).join('')}</div>
          ${rows
            .map(
              ([label, fn]) => `<div class="cmp-row" role="row"><div class="cmp-label" role="rowheader">${escapeHtml(label)}</div>${cs
                .map((c) => `<div class="cmp-cell" role="cell" data-country="${escapeHtml(c.name)}">${fn(c)}</div>`)
                .join('')}</div>`
            )
            .join('')}
        </div>
        <p class="fineprint">GDP is not compared: no documented GDP dataset is bundled with ATLAS. Languages are those recorded as official in the source data.
        ${meta ? ` Statistics come from: ${escapeHtml(meta.sources.map((s) => s.name).join(', '))} (generated ${escapeHtml(meta.generatedAt)}); the reference year is shown next to each population figure.` : ''}</p>
      </section>`;

    output.innerHTML = header + charts + table;
  }

  renderPicker();
  renderOutput();
  picker.querySelectorAll('[data-input]').forEach((i) => {
    i.dataset.wired = '1';
    wireSuggest(i);
  });
  return { node: el, title: 'Compare Countries' };
}
