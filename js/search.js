// Global search palette (opens with "/" or Ctrl/Cmd+K). Other modules add
// result sources through registerSearchProvider (countries arrive in Phase 2).
import { icon } from './icons.js';
import { NAV_ITEMS, href } from './navigation.js';
import { escapeHtml } from './ui.js';

const MAX_RESULTS = 14;
const providers = [];

/** provider(query) -> [{ group, label, sub?, icon?, href }] */
export function registerSearchProvider(provider) {
  providers.push(provider);
}

registerSearchProvider((query) => {
  const q = query.trim().toLowerCase();
  return NAV_ITEMS.filter((i) => !q || i.label.toLowerCase().includes(q)).map((i) => ({
    group: 'Sections',
    label: i.label,
    sub: i.blurb,
    icon: i.icon,
    href: href(i.id),
  }));
});

let dialog;
let input;
let list;
let results = [];
let active = 0;

export function initSearch() {
  dialog = document.createElement('dialog');
  dialog.className = 'palette';
  dialog.setAttribute('aria-label', 'Search ATLAS');
  dialog.innerHTML = `
    <div class="palette__field">
      ${icon('search')}
      <input class="palette__input" type="search" placeholder="Search sections and countries…"
        autocomplete="off" spellcheck="false" role="combobox" aria-expanded="true"
        aria-controls="palette-list" aria-label="Search ATLAS" />
      <button class="icon-btn" type="button" data-close aria-label="Close search">${icon('x')}</button>
    </div>
    <ul class="palette__list" id="palette-list" role="listbox"></ul>`;
  document.body.appendChild(dialog);

  input = dialog.querySelector('input');
  list = dialog.querySelector('ul');

  input.addEventListener('input', () => {
    active = 0;
    render();
  });
  input.addEventListener('keydown', onKey);
  dialog.querySelector('[data-close]').addEventListener('click', closeSearch);
  dialog.addEventListener('click', (e) => {
    if (e.target === dialog) closeSearch(); // click on backdrop
  });
  list.addEventListener('click', (e) => {
    const item = e.target.closest('[data-index]');
    if (item) choose(Number(item.dataset.index));
  });

  document.addEventListener('keydown', (e) => {
    const typing = /^(input|textarea|select)$/i.test(document.activeElement?.tagName ?? '');
    if ((e.key === 'k' && (e.ctrlKey || e.metaKey)) || (e.key === '/' && !typing)) {
      e.preventDefault();
      openSearch();
    }
  });
}

export function openSearch() {
  if (!dialog.open) dialog.showModal();
  input.value = '';
  active = 0;
  render();
  input.focus();
}

export function closeSearch() {
  if (dialog.open) dialog.close();
}

function collect(query) {
  const all = [];
  for (const provider of providers) {
    try {
      all.push(...provider(query));
    } catch (err) {
      console.error('Search provider failed', err);
    }
  }
  return all.slice(0, MAX_RESULTS);
}

function render() {
  results = collect(input.value);
  if (!results.length) {
    list.innerHTML = `<li class="palette__empty">No results for “${escapeHtml(input.value.trim())}”.</li>`;
    return;
  }
  let lastGroup = '';
  list.innerHTML = results
    .map((r, i) => {
      const header = r.group !== lastGroup ? `<li class="palette__group" role="presentation">${escapeHtml(r.group)}</li>` : '';
      lastGroup = r.group;
      return `${header}
      <li role="presentation">
        <button type="button" class="palette__item" role="option" id="palette-opt-${i}" data-index="${i}" aria-selected="${i === active}">
          ${icon(r.icon ?? 'compass')}<span>${escapeHtml(r.label)}</span>${r.sub ? `<small>${escapeHtml(r.sub)}</small>` : ''}
        </button>
      </li>`;
    })
    .join('');
  input.setAttribute('aria-activedescendant', `palette-opt-${active}`);
}

function move(delta) {
  if (!results.length) return;
  active = (active + delta + results.length) % results.length;
  list.querySelectorAll('[role="option"]').forEach((el, i) => el.setAttribute('aria-selected', String(i === active)));
  input.setAttribute('aria-activedescendant', `palette-opt-${active}`);
  list.querySelector(`#palette-opt-${active}`)?.scrollIntoView({ block: 'nearest' });
}

function choose(index) {
  const target = results[index];
  if (!target) return;
  closeSearch();
  location.hash = target.href;
}

function onKey(e) {
  if (e.key === 'ArrowDown') {
    e.preventDefault();
    move(1);
  } else if (e.key === 'ArrowUp') {
    e.preventDefault();
    move(-1);
  } else if (e.key === 'Enter') {
    e.preventDefault();
    choose(active);
  }
}
