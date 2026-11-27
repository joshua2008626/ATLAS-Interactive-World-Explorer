// Applies user settings (theme, accent, motion) to the document.
// The full Settings page is built in Phase 8; the apply logic lives here.

export const ACCENT_HUES = Object.freeze({
  blue: 217,
  teal: 173,
  violet: 262,
  rose: 340,
  amber: 38,
});

export function applySettings(settings) {
  const root = document.documentElement;
  root.dataset.theme = settings.theme === 'light' ? 'light' : 'dark';
  root.style.setProperty('--accent-h', String(ACCENT_HUES[settings.accent] ?? ACCENT_HUES.blue));

  if (settings.reducedMotion === 'on') root.dataset.motion = 'reduced';
  else if (settings.reducedMotion === 'off') root.dataset.motion = 'full';
  else delete root.dataset.motion;

  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.setAttribute('content', settings.theme === 'light' ? '#f3f6fb' : '#0a1224');
}
