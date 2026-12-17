(() => {
  const view = new URLSearchParams(location.search).get('embed');
  if (!view) return;
  document.documentElement.classList.add('embed-mode');
  document.documentElement.dataset.embedView = view;
})();
