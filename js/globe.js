// The 3D globe: Three.js scene, camera controls and interaction.
//
//  * Land is real geometry: each country is a slab built by js/globe-geometry.js (top surface raised above
//    the ocean sphere, walls down to sea level), so continents physically rise out of the water.
//  * Picking does not use the GPU: the pointer ray is intersected with the raised sphere and the hit's
//    longitude/latitude is tested against the country polygons (js/globe-pick.js).
//  * Three.js and OrbitControls are loaded on demand from assets/vendor/three (see the import map in index.html).
import { buildLandMesh } from './globe-geometry.js';
import { createPickIndex, pick, countryFocus } from './globe-pick.js';
import { lonLatToVec, vecToLonLat, basisFromMatrix, screenRay, raySphere, orbit, sunPosition, framingDistance, slerpVec, easeInOut, hexToLinear, mixRgb, hashString, mulberry32, length, DEG } from './globe-math.js';

export const GLOBE = Object.freeze({ radius: 1, height: 0.03, defaultView: { lon: 15, lat: 22, distance: 3.7 }, minDistance: 1.22, maxDistance: 6 });
const TOP = GLOBE.radius + GLOBE.height;

/** True if the browser can create a WebGL context. */
export function webglSupported() {
  try {
    const c = document.createElement('canvas');
    return Boolean(window.WebGLRenderingContext && (c.getContext('webgl2') || c.getContext('webgl') || c.getContext('experimental-webgl')));
  } catch {
    return false;
  }
}

/** Loads Three.js and OrbitControls from assets/vendor/three. Rejects if the files are not there. */
export async function loadThree() {
  const THREE = await import('three');
  const { OrbitControls } = await import('three/addons/controls/OrbitControls.js');
  return { THREE, OrbitControls };
}

/* ---------- palette ---------- */
const CONTINENT_COLORS = {
  Africa: '#b39a63',
  Asia: '#93a468',
  Europe: '#7fa57c',
  'North America': '#6e9c6d',
  'South America': '#5b9566',
  Oceania: '#b9a26d',
  Antarctica: '#e3ecf2',
};
const THEMES = {
  dark: { ocean: '#0a3566', border: '#0b1626', borderOpacity: 0.6, glow: [0.26, 0.55, 1.0], glowStrength: 0.9, additive: true, stars: true, hemi: 0.75, sun: 2.7, specular: '#2f4f7c' },
  light: { ocean: '#2d7cc4', border: '#34465c', borderOpacity: 0.55, glow: [0.45, 0.7, 1.0], glowStrength: 0.7, additive: false, stars: false, hemi: 1.1, sun: 2.3, specular: '#7aa6d6' },
};
const TINTS = { explored: hexToLinear('#14b8a6'), favorite: hexToLinear('#f5a524'), hover: hexToLinear('#ffffff') };

function cssAccentRgb() {
  try {
    const raw = getComputedStyle(document.documentElement).getPropertyValue('--accent').trim() || '#3b82f6';
    const c = document.createElement('canvas').getContext('2d');
    c.fillStyle = '#3b82f6';
    c.fillStyle = raw;
    c.fillRect(0, 0, 1, 1);
    const [r, g, b] = c.getImageData(0, 0, 1, 1).data;
    const lin = (v) => Math.pow(v / 255, 2.2);
    return [lin(r), lin(g), lin(b)];
  } catch {
    return hexToLinear('#3b82f6');
  }
}

const meshCache = new WeakMap();
function landMeshFor(features, opts) {
  const key = `${opts.maxEdgeDeg}`;
  let byKey = meshCache.get(features);
  if (!byKey) meshCache.set(features, (byKey = new Map()));
  if (!byKey.has(key)) byKey.set(key, buildLandMesh(features, { radius: GLOBE.radius, height: GLOBE.height, maxEdgeDeg: opts.maxEdgeDeg }));
  return byKey.get(key);
}

const nextFrame = () => new Promise((r) => requestAnimationFrame(() => r()));

/**
 * @param container  element the canvas is added to (it needs a size)
 * @param o.features [{ id, polygons }] from data/globe-countries.json
 * @param o.countries Map id -> country record (continent is used for colour)
 * @param o.three    { THREE, OrbitControls } from loadThree()
 * @param o.onHover  ({ id, x, y } | null) => void   x/y are pixels inside the container
 * @param o.onSelect (id | null) => void
 * @param o.onContextLost () => void
 */
