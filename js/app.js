// Application entry: coordinates Simulator mode, Visualizer mode (measured + sim),
// full JSON backup/import, KPI summaries, mobile drawers, and theme reactivity.

import { OFFICIAL_RESULTS } from './course-data.js';
import { simulateRace } from './physics.js';
import { getPresetById, listPresets, normalizePresetParams } from './presets.js';
import { adaptSimRun, adaptMeasuredRun } from './run-adapter.js';
import {
  downloadFullBackupJson,
  parseBackupPayload,
  applyBackupImport,
} from './backup.js';
import { formatTime, formatDelta, escapeHtml, shortenLabel } from './format.js';
import { bindHorizontalScrollLock } from './scroll-lock.js';
import { initTheme, getNextThemeMode } from './theme.js';
import { createControls } from './features/controls.js';
import { createProfileTab, createProfileView } from './features/profile.js';
import { createCompareTab, createValueSimCache } from './features/compare.js';
import { createWeightTab } from './features/weight.js';
import { createSavedTab } from './features/saved.js';
import { createMeasuredPanel } from './features/measured-panel.js';

const initialPreset = getPresetById('ev_2026');

const state = {
  appMode: 'simulate', // 'simulate' | 'visualize'
  simTab: 'profile',   // 'profile' | 'weight' | 'saved'
  vizTab: 'profile',   // 'profile' | 'compare'
  vizSource: 'measured_draft', // 'measured_draft' | 'measured:<id>' | 'current' | 'preset:<id>' | 'saved:<id>'
  activePresetId: initialPreset.id,
  params: initialPreset.params,
  simResult: null,
  visualSimRun: null,
  pendingImport: null,
};

const vizSimCache = createValueSimCache(12);
const getOfficialResult = () => OFFICIAL_RESULTS[state.params.officialResultId] || null;

// --- Simulator Mode Features ---
const simProfileTab = createProfileTab({
  getVisualRun: () => state.visualSimRun,
  getSimResult: () => state.simResult,
  getActivePresetId: () => state.activePresetId,
});

const weightTab = createWeightTab({
  getParams: () => state.params,
  getOfficialResult,
});

const savedTab = createSavedTab({
  getParams: () => state.params,
  getSimResult: () => state.simResult,
  getActivePresetId: () => state.activePresetId,
  onLoadParams(restored) {
    if (getPresetById(restored.presetId)) {
      state.activePresetId = restored.presetId;
    }
    state.params = restored;
    controls.syncFromParams({ clearFeedback: true });
    recomputeAndRender();
    setControlsDrawerOpen(false);
  },
  onCompareRun(runId) {
    compareTab.addSavedRun(runId);
    switchMode('visualize', 'compare');
  },
  onRunsChanged() {
    if (state.appMode === 'simulate' && state.simTab === 'saved') savedTab.render();
    refreshVisualizerSources();
    if (state.appMode === 'visualize' && state.vizTab === 'compare') compareTab.refreshControls();
  },
});

const controls = createControls({
  getParams: () => state.params,
  getActivePresetId: () => state.activePresetId,
  getOfficialResult,
  setParams: next => { state.params = next; },
  setActivePresetId: id => { state.activePresetId = id; },
  onParamsChanged: ({ defer = false } = {}) => scheduleRecompute(defer),
  onPresetsChanged: () => {
    refreshVisualizerSources();
    if (state.appMode === 'visualize' && state.vizTab === 'compare') compareTab.render();
  },
});

// --- Visualizer Mode Features ---
const measuredPanel = createMeasuredPanel({
  onDraftChanged() {
    refreshVisualizerSources();
    if (state.appMode === 'visualize') {
      renderVisualizeActiveView();
    }
    updateFabMeta();
  },
  onRunsChanged() {
    refreshVisualizerSources();
    if (state.appMode === 'visualize') {
      renderVisualizeActiveView();
    }
  },
  onCompareMeasured(measuredId, lapIdx) {
    compareTab.compareMeasuredWithCurrent(measuredId, lapIdx);
    switchVizTab('compare');
    setControlsDrawerOpen(false);
  },
  onEditLapChanged(lapIdx) {
    if (state.vizSource === 'measured_draft' || state.vizSource === `measured:${measuredPanel.getActiveId()}`) {
      vizProfileView.setActiveLap(lapIdx);
    }
  },
});

