// Small shared UI helpers.
const ESCAPES = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };

export function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>"']/g, (ch) => ESCAPES[ch]);
}

export function toast(message, { duration = 3200 } = {}) {
  const host = document.getElementById('toasts');
  if (!host) return;
  const node = document.createElement('div');
  node.className = 'toast';
  node.setAttribute('role', 'status');
  node.textContent = message;
  host.appendChild(node);
  setTimeout(() => node.remove(), duration);
}

export function formatNumber(value) {
  return Number.isFinite(value) ? new Intl.NumberFormat('en-US').format(value) : 'Data unavailable';
}

/** In-page confirmation dialog. Resolves true only if the user confirms. */
export function confirmDialog({ title, message, confirmLabel = 'Confirm', danger = false }) {
  return new Promise((resolve) => {
    const dialog = document.createElement('dialog');
    dialog.className = 'confirm';
    dialog.setAttribute('aria-labelledby', 'confirm-title');
    dialog.innerHTML = `<form method="dialog">
      <h2 id="confirm-title">${escapeHtml(title)}</h2>
      <p>${escapeHtml(message)}</p>
      <div class="confirm__actions">
        <button class="btn" value="cancel" autofocus>Cancel</button>
        <button class="btn ${danger ? 'btn--danger' : 'btn--primary'}" value="ok">${escapeHtml(confirmLabel)}</button>
      </div></form>`;
    document.body.appendChild(dialog);
    dialog.addEventListener('close', () => {
      resolve(dialog.returnValue === 'ok');
      dialog.remove();
    });
    dialog.showModal();
  });
}

/**
 * Some systems (notably Windows) draw flag emoji as two letters. This draws
 * a flag on a canvas and checks that real colours appear.
 */
let flagSupport;
export function flagEmojiSupported() {
  if (flagSupport !== undefined) return flagSupport;
  try {
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 40;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    ctx.textBaseline = 'top';
    ctx.font = '28px sans-serif';
    ctx.fillText('\u{1F1EB}\u{1F1F7}', 0, 2); // France
    const px = ctx.getImageData(0, 0, 40, 40).data;
    let coloured = 0;
    for (let i = 0; i < px.length; i += 4) {
      if (px[i + 3] > 200 && Math.max(px[i], px[i + 1], px[i + 2]) - Math.min(px[i], px[i + 1], px[i + 2]) > 60) coloured++;
    }
    flagSupport = coloured > 15;
  } catch {
    flagSupport = true; // cannot test: assume flags work
  }
  return flagSupport;
}
