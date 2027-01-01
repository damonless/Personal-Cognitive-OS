import {
  DEFAULT_PLACEHOLDER_PATHS,
  MCP_CONFIG_HOSTS,
  buildShowcaseHostConfig,
} from './mcp-presets.js';
import { I18N_MESSAGES } from './i18n-data.js';

const THEME_KEY = 'pcos-theme';
const LANG_KEY = 'pcos-lang';
const COPY_RESET_MS = 1600;
const SPECIMEN_VIEWS = ['drift', 'recall'];

function detectInitialPlatform() {
  const hint = ((navigator.userAgentData && navigator.userAgentData.platform) || navigator.platform || navigator.userAgent || '').toLowerCase();
  if (hint.includes('win')) return 'win32';
  if (hint.includes('mac') || hint.includes('darwin')) return 'darwin';
  return 'linux';
}

function writeStorage(key, value) {
  try { window.localStorage.setItem(key, value); } catch { /* ignore storage errors */ }
}

function resolveEffectiveTheme(mode) {
  if (mode === 'dark' || mode === 'light') return mode;
  const media = typeof window.matchMedia === 'function' ? window.matchMedia('(prefers-color-scheme: light)') : null;
  return media && media.matches ? 'light' : 'dark';
}

function copyTextFallback(text) {
  const area = document.createElement('textarea');
  area.value = text;
  area.className = 'sr-copy-buffer';
  area.setAttribute('readonly', '');
  document.body.appendChild(area);
  area.select();
  let ok = false;
  try { ok = document.execCommand('copy'); } catch { ok = false; }
  document.body.removeChild(area);
  return ok;
}

async function copyText(text) {
  if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
    try { await navigator.clipboard.writeText(text); return true; } catch { return copyTextFallback(text); }
  }
  return copyTextFallback(text);
}

const getDict = (lang) => I18N_MESSAGES[lang] || I18N_MESSAGES.en;

function renderDriftState(refs) {
  const dict = getDict(refs.state.lang);
  const stale = refs.state.drift === 'stale';
  if (refs.specimenPlate) refs.specimenPlate.dataset.drift = refs.state.drift;
  if (refs.driftStatusText) refs.driftStatusText.textContent = stale ? dict.driftBadgeStale : dict.driftBadgeFresh;
  if (refs.driftHashText) refs.driftHashText.textContent = stale ? dict.driftHashStale : dict.driftHashFresh;
  if (refs.simulateDriftBtn) {
    refs.simulateDriftBtn.textContent = stale ? dict.driftBtnReset : dict.driftBtnSimulate;
    refs.simulateDriftBtn.setAttribute('aria-pressed', stale ? 'true' : 'false');
  }
}

function setToggleState(selector, attr, activeValue, isTab) {
  for (const btn of document.querySelectorAll(selector)) {
    const active = btn.dataset[attr] === activeValue;
    btn.setAttribute(isTab ? 'aria-selected' : 'aria-pressed', active ? 'true' : 'false');
    if (isTab) btn.setAttribute('tabindex', active ? '0' : '-1');
  }
}

function renderSpecimenTabs(refs) {
  const isDrift = refs.state.specimen === 'drift';
  setToggleState('.specimen-tab', 'specimen', refs.state.specimen, true);
  if (refs.specimenPanelDrift) refs.specimenPanelDrift.hidden = !isDrift;
  if (refs.specimenPanelRecall) refs.specimenPanelRecall.hidden = isDrift;
}

function applyTranslations(refs) {
  const lang = refs.state.lang;
  const dict = getDict(lang);
  document.documentElement.dataset.lang = lang;
  document.documentElement.lang = lang;
  if (dict.pageTitle) document.title = dict.pageTitle;
  for (const el of document.querySelectorAll('[data-i18n]')) {
    if (dict[el.dataset.i18n] !== undefined) el.textContent = dict[el.dataset.i18n];
  }
  for (const el of document.querySelectorAll('[data-i18n-aria]')) {
    if (dict[el.dataset.i18nAria] !== undefined) el.setAttribute('aria-label', dict[el.dataset.i18nAria]);
  }
  for (const el of document.querySelectorAll('[data-i18n-title]')) {
    if (dict[el.dataset.i18nTitle] !== undefined) el.setAttribute('title', dict[el.dataset.i18nTitle]);
  }
  for (const el of document.querySelectorAll('[data-i18n-alt]')) {
    if (dict[el.dataset.i18nAlt] !== undefined) el.setAttribute('alt', dict[el.dataset.i18nAlt]);
  }
  for (const el of document.querySelectorAll('[data-i18n-label]')) {
    if (dict[el.dataset.i18nLabel] !== undefined) el.dataset.label = dict[el.dataset.i18nLabel];
  }
  renderDriftState(refs);
}