function resolveVizProfileRun() {
  const key = state.vizSource;
  if (key === 'measured_draft') {
    return adaptMeasuredRun(measuredPanel.getDraft());
  }
  if (key.startsWith('measured:')) {
    const id = key.slice('measured:'.length);
    const activeId = measuredPanel.getActiveId();
    if (activeId && activeId === id) {
      return adaptMeasuredRun(measuredPanel.getDraft());
    }
    const found = measuredPanel.getRuns().find(r => r.id === id);
    if (found) return adaptMeasuredRun(found);
    state.vizSource = 'measured_draft';
    return adaptMeasuredRun(measuredPanel.getDraft());
  }
  if (key === 'current') {
    return state.visualSimRun;
  }
  if (key.startsWith('preset:')) {
    const preset = getPresetById(key.slice('preset:'.length));
    if (preset) {
      const adapted = vizSimCache.get(preset.params);
      return { ...adapted, id: preset.id, name: preset.name };
    }
  }
  if (key.startsWith('saved:')) {
    const run = savedTab.getRuns().find(r => r.id === key.slice('saved:'.length));
    if (run) {
      const params = normalizePresetParams(run.params, run.params?.presetId);
      const adapted = vizSimCache.get(params);
      return { ...adapted, id: run.id, name: run.name };
    }
  }
  state.vizSource = 'measured_draft';
  return adaptMeasuredRun(measuredPanel.getDraft());
}

const vizProfileView = createProfileView({
  getRun: resolveVizProfileRun,
  getExportName: run => run.name || run.id || 'visual',
  ids: {
    lapSelector: 'viz-lap-selector',
    metricSelector: 'viz-metric-selector',
    mapCanvas: 'viz-canvas-map',
    telemetryCanvas: 'viz-canvas-telemetry',
    tooltip: 'viz-tooltip-profile',
    detailBar: 'viz-lap-detail-bar',
    thCpSelected: 'viz-th-cp-selected',
    tbodyCheckpoints: 'viz-tbody-checkpoints',
    thSecSelected: 'viz-th-sec-selected',
    tbodySectors: 'viz-tbody-sectors',
    btnExportTelCsv: 'btn-viz-export-csv',
    btnExportCpCsv: 'btn-viz-export-cp-csv',
  },
  onLapChange(lapIdx) {
    if (state.vizSource === 'measured_draft' || state.vizSource === `measured:${measuredPanel.getActiveId()}`) {
      measuredPanel.setEditLap(lapIdx);
    }
  },
});

const compareTab = createCompareTab({
  getParams: () => state.params,
  getVisualSimRun: () => state.visualSimRun,
  getSimResult: () => state.simResult,
  getSavedRuns: () => savedTab.getRuns(),
  getMeasuredRuns: () => measuredPanel.getRuns(),
  getActiveLap: () => (state.appMode === 'visualize' ? vizProfileView.getActiveLap() : simProfileTab.getActiveLap()),
});

// --- Summaries & UI Helpers ---
function renderSimSummary() {
  const sim = state.simResult;
  if (!sim) return;
  const off = getOfficialResult();

  const totalEl = document.getElementById('kpi-total');
  totalEl.textContent = sim.totalStr;
  totalEl.classList.toggle('dnf', !sim.allFinished);

  const diffEl = document.getElementById('kpi-official-diff');
  if (off) {
    if (sim.allFinished && off.totalSec) {
      const diff = sim.totalSec - off.totalSec;
      diffEl.innerHTML =
        `公式(${off.totalStr})比: <strong class="${diff <= 0 ? 'text-good' : 'text-danger'}">${formatDelta(diff)}</strong>`;
    } else {
      diffEl.textContent = `公式実績: ${off.totalStr}`;
    }
  } else {
    diffEl.textContent = '';
  }

  const ordLabels = ['1st', '2nd', '3rd'];
  document.getElementById('kpi-laps').innerHTML = sim.attacks
    .map((a, idx) => {
      const offLap = off?.attacks[idx];
      const simText = a.finished ? formatTime(a.timeSec) : `${a.distM}m 未完走`;
      const offHint = offLap ? ` (公式 ${offLap.finished ? offLap.timeStr : `${offLap.distM}m`})` : '';
      return `
        <div class="lap-row">
          <span class="lap-tag">${ordLabels[idx]}</span>
          <span class="lap-time ${a.finished ? '' : 'text-danger'}">${simText}</span>
          <span class="lap-ah">${a.lapAh.toFixed(2)}Ah${offHint}</span>
        </div>
      `;
    })
    .join('');

  document.getElementById('kpi-batt').textContent = `${sim.totalUsedAh.toFixed(2)} / ${sim.packCapAh.toFixed(2)} Ah`;
  document.getElementById('kpi-batt-sub').textContent = `最終残SOC: ${sim.finalSocPct.toFixed(1)}% (${sim.topology.label})`;

  const maxKmh = Math.max(...sim.attacks.map(a => a.maxSpeedKmh));
  document.getElementById('kpi-speed').textContent = `${sim.avgSpeedKmh.toFixed(1)} / ${maxKmh.toFixed(1)} km/h`;
  document.getElementById('kpi-speed-sub').textContent = `総消費エネルギー: ${sim.totalEnergyWh.toFixed(1)} Wh`;

  const drawerSummaryEl = document.getElementById('drawer-live-summary');
  if (drawerSummaryEl) {
    drawerSummaryEl.textContent = `${sim.totalStr} / ${sim.totalMassKg}kg / 残${sim.finalSocPct.toFixed(0)}%`;
  }
  updateFabMeta();
}

