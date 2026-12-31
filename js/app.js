// GUI controller connecting user controls, physics simulation, localStorage, and Canvas charts.

import { OFFICIAL_RESULTS, CHECKPOINTS } from './course-data.js';
import {
  DEFAULT_PARAMS,
  TEAM_PRESETS,
  ROAD_CONDITIONS,
  WEATHER_PRESETS,
  resolveEnvironment,
  getBatteryTopology,
  simulateRace,
  runWeightSweep,
  formatTime,
  formatDelta,
} from './physics.js';
import {
  loadSavedRuns,
  saveRun,
  deleteRun,
  clearRuns,
  getStorageStats,
  downloadTelemetryCsv,
  downloadCheckpointsCsv,
  downloadSavedSummaryCsv,
  downloadJson,
} from './storage.js';
import {
  drawTrackMap,
  drawTelemetryChart,
  drawWeightSweepChart,
  drawSavedComparisonChart,
} from './charts.js';

const state = {
  params: structuredClone(TEAM_PRESETS.ev_2026),
  activeTab: 'profile',
  activeLap: 0,
  mapMetric: 'speedKmh',
  simResult: null,
  sweepResult: null,
  savedRuns: [],
};

const $ = id => document.getElementById(id);

function syncControlsFromParams() {
  const p = state.params;
  $('preset-select').value = p.presetId || 'ev_2026';
  const off = OFFICIAL_RESULTS[p.presetId];
  $('preset-note').textContent = off
    ? `${off.note} / 公式: ${off.totalStr}`
    : '';

  $('num-vehicle-mass').value = p.vehicleMassKg;
  $('rng-vehicle-mass').value = p.vehicleMassKg;
  $('num-rider-mass').value = p.riderMassKg;
  $('rng-rider-mass').value = p.riderMassKg;
  $('total-mass-display').textContent = (p.vehicleMassKg + p.riderMassKg).toFixed(1);

  $('num-temp').value = p.ambientTempC;
  $('rng-temp').value = Math.max(0, Math.min(35, p.ambientTempC));
  document.querySelectorAll('.seg-btn[data-road]').forEach(btn => {
    btn.classList.toggle('active', btn.dataset.road === p.roadCondition);
  });
  syncWeatherPresetChips();

  document.querySelectorAll('.seg-btn[data-batt]').forEach(btn => {
    btn.classList.toggle('active', btn.dataset.batt === p.batteryConfig);
  });

  $('num-ah-1').value = p.targetAhLaps[0];
  $('num-ah-2').value = p.targetAhLaps[1];
  $('num-ah-3').value = p.targetAhLaps[2];

  $('num-driver-eff').value = +(p.driverEff * 100).toFixed(1);
  $('rng-driver-eff').value = +(p.driverEff * 100).toFixed(1);

  $('num-cda').value = p.cda;
  $('rng-cda').value = p.cda;
  $('num-crr').value = p.crr;
  $('rng-crr').value = p.crr;
  $('num-eff').value = Math.round(p.driveEff * 100);
  $('rng-eff').value = Math.round(p.driveEff * 100);

  $('num-motor-ohm').value = p.motorOhm;
  $('num-wire-ohm').value = p.wireOhm;
  $('num-cell-mah').value = p.cellCapacityMah;
  $('num-cell-mohm').value = Math.round(p.cellInternalOhm * 1000);
  $('num-max-a').value = p.maxCurrentA;
  $('num-max-w').value = p.maxPowerW;
  $('num-wind').value = p.windMs;

  updateEnvHint();
  updatePackHint();
}

function syncWeatherPresetChips() {
  const p = state.params;
  document.querySelectorAll('.weather-preset-btn[data-weather]').forEach(btn => {
    const preset = WEATHER_PRESETS[btn.dataset.weather];
    const matched =
      preset &&
      Math.abs(p.ambientTempC - preset.ambientTempC) < 1e-6 &&
      p.roadCondition === preset.roadCondition;
    btn.classList.toggle('active', Boolean(matched));
  });
}

