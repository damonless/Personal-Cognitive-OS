export const SPECIMEN_VIEWS = Object.freeze([
  'cross-host',
  'ast-drift',
  'failure-recall',
  'gate-exit',
]);

const SANDBOX_HOSTS = Object.freeze(['cursor', 'claude-code', 'codex']);
const SANDBOX_LAYERS = Object.freeze(['l0', 'l1', 'l2']);
const SANDBOX_GATE_MODES = Object.freeze(['secret', 'exit']);

const HOST_META_KEYS = Object.freeze({
  cursor: 'sbCrossMetaCursor',
  'claude-code': 'sbCrossMetaClaude',
  codex: 'sbCrossMetaCodex',
});

const LAYER_PAYLOAD_KEYS = Object.freeze({
  l0: 'sbCrossPayloadL0',
  l1: 'sbCrossPayloadL1',
  l2: 'sbCrossPayloadL2',
});

function setPressedOrSelected(selector, attr, activeValue, isTab) {
  for (const btn of document.querySelectorAll(selector)) {
    const active = btn.dataset[attr] === activeValue;
    btn.setAttribute(isTab ? 'aria-selected' : 'aria-pressed', active ? 'true' : 'false');
    if (isTab) btn.setAttribute('tabindex', active ? '0' : '-1');
  }
}

export function renderCrossHostState(refs, dict) {
  const host = refs.state.sbHost;
  const layer = refs.state.sbLayer;
  if (refs.specimenPlate) {
    refs.specimenPlate.dataset.sbHost = host;
    refs.specimenPlate.dataset.sbLayer = layer;
  }
  setPressedOrSelected('.sb-host-btn', 'sbHost', host, false);
  setPressedOrSelected('.sb-layer-btn', 'sbLayer', layer, false);
  if (refs.sbHostConfigMeta) refs.sbHostConfigMeta.textContent = dict[HOST_META_KEYS[host]];
  if (refs.sbCrossPayload) refs.sbCrossPayload.textContent = dict[LAYER_PAYLOAD_KEYS[layer]];
  for (const card of document.querySelectorAll('.disclosure-step')) {
    card.dataset.active = card.dataset.step === layer ? 'true' : 'false';
  }
}

export function renderDriftState(refs, dict) {
  const stale = refs.state.drift === 'stale';
  if (refs.specimenPlate) refs.specimenPlate.dataset.drift = refs.state.drift;
  if (refs.driftStatusText) refs.driftStatusText.textContent = stale ? dict.driftBadgeStale : dict.driftBadgeFresh;
  if (refs.driftHashText) refs.driftHashText.textContent = stale ? dict.driftHashStale : dict.driftHashFresh;
  if (refs.simulateDriftBtn) {
    refs.simulateDriftBtn.textContent = stale ? dict.driftBtnReset : dict.driftBtnSimulate;
    refs.simulateDriftBtn.setAttribute('aria-pressed', stale ? 'true' : 'false');
  }
}

export function renderFailureRecallState(refs, dict) {
  const active = refs.state.recallActive;
  if (refs.specimenPlate) refs.specimenPlate.dataset.recall = active ? 'recalled' : 'idle';
  if (refs.sbRecallStatus) refs.sbRecallStatus.textContent = active ? dict.sbRecallActive : dict.sbRecallIdle;
  if (refs.sbRecallOutput) refs.sbRecallOutput.textContent = active ? dict.sbRecallOutActive : dict.sbRecallOutIdle;
  if (refs.simulateRecallBtn) {
    refs.simulateRecallBtn.textContent = active ? dict.sbRecallBtnReset : dict.sbRecallBtnRun;
    refs.simulateRecallBtn.setAttribute('aria-pressed', active ? 'true' : 'false');
  }
}

export function renderGateExitState(refs, dict) {
  const isSecret = refs.state.gateMode === 'secret';
  const active = refs.state.gateActive;
  if (refs.specimenPlate) {
    refs.specimenPlate.dataset.gateMode = refs.state.gateMode;
    refs.specimenPlate.dataset.gateRun = active ? 'active' : 'idle';
  }
  setPressedOrSelected('.sb-gate-mode-btn', 'sbGateMode', refs.state.gateMode, false);
  const statusKey = isSecret
    ? (active ? 'sbGateActiveSecret' : 'sbGateIdleSecret')
    : (active ? 'sbGateActiveExit' : 'sbGateIdleExit');
  const payloadKey = isSecret
    ? (active ? 'sbGatePayloadSecretActive' : 'sbGatePayloadSecretIdle')
    : (active ? 'sbGatePayloadExitActive' : 'sbGatePayloadExitIdle');
  const btnKey = isSecret
    ? (active ? 'sbGateBtnSecretReset' : 'sbGateBtnSecretRun')
    : (active ? 'sbGateBtnExitReset' : 'sbGateBtnExitRun');
  if (refs.sbGateStatus) refs.sbGateStatus.textContent = dict[statusKey];
  if (refs.sbGateOutput) refs.sbGateOutput.textContent = dict[payloadKey];
  if (refs.sbGateNote) refs.sbGateNote.textContent = isSecret ? dict.sbGateNoteSecret : dict.sbGateNoteExit;
  if (refs.runGateBtn) {
    refs.runGateBtn.textContent = dict[btnKey];
    refs.runGateBtn.setAttribute('aria-pressed', active ? 'true' : 'false');
  }
}

