// Application entry: VSCode-style workspace combining a Primary Sidebar (Data Creation:
// Simulate | Measured Input) with a unified Main Visualizer (Profile | Graph Compare |
// Weight Sensitivity | Saved Data Manager) sharing one consistent Source Picker UI.

import { OFFICIAL_RESULTS } from './course-data.js';
import { simulateRace } from './physics.js';
import { getPresetById, normalizePresetParams } from './presets.js';
import { adaptSimRun, adaptMeasuredRun } from './run-adapter.js';
import {
  LIVE_SIM_KEY,
  LIVE_MEASURED_KEY,
  normalizeSourceKey,
  getSourceKindMeta,
  buildDataSourceOptionsHtml,
} from './source-picker.js';
import {
  downloadFullBackupJson,
  parseBackupPayload,
  applyBackupImport,
} from './backup.js';
import { formatTime, formatDelta, escapeHtml, shortenLabel } from './format.js';
import { bindHorizontalScrollLock } from './scroll-lock.js';
import { initTheme, getNextThemeMode } from './theme.js';
import { createControls } from './features/controls.js';
import { createProfileTab } from './features/profile.js';
import { createCompareTab, createValueSimCache } from './features/compare.js';
import { createWeightTab } from './features/weight.js';
import { createSavedTab } from './features/saved.js';
import { createMeasuredPanel } from './features/measured-panel.js';

const initialPreset = getPresetById('ev_2026');

const state = {
  sidebarTab: 'sim',         // 'sim' | 'measured'
  sidebarCollapsed: false,   // desktop collapse toggle
  mainTab: 'profile',        // 'profile' | 'compare' | 'weight' | 'saved'
  profileSource: LIVE_SIM_KEY,
  weightSource: LIVE_SIM_KEY,
  activePresetId: initialPreset.id,
  params: initialPreset.params,
  simDraftName: '',
  simResult: null,
  visualSimRun: null,
  pendingImport: null,
};

const savedSimCache = createValueSimCache(12);

const getOfficialResultForParams = params => OFFICIAL_RESULTS[params?.officialResultId] || null;
const getLiveOfficialResult = () => getOfficialResultForParams(state.params);

// --- Source Resolution ---
function resolveProfileVisualRun() {
  const key = normalizeSourceKey(state.profileSource);
  if (key === LIVE_SIM_KEY) {
    return state.visualSimRun;
  }
  if (key === LIVE_MEASURED_KEY) {
    return adaptMeasuredRun(measuredPanel.getDraft());
  }
  if (key.startsWith('measured:')) {
    const id = key.slice('measured:'.length);
    const found = measuredPanel.getRuns().find(r => r.id === id);
    if (found) return adaptMeasuredRun(found);
  }
  if (key.startsWith('saved:')) {
    const id = key.slice('saved:'.length);
    const run = savedTab.getRuns().find(r => r.id === id);
    if (run) {
      const params = normalizePresetParams(run.params, run.params?.presetId);
      const adapted = savedSimCache.get(params);
      return { ...adapted, id: run.id, name: run.name };
    }
  }
  state.profileSource = LIVE_SIM_KEY;
  return state.visualSimRun;
}

function resolveWeightTargetParams() {
  const key = normalizeSourceKey(state.weightSource);
  if (key === LIVE_SIM_KEY) {
    return { key: LIVE_SIM_KEY, label: '作成中（シミュレート）', params: state.params };
  }
  if (key.startsWith('saved:')) {
    const id = key.slice('saved:'.length);
    const run = savedTab.getRuns().find(r => r.id === id);
    if (run) {
      return {
        key,
        label: run.name,
        params: normalizePresetParams(run.params, run.params?.presetId),
      };
    }
  }
  state.weightSource = LIVE_SIM_KEY;
  return { key: LIVE_SIM_KEY, label: '作成中（シミュレート）', params: state.params };
}

// --- Feature Controllers ---
const controls = createControls({
  getParams: () => state.params,
  getActivePresetId: () => state.activePresetId,
  getOfficialResult: getLiveOfficialResult,
  setParams: next => { state.params = next; },
  setActivePresetId: id => { state.activePresetId = id; },
  onParamsChanged: ({ defer = false } = {}) => scheduleRecompute(defer),
  onPresetsChanged: () => {},
});

