// Favorites page: saved countries, explored marking, custom collections, recently explored.
import { icon } from './icons.js';
import { href } from './navigation.js';
import { tryLoadCountries, formatPopulation, orUnavailable } from './data.js';
import { getState, subscribe, toggleFavorite, toggleExplored, createCollection, deleteCollection, addToCollection, removeFromCollection, MAX_COLLECTIONS } from './storage.js';
import { escapeHtml, toast, confirmDialog } from './ui.js';

const pageHead = (sub) => `<header class="page-head"><span class="eyebrow">Library</span><h1>Favorites</h1><p>${sub}</p></header>`;

export async function favoritesView() {
  const data = await tryLoadCountries();
  const el = document.createElement('section');
  el.className = 'view';
  if (!data) {
    el.innerHTML = `${pageHead('Your saved countries and collections.')}<div class="empty">${icon('alert-triangle', { size: 40 })}<h3>Country data is not available</h3><p>Favorites are stored on this device, but they need the country dataset to be shown.</p><a class="btn" href="${href('home')}">Back to Home</a></div>`;
    return { node: el, title: 'Favorites' };
  }
  const { byId, countries, continents } = data;
  const ui = { q: '', continent: '', status: 'all' };
  let unsubscribe = null;

  const miniCard = (c, s, extra = '') => `
    <article class="country-card fav-card">
      <a class="country-card__link" href="${href('country', c.id)}" aria-label="${escapeHtml(c.name)}, open profile">
        <span class="country-card__flag" aria-hidden="true">${escapeHtml(c.flag ?? '🏳')}</span>
        <span class="country-card__main"><span class="country-card__name">${escapeHtml(c.name)}</span><span class="country-card__capital">${escapeHtml(orUnavailable(c.capital))}</span></span>
        <span class="country-card__meta">${c.continent ? `<span class="chip chip--accent">${escapeHtml(c.continent)}</span>` : ''}<span><b>Population</b> ${escapeHtml(formatPopulation(c))}</span></span>
      </a>
      ${extra}
    </article>`;

  function favCard(c, s) {
    const explored = s.explored.includes(c.id);
    const inCols = s.collections.filter((x) => x.countries.includes(c.id));
    const addable = s.collections.filter((x) => !x.countries.includes(c.id));
    return miniCard(
      c,
      s,
      `<button class="fav-btn is-fav" type="button" data-unfav="${c.id}" aria-label="Remove ${escapeHtml(c.name)} from favorites" aria-pressed="true">${icon('heart')}</button>
       <div class="fav-card__bar">
         <button class="btn btn--sm ${explored ? 'btn--done' : ''}" type="button" data-explored="${c.id}" aria-pressed="${explored}">${icon('check', { size: 16 })} ${explored ? 'Explored' : 'Mark explored'}</button>
         ${addable.length ? `<select class="field__select fav-card__select" data-addcol="${c.id}" aria-label="Add ${escapeHtml(c.name)} to a collection"><option value="">Add to collection…</option>${addable.map((x) => `<option value="${x.id}">${escapeHtml(x.name)}</option>`).join('')}</select>` : ''}
       </div>
       ${inCols.length ? `<div class="fav-card__cols">${inCols.map((x) => `<span class="chip">${escapeHtml(x.name)}</span>`).join('')}</div>` : ''}`
    );
  }

  function render() {
    const s = getState();
    const favs = s.favorites.map((id) => byId.get(id)).filter(Boolean);
    const q = ui.q.trim().toLowerCase();
    const shown = favs
      .filter((c) => (!q || c.name.toLowerCase().includes(q) || (c.capital ?? '').toLowerCase().includes(q)) && (!ui.continent || c.continent === ui.continent) && (ui.status === 'all' || (ui.status === 'explored') === s.explored.includes(c.id)))
      .sort((a, b) => a.name.localeCompare(b.name, 'en'));
    const recent = s.recent.map((id) => byId.get(id)).filter(Boolean).slice(0, 8);
    const keepFocus = document.activeElement?.id;

    el.innerHTML = `
      ${pageHead('Countries you saved, your own collections and what you explored recently. Stored in this browser only.')}
      <section aria-labelledby="fav-h">
        <div class="section__head"><h2 id="fav-h">Saved countries <span class="chip">${favs.length}</span></h2></div>
        ${
          !favs.length
            ? `<div class="empty">${icon('heart', { size: 40 })}<h3>No favorites yet</h3><p>Tap the heart on a country card or profile to save it here.</p><div class="empty__actions"><a class="btn btn--primary" href="${href('countries')}">${icon('compass')} Browse countries</a><a class="btn" href="${href('map')}">${icon('map')} Open the map</a></div></div>`
            : `<div class="fav-filters">
                <div class="field"><span class="field__icon">${icon('search')}</span><input id="fav-q" class="field__input" type="search" placeholder="Search saved countries" aria-label="Search saved countries" value="${escapeHtml(ui.q)}" /></div>
                <select id="fav-cont" class="field__select" aria-label="Continent"><option value="">All continents</option>${continents.map((c) => `<option ${ui.continent === c.name ? 'selected' : ''}>${escapeHtml(c.name)}</option>`).join('')}</select>
                <select id="fav-status" class="field__select" aria-label="Explored status"><option value="all">Explored and not yet</option><option value="explored" ${ui.status === 'explored' ? 'selected' : ''}>Explored only</option><option value="new" ${ui.status === 'new' ? 'selected' : ''}>Not explored yet</option></select>
              </div>
              ${shown.length ? `<div class="country-grid">${shown.map((c) => favCard(c, s)).join('')}</div>` : `<div class="empty"><h3>No saved country matches</h3><p>Change the search or filters.</p><button class="btn" type="button" data-clear>Clear filters</button></div>`}`
        }
      </section>

      <section class="section" aria-labelledby="col-h">
        <div class="section__head"><h2 id="col-h">Collections <span class="chip">${s.collections.length}</span></h2></div>
        <form class="col-new card" data-newcol>
          <label class="sr-only" for="col-name">Collection name</label>
          <input id="col-name" class="field__input col-new__input" style="padding-left:14px" type="text" maxlength="60" placeholder="New collection, for example “Places to visit”" required />
          <button class="btn btn--primary" type="submit">${icon('plus')} Create collection</button>
        </form>
        ${
          !s.collections.length
            ? `<p class="fineprint">Collections let you group any countries, such as a trip, a study list or a favourite region. Up to ${MAX_COLLECTIONS}.</p>`
            : `<div class="col-list">${s.collections
                .map((col) => {
                  const members = col.countries.map((id) => byId.get(id)).filter(Boolean);
                  return `<article class="card col" data-col="${col.id}">
                    <header class="col__head"><h3>${escapeHtml(col.name)} <span class="chip">${members.length}</span></h3>
                      <button class="btn btn--sm btn--danger-ghost" type="button" data-delcol="${col.id}" aria-label="Delete collection ${escapeHtml(col.name)}">${icon('x', { size: 16 })} Delete</button></header>
                    ${members.length ? `<ul class="col__items">${members.map((c) => `<li><a href="${href('country', c.id)}"><span aria-hidden="true">${escapeHtml(c.flag ?? '🏳')}</span> ${escapeHtml(c.name)}</a><button class="icon-btn" type="button" data-rmcol="${col.id}" data-cid="${c.id}" aria-label="Remove ${escapeHtml(c.name)} from ${escapeHtml(col.name)}">${icon('x', { size: 16 })}</button></li>`).join('')}</ul>` : `<p class="fineprint">This collection is empty.</p>`}
                    <form class="col__add" data-addto="${col.id}"><input class="field__input" style="padding-left:14px" list="dl-${col.id}" placeholder="Add a country by name" aria-label="Add a country to ${escapeHtml(col.name)}" />
                      <datalist id="dl-${col.id}">${countries.filter((c) => !col.countries.includes(c.id)).map((c) => `<option value="${escapeHtml(c.name)}"></option>`).join('')}</datalist>
                      <button class="btn" type="submit">Add</button></form>
                  </article>`;
                })
                .join('')}</div>`
        }
      </section>

      <section class="section" aria-labelledby="rec-h">
        <div class="section__head"><h2 id="rec-h">Recently explored</h2></div>
        ${
          recent.length
            ? `<div class="chip-row">${recent.map((c) => `<a class="chip chip--link" href="${href('country', c.id)}"><span aria-hidden="true">${escapeHtml(c.flag ?? '')}</span> ${escapeHtml(c.name)}</a>`).join('')}</div>`
            : `<div class="empty empty--compact"><p>Countries you open or mark as explored appear here.</p><a class="btn" href="${href('countries')}">Start exploring</a></div>`
        }
      </section>`;
    if (keepFocus && keepFocus.startsWith('fav-')) {
      const f = el.querySelector('#' + keepFocus);
      if (f) {
        f.focus();
        if (f.setSelectionRange && f.type !== 'search') f.setSelectionRange(f.value.length, f.value.length);
        else if (f.type === 'search') f.setSelectionRange(f.value.length, f.value.length);
      }
    }
  }

  el.addEventListener('input', (e) => {
    if (e.target.id === 'fav-q') {
      ui.q = e.target.value;
      render();
    }
  });
  el.addEventListener('change', (e) => {
    if (e.target.id === 'fav-cont') ui.continent = e.target.value;
    else if (e.target.id === 'fav-status') ui.status = e.target.value;
    else if (e.target.matches('[data-addcol]')) {
      if (!e.target.value) return;
      const col = getState().collections.find((x) => x.id === e.target.value);
      addToCollection(e.target.value, e.target.dataset.addcol);
      toast(`Added to ${col?.name ?? 'collection'}.`);
      return; // storage subscription re-renders
    } else return;
    render();
  });
  el.addEventListener('submit', (e) => {
    e.preventDefault();
    if (e.target.matches('[data-newcol]')) {
      const input = e.target.querySelector('input');
      const id = createCollection(input.value);
      if (!id) {
        toast(getState().collections.length >= MAX_COLLECTIONS ? `You can have up to ${MAX_COLLECTIONS} collections.` : 'Enter a name that is not already used.');
        return;
      }
      toast('Collection created.');
    } else if (e.target.matches('[data-addto]')) {
      const input = e.target.querySelector('input');
      const name = input.value.trim().toLowerCase();
      const c = countries.find((x) => x.name.toLowerCase() === name);
      if (!c) return toast('Choose a country from the suggestions.');
      addToCollection(e.target.dataset.addto, c.id);
    }
  });
  el.addEventListener('click', async (e) => {
    const t = e.target.closest('button');
    if (!t) return;
    if (t.dataset.unfav) {
      const c = byId.get(t.dataset.unfav);
      toggleFavorite(t.dataset.unfav);
      toast(`${c?.name ?? 'Country'} removed from favorites.`);
    } else if (t.dataset.explored) {
      toggleExplored(t.dataset.explored);
    } else if (t.dataset.rmcol) {
      removeFromCollection(t.dataset.rmcol, t.dataset.cid);
    } else if (t.dataset.delcol) {
      const col = getState().collections.find((x) => x.id === t.dataset.delcol);
      const ok = await confirmDialog({ title: 'Delete this collection?', message: `“${col?.name}” will be deleted. The countries themselves are not affected.`, confirmLabel: 'Delete collection', danger: true });
      if (ok) deleteCollection(t.dataset.delcol);
    } else if (t.hasAttribute('data-clear')) {
      Object.assign(ui, { q: '', continent: '', status: 'all' });
      render();
    }
  });

  render();
  return {
    node: el,
    title: 'Favorites',
    afterMount() {
      unsubscribe?.();
      unsubscribe = subscribe(() => {
        if (!el.isConnected) return unsubscribe?.();
        render();
      });
    },
  };
}