export function renderSpecimenTabs(refs) {
  setPressedOrSelected('.specimen-tab', 'specimen', refs.state.specimen, true);
  for (const [view, panel] of Object.entries(refs.specimenPanels)) {
    if (panel) panel.hidden = view !== refs.state.specimen;
  }
}

export function renderAllSandboxStates(refs, dict) {
  renderCrossHostState(refs, dict);
  renderDriftState(refs, dict);
  renderFailureRecallState(refs, dict);
  renderGateExitState(refs, dict);
}

function wireSpecimenTabKeys(refs) {
  const tablist = document.getElementById('specimen-tablist');
  if (!tablist) return;
  tablist.addEventListener('keydown', (event) => {
    const idx = SPECIMEN_VIEWS.indexOf(refs.state.specimen);
    const len = SPECIMEN_VIEWS.length;
    const map = { ArrowRight: (idx + 1) % len, ArrowLeft: (idx + len - 1) % len, Home: 0, End: len - 1 };
    if (map[event.key] === undefined) return;
    event.preventDefault();
    refs.state.specimen = SPECIMEN_VIEWS[map[event.key]];
    renderSpecimenTabs(refs);
    const nextBtn = tablist.querySelector(`.specimen-tab[data-specimen="${refs.state.specimen}"]`);
    if (nextBtn) nextBtn.focus();
  });
}

function wireActControls(refs, getDict) {
  for (const btn of document.querySelectorAll('.sb-host-btn')) {
    btn.addEventListener('click', () => {
      const next = btn.dataset.sbHost;
      if (!SANDBOX_HOSTS.includes(next)) return;
      refs.state.sbHost = next;
      renderCrossHostState(refs, getDict(refs.state.lang));
    });
  }
  for (const btn of document.querySelectorAll('.sb-layer-btn')) {
    btn.addEventListener('click', () => {
      const next = btn.dataset.sbLayer;
      if (!SANDBOX_LAYERS.includes(next)) return;
      refs.state.sbLayer = next;
      renderCrossHostState(refs, getDict(refs.state.lang));
    });
  }
  for (const btn of document.querySelectorAll('.sb-gate-mode-btn')) {
    btn.addEventListener('click', () => {
      const next = btn.dataset.sbGateMode;
      if (!SANDBOX_GATE_MODES.includes(next)) return;
      refs.state.gateMode = next;
      refs.state.gateActive = false;
      renderGateExitState(refs, getDict(refs.state.lang));
    });
  }
}

export function wireSandboxControls(refs, getDict) {
  for (const btn of document.querySelectorAll('.specimen-tab')) {
    btn.addEventListener('click', () => {
      const next = btn.dataset.specimen;
      if (!SPECIMEN_VIEWS.includes(next)) return;
      refs.state.specimen = next;
      renderSpecimenTabs(refs);
    });
  }
  wireSpecimenTabKeys(refs);
  wireActControls(refs, getDict);
  if (refs.simulateDriftBtn) {
    refs.simulateDriftBtn.addEventListener('click', () => {
      refs.state.drift = refs.state.drift === 'fresh' ? 'stale' : 'fresh';
      renderDriftState(refs, getDict(refs.state.lang));
    });
  }
  if (refs.simulateRecallBtn) {
    refs.simulateRecallBtn.addEventListener('click', () => {
      refs.state.recallActive = !refs.state.recallActive;
      renderFailureRecallState(refs, getDict(refs.state.lang));
    });
  }
  if (refs.runGateBtn) {
    refs.runGateBtn.addEventListener('click', () => {
      refs.state.gateActive = !refs.state.gateActive;
      renderGateExitState(refs, getDict(refs.state.lang));
    });
  }
}

export function collectSandboxRefs(byId) {
  return {
    specimenPlate: byId('specimen-plate'),
    specimenPanels: {
      'cross-host': byId('specimen-panel-cross-host'),
      'ast-drift': byId('specimen-panel-ast-drift'),
      'failure-recall': byId('specimen-panel-failure-recall'),
      'gate-exit': byId('specimen-panel-gate-exit'),
    },
    sbHostConfigMeta: byId('sb-host-config-meta'),
    sbCrossPayload: byId('sb-cross-payload'),
    driftStatusText: byId('drift-status-text'),
    driftHashText: byId('drift-hash-text'),
    simulateDriftBtn: byId('simulate-drift-btn'),
    sbRecallStatus: byId('sb-recall-status'),
    sbRecallOutput: byId('sb-recall-output'),
    simulateRecallBtn: byId('simulate-recall-btn'),
    sbGateStatus: byId('sb-gate-status'),
    sbGateOutput: byId('sb-gate-output'),
    sbGateNote: byId('sb-gate-note'),
    runGateBtn: byId('run-gate-btn'),
  };
}
