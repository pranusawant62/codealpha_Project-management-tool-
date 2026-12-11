// TeamFlow Motion, Dialog Top-Layer, Toast & Form ARIA Helpers

export const prefersReducedMotion = () =>
  window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

let supportsDisplayTransition;
function canTransitionDisplay() {
  if (supportsDisplayTransition !== undefined) return supportsDisplayTransition;
  if (!window.CSS?.supports?.('transition-behavior', 'allow-discrete') || !document.body) {
    return false;
  }
  const probe = document.createElement('div');
  probe.style.cssText = 'transition: display 1s allow-discrete !important; display: block;';
  document.body.appendChild(probe);
  getComputedStyle(probe).display;
  probe.style.display = 'none';
  supportsDisplayTransition = getComputedStyle(probe).display === 'block';
  probe.remove();
  return supportsDisplayTransition;
}

function supportsTopLayerExit() {
  return window.CSS?.supports?.('overlay', 'auto') && canTransitionDisplay();
}

export async function closeDialogSmoothly(dialog) {
  if (!dialog || !dialog.open) return;
  if (!supportsTopLayerExit()) {
    dialog.setAttribute('data-closing', '');
    const animations = dialog.getAnimations({ subtree: true });
    if (animations.length > 0) {
      await Promise.race([
        Promise.allSettled(animations.map((a) => a.finished)),
        new Promise((r) => setTimeout(r, 400)),
      ]);
    }
    if (!dialog.hasAttribute('data-closing')) return;
    dialog.removeAttribute('data-closing');
  }
  dialog.close();
}

export function enhanceDialog(dialog) {
  if (!dialog || dialog.dataset.enhanced === 'true') return;
  dialog.dataset.enhanced = 'true';

  // Intercept Esc / closedby cancel so exit animation plays smoothly
  dialog.addEventListener('cancel', (event) => {
    event.preventDefault();
    closeDialogSmoothly(dialog);
  });

  // Fallback light-dismiss for browsers without native closedby="any"
  if (!('closedBy' in HTMLDialogElement.prototype) && dialog.getAttribute('closedby') === 'any') {
    const outside = (e) => {
      const r = dialog.getBoundingClientRect();
      return e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom;
    };
    let pressedOutside = false;
    dialog.addEventListener('pointerdown', (e) => {
      pressedOutside = outside(e);
    });
    dialog.addEventListener('pointerup', (e) => {
      if (pressedOutside && outside(e)) closeDialogSmoothly(dialog);
    });
  }

  dialog.querySelectorAll('[data-close-dialog]').forEach((btn) => {
    btn.addEventListener('click', () => closeDialogSmoothly(dialog));
  });
}

// Toast notification utility
let toastContainer = null;
function ensureToastContainer() {
  if (!toastContainer) {
    toastContainer = document.createElement('div');
    toastContainer.className = 'toast-container';
    toastContainer.setAttribute('aria-live', 'polite');
    document.body.appendChild(toastContainer);
  }
  return toastContainer;
}

export function showToast(message, type = 'info', duration = 3600) {
  const container = ensureToastContainer();
  const toast = document.createElement('div');
  toast.className = `toast toast-${type}`;

  const iconName =
    type === 'success' ? 'check-circle-2' : type === 'error' ? 'alert-circle' : 'bell';
  const icon = document.createElement('i');
  icon.setAttribute('data-lucide', iconName);
  icon.style.width = '18px';
  icon.style.height = '18px';
  icon.style.flexShrink = '0';

  const text = document.createElement('span');
  text.textContent = message;

  toast.append(icon, text);
  container.appendChild(toast);
  if (window.lucide) window.lucide.createIcons({ nodes: [icon] });

  requestAnimationFrame(() => toast.classList.add('is-shown'));

  setTimeout(() => {
    toast.classList.remove('is-shown');
    setTimeout(() => toast.remove(), 260);
  }, duration);
}

