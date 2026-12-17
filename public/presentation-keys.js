(() => {
  if (window.parent === window) return;
  // Same-origin iframes are handled by the presentation itself.
  // Only cross-origin local DB (:8788) needs to forward navigation keys.
  try {
    void window.parent.document;
    return;
  } catch {
    // cross-origin: forward below
  }
  document.addEventListener('keydown', (event) => {
    const target = event.target;
    if (
      target &&
      typeof target.closest === 'function' &&
      (target.closest('input, textarea, select, [contenteditable]') || target.isContentEditable)
    ) {
      return;
    }
    if ([' ', 'ArrowRight', 'ArrowLeft', 'PageDown', 'PageUp', 'Home', 'End'].includes(event.key)) {
      event.preventDefault();
      window.parent.postMessage({ type: 'cpp-solver-deck-key', key: event.key }, '*');
    }
  }, true);
})();
