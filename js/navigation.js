// Navigation config, sidebar rendering and the hash router.
// Hash routing (#/home, #/country/IND) keeps refresh and deep links working
// on static hosts and under a GitHub Pages repository subpath.
import { icon } from './icons.js';
import { escapeHtml } from './ui.js';

export const NAV = [
  {
    group: 'Explore',
    items: [
      { id: 'home', label: 'Home', icon: 'home', phase: 1, blurb: 'Your world exploration dashboard.' },
      { id: 'map', label: 'World Map', icon: 'map', phase: 2, blurb: 'Explore real country boundaries on an interactive map.' },
      { id: 'globe', label: '3D Globe', icon: 'globe', phase: 9, blurb: 'Spin a 3D Earth with raised continents and open any country.' },
      { id: 'countries', label: 'Country Explorer', icon: 'compass', phase: 3, blurb: 'Search and filter every country in the directory.' },
      { id: 'compare', label: 'Compare Countries', icon: 'columns', phase: 4, blurb: 'Put two or three countries side by side.' },
    ],
  },
  {
    group: 'Learn',
    items: [
      { id: 'quiz', label: 'Quiz Arena', icon: 'trophy', phase: 5, blurb: 'Test yourself with flags, capitals, currencies and more.' },
      { id: 'learn', label: 'Learning Hub', icon: 'book-open', phase: 6, blurb: 'Structured lessons on continents, oceans, rivers and climate.' },
    ],
  },
  {
    group: 'Personal',
    items: [
      { id: 'favorites', label: 'Favorites', icon: 'heart', phase: 7, blurb: 'Your saved countries and collections.' },
      { id: 'progress', label: 'My Progress', icon: 'bar-chart', phase: 7, blurb: 'Track exploration, quiz scores and achievements.' },
      { id: 'settings', label: 'Settings', icon: 'sliders', phase: 8, blurb: 'Theme, accent, data export and import.' },
    ],
  },
];

export const NAV_ITEMS = NAV.flatMap((g) => g.items);

// Routes that are not in the sidebar but belong under a sidebar section.
const ROUTE_PARENT = { country: 'countries' };

/* ---------- Sidebar ---------- */
export function buildSidebarNav(container) {
  container.innerHTML = NAV.map(
    (group) => `
    <div class="nav-group" role="group" aria-label="${escapeHtml(group.group)}">
      <div class="nav-group__label">${escapeHtml(group.group)}</div>
      ${group.items
        .map(
          (item) => `
        <a class="nav-link" href="${href(item.id)}" data-nav="${item.id}" title="${escapeHtml(item.label)}">
          ${icon(item.icon)}<span class="nav-link__text">${escapeHtml(item.label)}</span>
        </a>`
        )
        .join('')}
    </div>`
  ).join('');
}

function setActive(routeId) {
  const activeId = ROUTE_PARENT[routeId] ?? routeId;
  document.querySelectorAll('[data-nav]').forEach((link) => {
    if (link.dataset.nav === activeId) link.setAttribute('aria-current', 'page');
    else link.removeAttribute('aria-current');
  });
}

/* ---------- Router ---------- */
const views = new Map();

export function registerView(id, render) {
  views.set(id, render);
}

export function hasView(id) {
  return views.has(id);
}

export function href(id, ...params) {
  return '#/' + [id, ...params].map((p) => encodeURIComponent(p)).join('/');
}

export function navigate(id, ...params) {
  location.hash = href(id, ...params);
}

export function parseHash(hash = location.hash) {
  const parts = hash
    .replace(/^#\/?/, '')
    .split('/')
    .filter(Boolean)
    .map((p) => {
      try {
        return decodeURIComponent(p);
      } catch {
        return p;
      }
    });
  return { id: parts[0] || 'home', params: parts.slice(1) };
}

let renderToken = 0;
let currentCleanup = null; // set by views that own resources (WebGL, timers) and need to release them on navigation

export function startRouter(outlet) {
  async function render() {
    const token = ++renderToken;
    const { id, params } = parseHash();
    const view = views.get(id);
    setActive(id);

    let node;
    let title;
    let afterMount = null;
    let cleanup = null;
    try {
      if (!view) {
        node = notFoundView(id);
        title = 'Not found';
      } else {
        const result = await view({ params });
        if (token !== renderToken) return; // a newer navigation superseded this one
        node = result.node ?? result;
        title = result.title ?? NAV_ITEMS.find((i) => i.id === id)?.label ?? 'ATLAS';
        afterMount = result.afterMount ?? null;
        cleanup = result.cleanup ?? null;
      }
    } catch (err) {
      console.error(`ATLAS view "${id}" failed`, err);
      node = errorView();
      title = 'Something went wrong';
    }

    try {
      currentCleanup?.();
    } catch (err) {
      console.error('ATLAS view cleanup failed', err);
    }
    currentCleanup = null;
    outlet.replaceChildren(node);
    document.title = `${title} · ATLAS`;
    window.scrollTo(0, 0);
    outlet.focus({ preventScroll: true });
    currentCleanup = cleanup;
    try {
      afterMount?.(params);
    } catch (err) {
      console.error(`ATLAS view "${id}" afterMount failed`, err);
    }
  }

  window.addEventListener('hashchange', render);
  // Clicking the link for the page you are already on does not change the hash,
  // so re-render explicitly (for example to leave a quiz result screen).
  document.addEventListener('click', (e) => {
    const link = e.target.closest?.('a[href^="#/"]');
    if (link && link.getAttribute('href') === location.hash && !e.defaultPrevented) render();
  });
  return render();
}

function messageView(iconName, heading, text) {
  const el = document.createElement('section');
  el.className = 'view';
  el.innerHTML = `
    <div class="empty">
      ${icon(iconName, { size: 40 })}
      <h1>${escapeHtml(heading)}</h1>
      <p>${escapeHtml(text)}</p>
      <a class="btn btn--primary" href="${href('home')}">Back to Home</a>
    </div>`;
  return el;
}

function notFoundView(id) {
  return messageView('compass', 'Page not found', `There is no page called "${id}". Use the sidebar to continue exploring.`);
}

function errorView() {
  return messageView('alert-triangle', 'Something went wrong', 'This section could not be displayed. Return home and try again.');
}