function renderVizSummary(run) {
  if (!run) return;
  const isMeas = run.kind === 'measured';

  const badgeEl = document.getElementById('viz-source-badge');
  if (badgeEl) {
    badgeEl.textContent = isMeas ? '実測データ' : 'シミュレーション';
    badgeEl.classList.toggle('pill-measured', isMeas);
  }

  const titleEl = document.getElementById('viz-kpi-title');
  if (titleEl) titleEl.textContent = isMeas ? '実測 合計タイム' : 'シミュレーション 合計タイム';

  const totalEl = document.getElementById('viz-kpi-total');
  totalEl.textContent = run.totalStr || '---';
  totalEl.classList.toggle('dnf', !run.allFinished && run.attacks.some(a => !a.finished));

  document.getElementById('viz-kpi-sub').textContent = run.conditionSummary || run.name;

  const ordLabels = ['1st', '2nd', '3rd'];
  document.getElementById('viz-kpi-laps').innerHTML = run.attacks
    .map((a, idx) => {
      const timeStr = !a.finished
        ? `${a.distM ?? 0}m 未完走`
        : (a.timeSec !== null && a.timeSec !== undefined ? formatTime(a.timeSec) : '---');
      const ahStr = a.lapAh !== null && a.lapAh !== undefined ? `${a.lapAh.toFixed(2)}Ah` : '--Ah';
      return `
        <div class="lap-row">
          <span class="lap-tag">${ordLabels[idx]}</span>
          <span class="lap-time ${a.finished ? '' : 'text-danger'}">${timeStr}</span>
          <span class="lap-ah">${ahStr}</span>
        </div>
      `;
    })
    .join('');

  const ahEl = document.getElementById('viz-kpi-ah');
  const ahSubEl = document.getElementById('viz-kpi-ah-sub');
  if (run.totalUsedAh !== null && run.totalUsedAh !== undefined) {
    ahEl.textContent = run.packCapAh
      ? `${run.totalUsedAh.toFixed(2)} / ${run.packCapAh.toFixed(2)} Ah`
      : `${run.totalUsedAh.toFixed(3)} Ah`;
  } else {
    ahEl.textContent = '--- Ah';
  }
  if (run.finalSocPct !== null && run.finalSocPct !== undefined) {
    ahSubEl.textContent = `最終残SOC: ${run.finalSocPct.toFixed(1)}% (${run.topology?.label || ''})`;
  } else {
    ahSubEl.textContent = run.topology ? `配列: ${run.topology.label}` : '3アタック実測合計';
  }

  const maxSpeeds = run.attacks.map(a => a.maxSpeedKmh).filter(v => v !== null && v !== undefined);
  const maxKmh = maxSpeeds.length ? Math.max(...maxSpeeds) : null;
  const avgStr = run.avgSpeedKmh !== null && run.avgSpeedKmh !== undefined ? run.avgSpeedKmh.toFixed(1) : '--';
  const maxStr = maxKmh !== null ? maxKmh.toFixed(1) : '--';
  document.getElementById('viz-kpi-speed').textContent =
    avgStr === '--' && maxStr === '--' ? '--- km/h' : `${avgStr} / ${maxStr} km/h`;
  document.getElementById('viz-kpi-speed-sub').textContent = run.totalEnergyWh !== null && run.totalEnergyWh !== undefined
    ? `総消費エネルギー: ${run.totalEnergyWh.toFixed(1)} Wh`
    : '計測地点ベース実測';

  const measDrawerEl = document.getElementById('drawer-meas-summary');
  if (measDrawerEl) {
    measDrawerEl.textContent = shortenLabel(measuredPanel.getDraft().name || '実測データ', 24);
  }
}

