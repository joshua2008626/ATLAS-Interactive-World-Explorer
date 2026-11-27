// Interactive SVG world map engine: loads maps/world-map.svg, links country
// shapes to the dataset by ISO code, and adds zoom, pan, hover, selection,
// continent filtering and explored highlighting. Zoom/pan work by changing the
// SVG viewBox, so geometry stays crisp at any zoom level.
const MAX_ZOOM = 40;
const CLICK_SLOP_PX = 5;

export class MapAssetError extends Error {}

function parseViewBox(svg) {
  const vb = svg.getAttribute('viewBox');
  if (vb) {
    const n = vb.trim().split(/[\s,]+/).map(Number);
    if (n.length === 4 && n.every(Number.isFinite) && n[2] > 0 && n[3] > 0) return { x: n[0], y: n[1], w: n[2], h: n[3] };
  }
  const w = parseFloat(svg.getAttribute('width'));
  const h = parseFloat(svg.getAttribute('height'));
  if (w > 0 && h > 0) return { x: 0, y: 0, w, h };
  throw new MapAssetError('The map file has no usable viewBox or size.');
}

/**
 * container: element that receives the SVG. keyTarget: focusable element that
 * receives keyboard shortcuts (+ / - / 0 / arrows); defaults to the container.
 */
export async function createWorldMap(container, { countries, onSelect, onHover, keyTarget = container, wheelZoom = true } = {}) {
  /* ----- Load and prepare the SVG ----- */
  let res;
  try {
    res = await fetch(new URL('../maps/world-map.svg', import.meta.url));
  } catch {
    throw new MapAssetError('The map file could not be loaded.');
  }
  if (!res.ok) throw new MapAssetError(`maps/world-map.svg returned HTTP ${res.status}.`);
  const doc = new DOMParser().parseFromString(await res.text(), 'image/svg+xml');
  if (doc.querySelector('parsererror') || doc.documentElement.localName !== 'svg') {
    throw new MapAssetError('maps/world-map.svg is not valid SVG.');
  }

  const svg = document.importNode(doc.documentElement, true);
  const full = parseViewBox(svg);
  svg.removeAttribute('width');
  svg.removeAttribute('height');
  svg.setAttribute('viewBox', `${full.x} ${full.y} ${full.w} ${full.h}`);
  svg.setAttribute('preserveAspectRatio', 'xMidYMid meet');
  svg.setAttribute('class', 'world-map__svg');
  svg.setAttribute('role', 'group');
  svg.setAttribute('aria-label', 'World map');

  const byIso3 = new Map(countries.map((c) => [c.id, c]));
  const byIso2 = new Map(countries.map((c) => [c.iso2, c]));
  const shapes = new Map(); // country id -> element

  for (const el of svg.querySelectorAll('[id], [data-id]')) {
    const key = (el.getAttribute('data-id') || el.id).toUpperCase();
    const country = byIso3.get(key) ?? byIso2.get(key);
    if (!country || shapes.has(country.id) || el.parentElement?.closest('.map-country')) continue;
    el.classList.add('map-country');
    el.dataset.countryId = country.id;
    el.setAttribute('aria-label', country.name);
    // Let the theme control colours: drop fills baked into the file.
    for (const node of [el, ...el.querySelectorAll('*')]) {
      node.removeAttribute('fill');
      node.removeAttribute('stroke');
      node.style?.removeProperty('fill');
      node.style?.removeProperty('stroke');
    }
    shapes.set(country.id, el);
  }
  if (shapes.size === 0) throw new MapAssetError('No country shapes in the map matched the dataset ids.');

  container.replaceChildren(svg);
  const tip = document.createElement('div');
  tip.className = 'map-tooltip';
  tip.hidden = true;
  container.appendChild(tip);

  /* ----- View state (viewBox) ----- */
  let view = { ...full };
  const aspect = full.h / full.w;

  function applyView() {
    view.w = Math.min(full.w, Math.max(full.w / MAX_ZOOM, view.w));
    view.h = view.w * aspect;
    view.x = Math.min(Math.max(view.x, full.x), full.x + full.w - view.w);
    view.y = Math.min(Math.max(view.y, full.y), full.y + full.h - view.h);
    svg.setAttribute('viewBox', `${view.x} ${view.y} ${view.w} ${view.h}`);
  }

  function clientToSvg(clientX, clientY) {
    const ctm = svg.getScreenCTM();
    if (!ctm) return { x: view.x + view.w / 2, y: view.y + view.h / 2 };
    const p = new DOMPoint(clientX, clientY).matrixTransform(ctm.inverse());
    return { x: p.x, y: p.y };
  }

  function zoomAt(factor, point = { x: view.x + view.w / 2, y: view.y + view.h / 2 }) {
    const newW = Math.min(full.w, Math.max(full.w / MAX_ZOOM, view.w / factor));
    const ratio = newW / view.w;
    view = { x: point.x - (point.x - view.x) * ratio, y: point.y - (point.y - view.y) * ratio, w: newW, h: newW * aspect };
    applyView();
  }

  function panBy(dxPx, dyPx) {
    const scale = svg.getScreenCTM()?.a || 1;
    view.x -= dxPx / scale;
    view.y -= dyPx / scale;
    applyView();
  }

  function fitTo(el) {
    let box;
    try {
      box = el.getBBox();
    } catch {
      return;
    }
    if (!(box.width > 0 && box.height > 0)) return;
    const pad = 1.5;
    const w = Math.max(box.width * pad, (box.height * pad) / aspect);
    view = { x: box.x + box.width / 2 - w / 2, y: box.y + box.height / 2 - (w * aspect) / 2, w, h: w * aspect };
    applyView();
  }

  /* ----- Selection, filtering, highlighting ----- */
  let selectedId = null;
  let continent = null;

  function select(id, { zoom = false, notify = true } = {}) {
    if (selectedId) shapes.get(selectedId)?.classList.remove('is-selected');
    selectedId = id && byIso3.has(id) ? id : null;
    const el = selectedId ? shapes.get(selectedId) : null;
    el?.classList.add('is-selected');
    if (el && zoom) fitTo(el);
    if (notify) onSelect?.(selectedId ? byIso3.get(selectedId) : null, { onMap: Boolean(el) });
    return Boolean(el);
  }

  function setContinent(name) {
    continent = name || null;
    for (const [id, el] of shapes) {
      el.classList.toggle('is-dimmed', Boolean(continent) && byIso3.get(id).continent !== continent);
    }
  }

  function setExplored(ids) {
    const set = new Set(ids);
    for (const [id, el] of shapes) el.classList.toggle('is-explored', set.has(id));
  }

  /* ----- Pointer interaction ----- */
  const pointers = new Map();
  let drag = null;
  let pinchDist = 0;

  const countryAt = (target) => target?.closest?.('.map-country') ?? null;

  function showTip(el, e) {
    const country = byIso3.get(el.dataset.countryId);
    const box = container.getBoundingClientRect();
    tip.textContent = country.name;
    tip.hidden = false;
    tip.style.left = `${Math.min(e.clientX - box.left + 14, box.width - tip.offsetWidth - 6)}px`;
    tip.style.top = `${Math.max(e.clientY - box.top - 34, 4)}px`;
    onHover?.(country);
  }
  const hideTip = () => {
    tip.hidden = true;
    onHover?.(null);
  };

  svg.addEventListener('pointerdown', (e) => {
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    svg.setPointerCapture(e.pointerId);
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pointers.size === 1) {
      drag = { startX: e.clientX, startY: e.clientY, moved: false, target: countryAt(e.target) };
    } else if (pointers.size === 2) {
      if (drag) drag.moved = true; // a pinch must never count as a click
      const [a, b] = [...pointers.values()];
      pinchDist = Math.hypot(a.x - b.x, a.y - b.y);
    }
  });

  svg.addEventListener('pointermove', (e) => {
    const prev = pointers.get(e.pointerId);
    if (!prev) {
      if (e.pointerType === 'mouse') {
        const el = countryAt(e.target);
        if (el) showTip(el, e);
        else hideTip();
      }
      return;
    }
    const cur = { x: e.clientX, y: e.clientY };
    pointers.set(e.pointerId, cur);
    if (pointers.size === 1 && drag) {
      if (!drag.moved && Math.hypot(cur.x - drag.startX, cur.y - drag.startY) > CLICK_SLOP_PX) {
        drag.moved = true;
        svg.classList.add('is-grabbing');
        hideTip();
      }
      if (drag.moved) panBy(cur.x - prev.x, cur.y - prev.y);
    } else if (pointers.size === 2) {
      const [a, b] = [...pointers.values()];
      const dist = Math.hypot(a.x - b.x, a.y - b.y);
      if (pinchDist > 0 && dist > 0) zoomAt(dist / pinchDist, clientToSvg((a.x + b.x) / 2, (a.y + b.y) / 2));
      pinchDist = dist;
    }
  });

  function endPointer(e) {
    if (!pointers.has(e.pointerId)) return;
    pointers.delete(e.pointerId);
    if (svg.hasPointerCapture?.(e.pointerId)) svg.releasePointerCapture(e.pointerId);
    if (e.type === 'pointerup' && drag && !drag.moved && pointers.size === 0 && drag.target) {
      select(drag.target.dataset.countryId);
    }
    if (pointers.size === 0) {
      drag = null;
      pinchDist = 0;
      svg.classList.remove('is-grabbing');
    } else if (drag) {
      drag.moved = true;
    }
  }
  svg.addEventListener('pointerup', endPointer);
  svg.addEventListener('pointercancel', endPointer);
  svg.addEventListener('pointerleave', (e) => {
    if (e.pointerType === 'mouse' && pointers.size === 0) hideTip();
  });

  svg.addEventListener(
    'wheel',
    (e) => {
      if (!wheelZoom) return; // let the page scroll
      e.preventDefault();
      zoomAt(Math.exp(-e.deltaY * 0.0015), clientToSvg(e.clientX, e.clientY));
    },
    { passive: false }
  );

  keyTarget.addEventListener('keydown', (e) => {
    const step = view.w * 0.1;
    const moves = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] };
    if (moves[e.key]) {
      view.x += moves[e.key][0];
      view.y += moves[e.key][1];
      applyView();
    } else if (e.key === '+' || e.key === '=') zoomAt(1.4);
    else if (e.key === '-' || e.key === '_') zoomAt(1 / 1.4);
    else if (e.key === '0') reset();
    else return;
    e.preventDefault();
  });

  function reset() {
    view = { ...full };
    applyView();
  }

  return {
    svg,
    select,
    setContinent,
    setExplored,
    zoomIn: () => zoomAt(1.5),
    zoomOut: () => zoomAt(1 / 1.5),
    reset,
    has: (id) => shapes.has(id),
    /** Dataset countries with no shape in the map file (documented limitation). */
    missing: countries.filter((c) => !shapes.has(c.id)),
    get zoom() {
      return full.w / view.w;
    },
  };
}