function updateEnvHint() {
  const env = resolveEnvironment(state.params);
  const crrPct = Math.round((env.crrMult - 1) * 100);
  const ohmPct = Math.round((env.cellOhmMult - 1) * 100);
  const fmtPct = v => (v === 0 ? '±0%' : `${v > 0 ? '+' : ''}${v}%`);
  $('env-effect-hint').textContent =
    `実効値: 空気密度 ${env.airDensity.toFixed(2)} kg/m³ / Crr ${env.effCrr.toFixed(4)} (${fmtPct(crrPct)}) / セル抵抗 ${Math.round(env.effCellInternalOhm * 1000)}mΩ (${fmtPct(ohmPct)})`;
}

function updatePackHint() {
  const p = state.params;
  const topo = getBatteryTopology(p.batteryConfig);
  const packAh = ((p.cellCapacityMah / 1000) * topo.parallel).toFixed(2);
  const sumTarget = p.targetAhLaps.reduce((s, v) => s + v, 0).toFixed(2);
  $('pack-cap-hint').textContent =
    `${topo.label} / パック容量 ${packAh} Ah（3周目標計 ${sumTarget} Ah）`;
}

function renderSummary() {
  const sim = state.simResult;
  const off = OFFICIAL_RESULTS[state.params.presetId];

  const totalEl = $('kpi-total');
  totalEl.textContent = sim.totalStr;
  totalEl.classList.toggle('dnf', !sim.allFinished);

  if (off) {
    if (sim.allFinished && off.totalSec) {
      const diff = sim.totalSec - off.totalSec;
      $('kpi-official-diff').innerHTML =
        `公式(${off.totalStr})比: <strong class="${diff <= 0 ? 'text-good' : 'text-danger'}">${formatDelta(diff)}</strong>`;
    } else {
      $('kpi-official-diff').textContent = `公式実績: ${off.totalStr}`;
    }
  } else {
    $('kpi-official-diff').textContent = '';
  }

  const ordLabels = ['1st', '2nd', '3rd'];
  $('kpi-laps').innerHTML = sim.attacks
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

  $('kpi-batt').textContent = `${sim.totalUsedAh.toFixed(2)} / ${sim.packCapAh.toFixed(2)} Ah`;
  $('kpi-batt-sub').textContent = `最終残SOC: ${sim.finalSocPct.toFixed(1)}% (${sim.topology.label})`;

  const maxKmh = Math.max(...sim.attacks.map(a => a.maxSpeedKmh));
  $('kpi-speed').textContent = `${sim.avgSpeedKmh.toFixed(1)} / ${maxKmh.toFixed(1)} km/h`;
  $('kpi-speed-sub').textContent = `総消費エネルギー: ${sim.totalEnergyWh.toFixed(1)} Wh`;
}

function renderProfileTab() {
  const sim = state.simResult;
  const attack = sim.attacks[state.activeLap] || sim.attacks[0];
  drawTrackMap($('canvas-map'), attack, state.mapMetric);
  drawTelemetryChart($('canvas-telemetry'), attack);

  const ord = ['1st', '2nd', '3rd'][state.activeLap];
  const timeText = attack.finished ? formatTime(attack.timeSec) : `未完走 (${attack.distM}m)`;
  $('lap-detail-bar').innerHTML = `
    <span><strong>${ord} Attack</strong>: ${timeText}</span>
    <span>消費電流: <strong>${attack.lapAh.toFixed(3)} Ah</strong> (目標 ${attack.targetAh.toFixed(2)} Ah)</span>
    <span>消費電力: <strong>${attack.energyWh.toFixed(1)} Wh</strong></span>
    <span>平均速度: <strong>${attack.avgSpeedKmh.toFixed(1)} km/h</strong> / 最高: <strong>${attack.maxSpeedKmh.toFixed(1)} km/h</strong></span>
    <span>終了時SOC: <strong>${attack.endSocPct.toFixed(1)}%</strong></span>
  `;

  $('th-cp-selected').textContent = `${ord} 通過タイム / 速度 / 残SOC`;
  const fmtCpCell = cp => {
    if (!cp || !cp.reached) return '<span class="text-danger">未到達</span>';
    return `<strong>${cp.lapAh.toFixed(3)}</strong> <span style="color:#94a3b8;font-size:11px;">(+${cp.segAh.toFixed(3)})</span>`;
  };
  $('tbody-checkpoints').innerHTML = CHECKPOINTS.map((meta, idx) => {
    const c1 = sim.attacks[0]?.checkpoints?.[idx];
    const c2 = sim.attacks[1]?.checkpoints?.[idx];
    const c3 = sim.attacks[2]?.checkpoints?.[idx];
    const sel = attack.checkpoints?.[idx];
    const selInfo =
      sel && sel.reached
        ? `${formatTime(sel.timeSec)} / ${sel.speedKmh.toFixed(1)}km/h / ${sel.socPct.toFixed(1)}%`
        : '<span class="text-danger">未到達</span>';
    return `
      <tr>
        <td><strong style="color:#67e8f9;">${meta.name}</strong></td>
        <td>${meta.d.toLocaleString()}m / ${meta.elev.toFixed(1)}m</td>
        <td>${fmtCpCell(c1)}</td>
        <td>${fmtCpCell(c2)}</td>
        <td>${fmtCpCell(c3)}</td>
        <td>${selInfo}</td>
      </tr>
    `;
  }).join('');
}