function refreshVisualizerSources() {
  const sel = document.getElementById('viz-source-select');
  if (!sel) return;
  const draft = measuredPanel.getDraft();
  const measuredRuns = measuredPanel.getRuns();
  const { defaults, custom } = listPresets();
  const savedRuns = savedTab.getRuns();

  const makeOpt = (value, text) =>
    `<option value="${escapeHtml(value)}"${value === state.vizSource ? ' selected' : ''}>${escapeHtml(text)}</option>`;

  const groups = [
    `<optgroup label="編集中の実測データ">${makeOpt('measured_draft', `[編集中] ${draft.name || '実測データ'}`)}</optgroup>`,
  ];
  if (measuredRuns.length) {
    groups.push(
      `<optgroup label="保存済み実測データ">${measuredRuns
        .map(r => makeOpt(`measured:${r.id}`, `[実測] ${r.name}`))
        .join('')}</optgroup>`
    );
  }
  groups.push(
    `<optgroup label="シミュレーション（リアルタイム）">${makeOpt('current', '現在のシミュレーション設定')}</optgroup>`,
    `<optgroup label="デフォルトプリセット">${defaults.map(p => makeOpt(`preset:${p.id}`, p.name)).join('')}</optgroup>`
  );
  if (custom.length) {
    groups.push(
      `<optgroup label="カスタムプリセット">${custom.map(p => makeOpt(`preset:${p.id}`, p.name)).join('')}</optgroup>`
    );
  }
  if (savedRuns.length) {
    groups.push(
      `<optgroup label="保存済みシミュ結果">${savedRuns
        .map(r => makeOpt(`saved:${r.id}`, `${r.name} (${r.summary.totalMassKg}kg)`))
        .join('')}</optgroup>`
    );
  }
  sel.innerHTML = groups.join('');
}

function updateFabMeta() {
  const labelEl = document.getElementById('mobile-fab-label');
  const metaEl = document.getElementById('mobile-fab-meta');
  const fabBtn = document.getElementById('mobile-fab-controls');
  if (!labelEl || !metaEl || !fabBtn) return;

  if (state.appMode === 'visualize') {
    fabBtn.setAttribute('aria-controls', 'measured-panel');
    labelEl.textContent = '実測入力';
    metaEl.textContent = shortenLabel(measuredPanel.getDraft().name || '実測データ', 14);
  } else {
    fabBtn.setAttribute('aria-controls', 'controls-panel');
    labelEl.textContent = '条件設定';
    if (state.simResult) {
      metaEl.textContent = `${state.simResult.totalMassKg}kg · ${state.simResult.totalStr}`;
    }
  }
}

// --- Mobile Drawer ---
const MOBILE_DRAWER_QUERY = '(max-width: 1080px)';

function isMobileDrawerViewport() {
  return typeof window !== 'undefined' && typeof window.matchMedia === 'function'
    ? window.matchMedia(MOBILE_DRAWER_QUERY).matches
    : false;
}

function getActiveDrawerPanel() {
  return document.getElementById(state.appMode === 'visualize' ? 'measured-panel' : 'controls-panel');
}

function setControlsDrawerOpen(open) {
  const shouldOpen = Boolean(open) && isMobileDrawerViewport();
  const simPanel = document.getElementById('controls-panel');
  const measPanel = document.getElementById('measured-panel');
  const activePanel = getActiveDrawerPanel();
  const backdrop = document.getElementById('drawer-backdrop');
  if (!backdrop) return;

  simPanel?.classList.remove('is-open');
  measPanel?.classList.remove('is-open');
  if (shouldOpen && activePanel) {
    activePanel.classList.add('is-open');
  }

  backdrop.hidden = !shouldOpen;
  document.documentElement.classList.toggle('drawer-open', shouldOpen);
  document.body.classList.toggle('drawer-open', shouldOpen);

  const fabTrigger = document.getElementById('mobile-fab-controls');
  if (fabTrigger) fabTrigger.setAttribute('aria-expanded', String(shouldOpen));
}

