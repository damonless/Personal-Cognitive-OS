(function initThemeAndLang() {
  const THEME_KEY = 'pcos-theme';
  const LANG_KEY = 'pcos-lang';
  const VALID_THEMES = { system: true, dark: true, light: true };
  const VALID_LANGS = { en: true, 'zh-CN': true };
  const root = document.documentElement;
  const media = typeof window.matchMedia === 'function'
    ? window.matchMedia('(prefers-color-scheme: light)') : null;

  const read = (key) => {
    try { return window.localStorage.getItem(key); } catch { return null; }
  };
  const resolve = (mode) => (mode === 'dark' || mode === 'light'
    ? mode : (media && media.matches ? 'light' : 'dark'));

  const rawTheme = read(THEME_KEY);
  const themeMode = rawTheme && VALID_THEMES[rawTheme] ? rawTheme : 'system';
  const rawLang = read(LANG_KEY);
  const lang = rawLang && VALID_LANGS[rawLang] ? rawLang : 'en';

  root.dataset.themeMode = themeMode;
  root.dataset.theme = resolve(themeMode);
  root.dataset.lang = lang;
  root.lang = lang;

  if (media && typeof media.addEventListener === 'function') {
    media.addEventListener('change', () => {
      if (root.dataset.themeMode === 'system') root.dataset.theme = resolve('system');
    });
  }
})();