function updateCopyLabel(btn, copied, dict) {
  btn.dataset.copied = copied ? 'true' : 'false';
  const label = btn.querySelector('.copy-label');
  if (label) label.textContent = copied ? dict.copiedLabel : dict.copyLabel;
}

function setCopyTarget(btn, value, enabled) {
  btn.dataset.copyValue = value;
  btn.disabled = !enabled;
}

function renderHookVisibility(refs, result, dict) {
  const isAntigravity = refs.state.host === 'antigravity';
  const showCli = isAntigravity && result.ok;
  if (refs.hookHostNote) {
    refs.hookHostNote.hidden = showCli;
    refs.hookHostNote.textContent = isAntigravity ? dict.invalidConfigNotice : dict.hookOtherHostNote;
  }
  if (refs.hookCliPane) refs.hookCliPane.hidden = !showCli;
  const cmd = showCli ? result.data.hook.cli_command : '';
  refs.hookCliCode.textContent = cmd;
  setCopyTarget(refs.copyHookCliBtn, cmd, showCli);
}

function renderDeeplink(refs, result, dict) {
  const supported = refs.state.host === 'cursor' || refs.state.host === 'vscode';
  refs.deeplinkBtn.hidden = !supported;
  if (!supported) {
    refs.deeplinkBtn.setAttribute('href', '#palace-path-input');
    refs.deeplinkBtn.setAttribute('aria-disabled', 'true');
    refs.deeplinkNote.hidden = true;
    return;
  }
  refs.deeplinkLabel.textContent = refs.state.host === 'cursor' ? dict.deeplinkCursor : dict.deeplinkVscode;
  const ready = result.ok && !result.is_placeholder && Boolean(result.data.deeplink);
  refs.deeplinkBtn.setAttribute('href', ready ? result.data.deeplink : '#palace-path-input');
  refs.deeplinkBtn.setAttribute('aria-disabled', ready ? 'false' : 'true');
  refs.deeplinkNote.hidden = ready;
}

function renderErrorState(refs, result, dict) {
  refs.status.dataset.state = 'error';
  refs.status.textContent = dict[result.messageKey] || result.message;
  refs.pathInput.setAttribute('aria-invalid', 'true');
  refs.configHint.textContent = '—';
  refs.configFormat.textContent = '—';
  refs.configOutput.textContent = dict.invalidConfigNotice;
  refs.hostCliWrap.hidden = true;
  refs.hostCliCode.textContent = '';
  refs.localCliCode.textContent = '';
  setCopyTarget(refs.copyConfigBtn, '', false);
  setCopyTarget(refs.copyHostCliBtn, '', false);
  setCopyTarget(refs.copyLocalCliBtn, '', false);
  renderHookVisibility(refs, result, dict);
  renderDeeplink(refs, result, dict);
}

function renderSuccessState(refs, result, dict) {
  const data = result.data;
  const hasHostCli = Boolean(data.cli_command);
  refs.pathInput.setAttribute('aria-invalid', 'false');
  refs.status.dataset.state = result.is_placeholder ? 'placeholder' : 'valid';
  refs.status.textContent = result.is_placeholder ? dict.statusPlaceholder : dict.statusValid;
  refs.configHint.textContent = data.config_path_hint;
  refs.configFormat.textContent = data.config_format.toUpperCase();
  refs.configOutput.textContent = data.config_text;
  refs.hostCliWrap.hidden = !hasHostCli;
  refs.hostCliCode.textContent = data.cli_command || '';
  refs.localCliCode.textContent = result.local_generator_cli;
  setCopyTarget(refs.copyConfigBtn, data.config_text, true);
  setCopyTarget(refs.copyHostCliBtn, data.cli_command || '', hasHostCli);
  setCopyTarget(refs.copyLocalCliBtn, result.local_generator_cli, true);
  renderHookVisibility(refs, result, dict);
  renderDeeplink(refs, result, dict);
}