// --- Mode & Tab Rendering ---
function renderSimulateActiveTab() {
  if (state.simTab === 'profile') simProfileTab.render();
  else if (state.simTab === 'weight') weightTab.render();
  else if (state.simTab === 'saved') savedTab.render();
}

function renderVisualizeActiveView() {
  refreshVisualizerSources();
  if (state.vizTab === 'profile') {
    const run = resolveVizProfileRun();
    renderVizSummary(run);
    vizProfileView.render();
  } else if (state.vizTab === 'compare') {
    compareTab.render();
  }
}

function renderActiveView() {
  if (state.appMode === 'visualize') {
    renderVisualizeActiveView();
  } else {
    renderSimulateActiveTab();
  }
}

function recomputeAndRender() {
  state.simResult = simulateRace(state.params, { recordTelemetry: true });
  const preset = getPresetById(state.activePresetId);
  state.visualSimRun = adaptSimRun(state.simResult, {
    id: state.activePresetId,
    name: preset ? preset.name : '現在の設定',
  });
  weightTab.invalidate();
  controls.updateHints();
  renderSimSummary();
  renderActiveView();
}

let pendingRaf = null;
function scheduleRecompute(defer = false) {
  if (!defer) {
    if (pendingRaf !== null) {
      cancelAnimationFrame(pendingRaf);
      pendingRaf = null;
    }
    recomputeAndRender();
    return;
  }
  if (pendingRaf !== null) return;
  pendingRaf = requestAnimationFrame(() => {
    pendingRaf = null;
    recomputeAndRender();
  });
}

function switchSimTab(tabName) {
  state.simTab = tabName;
  document.querySelectorAll('#sim-tabs-bar .tab-btn[data-sim-tab]').forEach(btn => {
    btn.classList.toggle('active', btn.dataset.simTab === tabName);
  });
  document.querySelectorAll('#sim-main > .tab-panel').forEach(panel => {
    panel.classList.toggle('active', panel.id === `sim-tab-${tabName}`);
  });
  renderSimulateActiveTab();
}

function switchVizTab(tabName) {
  state.vizTab = tabName;
  document.querySelectorAll('#viz-tabs-bar .tab-btn[data-viz-tab]').forEach(btn => {
    btn.classList.toggle('active', btn.dataset.vizTab === tabName);
  });
  document.querySelectorAll('#viz-main > .tab-panel').forEach(panel => {
    panel.classList.toggle('active', panel.id === `viz-tab-${tabName}`);
  });
  renderVisualizeActiveView();
}

function switchMode(mode, subTab = null) {
  if (mode !== 'simulate' && mode !== 'visualize') return;
  setControlsDrawerOpen(false);
  state.appMode = mode;

  document.querySelectorAll('#mode-switcher [data-app-mode]').forEach(btn => {
    const active = btn.dataset.appMode === mode;
    btn.classList.toggle('active', active);
    btn.setAttribute('aria-selected', String(active));
  });

  const isViz = mode === 'visualize';
  document.getElementById('controls-panel').hidden = isViz;
  document.getElementById('measured-panel').hidden = !isViz;
  document.getElementById('sim-main').hidden = isViz;
  document.getElementById('viz-main').hidden = !isViz;

  if (isViz && subTab) {
    switchVizTab(subTab);
  } else if (!isViz && subTab) {
    switchSimTab(subTab);
  } else {
    renderActiveView();
  }
  updateFabMeta();
}

// --- Full JSON Backup & Import UI ---
function showBackupFeedback(message, isError = false) {
  const bar = document.getElementById('backup-feedback-bar');
  const txt = document.getElementById('backup-feedback-text');
  if (!bar || !txt) return;
  txt.textContent = message;
  bar.classList.toggle('is-error', Boolean(isError));
  bar.hidden = false;
}

function hideImportBanner() {
  state.pendingImport = null;
  const banner = document.getElementById('import-banner');
  if (banner) banner.hidden = true;
}