const measuredPanel = createMeasuredPanel({
  onDraftChanged() {
    refreshSourcePickers();
    updateSidebarHeaderStatus();
    if (state.sidebarTab === 'measured') {
      syncSidebarSaveFooter({ syncInputValue: false });
    }
    if (state.mainTab === 'profile' && state.profileSource === LIVE_MEASURED_KEY) {
      renderProfileTabView();
    } else if (state.mainTab === 'compare') {
      compareTab.render();
    }
  },
  onRunsChanged() {
    savedTab.updateBadge();
    refreshSourcePickers();
    renderActiveMainTab();
    if (state.sidebarTab === 'measured') {
      syncSidebarSaveFooter({ syncInputValue: true });
    }
  },
  onStatusChanged() {
    if (state.sidebarTab === 'measured') {
      syncSidebarSaveFooter({ syncInputValue: false });
    }
  },
  onFeedback(text, isError) {
    setSidebarSaveFeedback(text, isError);
  },
  onEditLapChanged(lapIdx) {
    if (state.profileSource === LIVE_MEASURED_KEY) {
      profileTab.setActiveLap(lapIdx);
    }
  },
});

const profileTab = createProfileTab({
  getVisualRun: resolveProfileVisualRun,
  getSimResult: () => state.simResult,
  getActivePresetId: () => state.activePresetId,
  onLapChange(lapIdx) {
    if (state.profileSource === LIVE_MEASURED_KEY) {
      measuredPanel.setEditLap(lapIdx);
    }
  },
});

const compareTab = createCompareTab({
  getVisualSimRun: () => state.visualSimRun,
  getSimResult: () => state.simResult,
  getMeasuredDraft: () => measuredPanel.getDraft(),
  getSavedRuns: () => savedTab.getRuns(),
  getMeasuredRuns: () => measuredPanel.getRuns(),
  getActiveLap: () => profileTab.getActiveLap(),
});

const weightTab = createWeightTab({
  getTargetParams: () => resolveWeightTargetParams().params,
  getOfficialResult: params => getOfficialResultForParams(params),
});

const savedTab = createSavedTab({
  getParams: () => state.params,
  getSimResult: () => state.simResult,
  getActivePresetId: () => state.activePresetId,
  getMeasuredRuns: () => measuredPanel.getRuns(),
  onViewSource(sourceKey) {
    state.profileSource = normalizeSourceKey(sourceKey);
    switchMainTab('profile');
    setMobileDrawerOpen(false);
  },
  onLoadParams(restored, name) {
    if (getPresetById(restored.presetId)) {
      state.activePresetId = restored.presetId;
    }
    state.params = restored;
    state.simDraftName = name || '';
    controls.syncFromParams({ clearFeedback: true });
    switchSidebarTab('sim');
    setSidebarSaveFeedback(`「${name}」の条件をサイドバーに復元しました`);
    recomputeAndRender();
    if (isMobileDrawerViewport()) setMobileDrawerOpen(true);
    else if (state.sidebarCollapsed) setDesktopSidebarCollapsed(false);
  },
  onCompareRun(runId) {
    compareTab.addSavedRun(runId);
    switchMainTab('compare');
  },
  onEditMeasured(id) {
    measuredPanel.selectRunById(id);
    switchSidebarTab('measured');
    syncSidebarSaveFooter({ syncInputValue: true });
    if (isMobileDrawerViewport()) setMobileDrawerOpen(true);
    else if (state.sidebarCollapsed) setDesktopSidebarCollapsed(false);
  },
  onCompareMeasured(id) {
    compareTab.addSourceSeries(`measured:${id}`, profileTab.getActiveLap());
    switchMainTab('compare');
  },
  onDeleteMeasured(id) {
    measuredPanel.removeById(id);
  },
  onRunsChanged() {
    refreshSourcePickers();
    renderActiveMainTab();
  },
});

// --- Sidebar & Main View Summaries ---
function updateSidebarHeaderStatus() {
  const pill = document.getElementById('sidebar-live-pill');
  const fabMeta = document.getElementById('mobile-fab-meta');
  const sim = state.simResult;

  if (state.sidebarTab === 'measured') {
    const name = shortenLabel(measuredPanel.getDraft().name || '実測入力', 14);
    if (pill) pill.textContent = name;
    if (fabMeta) fabMeta.textContent = `実測 · ${name}`;
  } else if (sim) {
    if (pill) pill.textContent = sim.totalStr;
    if (fabMeta) fabMeta.textContent = `${sim.totalMassKg}kg · ${sim.totalStr}`;
  }
}

