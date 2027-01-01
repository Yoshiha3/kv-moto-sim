// Thin application entry: coordinates core simulation state, KPI summary, and feature tabs.

import { OFFICIAL_RESULTS } from './course-data.js';
import { simulateRace } from './physics.js';
import { getPresetById } from './presets.js';
import { formatTime, formatDelta } from './format.js';
import { downloadTelemetryCsv } from './export.js';
import { bindHorizontalScrollLock } from './scroll-lock.js';
import { initTheme } from './theme.js';
import { createControls } from './features/controls.js';
import { createProfileTab } from './features/profile.js';
import { createCompareTab } from './features/compare.js';
import { createWeightTab } from './features/weight.js';
import { createSavedTab } from './features/saved.js';

const initialPreset = getPresetById('ev_2026');

const state = {
  activePresetId: initialPreset.id,
  params: initialPreset.params,
  activeTab: 'profile',
  simResult: null,
};

const getOfficialResult = () => OFFICIAL_RESULTS[state.params.officialResultId] || null;

const profileTab = createProfileTab({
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
    switchTab('compare');
  },
  onRunsChanged() {
    if (state.activeTab === 'saved') savedTab.render();
    if (state.activeTab === 'compare') compareTab.refreshControls();
  },
});

const compareTab = createCompareTab({
  getParams: () => state.params,
  getSimResult: () => state.simResult,
  getSavedRuns: () => savedTab.getRuns(),
  getActiveLap: () => profileTab.getActiveLap(),
});

const controls = createControls({
  getParams: () => state.params,
  getActivePresetId: () => state.activePresetId,
  getOfficialResult,
  setParams: next => { state.params = next; },
  setActivePresetId: id => { state.activePresetId = id; },
  onParamsChanged: ({ defer = false } = {}) => scheduleRecompute(defer),
  onPresetsChanged: () => {
    if (state.activeTab === 'compare') compareTab.render();
  },
});

const tabs = {
  profile: profileTab,
  compare: compareTab,
  weight: weightTab,
  saved: savedTab,
};

function renderSummary() {
  const sim = state.simResult;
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
  const fabMetaEl = document.getElementById('mobile-fab-meta');
  if (fabMetaEl) {
    fabMetaEl.textContent = `${sim.totalMassKg}kg · ${sim.totalStr}`;
  }
}

const MOBILE_DRAWER_QUERY = '(max-width: 1080px)';

function isMobileDrawerViewport() {
  return typeof window !== 'undefined' && typeof window.matchMedia === 'function'
    ? window.matchMedia(MOBILE_DRAWER_QUERY).matches
    : false;
}

function setControlsDrawerOpen(open) {
  const shouldOpen = Boolean(open) && isMobileDrawerViewport();
  const panel = document.getElementById('controls-panel');
  const backdrop = document.getElementById('drawer-backdrop');
  if (!panel || !backdrop) return;

  panel.classList.toggle('is-open', shouldOpen);
  backdrop.hidden = !shouldOpen;
  document.documentElement.classList.toggle('drawer-open', shouldOpen);
  document.body.classList.toggle('drawer-open', shouldOpen);

  const fabTrigger = document.getElementById('mobile-fab-controls');
  if (fabTrigger) fabTrigger.setAttribute('aria-expanded', String(shouldOpen));
}

function renderActiveTab() {
  tabs[state.activeTab]?.render();
}

function recomputeAndRender() {
  state.simResult = simulateRace(state.params, { recordTelemetry: true });
  weightTab.invalidate();
  controls.updateHints();
  renderSummary();
  renderActiveTab();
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

function switchTab(tabName) {
  state.activeTab = tabName;
  document.querySelectorAll('.tab-btn').forEach(btn => {
    btn.classList.toggle('active', btn.dataset.tab === tabName);
  });
  document.querySelectorAll('.tab-panel').forEach(panel => {
    panel.classList.toggle('active', panel.id === `tab-${tabName}`);
  });
  renderActiveTab();
}

function syncThemeSwitcher(mode) {
  const switcher = document.getElementById('theme-switcher');
  if (!switcher) return;
  switcher.querySelectorAll('.theme-btn[data-theme-mode]').forEach(btn => {
    const active = btn.dataset.themeMode === mode;
    btn.classList.toggle('active', active);
    btn.setAttribute('aria-pressed', String(active));
  });
}

function bootstrap() {
  const themeController = initTheme({
    onChange({ mode }) {
      syncThemeSwitcher(mode);
      renderActiveTab();
    },
  });
  syncThemeSwitcher(themeController.getMode());

  document.getElementById('theme-switcher')?.addEventListener('click', e => {
    const btn = e.target.closest('.theme-btn[data-theme-mode]');
    if (!btn) return;
    themeController.setMode(btn.dataset.themeMode);
  });

  controls.init();
  profileTab.init();
  compareTab.init();
  savedTab.init();

  document.querySelectorAll('.tab-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      switchTab(btn.dataset.tab);
      btn.scrollIntoView({ behavior: 'smooth', inline: 'nearest', block: 'nearest' });
    });
  });
  document.getElementById('btn-export-current-csv')?.addEventListener('click', () => {
    if (!state.simResult) return;
    downloadTelemetryCsv(state.simResult.attacks, `${state.activePresetId}_${state.simResult.totalMassKg}kg`);
  });

  document.querySelectorAll('.table-wrap').forEach(wrap => {
    bindHorizontalScrollLock(wrap, { lockTouch: true, lockWheel: true });
  });
  const tabsBar = document.querySelector('.tabs-bar');
  if (tabsBar) {
    bindHorizontalScrollLock(tabsBar, { lockTouch: false, lockWheel: true });
  }

  document.getElementById('mobile-fab-controls')?.addEventListener('click', () => setControlsDrawerOpen(true));
  document.getElementById('btn-close-controls')?.addEventListener('click', () => setControlsDrawerOpen(false));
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
    resizeTimer = setTimeout(() => renderActiveTab(), 120);
  });

  recomputeAndRender();
}

bootstrap();