function renderWeightTab() {
  if (!state.sweepResult) {
    state.sweepResult = runWeightSweep(state.params);
  }
  const sweep = state.sweepResult;
  const off = OFFICIAL_RESULTS[state.params.presetId];
  drawWeightSweepChart($('canvas-sweep'), sweep, off?.totalSec ?? null);

  $('weight-sensitivity-note').textContent =
    sweep.secPerKg !== null
      ? `（1kg軽量化あたり 約 ${sweep.secPerKg.toFixed(1)} 秒短縮 / -5kgで 約 ${(sweep.secPerKg * 5).toFixed(0)} 秒短縮）`
      : '（現在条件周辺に未完走点を含むため感度算出不可）';

  const basePt = sweep.points.find(p => p.deltaKg === 0);
  $('tbody-sweep').innerHTML = sweep.points
    .map(p => {
      const deltaLabel = p.deltaKg === 0 ? '現在 (0kg)' : `${p.deltaKg > 0 ? '+' : ''}${p.deltaKg} kg`;
      const diffHtml =
        p.allFinished && basePt?.allFinished
          ? p.deltaKg === 0
            ? '基準'
            : `<span class="${p.totalSec - basePt.totalSec <= 0 ? 'text-good' : 'text-danger'}">${formatDelta(p.totalSec - basePt.totalSec)}</span>`
          : '---';
      return `
        <tr class="${p.deltaKg === 0 ? 'row-current' : ''}">
          <td><strong>${deltaLabel}</strong></td>
          <td>${p.vehicleMassKg.toFixed(1)} / <strong>${p.totalMassKg.toFixed(1)} kg</strong></td>
          <td>${p.lapTimes[0] ? formatTime(p.lapTimes[0]) : '未完走'}</td>
          <td>${p.lapTimes[1] ? formatTime(p.lapTimes[1]) : '未完走'}</td>
          <td>${p.lapTimes[2] ? formatTime(p.lapTimes[2]) : `${p.lastDistM}m`}</td>
          <td class="${p.allFinished ? '' : 'text-danger'}"><strong>${p.totalStr}</strong></td>
          <td>${diffHtml}</td>
          <td>${p.finalSocPct.toFixed(1)}%</td>
        </tr>
      `;
    })
    .join('');
}

function renderSavedTab() {
  const runs = state.savedRuns;
  const stats = getStorageStats();
  $('saved-count-badge').textContent = String(stats.count);
  $('storage-usage').textContent = `（${stats.count}件保存中 / 約 ${stats.kb} KB）`;

  drawSavedComparisonChart($('canvas-compare'), runs);

  const tbody = $('tbody-saved');
  if (!runs.length) {
    tbody.innerHTML =
      '<tr><td colspan="6" style="text-align:center;color:#94a3b8;padding:18px;">保存された結果はありません。左パネル下部の「保存」ボタンで記録できます。</td></tr>';
    return;
  }

  tbody.innerHTML = runs
    .map(r => {
      const laps = r.attacks
        .map(a => (a.finished ? formatTime(a.timeSec) : `${a.distM}m`))
        .join(' / ');
      const dateStr = new Date(r.savedAt).toLocaleString('ja-JP', {
        month: '2-digit',
        day: '2-digit',
        hour: '2-digit',
        minute: '2-digit',
      });
      const roadLabel = (ROAD_CONDITIONS[r.params?.roadCondition] || ROAD_CONDITIONS.dry).label;
      const tempVal = r.params?.ambientTempC ?? 20;
      const envLine = `${tempVal}℃・${roadLabel}`;
      return `
        <tr>
          <td><strong>${escapeHtml(r.name)}</strong><div style="font-size:11px;color:#94a3b8;">${dateStr}</div></td>
          <td>${r.summary.totalMassKg}kg / ${r.summary.batteryConfig}<div style="font-size:11px;color:#94a3b8;">${envLine}</div></td>
          <td>${laps}</td>
          <td class="${r.summary.allFinished ? '' : 'text-danger'}"><strong>${r.summary.totalStr}</strong></td>
          <td>${r.summary.totalUsedAh.toFixed(2)}Ah / ${r.summary.finalSocPct.toFixed(1)}%</td>
          <td class="action-cell">
            <button type="button" class="btn btn-secondary btn-xs" data-act="load" data-id="${r.id}">復元</button>
            <button type="button" class="btn btn-secondary btn-xs" data-act="csv" data-id="${r.id}">CSV</button>
            <button type="button" class="btn btn-danger btn-xs" data-act="del" data-id="${r.id}">削除</button>
          </td>
        </tr>
      `;
    })
    .join('');
}