function renderSidebarSimMini() {
  const sim = state.simResult;
  if (!sim) return;
  const totalEl = document.getElementById('sim-mini-total');
  if (totalEl) {
    totalEl.textContent = sim.totalStr;
    totalEl.classList.toggle('dnf', !sim.allFinished);
  }
  const metaEl = document.getElementById('sim-mini-meta');
  if (metaEl) {
    const off = getLiveOfficialResult();
    let offPart = '';
    if (off && sim.allFinished && off.totalSec) {
      offPart = ` / 公式比 ${formatDelta(sim.totalSec - off.totalSec)}`;
    }
    metaEl.textContent = `総重量 ${sim.totalMassKg}kg / 残SOC ${sim.finalSocPct.toFixed(1)}%${offPart}`;
  }
  updateSidebarHeaderStatus();
}

function applyBadge(el, meta) {
  if (!el) return;
  el.textContent = meta.badgeText;
  el.classList.remove('pill-live', 'pill-measured');
  if (meta.badgeClass) el.classList.add(meta.badgeClass);
}

function refreshSourcePickers() {
  const measuredRuns = measuredPanel.getRuns();
  const savedRuns = savedTab.getRuns();
  const draft = measuredPanel.getDraft();

  // Profile source picker
  const profileSel = document.getElementById('profile-source-select');
  if (profileSel) {
    profileSel.innerHTML = buildDataSourceOptionsHtml({
      selectedValue: state.profileSource,
      measuredRuns,
      savedRuns,
      measuredDraftName: draft.name,
      includeMeasured: true,
      includeLiveMeasured: true,
    });
    const resolvedKey = profileSel.value || LIVE_SIM_KEY;
    state.profileSource = resolvedKey;
    applyBadge(document.getElementById('profile-source-badge'), getSourceKindMeta(resolvedKey));
  }

  // Weight source picker (sim-only)
  const weightSel = document.getElementById('weight-source-select');
  if (weightSel) {
    weightSel.innerHTML = buildDataSourceOptionsHtml({
      selectedValue: state.weightSource,
      measuredRuns,
      savedRuns,
      includeMeasured: false,
      includeLiveMeasured: false,
    });
    const resolvedWeightKey = weightSel.value || LIVE_SIM_KEY;
    state.weightSource = resolvedWeightKey;
    applyBadge(document.getElementById('weight-source-badge'), getSourceKindMeta(resolvedWeightKey));
  }
}

function renderProfileKpiSummary(run) {
  if (!run) return;
  const isMeas = run.kind === 'measured';

  const titleEl = document.getElementById('kpi-title');
  if (titleEl) titleEl.textContent = isMeas ? '実測 合計タイム' : 'シミュレーション 合計タイム';

  const totalEl = document.getElementById('kpi-total');
  totalEl.textContent = run.totalStr || '---';
  totalEl.classList.toggle('dnf', !run.allFinished && run.attacks.some(a => !a.finished));

  const diffEl = document.getElementById('kpi-official-diff');
  const off = run.kind === 'sim' ? getOfficialResultForParams(run.params) : null;
  if (off) {
    if (run.allFinished && off.totalSec && run.totalSec) {
      const diff = run.totalSec - off.totalSec;
      diffEl.innerHTML =
        `公式(${off.totalStr})比: <strong class="${diff <= 0 ? 'text-good' : 'text-danger'}">${formatDelta(diff)}</strong>`;
    } else {
      diffEl.textContent = `公式実績: ${off.totalStr}`;
    }
  } else {
    diffEl.textContent = run.conditionSummary || run.name;
  }

  const ordLabels = ['1st', '2nd', '3rd'];
  document.getElementById('kpi-laps').innerHTML = run.attacks
    .map((a, idx) => {
      const offLap = off?.attacks[idx];
      const timeStr = !a.finished
        ? `${a.distM ?? 0}m 未完走`
        : (a.timeSec !== null && a.timeSec !== undefined ? formatTime(a.timeSec) : '---');
      const ahStr = a.lapAh !== null && a.lapAh !== undefined ? `${a.lapAh.toFixed(2)}Ah` : '--Ah';
      const offHint = offLap ? ` (公式 ${offLap.finished ? offLap.timeStr : `${offLap.distM}m`})` : '';
      return `
        <div class="lap-row">
          <span class="lap-tag">${ordLabels[idx]}</span>
          <span class="lap-time ${a.finished ? '' : 'text-danger'}">${timeStr}</span>
          <span class="lap-ah">${ahStr}${offHint}</span>
        </div>
      `;
    })
    .join('');

  const battLabelEl = document.getElementById('kpi-batt-label');
  if (battLabelEl) battLabelEl.textContent = isMeas ? '消費Ah合計' : 'バッテリー消費 / 残量';

  const battEl = document.getElementById('kpi-batt');
  const battSubEl = document.getElementById('kpi-batt-sub');
  if (run.totalUsedAh !== null && run.totalUsedAh !== undefined) {
    battEl.textContent = run.packCapAh
      ? `${run.totalUsedAh.toFixed(2)} / ${run.packCapAh.toFixed(2)} Ah`
      : `${run.totalUsedAh.toFixed(3)} Ah`;
  } else {
    battEl.textContent = '--- Ah';
  }
  if (run.finalSocPct !== null && run.finalSocPct !== undefined) {
    battSubEl.textContent = `最終残SOC: ${run.finalSocPct.toFixed(1)}% (${run.topology?.label || ''})`;
  } else {
    battSubEl.textContent = run.topology ? `配列: ${run.topology.label}` : '3アタック実測合計';
  }

  const maxSpeeds = run.attacks.map(a => a.maxSpeedKmh).filter(v => v !== null && v !== undefined);
  const maxKmh = maxSpeeds.length ? Math.max(...maxSpeeds) : null;
  const avgStr = run.avgSpeedKmh !== null && run.avgSpeedKmh !== undefined ? run.avgSpeedKmh.toFixed(1) : '--';
  const maxStr = maxKmh !== null ? maxKmh.toFixed(1) : '--';
  document.getElementById('kpi-speed').textContent =
    avgStr === '--' && maxStr === '--' ? '--- km/h' : `${avgStr} / ${maxStr} km/h`;
  document.getElementById('kpi-speed-sub').textContent = run.totalEnergyWh !== null && run.totalEnergyWh !== undefined
    ? `総消費エネルギー: ${run.totalEnergyWh.toFixed(1)} Wh`
    : '計測地点ベース実測';

  const metaEl = document.getElementById('profile-source-meta');
  if (metaEl) metaEl.textContent = run.conditionSummary || '';
}