export async function createGlobe(container, o) {
  const { THREE, OrbitControls } = o.three;
  const lowPower = o.lowPower ?? window.matchMedia?.('(pointer: coarse)').matches ?? false;
  await nextFrame(); // let the loading indicator paint before the heavy work
  const mesh = landMeshFor(o.features, { maxEdgeDeg: lowPower ? 3.5 : 2.5 });
  const pickIndex = createPickIndex(o.features);
  const featureById = new Map(o.features.map((f) => [f.id, f]));
  const focusCache = new Map();

  const disposables = [];
  const track = (x) => {
    disposables.push(x);
    return x;
  };
  let disposed = false;
  let theme = o.theme ?? 'dark';
  let palette = THEMES[theme];

  /* ----- renderer, scene, camera ----- */
  const renderer = track(new THREE.WebGLRenderer({ antialias: true, alpha: true, powerPreference: 'high-performance' }));
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, lowPower ? 1.5 : 2));
  renderer.setClearColor(0x000000, 0);
  if (!lowPower && renderer.shadowMap) {
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFShadowMap;
  }
  const canvas = renderer.domElement;
  canvas.className = 'globe-canvas';
  canvas.tabIndex = 0;
  canvas.setAttribute('role', 'img');
  canvas.setAttribute('aria-label', 'Interactive 3D globe. Drag to rotate, scroll or pinch to zoom, click a country to select it. Arrow keys rotate, plus and minus zoom, space pauses rotation. A country search is available above the globe.');
  container.appendChild(canvas);

  const scene = new THREE.Scene();
  const BASE_FOV = 38;
  const camera = new THREE.PerspectiveCamera(BASE_FOV, 1, 0.05, 200);
  const start = lonLatToVec(GLOBE.defaultView.lon, GLOBE.defaultView.lat, GLOBE.defaultView.distance);
  camera.position.set(start[0], start[1], start[2]);

  /* ----- ocean, atmosphere, stars ----- */
  const oceanGeo = track(new THREE.SphereGeometry(GLOBE.radius, lowPower ? 64 : 96, lowPower ? 40 : 64));
  const oceanMat = track(new THREE.MeshPhongMaterial({ color: palette.ocean, specular: palette.specular, shininess: 90 }));
  const ocean = new THREE.Mesh(oceanGeo, oceanMat);
  ocean.receiveShadow = true;
  scene.add(ocean);

  const atmoGeo = track(new THREE.SphereGeometry(GLOBE.radius * 1.13, 64, 48));
  const atmoMat = track(
    new THREE.ShaderMaterial({
      uniforms: { glow: { value: new THREE.Color(...palette.glow) }, strength: { value: palette.glowStrength } },
      vertexShader: 'varying vec3 vNormal; void main(){ vNormal = normalize(normalMatrix * normal); gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
      fragmentShader: 'varying vec3 vNormal; uniform vec3 glow; uniform float strength; void main(){ float i = pow(clamp(-dot(vNormal, vec3(0.0, 0.0, 1.0)) * 2.2, 0.0, 1.0), 2.0); gl_FragColor = vec4(glow, i * strength); }',
      side: THREE.BackSide,
      transparent: true,
      depthWrite: false,
      blending: palette.additive ? THREE.AdditiveBlending : THREE.NormalBlending,
    })
  );
  scene.add(new THREE.Mesh(atmoGeo, atmoMat));

  const starCount = lowPower ? 700 : 1600;
  const starPos = new Float32Array(starCount * 3);
  const rnd = mulberry32(20240607);
  for (let i = 0; i < starCount; i++) {
    const u = rnd() * 2 - 1;
    const a = rnd() * Math.PI * 2;
    const s = Math.sqrt(1 - u * u);
    const r = 60 + rnd() * 20;
    starPos.set([r * s * Math.cos(a), r * u, r * s * Math.sin(a)], i * 3);
  }
  const starGeo = track(new THREE.BufferGeometry());
  starGeo.setAttribute('position', new THREE.BufferAttribute(starPos, 3));
  const starMat = track(new THREE.PointsMaterial({ color: 0xffffff, size: 1.5, sizeAttenuation: false, transparent: true, opacity: 0.8, depthWrite: false }));
  const stars = new THREE.Points(starGeo, starMat);
  stars.visible = palette.stars;
  scene.add(stars);

  /* ----- land ----- */
  const rangeById = new Map(mesh.ranges.map((r) => [r.id, r]));
  const colors = new Float32Array(mesh.positions.length);
  const baseColors = new Map(); // id -> linear rgb
  function baseColorFor(id) {
    let c = baseColors.get(id);
    if (!c) {
      const continent = o.countries.get(id)?.continent;
      const base = hexToLinear(CONTINENT_COLORS[continent] ?? '#8a9a7a');
      const h = (hashString(id) % 1000) / 1000; // stable per-country variation keeps neighbours distinguishable
      c = h < 0.5 ? mixRgb(base, [0, 0, 0], (0.5 - h) * 0.22) : mixRgb(base, [1, 1, 1], (h - 0.5) * 0.2);
      baseColors.set(id, c);
    }
    return c;
  }
  const state = { hover: null, selected: null, explored: new Set(), favorites: new Set() };
  let accent = cssAccentRgb();
  function colorOf(id) {
    let c = baseColorFor(id);
    if (state.explored.has(id)) c = mixRgb(c, TINTS.explored, 0.4);
    if (state.favorites.has(id)) c = mixRgb(c, TINTS.favorite, 0.32);
    if (id === state.selected) c = mixRgb(c, accent, 0.72);
    else if (id === state.hover) c = mixRgb(c, TINTS.hover, 0.3);
    return c;
  }
  function paint(id) {
    const r = rangeById.get(id);
    if (!r) return;
    const c = colorOf(id);
    for (let v = r.vertexStart; v < r.vertexStart + r.vertexCount; v++) {
      const s = mesh.shade[v];
      colors[3 * v] = c[0] * s;
      colors[3 * v + 1] = c[1] * s;
      colors[3 * v + 2] = c[2] * s;
    }
  }
  const paintAll = () => mesh.ranges.forEach((r) => paint(r.id));
  paintAll();

  const landGeo = track(new THREE.BufferGeometry());
  landGeo.setAttribute('position', new THREE.BufferAttribute(mesh.positions, 3));
  landGeo.setAttribute('normal', new THREE.BufferAttribute(mesh.normals, 3));
  const colorAttr = new THREE.BufferAttribute(colors, 3);
  landGeo.setAttribute('color', colorAttr);
  landGeo.setIndex(new THREE.BufferAttribute(mesh.indices, 1));
  landGeo.computeBoundingSphere();
  const landMat = track(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.88, metalness: 0 }));
  const land = new THREE.Mesh(landGeo, landMat);
  land.castShadow = true;
  land.receiveShadow = true;
  scene.add(land);

  const borderGeo = track(new THREE.BufferGeometry());
  borderGeo.setAttribute('position', new THREE.BufferAttribute(mesh.borders, 3));
  const borderMat = track(new THREE.LineBasicMaterial({ color: palette.border, transparent: true, opacity: palette.borderOpacity }));
  scene.add(new THREE.LineSegments(borderGeo, borderMat));

  /* ----- lights (the sun follows the camera, so relief is lit the same way from every angle) ----- */
  const hemi = new THREE.HemisphereLight(0xcfe3ff, 0x1b2438, palette.hemi);
  scene.add(hemi);
  const sun = new THREE.DirectionalLight(0xffffff, palette.sun);
  if (!lowPower && renderer.shadowMap?.enabled) {
    sun.castShadow = true;
    sun.shadow.mapSize.set(2048, 2048);
    const cam = sun.shadow.camera;
    cam.left = -1.4;
    cam.right = 1.4;
    cam.top = 1.4;
    cam.bottom = -1.4;
    cam.near = 0.5;
    cam.far = 14;
    sun.shadow.bias = -0.0006;
    sun.shadow.normalBias = 0.015;
  }
  scene.add(sun);

  /* ----- controls ----- */
  const reducedMotion = () => document.documentElement.dataset.motion === 'reduced' || (document.documentElement.dataset.motion !== 'full' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches);
  const controls = new OrbitControls(camera, canvas);
  controls.enableDamping = !reducedMotion();
  controls.dampingFactor = 0.08;
  controls.enablePan = false;
  controls.minDistance = GLOBE.minDistance;
  controls.maxDistance = GLOBE.maxDistance;
  controls.rotateSpeed = 0.55;
  controls.zoomSpeed = 0.7;
  controls.autoRotateSpeed = 0.5;

  let autoWanted = o.autoRotate ?? !reducedMotion();
  let interacting = false;
  let resumeTimer = null;
  let anim = null;
  let dirty = true;
  let ready = false;
  let raf = 0;
  let lastPos = [0, 0, 0];

  const syncAuto = () => {
    controls.autoRotate = autoWanted && !interacting && !state.selected && !anim && !reducedMotion();
  };
  syncAuto();

  /* ----- picking ----- */
  function pickAt(clientX, clientY) {
    const rect = canvas.getBoundingClientRect();
    if (!rect.width || !rect.height) return null;
    camera.updateMatrixWorld();
    const ndcX = ((clientX - rect.left) / rect.width) * 2 - 1;
    const ndcY = -(((clientY - rect.top) / rect.height) * 2 - 1);
    const { origin, dir } = screenRay([camera.position.x, camera.position.y, camera.position.z], basisFromMatrix(camera.matrixWorld.elements), camera.fov, camera.aspect, ndcX, ndcY);
    const hit = raySphere(origin, dir, TOP);
    if (!hit) return null;
    const { lon, lat } = vecToLonLat(hit[0], hit[1], hit[2]);
    return pick(pickIndex, lon, lat);
  }

  function setHover(id, clientX, clientY) {
    if (id !== state.hover) {
      const prev = state.hover;
      state.hover = id;
      if (prev) paint(prev);
      if (id) paint(id);
      colorAttr.needsUpdate = true;
      dirty = true;
      canvas.style.cursor = id ? 'pointer' : '';
    }
    if (o.onHover) {
      const rect = container.getBoundingClientRect();
      o.onHover(id ? { id, x: clientX - rect.left, y: clientY - rect.top } : null);
    }
  }

  /* ----- pointer handling ----- */
  let down = null;
  let hoverQueued = false;
  let lastMove = null;
  const onPointerDown = (e) => {
    down = { x: e.clientX, y: e.clientY, t: performance.now(), id: e.pointerId };
    interacting = true;
    if (anim) {
      anim = null;
      controls.enabled = true;
    }
    clearTimeout(resumeTimer);
    syncAuto();
    setHover(null, 0, 0);
  };
  const onPointerUp = (e) => {
    const d = down;
    down = null;
    interacting = false;
    clearTimeout(resumeTimer);
    resumeTimer = setTimeout(syncAuto, 3500);
    if (!d) return;
    const moved = Math.hypot(e.clientX - d.x, e.clientY - d.y);
    if (moved < 6 && performance.now() - d.t < 600) {
      const id = pickAt(e.clientX, e.clientY);
      o.onSelect?.(id);
    }
  };
  const onPointerMove = (e) => {
    if (down || e.pointerType === 'touch') return;
    lastMove = e;
    if (hoverQueued) return;
    hoverQueued = true;
    requestAnimationFrame(() => {
      hoverQueued = false;
      if (disposed || !lastMove) return;
      setHover(pickAt(lastMove.clientX, lastMove.clientY), lastMove.clientX, lastMove.clientY);
    });
  };
  const onPointerLeave = () => {
    lastMove = null;
    setHover(null, 0, 0);
  };
  const onPointerCancel = () => {
    down = null;
    interacting = false;
    syncAuto();
  };
  canvas.addEventListener('pointerdown', onPointerDown);
  canvas.addEventListener('pointerup', onPointerUp);
  canvas.addEventListener('pointercancel', onPointerCancel);
  canvas.addEventListener('pointermove', onPointerMove);
  canvas.addEventListener('pointerleave', onPointerLeave);

  /* ----- camera moves ----- */
  const camPos = () => [camera.position.x, camera.position.y, camera.position.z];
  function moveTo(target, ms = 900) {
    if (reducedMotion() || ms === 0) {
      anim = null;
      camera.position.set(target[0], target[1], target[2]);
      controls.update();
      dirty = true;
      syncAuto();
      return;
    }
    anim = { from: camPos(), to: target, t0: performance.now(), ms };
    controls.enabled = false;
    syncAuto();
  }
  function stepAnim(now) {
    if (!anim) return;
    const t = Math.min(1, (now - anim.t0) / anim.ms);
    const p = slerpVec(anim.from, anim.to, easeInOut(t));
    camera.position.set(p[0], p[1], p[2]);
    dirty = true;
    if (t >= 1) {
      anim = null;
      controls.enabled = true;
      syncAuto();
    }
  }
  const zoomBy = (factor) => {
    const p = camPos();
    const d = Math.max(GLOBE.minDistance, Math.min(GLOBE.maxDistance, length(p) * factor));
    const k = d / length(p);
    camera.position.set(p[0] * k, p[1] * k, p[2] * k);
    controls.update();
    dirty = true;
  };
  const rotateBy = (dAz, dPolar) => {
    const p = orbit(camPos(), dAz, dPolar);
    camera.position.set(p[0], p[1], p[2]);
    controls.update();
    dirty = true;
  };
  const onKey = (e) => {
    const k = e.key;
    const step = 0.12;
    if (k === 'ArrowLeft') rotateBy(-step, 0);
    else if (k === 'ArrowRight') rotateBy(step, 0);
    else if (k === 'ArrowUp') rotateBy(0, -step);
    else if (k === 'ArrowDown') rotateBy(0, step);
    else if (k === '+' || k === '=') zoomBy(0.8);
    else if (k === '-' || k === '_') zoomBy(1.25);
    else if (k === '0') api.resetView();
    else if (k === ' ') api.setAutoRotate(!autoWanted);
    else return;
    e.preventDefault();
    o.onKeyboardChange?.();
  };
  canvas.addEventListener('keydown', onKey);

  /* ----- resize ----- */
  function resize() {
    const w = Math.max(1, container.clientWidth);
    const h = Math.max(1, container.clientHeight);
    renderer.setSize(w, h, false);
    canvas.style.width = '100%';
    canvas.style.height = '100%';
    camera.aspect = w / h;
    // keep the whole globe visible on portrait screens
    camera.fov = camera.aspect < 1 ? (2 * Math.atan(Math.tan((BASE_FOV * DEG) / 2) / camera.aspect)) / DEG : BASE_FOV;
    camera.updateProjectionMatrix();
    dirty = true;
  }
  const resizeObserver = new ResizeObserver(resize);
  resizeObserver.observe(container);
  resize();

  /* ----- theme / accent / motion follow the app ----- */
  function applyTheme(name) {
    theme = name === 'light' ? 'light' : 'dark';
    palette = THEMES[theme];
    oceanMat.color.set(palette.ocean);
    oceanMat.specular?.set(palette.specular);
    borderMat.color.set(palette.border);
    borderMat.opacity = palette.borderOpacity;
    atmoMat.uniforms.glow.value.setRGB(...palette.glow);
    atmoMat.uniforms.strength.value = palette.glowStrength;
    atmoMat.blending = palette.additive ? THREE.AdditiveBlending : THREE.NormalBlending;
    atmoMat.needsUpdate = true;
    stars.visible = palette.stars;
    hemi.intensity = palette.hemi;
    sun.intensity = palette.sun;
    accent = cssAccentRgb();
    paintAll();
    colorAttr.needsUpdate = true;
    dirty = true;
  }
  const attrObserver = new MutationObserver(() => {
    const t = document.documentElement.dataset.theme === 'light' ? 'light' : 'dark';
    if (t !== theme) applyTheme(t);
    else {
      accent = cssAccentRgb();
      if (state.selected) {
        paint(state.selected);
        colorAttr.needsUpdate = true;
      }
    }
    controls.enableDamping = !reducedMotion();
    syncAuto();
    dirty = true;
  });
  attrObserver.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme', 'data-motion', 'style'] });
  applyTheme(theme);

  canvas.addEventListener('webglcontextlost', (e) => {
    e.preventDefault();
    o.onContextLost?.();
  });
  canvas.addEventListener('webglcontextrestored', () => {
    dirty = true;
  });

  /* ----- render loop (renders only when something changed) ----- */
  function frame(now) {
    if (disposed) return;
    raf = requestAnimationFrame(frame);
    if (document.hidden) return;
    stepAnim(now);
    const moved = controls.update();
    const p = camPos();
    if (moved || dirty || p[0] !== lastPos[0] || p[1] !== lastPos[1] || p[2] !== lastPos[2]) {
      lastPos = p;
      const s = sunPosition(p);
      sun.position.set(s[0], s[1], s[2]);
      renderer.render(scene, camera);
      dirty = false;
      if (!ready) {
        ready = true;
        o.onReady?.();
      }
    }
  }
  raf = requestAnimationFrame(frame);

  /* ----- public API ----- */
  const api = {
    stats: mesh.stats,
    skipped: mesh.skipped,
    has: (id) => rangeById.has(id) && mesh.ranges.find((r) => r.id === id).vertexCount > 0 && !mesh.skipped.includes(id),
    /** ids of countries that have geometry */
    drawn: () => mesh.ranges.filter((r) => r.vertexCount > 0 && !mesh.skipped.includes(r.id)).map((r) => r.id),
    select(id, { fly = true } = {}) {
      const prev = state.selected;
      state.selected = id && api.has(id) ? id : null;
      if (prev) paint(prev);
      if (state.selected) paint(state.selected);
      colorAttr.needsUpdate = true;
      dirty = true;
      syncAuto();
      if (state.selected && fly) api.flyTo(state.selected);
    },
    flyTo(id) {
      const f = featureById.get(id);
      if (!f) return;
      if (!focusCache.has(id)) focusCache.set(id, countryFocus(f));
      const focus = focusCache.get(id);
      if (!focus) return;
      moveTo(lonLatToVec(focus.lon, focus.lat, framingDistance(focus.spanDeg)));
    },
    setExplored(ids) {
      const next = new Set(ids);
      const changed = new Set([...state.explored, ...next].filter((id) => state.explored.has(id) !== next.has(id)));
      state.explored = next;
      changed.forEach(paint);
      if (changed.size) {
        colorAttr.needsUpdate = true;
        dirty = true;
      }
    },
    setFavorites(ids) {
      const next = new Set(ids);
      const changed = new Set([...state.favorites, ...next].filter((id) => state.favorites.has(id) !== next.has(id)));
      state.favorites = next;
      changed.forEach(paint);
      if (changed.size) {
        colorAttr.needsUpdate = true;
        dirty = true;
      }
    },
    setAutoRotate(on) {
      autoWanted = Boolean(on);
      syncAuto();
      o.onAutoRotateChange?.(autoWanted);
    },
    isAutoRotating: () => autoWanted,
    resetView() {
      state.selected && api.select(null, { fly: false });
      o.onSelect?.(null);
      const v = GLOBE.defaultView;
      moveTo(lonLatToVec(v.lon, v.lat, v.distance));
    },
    zoomIn: () => zoomBy(0.8),
    zoomOut: () => zoomBy(1.25),
    /** For tests and diagnostics */
    debug: () => ({ camera: camPos(), fov: camera.fov, aspect: camera.aspect, hover: state.hover, selected: state.selected, theme, autoRotate: controls.autoRotate, animating: Boolean(anim) }),
    dispose() {
      if (disposed) return;
      disposed = true;
      cancelAnimationFrame(raf);
      clearTimeout(resumeTimer);
      resizeObserver.disconnect();
      attrObserver.disconnect();
      canvas.removeEventListener('pointerdown', onPointerDown);
      canvas.removeEventListener('pointerup', onPointerUp);
      canvas.removeEventListener('pointercancel', onPointerCancel);
      canvas.removeEventListener('pointermove', onPointerMove);
      canvas.removeEventListener('pointerleave', onPointerLeave);
      canvas.removeEventListener('keydown', onKey);
      controls.dispose();
      for (const d of disposables) d.dispose?.();
      renderer.forceContextLoss?.();
      canvas.remove();
      scene.clear?.();
    },
  };
  return api;
}