function escapeHtml(str) {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function recomputeAndRender() {
  state.simResult = simulateRace(state.params, { recordTelemetry: true });
  state.sweepResult = null; // lazily computed when weight tab is visible
  $('total-mass-display').textContent = state.simResult.totalMassKg.toFixed(1);
  syncWeatherPresetChips();
  updateEnvHint();
  updatePackHint();
  renderSummary();
  renderActiveTab();
}

function renderActiveTab() {
  if (state.activeTab === 'profile') {
    renderProfileTab();
  } else if (state.activeTab === 'weight') {
    renderWeightTab();
  } else if (state.activeTab === 'saved') {
    renderSavedTab();
  }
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

function bindSliderAndNumber(rangeId, numId, onValue) {
  const rng = $(rangeId);
  const num = $(numId);
  rng.addEventListener('input', () => {
    const v = parseFloat(rng.value);
    if (!Number.isNaN(v)) {
      num.value = v;
      onValue(v);
      recomputeAndRender();
    }
  });
  num.addEventListener('input', () => {
    const v = parseFloat(num.value);
    if (!Number.isNaN(v)) {
      rng.value = v;
      onValue(v);
      recomputeAndRender();
    }
  });
}

function initEvents() {
  // Preset switcher (preserves current weather & road condition)
  $('preset-select').addEventListener('change', e => {
    const id = e.target.value;
    if (TEAM_PRESETS[id]) {
      const { ambientTempC, roadCondition } = state.params;
      state.params = {
        ...structuredClone(TEAM_PRESETS[id]),
        ambientTempC,
        roadCondition,
      };
      syncControlsFromParams();
      recomputeAndRender();
    }
  });

  // Weather & road condition controls
  document.querySelectorAll('.weather-preset-btn[data-weather]').forEach(btn => {
    btn.addEventListener('click', () => {
      const preset = WEATHER_PRESETS[btn.dataset.weather];
      if (!preset) return;
      state.params.ambientTempC = preset.ambientTempC;
      state.params.roadCondition = preset.roadCondition;
      syncControlsFromParams();
      recomputeAndRender();
    });
  });
  bindSliderAndNumber('rng-temp', 'num-temp', v => {
    state.params.ambientTempC = Math.max(-5, Math.min(45, v));
  });
  document.querySelectorAll('.seg-btn[data-road]').forEach(btn => {
    btn.addEventListener('click', () => {
      const next = btn.dataset.road;
      if (!ROAD_CONDITIONS[next] || state.params.roadCondition === next) return;
      state.params.roadCondition = next;
      syncControlsFromParams();
      recomputeAndRender();
    });
  });

  // Mass sliders
  bindSliderAndNumber('rng-vehicle-mass', 'num-vehicle-mass', v => {
    state.params.vehicleMassKg = Math.max(5, v);
  });
  bindSliderAndNumber('rng-rider-mass', 'num-rider-mass', v => {
    state.params.riderMassKg = Math.max(20, v);
  });

  // Battery topology switcher (auto-scales targetAh between 40S1P and 20S2P)
  document.querySelectorAll('.seg-btn[data-batt]').forEach(btn => {
    btn.addEventListener('click', () => {
      const next = btn.dataset.batt;
      if (state.params.batteryConfig === next) return;
      const oldPar = getBatteryTopology(state.params.batteryConfig).parallel;
      const newPar = getBatteryTopology(next).parallel;
      const ratio = newPar / oldPar;
      state.params.batteryConfig = next;
      state.params.targetAhLaps = state.params.targetAhLaps.map(v => +(v * ratio).toFixed(2));
      // Adjust controller current cap proportionally when switching 48V <-> 24V
      state.params.maxCurrentA = Math.round(state.params.maxCurrentA * ratio);
      syncControlsFromParams();
      recomputeAndRender();
    });
  });

  // Equal Ah button (0.66Ah/lap for 40S1P, 1.32Ah/lap for 20S2P)
  $('btn-equal-ah').addEventListener('click', () => {
    const par = getBatteryTopology(state.params.batteryConfig).parallel;
    const perLap = +(0.66 * par).toFixed(2);
    state.params.targetAhLaps = [perLap, perLap, perLap];
    syncControlsFromParams();
    recomputeAndRender();
  });

  // Per-lap target Ah inputs
  ['num-ah-1', 'num-ah-2', 'num-ah-3'].forEach((id, idx) => {
    $(id).addEventListener('input', e => {
      const v = parseFloat(e.target.value);
      if (!Number.isNaN(v) && v > 0) {
        state.params.targetAhLaps[idx] = v;
        recomputeAndRender();
      }
    });
  });

  // Driver throttle/pacing efficiency
  bindSliderAndNumber('rng-driver-eff', 'num-driver-eff', v => {
    state.params.driverEff = Math.min(1.0, Math.max(0.5, v / 100));
  });
  $('btn-driver-beginner').addEventListener('click', () => {
    state.params.driverEff = 0.80;
    syncControlsFromParams();
    recomputeAndRender();
  });
  $('btn-driver-pro').addEventListener('click', () => {
    state.params.driverEff = 1.0;
    syncControlsFromParams();
    recomputeAndRender();
  });

  // Detailed parameters
  bindSliderAndNumber('rng-cda', 'num-cda', v => {
    state.params.cda = Math.max(0.05, v);
  });
  bindSliderAndNumber('rng-crr', 'num-crr', v => {
    state.params.crr = Math.max(0.001, v);
  });
  bindSliderAndNumber('rng-eff', 'num-eff', v => {
    state.params.driveEff = Math.min(0.98, Math.max(0.3, v / 100));
  });

  $('num-motor-ohm').addEventListener('input', e => {
    const v = parseFloat(e.target.value);
    if (!Number.isNaN(v) && v >= 0) {
      state.params.motorOhm = v;
      recomputeAndRender();
    }
  });
  $('num-wire-ohm').addEventListener('input', e => {
    const v = parseFloat(e.target.value);
    if (!Number.isNaN(v) && v >= 0) {
      state.params.wireOhm = v;
      recomputeAndRender();
    }
  });
  $('num-cell-mah').addEventListener('input', e => {
    const v = parseFloat(e.target.value);
    if (!Number.isNaN(v) && v >= 500) {
      state.params.cellCapacityMah = v;
      recomputeAndRender();
    }
  });
  $('num-cell-mohm').addEventListener('input', e => {
    const v = parseFloat(e.target.value);
    if (!Number.isNaN(v) && v >= 1) {
      state.params.cellInternalOhm = v / 1000;
      recomputeAndRender();
    }
  });
  $('num-max-a').addEventListener('input', e => {
    const v = parseFloat(e.target.value);
    if (!Number.isNaN(v) && v >= 3) {
      state.params.maxCurrentA = v;
      recomputeAndRender();
    }
  });
  $('num-max-w').addEventListener('input', e => {
    const v = parseFloat(e.target.value);
    if (!Number.isNaN(v) && v >= 50) {
      state.params.maxPowerW = v;
      recomputeAndRender();
    }
  });
  $('num-wind').addEventListener('input', e => {
    const v = parseFloat(e.target.value);
    if (!Number.isNaN(v)) {
      state.params.windMs = v;
      recomputeAndRender();
    }
  });

  // Tabs
  document.querySelectorAll('.tab-btn').forEach(btn => {
    btn.addEventListener('click', () => switchTab(btn.dataset.tab));
  });
  $('btn-jump-saved').addEventListener('click', () => switchTab('saved'));

  // Profile sub-controls
  $('lap-selector').addEventListener('click', e => {
    const btn = e.target.closest('.chip[data-lap]');
    if (!btn) return;
    state.activeLap = Number(btn.dataset.lap);
    $('lap-selector').querySelectorAll('.chip').forEach(c => c.classList.toggle('active', c === btn));
    renderProfileTab();
  });

  $('metric-selector').addEventListener('click', e => {
    const btn = e.target.closest('.chip[data-metric]');
    if (!btn) return;
    state.mapMetric = btn.dataset.metric;
    $('metric-selector').querySelectorAll('.chip').forEach(c => c.classList.toggle('active', c === btn));
    renderProfileTab();
  });

  // Save to localStorage
  $('btn-save-run').addEventListener('click', () => {
    const input = $('input-save-name');
    const off = OFFICIAL_RESULTS[state.params.presetId];
    const roadLabel = (ROAD_CONDITIONS[state.params.roadCondition] || ROAD_CONDITIONS.dry).label;
    const autoName = `${off ? off.label.split(' ')[0] : '条件'} ${state.simResult.totalMassKg}kg ${state.params.ambientTempC}℃/${roadLabel}`;
    const name = input.value.trim() || autoName;
    const { ok, runs } = saveRun(name, state.simResult);
    state.savedRuns = runs;
    const stats = getStorageStats();
    $('saved-count-badge').textContent = String(stats.count);
    $('save-feedback').textContent = ok
      ? `「${name}」をlocalStorageに保存しました（計${stats.count}件）`
      : '保存に失敗しました（ブラウザ容量上限を確認してください）';
    input.value = '';
    if (state.activeTab === 'saved') renderSavedTab();
  });

  // Export current telemetry CSV & checkpoints Ah CSV
  $('btn-export-current-csv').addEventListener('click', () => {
    if (!state.simResult) return;
    downloadTelemetryCsv(state.simResult.attacks, `${state.params.presetId}_${state.simResult.totalMassKg}kg`);
  });
  $('btn-export-cp-csv').addEventListener('click', () => {
    if (!state.simResult) return;
    downloadCheckpointsCsv(state.simResult, `${state.params.presetId}_${state.simResult.totalMassKg}kg`);
  });

  // Saved runs table actions (event delegation)
  $('tbody-saved').addEventListener('click', e => {
    const btn = e.target.closest('button[data-act]');
    if (!btn) return;
    const act = btn.dataset.act;
    const id = btn.dataset.id;
    const target = state.savedRuns.find(r => r.id === id);
    if (!target) return;

    if (act === 'load') {
      state.params = { ...structuredClone(DEFAULT_PARAMS), ...structuredClone(target.params) };
      syncControlsFromParams();
      recomputeAndRender();
      $('save-feedback').textContent = `「${target.name}」の条件を復元しました`;
    } else if (act === 'csv') {
      const rerun = simulateRace(target.params, { recordTelemetry: true });
      downloadTelemetryCsv(rerun.attacks, target.name);
    } else if (act === 'del') {
      state.savedRuns = deleteRun(id);
      renderSavedTab();
    }
  });

  // Batch export / clear
  $('btn-export-summary-csv').addEventListener('click', () => {
    if (!state.savedRuns.length) return;
    downloadSavedSummaryCsv(state.savedRuns);
  });
  $('btn-export-all-json').addEventListener('click', () => {
    if (!state.savedRuns.length) return;
    downloadJson(state.savedRuns, 'kvmoto_saved_runs');
  });
  $('btn-clear-saved').addEventListener('click', () => {
    if (!state.savedRuns.length) return;
    if (!window.confirm('localStorageに一時保存されている全シミュレーション結果を削除しますか？')) return;
    state.savedRuns = clearRuns();
    renderSavedTab();
  });

  // Redraw canvases cleanly on window resize
  let resizeTimer = null;
  window.addEventListener('resize', () => {
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(() => renderActiveTab(), 120);
  });
}

function bootstrap() {
  state.savedRuns = loadSavedRuns();
  $('saved-count-badge').textContent = String(state.savedRuns.length);
  syncControlsFromParams();
  initEvents();
  recomputeAndRender();
}

bootstrap();
