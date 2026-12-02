(() => {
  const root = document.documentElement;
  let preference = 'system';
  let style = 'classic';

  try {
    const raw = localStorage.getItem('cpp.solve.settings.v1');
    const saved = raw ? JSON.parse(raw) : null;
    if (saved && ['classic', 'terminal', 'paper', 'contrast'].includes(saved.style)) {
      style = saved.style;
    }
    if (saved && ['light', 'dark', 'system'].includes(saved.theme)) {
      if (saved.themeChosen === true) preference = saved.theme;
      else if (saved.theme === 'dark' || saved.theme === 'system') preference = saved.theme;
      // Сохранённый light без явного выбора — старый дефолт, используем систему.
    }
  } catch {
    // Приватный режим или заблокированный localStorage.
  }

  const meta = document.querySelector('meta[name="theme-color"]');

  if (style !== 'classic') {
    const baseTheme = style === 'paper' ? 'light' : 'dark';
    root.dataset.style = style;
    root.dataset.theme = baseTheme;
    root.dataset.themePreference = style;
    if (meta) {
      meta.content = style === 'terminal' ? '#050805' : style === 'paper' ? '#f2ecdf' : '#000000';
    }
    return;
  }

  delete root.dataset.style;
  const dark =
    preference === 'system'
      ? window.matchMedia('(prefers-color-scheme: dark)').matches
      : preference === 'dark';

  root.dataset.theme = dark ? 'dark' : 'light';
  root.dataset.themePreference = preference;
  if (meta) meta.content = dark ? '#0b0d12' : '#f5f4ef';
})();