function renderSwitcher(refs) {
  const dict = getDict(refs.state.lang);
  refs.pathInput.placeholder = refs.state.platform === 'win32' ? dict.pathPlaceholderWin : dict.pathPlaceholderPosix;
  setToggleState('.os-btn', 'os', refs.state.platform, false);
  setToggleState('.host-tab', 'host', refs.state.host, true);
  const result = buildShowcaseHostConfig({
    host: refs.state.host, platform: refs.state.platform,
    rawInput: refs.pathInput.value, allowEmptyPlaceholder: true,
  });
  if (!result.ok) renderErrorState(refs, result, dict);
  else renderSuccessState(refs, result, dict);
}

function wireCopyButton(btn, refs, timers) {
  if (!btn) return;
  btn.addEventListener('click', async () => {
    const value = btn.dataset.copyValue || '';
    if (!value || btn.disabled || !(await copyText(value))) return;
    updateCopyLabel(btn, true, getDict(refs.state.lang));
    const prev = timers.get(btn);
    if (prev) window.clearTimeout(prev);
    timers.set(btn, window.setTimeout(() => updateCopyLabel(btn, false, getDict(refs.state.lang)), COPY_RESET_MS));
  });
}

function wireSpecimenControls(refs) {
  for (const btn of document.querySelectorAll('.specimen-tab')) {
    btn.addEventListener('click', () => {
      const next = btn.dataset.specimen;
      if (!SPECIMEN_VIEWS.includes(next)) return;
      refs.state.specimen = next;
      renderSpecimenTabs(refs);
    });
    btn.addEventListener('keydown', (event) => {
      if (event.key !== 'ArrowRight' && event.key !== 'ArrowLeft') return;
      event.preventDefault();
      const idx = SPECIMEN_VIEWS.indexOf(refs.state.specimen);
      refs.state.specimen = SPECIMEN_VIEWS[(idx + 1) % SPECIMEN_VIEWS.length];
      renderSpecimenTabs(refs);
      const nextBtn = document.querySelector(`.specimen-tab[data-specimen="${refs.state.specimen}"]`);
      if (nextBtn) nextBtn.focus();
    });
  }
  if (refs.simulateDriftBtn) {
    refs.simulateDriftBtn.addEventListener('click', () => {
      refs.state.drift = refs.state.drift === 'fresh' ? 'stale' : 'fresh';
      renderDriftState(refs);
    });
  }
}

function wireHostControls(refs) {
  for (const btn of document.querySelectorAll('.os-btn')) {
    btn.addEventListener('click', () => {
      const os = btn.dataset.os;
      if (os !== 'win32' && os !== 'darwin' && os !== 'linux') return;
      refs.state.platform = os;
      renderSwitcher(refs);
    });
  }
  for (const btn of document.querySelectorAll('.host-tab')) {
    btn.addEventListener('click', () => {
      refs.state.host = btn.dataset.host || 'cursor';
      renderSwitcher(refs);
    });
  }
  const tablist = document.getElementById('host-tablist');
  if (!tablist) return;
  tablist.addEventListener('keydown', (event) => {
    const idx = MCP_CONFIG_HOSTS.indexOf(refs.state.host);
    const map = { ArrowRight: (idx + 1) % 8, ArrowLeft: (idx + 7) % 8, Home: 0, End: 7 };
    if (map[event.key] === undefined) return;
    event.preventDefault();
    refs.state.host = MCP_CONFIG_HOSTS[map[event.key]];
    renderSwitcher(refs);
    const nextBtn = tablist.querySelector(`[data-host="${refs.state.host}"]`);
    if (nextBtn) nextBtn.focus();
  });
}