function initBackupControls() {
  const fileInput = document.getElementById('input-backup-file');

  document.getElementById('btn-backup-export')?.addEventListener('click', () => {
    downloadFullBackupJson();
    showBackupFeedback('全データ（実測データ・カスタムプリセット・保存済みシミュ結果）をJSON出力しました。');
  });

  document.getElementById('btn-backup-import')?.addEventListener('click', () => {
    if (!fileInput) return;
    fileInput.value = '';
    fileInput.click();
  });

  fileInput?.addEventListener('change', async () => {
    const file = fileInput.files?.[0];
    if (!file) return;
    try {
      const text = await file.text();
      const parsed = parseBackupPayload(text);
      if (!parsed.ok) {
        hideImportBanner();
        showBackupFeedback(parsed.error || 'ファイルの読み込みに失敗しました。', true);
        return;
      }
      state.pendingImport = parsed;
      const parts = [];
      if (parsed.buckets.measuredRuns.present) parts.push(`実測データ ${parsed.counts.measuredRuns}件`);
      if (parsed.buckets.customPresets.present) parts.push(`カスタムプリセット ${parsed.counts.customPresets}件`);
      if (parsed.buckets.savedRuns.present) parts.push(`保存済みシミュ結果 ${parsed.counts.savedRuns}件`);

      const txtEl = document.getElementById('import-banner-text');
      const bannerEl = document.getElementById('import-banner');
      if (txtEl) {
        txtEl.innerHTML = `<strong>${escapeHtml(file.name)}</strong> を読み込みました（${escapeHtml(parts.join(' / '))}）。取り込み方法を選択してください：`;
      }
      if (bannerEl) bannerEl.hidden = false;
    } catch {
      hideImportBanner();
      showBackupFeedback('ファイルの読み取り中にエラーが発生しました。', true);
    }
  });

  const executeImport = mode => {
    if (!state.pendingImport) return;
    const result = applyBackupImport(state.pendingImport, { mode });
    const buckets = state.pendingImport.buckets;
    hideImportBanner();

    if (!result.ok) {
      showBackupFeedback(result.error || 'インポートに失敗しました。', true);
      return;
    }

    // Refresh all feature stores & UI
    controls.refreshPresets();
    savedTab.reload();
    measuredPanel.reloadFromStorage();
    refreshVisualizerSources();
    renderActiveView();

    const modeLabel = mode === 'replace' ? '上書き復元' : 'マージ取り込み';
    const detail = [];
    if (buckets.measuredRuns.present) detail.push(`実測 ${result.summary.measuredRuns.total}件`);
    if (buckets.customPresets.present) detail.push(`プリセット ${result.summary.customPresets.total}件`);
    if (buckets.savedRuns.present) detail.push(`保存結果 ${result.summary.savedRuns.total}件`);
    showBackupFeedback(`${modeLabel}が完了しました（現在: ${detail.join(' / ')}）。`);
  };

  document.getElementById('btn-import-merge')?.addEventListener('click', () => executeImport('merge'));
  document.getElementById('btn-import-replace')?.addEventListener('click', () => {
    if (!window.confirm('取り込み対象カテゴリの既存データをすべて上書きします。よろしいですか？')) return;
    executeImport('replace');
  });
  document.getElementById('btn-import-cancel')?.addEventListener('click', hideImportBanner);
  document.getElementById('btn-backup-feedback-close')?.addEventListener('click', () => {
    const bar = document.getElementById('backup-feedback-bar');
    if (bar) bar.hidden = true;
  });
}

// --- Theme Cycle Button ---
const THEME_META = Object.freeze({
  auto: {
    label: '自動',
    svg: '<circle cx="12" cy="12" r="8.5" fill="none" stroke="currentColor" stroke-width="1.9"/><path d="M12 3.5a8.5 8.5 0 0 1 0 17z" fill="currentColor"/>',
  },
  light: {
    label: 'ライト',
    svg: '<circle cx="12" cy="12" r="4" fill="none" stroke="currentColor" stroke-width="1.9"/><path d="M12 2.5v2.2M12 19.3v2.2M4.9 4.9l1.6 1.6M17.5 17.5l1.6 1.6M2.5 12h2.2M19.3 12h2.2M4.9 19.1l1.6-1.6M17.5 6.5l1.6-1.6" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round"/>',
  },
  dark: {
    label: 'ダーク',
    svg: '<path d="M20.2 14.8A8.5 8.5 0 0 1 9.2 3.8a8.5 8.5 0 1 0 11 11Z" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"/>',
  },
});