function renderProfileTabView() {
  const run = resolveProfileVisualRun();
  applyBadge(document.getElementById('profile-source-badge'), getSourceKindMeta(state.profileSource));
  renderProfileKpiSummary(run);
  profileTab.render();
}

function renderWeightTabView() {
  const target = resolveWeightTargetParams();
  applyBadge(document.getElementById('weight-source-badge'), getSourceKindMeta(target.key));
  const metaEl = document.getElementById('weight-source-meta');
  if (metaEl && target.params) {
    const totalKg = +(target.params.vehicleMassKg + target.params.riderMassKg).toFixed(1);
    metaEl.textContent = `基準総重量 ${totalKg} kg`;
  }
  weightTab.render();
}

function renderActiveMainTab() {
  if (state.mainTab === 'profile') renderProfileTabView();
  else if (state.mainTab === 'compare') compareTab.render();
  else if (state.mainTab === 'weight') renderWeightTabView();
  else if (state.mainTab === 'saved') savedTab.render();
}

// --- Recomputation Loop ---
function recomputeAndRender() {
  state.simResult = simulateRace(state.params, { recordTelemetry: true });
  const preset = getPresetById(state.activePresetId);
  state.visualSimRun = adaptSimRun(state.simResult, {
    id: LIVE_SIM_KEY,
    name: preset ? `作成中 (${preset.name})` : '作成中（シミュレート）',
  });
  controls.updateHints();
  renderSidebarSimMini();
  refreshSourcePickers();

  // Only re-render main view if it actually depends on live simulation (or always for compare/weight/profile live)
  if (state.mainTab === 'profile') {
    if (state.profileSource === LIVE_SIM_KEY) renderProfileTabView();
  } else if (state.mainTab === 'weight') {
    if (state.weightSource === LIVE_SIM_KEY) renderWeightTabView();
  } else if (state.mainTab === 'compare') {
    compareTab.render();
  }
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

// --- Unified Sidebar Save Footer ---
function setSidebarSaveFeedback(text = '', isError = false) {
  const el = document.getElementById('sidebar-save-feedback');
  if (!el) return;
  el.textContent = text;
  el.classList.toggle('text-danger', Boolean(isError));
}

function syncSidebarSaveFooter({ syncInputValue = true } = {}) {
  const labelEl = document.getElementById('sidebar-save-label');
  const statusEl = document.getElementById('sidebar-save-status');
  const inputEl = document.getElementById('input-sidebar-save-name');
  if (!labelEl || !statusEl || !inputEl) return;

  if (state.sidebarTab === 'measured') {
    const info = measuredPanel.getStatusInfo();
    labelEl.textContent = '実測データを保存';
    statusEl.hidden = false;
    statusEl.textContent = info.text;
    statusEl.classList.toggle('pill-warn', info.warn);
    inputEl.placeholder = '例: 2026大会 EV部 実測';
    if (syncInputValue || document.activeElement !== inputEl) {
      inputEl.value = measuredPanel.getDraft().name || '';
    }
  } else {
    labelEl.textContent = 'シミュレーション結果を保存';
    statusEl.hidden = true;
    inputEl.placeholder = 'データ名（空欄で自動命名）';
    if (syncInputValue) {
      inputEl.value = state.simDraftName || '';
    }
  }
}

function handleSidebarSave({ viewAfter = false } = {}) {
  const inputEl = document.getElementById('input-sidebar-save-name');
  const rawName = inputEl ? inputEl.value : '';

  if (state.sidebarTab === 'measured') {
    const saved = measuredPanel.saveCurrentDraft(rawName);
    if (!saved) return;
    syncSidebarSaveFooter({ syncInputValue: true });
    if (viewAfter) {
      state.profileSource = `measured:${saved.id}`;
      profileTab.setActiveLap(measuredPanel.getEditLap());
      switchMainTab('profile');
      setMobileDrawerOpen(false);
    }
  } else {
    const { ok, entry, message } = savedTab.saveCurrentFromSidebar(rawName);
    setSidebarSaveFeedback(message, !ok);
    if (!ok || !entry) return;
    state.simDraftName = '';
    if (inputEl) inputEl.value = '';
    if (viewAfter) {
      state.profileSource = `saved:${entry.id}`;
      switchMainTab('profile');
      setMobileDrawerOpen(false);
    }
  }
}

// --- Sidebar & Main Tab Switching ---
function switchSidebarTab(tab) {
  if (tab !== 'sim' && tab !== 'measured') return;
  state.sidebarTab = tab;
  document.querySelectorAll('#sidebar-mode-tabs [data-sidebar-tab]').forEach(btn => {
    const active = btn.dataset.sidebarTab === tab;
    btn.classList.toggle('active', active);
    btn.setAttribute('aria-selected', String(active));
  });
  document.getElementById('sidebar-pane-sim').hidden = tab !== 'sim';
  document.getElementById('sidebar-pane-measured').hidden = tab !== 'measured';
  setSidebarSaveFeedback('');
  syncSidebarSaveFooter({ syncInputValue: true });
  updateSidebarHeaderStatus();
}

function switchMainTab(tabName) {
  state.mainTab = tabName;
  document.querySelectorAll('#main-tabs-bar [data-main-tab]').forEach(btn => {
    const active = btn.dataset.mainTab === tabName;
    btn.classList.toggle('active', active);
    btn.setAttribute('aria-selected', String(active));
  });
  document.querySelectorAll('#visualizer-scroll-body > .tab-panel').forEach(panel => {
    panel.classList.toggle('active', panel.id === `main-tab-${tabName}`);
  });
  refreshSourcePickers();
  renderActiveMainTab();
}

// --- Desktop Sidebar Collapse & Mobile Drawer ---
const MOBILE_DRAWER_QUERY = '(max-width: 1080px)';

function isMobileDrawerViewport() {
  return typeof window !== 'undefined' && typeof window.matchMedia === 'function'
    ? window.matchMedia(MOBILE_DRAWER_QUERY).matches
    : false;
}

function setDesktopSidebarCollapsed(collapsed) {
  state.sidebarCollapsed = Boolean(collapsed);
  const layout = document.getElementById('workspace-layout');
  const toggleBtn = document.getElementById('btn-toggle-sidebar');
  if (layout) layout.classList.toggle('sidebar-collapsed', state.sidebarCollapsed);
  if (toggleBtn) toggleBtn.setAttribute('aria-expanded', String(!state.sidebarCollapsed));
  requestAnimationFrame(() => renderActiveMainTab());
}

function setMobileDrawerOpen(open) {
  const shouldOpen = Boolean(open) && isMobileDrawerViewport();
  const panel = document.getElementById('sidebar-panel');
  const backdrop = document.getElementById('drawer-backdrop');
  if (!panel || !backdrop) return;

  panel.classList.toggle('is-open', shouldOpen);
  backdrop.hidden = !shouldOpen;
  document.documentElement.classList.toggle('drawer-open', shouldOpen);
  document.body.classList.toggle('drawer-open', shouldOpen);

  const fabTrigger = document.getElementById('mobile-fab-controls');
  if (fabTrigger) fabTrigger.setAttribute('aria-expanded', String(shouldOpen));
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

// --- Full JSON Backup & Import ---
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

    controls.refreshPresets();
    savedTab.reload();
    measuredPanel.reloadFromStorage();
    savedTab.updateBadge();
    syncSidebarSaveFooter({ syncInputValue: true });
    refreshSourcePickers();
    renderActiveMainTab();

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

// --- Bootstrap ---
function bootstrap() {
  const themeController = initTheme({
    onChange: ({ mode }) => {
      syncThemeCycleButton(mode);
      renderActiveMainTab();
    },
  });
  syncThemeCycleButton(themeController.getMode());

  document.getElementById('btn-theme-cycle')?.addEventListener('click', () => {
    themeController.cycleMode();
  });

  controls.init();
  measuredPanel.init();
  profileTab.init();
  compareTab.init();
  savedTab.init();
  initBackupControls();

  // Primary Sidebar collapse (desktop), tabs & unified save footer
  document.getElementById('btn-toggle-sidebar')?.addEventListener('click', () => {
    setDesktopSidebarCollapsed(!state.sidebarCollapsed);
  });
  document.querySelectorAll('#sidebar-mode-tabs [data-sidebar-tab]').forEach(btn => {
    btn.addEventListener('click', () => switchSidebarTab(btn.dataset.sidebarTab));
  });
  document.getElementById('input-sidebar-save-name')?.addEventListener('input', e => {
    if (state.sidebarTab === 'measured') {
      measuredPanel.setDraftName(e.target.value);
    } else {
      state.simDraftName = e.target.value;
    }
  });
  document.getElementById('btn-sidebar-save')?.addEventListener('click', () => {
    handleSidebarSave({ viewAfter: false });
  });
  document.getElementById('btn-sidebar-save-view')?.addEventListener('click', () => {
    handleSidebarSave({ viewAfter: true });
  });
  document.getElementById('meas-select')?.addEventListener('change', () => {
    if (state.sidebarTab === 'measured') {
      syncSidebarSaveFooter({ syncInputValue: true });
    }
  });
  syncSidebarSaveFooter({ syncInputValue: true });

  // Main Visualizer Chrome-style tabs
  document.querySelectorAll('#main-tabs-bar [data-main-tab]').forEach(btn => {
    btn.addEventListener('click', () => {
      switchMainTab(btn.dataset.mainTab);
      btn.scrollIntoView({ behavior: 'smooth', inline: 'nearest', block: 'nearest' });
    });
  });

  // Unified Source Pickers
  document.getElementById('profile-source-select')?.addEventListener('change', e => {
    state.profileSource = normalizeSourceKey(e.target.value);
    renderProfileTabView();
  });

  document.getElementById('btn-profile-add-compare')?.addEventListener('click', () => {
    compareTab.addSourceSeries(state.profileSource, profileTab.getActiveLap());
    switchMainTab('compare');
  });

  document.getElementById('weight-source-select')?.addEventListener('change', e => {
    state.weightSource = normalizeSourceKey(e.target.value);
    renderWeightTabView();
  });

  // Horizontal scroll locks
  document.querySelectorAll('.table-wrap').forEach(wrap => {
    bindHorizontalScrollLock(wrap, { lockTouch: true, lockWheel: true });
  });
  document.querySelectorAll('.chrome-tabstrip').forEach(bar => {
    bindHorizontalScrollLock(bar, { lockTouch: false, lockWheel: true });
  });

  // Mobile drawer triggers
  document.getElementById('mobile-fab-controls')?.addEventListener('click', () => setMobileDrawerOpen(true));
  document.getElementById('btn-close-sidebar')?.addEventListener('click', () => setMobileDrawerOpen(false));
  document.getElementById('drawer-backdrop')?.addEventListener('click', () => setMobileDrawerOpen(false));
  document.addEventListener('keydown', e => {
    if (e.key === 'Escape') setMobileDrawerOpen(false);
  });

  let resizeTimer = null;
  window.addEventListener('resize', () => {
    if (!isMobileDrawerViewport()) {
      setMobileDrawerOpen(false);
    }
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(() => renderActiveMainTab(), 120);
  });

  recomputeAndRender();
}

bootstrap();