// Animate numeric count-up for dashboard stats
export function animateCounter(el, targetValue, duration = 650) {
  if (!el) return;
  const end = Number(targetValue) || 0;
  if (prefersReducedMotion()) {
    el.textContent = String(end);
    return;
  }
  const start = Number(el.textContent) || 0;
  if (start === end) {
    el.textContent = String(end);
    return;
  }
  const startTime = performance.now();
  function tick(now) {
    const progress = Math.min((now - startTime) / duration, 1);
    const eased = 1 - Math.pow(1 - progress, 3);
    el.textContent = String(Math.round(start + (end - start) * eased));
    if (progress < 1) {
      requestAnimationFrame(tick);
    }
  }
  requestAnimationFrame(tick);
}

// Button loading state helper
export function setButtonLoading(btn, isLoading, loadingText = 'Saving...') {
  if (!btn) return;
  if (isLoading) {
    btn.dataset.originalHtml = btn.innerHTML;
    btn.disabled = true;
    btn.classList.add('is-loading');
    btn.innerHTML = `<span class="btn-spinner" aria-hidden="true"></span><span>${loadingText}</span>`;
  } else {
    btn.disabled = false;
    btn.classList.remove('is-loading');
    if (btn.dataset.originalHtml) {
      btn.innerHTML = btn.dataset.originalHtml;
      delete btn.dataset.originalHtml;
    }
  }
}

// Form ARIA & :user-invalid fallback sync (following modern-web-guidance)
export function initFormValidation(root = document) {
  const supportsUserInvalid = window.CSS?.supports?.('selector(:user-invalid)');
  const dirtyState = new WeakMap();

  const linkError = (el, shown) => {
    const errorId = el.dataset.error;
    if (!errorId) return;
    const ids = (el.getAttribute('aria-describedby') || '')
      .split(/\s+/)
      .filter((id) => id && id !== errorId);
    if (shown) ids.push(errorId);
    if (ids.length) el.setAttribute('aria-describedby', ids.join(' '));
    else el.removeAttribute('aria-describedby');
  };

  const syncControl = (el) => {
    if (!el.matches?.('input, select, textarea')) return;
    const invalid = supportsUserInvalid
      ? el.matches(':user-invalid')
      : el.classList.contains('user-invalid-fallback');
    el.setAttribute('aria-invalid', invalid ? 'true' : 'false');
    linkError(el, invalid);
  };

  root.querySelectorAll('input, select, textarea').forEach((el) => {
    el.setAttribute('aria-invalid', 'false');
  });

  if (!supportsUserInvalid) {
    const updateFallback = (input) => {
      const isValid = input.validity.valid;
      input.classList.toggle('user-invalid-fallback', !isValid);
      input.classList.toggle('user-valid-fallback', isValid);
      syncControl(input);
    };
    root.addEventListener(
      'blur',
      (e) => {
        const input = e.target;
        if (!input.checkValidity) return;
        const st = dirtyState.get(input) || { interacted: false, blurred: false };
        st.blurred = true;
        dirtyState.set(input, st);
        if (st.interacted) updateFallback(input);
      },
      true
    );
    root.addEventListener('input', (e) => {
      const input = e.target;
      if (!input.checkValidity) return;
      const st = dirtyState.get(input) || { interacted: false, blurred: false };
      st.interacted = true;
      dirtyState.set(input, st);
      if (st.blurred) updateFallback(input);
    });
    root.addEventListener(
      'invalid',
      (e) => {
        dirtyState.set(e.target, { interacted: true, blurred: true });
        updateFallback(e.target);
      },
      true
    );
  } else {
    root.addEventListener('blur', (e) => syncControl(e.target), true);
    root.addEventListener('input', (e) => {
      if (e.target.hasAttribute('aria-invalid')) syncControl(e.target);
    });
    root.addEventListener('invalid', (e) => syncControl(e.target), true);
  }
}

export function getInitials(name = '') {
  const parts = String(name).trim().split(/\s+/).filter(Boolean);
  if (!parts.length) return 'U';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
}

export function escapeHtml(str = '') {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}