function wireHeaderControls(refs) {
  for (const btn of document.querySelectorAll('.theme-btn')) {
    btn.addEventListener('click', () => {
      const mode = btn.dataset.themeChoice;
      if (mode !== 'system' && mode !== 'dark' && mode !== 'light') return;
      refs.state.themeMode = mode;
      document.documentElement.dataset.themeMode = mode;
      document.documentElement.dataset.theme = resolveEffectiveTheme(mode);
      writeStorage(THEME_KEY, mode);
      setToggleState('.theme-btn', 'themeChoice', mode, false);
    });
  }
  for (const btn of document.querySelectorAll('.lang-btn')) {
    btn.addEventListener('click', () => {
      const lang = btn.dataset.langChoice;
      if (lang !== 'en' && lang !== 'zh-CN') return;
      refs.state.lang = lang;
      writeStorage(LANG_KEY, lang);
      applyTranslations(refs);
      setToggleState('.lang-btn', 'langChoice', lang, false);
      renderSwitcher(refs);
    });
  }
}

function wirePathAndActions(refs, timers) {
  refs.pathInput.addEventListener('input', () => renderSwitcher(refs));
  refs.fillBtn.addEventListener('click', () => {
    refs.pathInput.value = DEFAULT_PLACEHOLDER_PATHS[refs.state.platform];
    refs.pathInput.focus();
    renderSwitcher(refs);
  });
  refs.clearBtn.addEventListener('click', () => {
    refs.pathInput.value = '';
    refs.pathInput.focus();
    renderSwitcher(refs);
  });
  refs.deeplinkBtn.addEventListener('click', (event) => {
    if (refs.deeplinkBtn.getAttribute('aria-disabled') === 'true') {
      event.preventDefault();
      refs.pathInput.focus();
    }
  });
  const copyBtns = [
    refs.copyInitBtn, refs.copyReproBtn, refs.copyConfigBtn,
    refs.copyHostCliBtn, refs.copyLocalCliBtn, refs.copyHookCliBtn,
  ];
  for (const btn of copyBtns) wireCopyButton(btn, refs, timers);
}

function collectRefs() {
  const root = document.documentElement;
  const byId = (id) => document.getElementById(id);
  return {
    state: {
      themeMode: root.dataset.themeMode || 'system',
      lang: root.dataset.lang === 'zh-CN' ? 'zh-CN' : 'en',
      platform: detectInitialPlatform(), host: 'cursor', specimen: 'drift', drift: 'fresh',
    },
    specimenPlate: byId('specimen-plate'),
    specimenPanelDrift: byId('specimen-panel-drift'),
    specimenPanelRecall: byId('specimen-panel-recall'),
    driftStatusText: byId('drift-status-text'), driftHashText: byId('drift-hash-text'),
    simulateDriftBtn: byId('simulate-drift-btn'),
    copyInitBtn: byId('copy-init-btn'), copyReproBtn: byId('copy-repro-btn'),
    pathInput: byId('palace-path-input'), fillBtn: byId('fill-placeholder-btn'),
    clearBtn: byId('clear-path-btn'), status: byId('path-status'),
    configHint: byId('config-path-hint'), configFormat: byId('config-format-badge'),
    configOutput: byId('config-output'), copyConfigBtn: byId('copy-config-btn'),
    hostCliWrap: byId('host-cli-wrap'), hostCliCode: byId('host-cli-code'),
    copyHostCliBtn: byId('copy-host-cli-btn'), localCliCode: byId('local-cli-code'),
    copyLocalCliBtn: byId('copy-local-cli-btn'),
    hookHostNote: byId('hook-host-note'), hookCliPane: byId('hook-cli-pane'),
    hookCliCode: byId('hook-cli-code'), copyHookCliBtn: byId('copy-hook-cli-btn'),
    deeplinkBtn: byId('deeplink-btn'), deeplinkLabel: byId('deeplink-label'),
    deeplinkNote: byId('deeplink-note'),
  };
}

function boot() {
  const refs = collectRefs();
  const timers = new WeakMap();
  applyTranslations(refs);
  setToggleState('.theme-btn', 'themeChoice', refs.state.themeMode, false);
  setToggleState('.lang-btn', 'langChoice', refs.state.lang, false);
  renderSpecimenTabs(refs);
  wireHeaderControls(refs);
  wireSpecimenControls(refs);
  wireHostControls(refs);
  wirePathAndActions(refs, timers);
  renderSwitcher(refs);
}

boot();