function syncThemeCycleButton(mode) {
  const btn = document.getElementById('btn-theme-cycle');
  if (!btn) return;
  const cur = THEME_META[mode] || THEME_META.auto;
  const nextKey = getNextThemeMode(mode);
  const next = THEME_META[nextKey] || THEME_META.light;
  const label = `テーマ: ${cur.label}（クリックで${next.label}に切替）`;
  btn.dataset.themeMode = mode;
  btn.setAttribute('aria-label', label);
  btn.setAttribute('title', label);
  const svg = btn.querySelector('.theme-icon');
  if (svg) svg.innerHTML = cur.svg;
}

// --- Bootstrap ---
function bootstrap() {
  const themeController = initTheme({
    onChange: ({ mode }) => {
      syncThemeCycleButton(mode);
      renderActiveView();
    },
  });
  syncThemeCycleButton(themeController.getMode());

  document.getElementById('btn-theme-cycle')?.addEventListener('click', () => {
    themeController.cycleMode();
  });

  controls.init();
  simProfileTab.init();
  measuredPanel.init();
  vizProfileView.init();
  compareTab.init();
  savedTab.init();
  initBackupControls();

  // Mode switcher (Chrome-style tabs)
  document.querySelectorAll('#mode-switcher [data-app-mode]').forEach(btn => {
    btn.addEventListener('click', () => switchMode(btn.dataset.appMode));
  });

  // Simulate tabs
  document.querySelectorAll('#sim-tabs-bar .tab-btn[data-sim-tab]').forEach(btn => {
    btn.addEventListener('click', () => {
      switchSimTab(btn.dataset.simTab);
      btn.scrollIntoView({ behavior: 'smooth', inline: 'nearest', block: 'nearest' });
    });
  });

  document.getElementById('btn-goto-visualize-compare')?.addEventListener('click', () => {
    switchMode('visualize', 'compare');
  });

  // Visualize tabs
  document.querySelectorAll('#viz-tabs-bar .tab-btn[data-viz-tab]').forEach(btn => {
    btn.addEventListener('click', () => {
      switchVizTab(btn.dataset.vizTab);
      btn.scrollIntoView({ behavior: 'smooth', inline: 'nearest', block: 'nearest' });
    });
  });

  document.getElementById('viz-source-select')?.addEventListener('change', e => {
    state.vizSource = e.target.value;
    renderVisualizeActiveView();
  });

  document.getElementById('btn-viz-add-compare')?.addEventListener('click', () => {
    const lap = vizProfileView.getActiveLap();
    let srcKey = state.vizSource;
    if (srcKey === 'measured_draft') {
      const savedId = measuredPanel.getActiveId();
      if (savedId) {
        srcKey = `measured:${savedId}`;
      } else {
        document.getElementById('btn-meas-save')?.click();
        const nextId = measuredPanel.getActiveId();
        if (!nextId) return;
        srcKey = `measured:${nextId}`;
      }
    }
    compareTab.addSourceSeries(srcKey, lap);
    switchVizTab('compare');
  });

  // Horizontal scroll locks
  document.querySelectorAll('.table-wrap').forEach(wrap => {
    bindHorizontalScrollLock(wrap, { lockTouch: true, lockWheel: true });
  });
  document.querySelectorAll('.tabs-bar').forEach(bar => {
    bindHorizontalScrollLock(bar, { lockTouch: false, lockWheel: true });
  });

  // Mobile drawer triggers
  document.getElementById('mobile-fab-controls')?.addEventListener('click', () => setControlsDrawerOpen(true));
  document.getElementById('btn-close-controls')?.addEventListener('click', () => setControlsDrawerOpen(false));
  document.getElementById('btn-close-measured')?.addEventListener('click', () => setControlsDrawerOpen(false));
  document.getElementById('drawer-backdrop')?.addEventListener('click', () => setControlsDrawerOpen(false));
  document.addEventListener('keydown', e => {
    if (e.key === 'Escape') setControlsDrawerOpen(false);
  });

  let resizeTimer = null;
  window.addEventListener('resize', () => {
    if (!isMobileDrawerViewport()) {
      setControlsDrawerOpen(false);
    }
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(() => renderActiveView(), 120);
  });

  recomputeAndRender();
}

bootstrap();
