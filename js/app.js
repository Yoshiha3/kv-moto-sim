// GUI controller connecting user controls, physics simulation, localStorage, and Canvas charts.

import { OFFICIAL_RESULTS, CHECKPOINTS } from './course-data.js';
import {
  ROAD_CONDITIONS,
  WEATHER_PRESETS,
  resolveEnvironment,
  resolveDrivetrain,
  getBatteryTopology,
  simulateRace,
  runWeightSweep,
  formatTime,
  formatDelta,
} from './physics.js';
import {
  listPresets,
  getPresetById,
  createCustomPreset,
  updateCustomPreset,
  deleteCustomPreset,
  normalizePresetParams,
} from './presets.js';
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
  TELEMETRY_MARGINS,
  COMPARE_MARGINS,
  COMPARE_METRICS,
  sampleTelemetryAtDistance,
  getHoverDistanceFromEvent,
  drawTrackMap,
  drawTelemetryChart,
  drawWeightSweepChart,
  drawSavedComparisonChart,
  drawCompareMetricChart,
} from './charts.js';

const COMPARE_COLORS = ['#38bdf8', '#f59e0b', '#34d399', '#f472b6'];
const MAX_COMPARE_SERIES = 4;
const LAP_LABELS = ['1st', '2nd', '3rd'];

const initialPreset = getPresetById('ev_2026');
const compareSimCache = new Map();

const state = {
  activePresetId: initialPreset.id,
  params: initialPreset.params,
  presetFeedback: '',
  activeTab: 'profile',
  activeLap: 0,
  mapMetric: 'speedKmh',
  profileHoverDistM: null,
  compare: {
    series: [
      { uid: 'cmp_1', source: 'current', lap: 0, visible: true },
      { uid: 'cmp_2', source: 'current', lap: 2, visible: true },
    ],
    nextUid: 3,
    metrics: COMPARE_METRICS.map(m => m.key),
    hoverDistM: null,
    hoverMetricKey: null,
    renderedMetricSignature: '',
  },
  simResult: null,
  sweepResult: null,
  savedRuns: [],
};

const $ = id => document.getElementById(id);

function getOfficialResult() {
  return OFFICIAL_RESULTS[state.params.officialResultId] || null;
}

function populateOfficialSelect() {
  const sel = $('select-official-result');
  sel.innerHTML = '';
  const noneOpt = document.createElement('option');
  noneOpt.value = '';
  noneOpt.textContent = '比較なし';
  sel.appendChild(noneOpt);
  for (const res of Object.values(OFFICIAL_RESULTS)) {
    const opt = document.createElement('option');
    opt.value = res.id;
    opt.textContent = res.label;
    sel.appendChild(opt);
  }
}

function renderPresetSelector() {
  const { defaults, custom } = listPresets();
  const sel = $('preset-select');
  sel.innerHTML = '';

  const defGroup = document.createElement('optgroup');
  defGroup.label = 'デフォルトプリセット';
  for (const p of defaults) {
    const opt = document.createElement('option');
    opt.value = p.id;
    opt.textContent = p.name;
    defGroup.appendChild(opt);
  }
  sel.appendChild(defGroup);

  if (custom.length) {
    const customGroup = document.createElement('optgroup');
    customGroup.label = 'カスタムプリセット';
    for (const p of custom) {
      const opt = document.createElement('option');
      opt.value = p.id;
      opt.textContent = p.name;
      customGroup.appendChild(opt);
    }
    sel.appendChild(customGroup);
  }

  const active = getPresetById(state.activePresetId) || defaults[0];
  state.activePresetId = active.id;
  sel.value = active.id;

  const isCustom = !active.isDefault;
  $('btn-preset-overwrite').hidden = !isCustom;
  $('btn-preset-delete').hidden = !isCustom;

  if (state.presetFeedback) {
    $('preset-note').textContent = state.presetFeedback;
  } else {
    const off = getOfficialResult();
    const parts = [];
    if (active.note) parts.push(active.note);
    if (off) parts.push(`公式: ${off.totalStr}`);
    $('preset-note').textContent = parts.join(' / ');
  }
}

function syncControlsFromParams() {
  const p = state.params;
  renderPresetSelector();

  $('num-vehicle-mass').value = p.vehicleMassKg;
  $('rng-vehicle-mass').value = p.vehicleMassKg;
  $('num-rider-mass').value = p.riderMassKg;
  $('rng-rider-mass').value = p.riderMassKg;
  $('total-mass-display').textContent = (p.vehicleMassKg + p.riderMassKg).toFixed(1);

  document.querySelectorAll('.seg-btn[data-drive]').forEach(btn => {
    btn.classList.toggle('active', btn.dataset.drive === p.driveType);
  });
  $('num-motor-teeth').value = p.motorTeeth;
  $('rng-motor-teeth').value = Math.max(15, Math.min(25, p.motorTeeth));
  $('num-wheel-teeth').value = p.wheelTeeth;
  $('num-gear-eff').value = +(p.gearEff * 100).toFixed(1);
  $('num-tire-inch').value = p.tireDiameterInch;
  $('num-motor-rpm').value = p.motorNoLoadRpm;
  $('num-motor-ref-v').value = p.motorRefVolt;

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
  $('select-official-result').value = p.officialResultId || '';

  updateDrivetrainHint();
  updateEnvHint();
  updatePackHint();
}

function updateDrivetrainHint() {
  const p = state.params;
  const dt = resolveDrivetrain(p);
  $('gear-fields').hidden = !dt.isGear;
  $('gear-ratio-pill').hidden = !dt.isGear;
  if (dt.isGear) {
    $('gear-ratio-display').textContent = dt.gearRatio.toFixed(2);
    $('drivetrain-hint').textContent =
      `無負荷車速 ${dt.noLoadSpeedKmh.toFixed(1)} km/h (@${p.motorRefVolt}V) / 実効機械効率 ${(dt.mechEff * 100).toFixed(1)}%`;
  } else {
    $('drivetrain-hint').textContent =
      `ギアなし直結 / 実効機械効率 ${(dt.mechEff * 100).toFixed(1)}%`;
  }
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
  const off = getOfficialResult();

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

function positionChartTooltip(tooltipEl, plotX, containerWidth) {
  tooltipEl.hidden = false;
  const tipW = tooltipEl.offsetWidth || 210;
  const margin = 12;
  let left = plotX + 14;
  if (left + tipW > containerWidth - margin) {
    left = plotX - tipW - 14;
  }
  left = Math.max(margin, Math.min(containerWidth - tipW - margin, left));
  tooltipEl.style.left = `${Math.round(left)}px`;
}

function updateProfileHoverVisuals(hoverInfo = null) {
  const sim = state.simResult;
  if (!sim) return;
  const attack = sim.attacks[state.activeLap] || sim.attacks[0];
  const distM = hoverInfo ? hoverInfo.distM : state.profileHoverDistM;

  drawTrackMap($('canvas-map'), attack, state.mapMetric, distM);
  drawTelemetryChart($('canvas-telemetry'), attack, distM);

  const tooltip = $('tooltip-profile');
  if (distM === null || distM === undefined) {
    tooltip.hidden = true;
    return;
  }

  const pt = sampleTelemetryAtDistance(attack?.telemetry, distM);
  if (!pt) {
    tooltip.innerHTML = `
      <div class="chart-tooltip-head">
        <span>${distM.toLocaleString()} m</span>
        <span class="text-danger">未到達</span>
      </div>
      <div style="color:#94a3b8;">電欠停止地点 (${attack.distM.toLocaleString()} m) より先です</div>
    `;
  } else {
    const gradeSign = pt.gradePct > 0 ? '+' : '';
    tooltip.innerHTML = `
      <div class="chart-tooltip-head">
        <span>${pt.d.toLocaleString()} m</span>
        <span>${formatTime(pt.t)}</span>
      </div>
      <div class="chart-tooltip-grid">
        <span class="chart-tooltip-label">標高 / 勾配</span>
        <span class="chart-tooltip-val">${pt.elev.toFixed(1)} m (${gradeSign}${pt.gradePct.toFixed(1)}%)</span>
        <span class="chart-tooltip-label"><span class="tooltip-dot" style="background:#38bdf8;"></span>速度</span>
        <span class="chart-tooltip-val">${pt.speedKmh.toFixed(1)} km/h</span>
        <span class="chart-tooltip-label"><span class="tooltip-dot" style="background:#f59e0b;"></span>電流</span>
        <span class="chart-tooltip-val">${pt.currentA.toFixed(2)} A</span>
        <span class="chart-tooltip-label">電圧 / 電力</span>
        <span class="chart-tooltip-val">${pt.voltageV.toFixed(1)} V / ${pt.powerW.toFixed(0)} W</span>
        <span class="chart-tooltip-label">周回消費 / SOC</span>
        <span class="chart-tooltip-val">${pt.lapAh.toFixed(3)} Ah / ${pt.socPct.toFixed(1)}%</span>
      </div>
    `;
  }

  const canvas = $('canvas-telemetry');
  const rect = canvas.getBoundingClientRect();
  const plotX = hoverInfo ? hoverInfo.plotX : TELEMETRY_MARGINS.left + (distM / 5807) * (rect.width - TELEMETRY_MARGINS.left - TELEMETRY_MARGINS.right);
  positionChartTooltip(tooltip, plotX, rect.width);
}

function renderProfileTab() {
  const sim = state.simResult;
  const attack = sim.attacks[state.activeLap] || sim.attacks[0];
  updateProfileHoverVisuals();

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

function invalidateCompareCache(sourcePrefix = null) {
  if (!sourcePrefix) {
    compareSimCache.clear();
    return;
  }
  for (const key of compareSimCache.keys()) {
    if (key.startsWith(sourcePrefix)) {
      compareSimCache.delete(key);
    }
  }
}

function getCachedSimulation(cacheKey, params) {
  if (compareSimCache.has(cacheKey)) {
    return compareSimCache.get(cacheKey);
  }
  const sim = simulateRace(params, { recordTelemetry: true });
  compareSimCache.set(cacheKey, sim);
  return sim;
}

function shortenLabel(name, maxLen = 18) {
  const s = String(name || '');
  return s.length > maxLen ? `${s.slice(0, maxLen - 1)}…` : s;
}

function resolveCompareSource(sourceKey) {
  if (sourceKey === 'current') {
    return {
      sourceKey: 'current',
      label: '現在の設定',
      shortLabel: '現在',
      params: state.params,
      simResult: state.simResult,
    };
  }
  if (sourceKey.startsWith('preset:')) {
    const id = sourceKey.slice('preset:'.length);
    const preset = getPresetById(id);
    if (!preset) return null;
    const simResult = getCachedSimulation(sourceKey, preset.params);
    return {
      sourceKey,
      label: preset.name,
      shortLabel: shortenLabel(preset.name.replace('近大高専', ''), 18),
      params: preset.params,
      simResult,
    };
  }
  if (sourceKey.startsWith('saved:')) {
    const id = sourceKey.slice('saved:'.length);
    const run = state.savedRuns.find(r => r.id === id);
    if (!run) return null;
    const params = normalizePresetParams(run.params, run.params?.presetId);
    const simResult = getCachedSimulation(sourceKey, params);
    return {
      sourceKey,
      label: run.name,
      shortLabel: shortenLabel(run.name, 18),
      params,
      simResult,
    };
  }
  return null;
}

function reconcileCompareSeries() {
  for (const s of state.compare.series) {
    if (s.source !== 'current' && !resolveCompareSource(s.source)) {
      s.source = 'current';
    }
  }
}

function buildResolvedCompareSeries() {
  reconcileCompareSeries();
  return state.compare.series
    .map((s, idx) => {
      const resolved = resolveCompareSource(s.source);
      if (!resolved || !resolved.simResult) return null;
      const lapIdx = Math.max(0, Math.min(2, Number(s.lap) || 0));
      const attack = resolved.simResult.attacks[lapIdx] || resolved.simResult.attacks[0];
      return {
        uid: s.uid,
        index: idx,
        source: s.source,
        lap: lapIdx,
        lapLabel: LAP_LABELS[lapIdx],
        visible: s.visible,
        color: COMPARE_COLORS[idx % COMPARE_COLORS.length],
        label: resolved.label,
        shortLabel: resolved.shortLabel,
        params: resolved.params,
        simResult: resolved.simResult,
        attack,
      };
    })
    .filter(Boolean);
}

function buildCompareSourceOptionsHtml(selectedValue) {
  const { defaults, custom } = listPresets();
  const makeOpt = (value, text) =>
    `<option value="${escapeHtml(value)}"${value === selectedValue ? ' selected' : ''}>${escapeHtml(text)}</option>`;

  const groups = [
    `<optgroup label="リアルタイム">${makeOpt('current', '現在の設定（左パネル連動）')}</optgroup>`,
    `<optgroup label="デフォルトプリセット">${defaults.map(p => makeOpt(`preset:${p.id}`, p.name)).join('')}</optgroup>`,
  ];
  if (custom.length) {
    groups.push(
      `<optgroup label="カスタムプリセット">${custom.map(p => makeOpt(`preset:${p.id}`, p.name)).join('')}</optgroup>`
    );
  }
  if (state.savedRuns.length) {
    groups.push(
      `<optgroup label="保存済み結果">${state.savedRuns
        .map(r => makeOpt(`saved:${r.id}`, `${r.name} (${r.summary.totalMassKg}kg)`))
        .join('')}</optgroup>`
    );
  }
  return groups.join('');
}

function renderCompareSeriesControls() {
  const listEl = $('compare-series-list');
  const series = state.compare.series;
  const canDelete = series.length > 1;

  listEl.innerHTML = series
    .map((s, idx) => {
      const color = COMPARE_COLORS[idx % COMPARE_COLORS.length];
      const baseCell =
        idx === 0
          ? '<span class="series-base-badge">基準</span>'
          : `<button type="button" class="btn-link" data-cmp-act="make-base" data-uid="${s.uid}">基準に</button>`;
      const lapOpts = LAP_LABELS.map(
        (lb, li) => `<option value="${li}"${li === s.lap ? ' selected' : ''}>${lb}</option>`
      ).join('');
      return `
        <div class="compare-series-row${s.visible ? '' : ' is-hidden'}" data-uid="${s.uid}">
          <input type="checkbox" class="series-vis-check" data-cmp-act="toggle" data-uid="${s.uid}" ${s.visible ? 'checked' : ''} title="表示ON/OFF" />
          <span class="series-swatch" style="background:${color};"></span>
          <select class="input-select input-select-sm" data-cmp-act="source" data-uid="${s.uid}">
            ${buildCompareSourceOptionsHtml(s.source)}
          </select>
          <select class="input-select input-select-sm" data-cmp-act="lap" data-uid="${s.uid}">
            ${lapOpts}
          </select>
          ${baseCell}
          <button type="button" class="btn btn-danger btn-xs" data-cmp-act="remove" data-uid="${s.uid}" ${canDelete ? '' : 'disabled'} title="系列を削除">×</button>
        </div>
      `;
    })
    .join('');

  $('btn-compare-add').disabled = series.length >= MAX_COMPARE_SERIES;
}

function renderCompareMetricChips() {
  const activeSet = new Set(state.compare.metrics);
  $('compare-metric-chips').innerHTML = COMPARE_METRICS.map(
    m => `<button type="button" class="chip${activeSet.has(m.key) ? ' active' : ''}" data-cmp-metric="${m.key}">${m.label}</button>`
  ).join('');
}

function formatMetricNumber(val, metricDef) {
  if (metricDef.isDelta) {
    const sign = val > 0 ? '+' : '';
    return `${sign}${val.toFixed(metricDef.decimals)} s`;
  }
  return `${val.toFixed(metricDef.decimals)} ${metricDef.unit}`;
}

function formatMetricDiff(diff, metricDef) {
  if (Math.abs(diff) < Math.pow(10, -(metricDef.decimals + 1))) return '±0';
  const sign = diff > 0 ? '+' : '';
  return `${sign}${diff.toFixed(metricDef.decimals)} ${metricDef.unit}`;
}

function ensureCompareChartStages(activeMetrics, hasVisibleSeries) {
  const container = $('compare-charts-container');
  const sig = hasVisibleSeries ? activeMetrics.map(m => m.key).join('|') : '__empty__';

  container.classList.toggle('count-1', activeMetrics.length === 1);
  container.classList.toggle('count-2', activeMetrics.length === 2);

  if (state.compare.renderedMetricSignature === sig) {
    return;
  }
  state.compare.renderedMetricSignature = sig;

  if (!hasVisibleSeries) {
    container.innerHTML = '<div class="compare-empty">表示ONの系列がありません。上のチェックボックスをONにしてください。</div>';
    return;
  }
  if (!activeMetrics.length) {
    container.innerHTML = '<div class="compare-empty">表示する指標が選択されていません。上の指標チップを選択してください。</div>';
    return;
  }

  container.innerHTML = activeMetrics
    .map(
      m => `
        <div class="chart-stage" data-metric-stage="${m.key}">
          <div class="canvas-wrap compare-metric-wrap">
            <canvas data-compare-metric="${m.key}"></canvas>
          </div>
          <div class="chart-tooltip" data-compare-tooltip="${m.key}" hidden></div>
        </div>
      `
    )
    .join('');
}

function updateCompareChartsAndTooltip(resolvedSeries, hoverInfo = null) {
  const activeMetrics = COMPARE_METRICS.filter(m => state.compare.metrics.includes(m.key));
  const visibleSeries = resolvedSeries.filter(s => s.visible);
  ensureCompareChartStages(activeMetrics, visibleSeries.length > 0);
  if (!visibleSeries.length || !activeMetrics.length) return;

  const distM = hoverInfo ? hoverInfo.distM : state.compare.hoverDistM;
  const activeHoverKey = hoverInfo ? hoverInfo.metricKey : state.compare.hoverMetricKey;
  const container = $('compare-charts-container');

  // Redraw all synchronized metric canvases
  for (const m of activeMetrics) {
    const canvas = container.querySelector(`canvas[data-compare-metric="${m.key}"]`);
    if (canvas) {
      drawCompareMetricChart(canvas, resolvedSeries, m, distM);
    }
    const tip = container.querySelector(`[data-compare-tooltip="${m.key}"]`);
    if (tip) tip.hidden = true;
  }

  if (distM === null || distM === undefined || !activeHoverKey) return;
  const hoveredMetric = activeMetrics.find(m => m.key === activeHoverKey);
  if (!hoveredMetric) return;
  const tipEl = container.querySelector(`[data-compare-tooltip="${hoveredMetric.key}"]`);
  const canvasEl = container.querySelector(`canvas[data-compare-metric="${hoveredMetric.key}"]`);
  if (!tipEl || !canvasEl) return;

  const baseItem = visibleSeries[0];
  const sampled = visibleSeries.map(s => ({
    item: s,
    pt: sampleTelemetryAtDistance(s.attack.telemetry, distM),
  }));
  const firstPt = sampled.find(x => x.pt)?.pt || null;
  const basePt = sampled[0]?.pt || null;

  const elevText = firstPt
    ? `標高 ${firstPt.elev.toFixed(1)}m (${firstPt.gradePct > 0 ? '+' : ''}${firstPt.gradePct.toFixed(1)}%)`
    : '';

  const rowsHtml = sampled
    .map(({ item, pt }, idx) => {
      const labelHtml = `<span class="chart-tooltip-label"><span class="tooltip-dot" style="background:${item.color};"></span>${escapeHtml(item.shortLabel)} (${item.lapLabel})</span>`;
      if (!pt) {
        return `${labelHtml}<span class="chart-tooltip-val text-danger">未到達</span>`;
      }

      if (hoveredMetric.isDelta) {
        if (!basePt) {
          return `${labelHtml}<span class="chart-tooltip-val">${formatTime(pt.t)}</span>`;
        }
        const dt = pt.t - basePt.t;
        const valText = idx === 0
          ? `基準 (${formatTime(pt.t)})`
          : `<span class="${dt <= 0 ? 'text-good' : 'text-danger'}">${formatMetricNumber(dt, hoveredMetric)}</span> <span style="color:#94a3b8;font-weight:400;">(${formatTime(pt.t)})</span>`;
        return `${labelHtml}<span class="chart-tooltip-val">${valText}</span>`;
      }

      const val = pt[hoveredMetric.key];
      let diffSuffix = '';
      if (idx > 0 && basePt) {
        const diff = val - basePt[hoveredMetric.key];
        diffSuffix = ` <span style="color:#94a3b8;font-weight:400;">(${formatMetricDiff(diff, hoveredMetric)})</span>`;
      }
      return `${labelHtml}<span class="chart-tooltip-val">${formatMetricNumber(val, hoveredMetric)}${diffSuffix}</span>`;
    })
    .join('');

  tipEl.innerHTML = `
    <div class="chart-tooltip-head">
      <span>${distM.toLocaleString()} m</span>
      <span style="color:#94a3b8;font-weight:500;">${elevText}</span>
    </div>
    <div class="chart-tooltip-grid">${rowsHtml}</div>
  `;

  const rect = canvasEl.getBoundingClientRect();
  const plotX = hoverInfo
    ? hoverInfo.plotX
    : COMPARE_MARGINS.left + (distM / 5807) * (rect.width - COMPARE_MARGINS.left - COMPARE_MARGINS.right);
  positionChartTooltip(tipEl, plotX, rect.width);
}

function renderCompareSummaryTable(resolvedSeries) {
  const tbody = $('tbody-compare-summary');
  const visible = resolvedSeries.filter(s => s.visible);
  if (!visible.length) {
    tbody.innerHTML =
      '<tr><td colspan="7" style="text-align:center;color:#94a3b8;padding:16px;">表示ONの系列がありません。</td></tr>';
    return;
  }

  const base = visible[0];
  tbody.innerHTML = visible
    .map((s, idx) => {
      const a = s.attack;
      const p = s.params;
      const roadLabel = (ROAD_CONDITIONS[p.roadCondition] || ROAD_CONDITIONS.dry).label;
      const driveText = p.driveType === 'gear' ? `${p.wheelTeeth}:${p.motorTeeth}T` : 'DD';
      const condText = `${s.simResult.totalMassKg}kg / ${driveText} / ${p.ambientTempC}℃・${roadLabel}`;

      let timeHtml = a.finished ? `<strong>${formatTime(a.timeSec)}</strong>` : `<span class="text-danger">未完走 (${a.distM}m)</span>`;
      if (idx === 0) {
        timeHtml += '<span class="compare-delta-note" style="color:#7dd3fc;">基準</span>';
      } else if (a.finished && base.attack.finished) {
        const diff = a.timeSec - base.attack.timeSec;
        timeHtml += `<span class="compare-delta-note ${diff <= 0 ? 'text-good' : 'text-danger'}">(${formatDelta(diff)})</span>`;
      }

      let ahHtml = `${a.lapAh.toFixed(3)} Ah`;
      if (idx > 0) {
        const dAh = a.lapAh - base.attack.lapAh;
        const sign = dAh > 0 ? '+' : '';
        ahHtml += `<span class="compare-delta-note" style="color:#94a3b8;">(${sign}${dAh.toFixed(3)})</span>`;
      }

      return `
        <tr class="${idx === 0 ? 'row-current' : ''}">
          <td>
            <span class="compare-summary-name">
              <span class="series-swatch" style="background:${s.color};"></span>
              <strong>${escapeHtml(s.shortLabel)}</strong>
              <span class="pill" style="padding:1px 7px;font-size:11px;">${s.lapLabel}</span>
            </span>
          </td>
          <td>${escapeHtml(condText)}</td>
          <td>${timeHtml}</td>
          <td>${ahHtml}</td>
          <td>${a.energyWh.toFixed(1)} Wh</td>
          <td>${a.avgSpeedKmh.toFixed(1)} / ${a.maxSpeedKmh.toFixed(1)} km/h</td>
          <td>${a.endSocPct.toFixed(1)}%</td>
        </tr>
      `;
    })
    .join('');
}

function renderCompareTab() {
  const resolvedSeries = buildResolvedCompareSeries();
  renderCompareSeriesControls();
  renderCompareMetricChips();
  updateCompareChartsAndTooltip(resolvedSeries);
  renderCompareSummaryTable(resolvedSeries);
}

function renderWeightTab() {
  if (!state.sweepResult) {
    state.sweepResult = runWeightSweep(state.params);
  }
  const sweep = state.sweepResult;
  const off = getOfficialResult();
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
      const driveInfo = r.params?.driveType === 'gear'
        ? ` / ${r.params.wheelTeeth ?? 180}:${r.params.motorTeeth ?? 21}T`
        : '';
      const envLine = `${tempVal}℃・${roadLabel}${driveInfo}`;
      return `
        <tr>
          <td><strong>${escapeHtml(r.name)}</strong><div style="font-size:11px;color:#94a3b8;">${dateStr}</div></td>
          <td>${r.summary.totalMassKg}kg / ${r.summary.batteryConfig}<div style="font-size:11px;color:#94a3b8;">${envLine}</div></td>
          <td>${laps}</td>
          <td class="${r.summary.allFinished ? '' : 'text-danger'}"><strong>${r.summary.totalStr}</strong></td>
          <td>${r.summary.totalUsedAh.toFixed(2)}Ah / ${r.summary.finalSocPct.toFixed(1)}%</td>
          <td class="action-cell">
            <button type="button" class="btn btn-secondary btn-xs" data-act="compare" data-id="${r.id}">比較</button>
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
  updateDrivetrainHint();
  syncWeatherPresetChips();
  updateEnvHint();
  updatePackHint();
  renderSummary();
  renderActiveTab();
}

function renderActiveTab() {
  if (state.activeTab === 'profile') {
    renderProfileTab();
  } else if (state.activeTab === 'compare') {
    renderCompareTab();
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
  // Preset switcher (loads full preset including weather & drivetrain)
  $('preset-select').addEventListener('change', e => {
    const preset = getPresetById(e.target.value);
    if (!preset) return;
    state.activePresetId = preset.id;
    state.params = preset.params;
    state.presetFeedback = '';
    $('preset-create-form').hidden = true;
    syncControlsFromParams();
    recomputeAndRender();
  });

  // Custom preset create / overwrite / delete
  $('btn-preset-new-toggle').addEventListener('click', () => {
    const form = $('preset-create-form');
    form.hidden = !form.hidden;
    if (!form.hidden) {
      const current = getPresetById(state.activePresetId);
      $('input-preset-name').value = '';
      $('input-preset-note').value = '';
      $('input-preset-name').placeholder = current ? `例: ${current.name.slice(0, 14)} 改` : 'プリセット名';
      $('input-preset-name').focus();
    }
  });
  $('btn-preset-cancel-new').addEventListener('click', () => {
    $('preset-create-form').hidden = true;
  });
  $('btn-preset-save-new').addEventListener('click', () => {
    const name = $('input-preset-name').value.trim();
    const note = $('input-preset-note').value.trim();
    const { ok, preset } = createCustomPreset(name, state.params, note);
    if (ok && preset) {
      state.activePresetId = preset.id;
      state.params = preset.params;
      state.presetFeedback = `「${preset.name}」をカスタムプリセットに保存しました`;
      $('preset-create-form').hidden = true;
      syncControlsFromParams();
      recomputeAndRender();
    } else {
      state.presetFeedback = 'プリセットの保存に失敗しました（ブラウザ容量上限を確認してください）';
      renderPresetSelector();
    }
  });
  $('btn-preset-overwrite').addEventListener('click', () => {
    const { ok, preset } = updateCustomPreset(state.activePresetId, state.params);
    if (ok && preset) {
      invalidateCompareCache(`preset:${preset.id}`);
      state.params = preset.params;
      state.presetFeedback = `「${preset.name}」を現在の設定で上書きしました`;
      renderPresetSelector();
      if (state.activeTab === 'compare') renderCompareTab();
    }
  });
  $('btn-preset-delete').addEventListener('click', () => {
    const current = getPresetById(state.activePresetId);
    if (!current || current.isDefault) return;
    if (!window.confirm(`カスタムプリセット「${current.name}」を削除しますか？`)) return;
    const { ok } = deleteCustomPreset(current.id);
    if (ok) {
      invalidateCompareCache(`preset:${current.id}`);
      const fallback = getPresetById('ev_2026');
      state.activePresetId = fallback.id;
      state.params = fallback.params;
      state.presetFeedback = `「${current.name}」を削除しました`;
      syncControlsFromParams();
      recomputeAndRender();
    }
  });

  // Drivetrain type & gear settings
  document.querySelectorAll('.seg-btn[data-drive]').forEach(btn => {
    btn.addEventListener('click', () => {
      const next = btn.dataset.drive;
      if ((next !== 'dd' && next !== 'gear') || state.params.driveType === next) return;
      state.params.driveType = next;
      if (next === 'gear' && state.params.gearEff >= 0.999) {
        state.params.gearEff = 0.95;
      }
      syncControlsFromParams();
      recomputeAndRender();
    });
  });
  bindSliderAndNumber('rng-motor-teeth', 'num-motor-teeth', v => {
    state.params.motorTeeth = Math.max(8, Math.round(v));
  });
  $('num-wheel-teeth').addEventListener('input', e => {
    const v = parseFloat(e.target.value);
    if (!Number.isNaN(v) && v >= 20) {
      state.params.wheelTeeth = Math.round(v);
      recomputeAndRender();
    }
  });
  $('num-gear-eff').addEventListener('input', e => {
    const v = parseFloat(e.target.value);
    if (!Number.isNaN(v) && v >= 50) {
      state.params.gearEff = Math.min(1.0, Math.max(0.5, v / 100));
      recomputeAndRender();
    }
  });
  $('num-tire-inch').addEventListener('input', e => {
    const v = parseFloat(e.target.value);
    if (!Number.isNaN(v) && v >= 8) {
      state.params.tireDiameterInch = v;
      recomputeAndRender();
    }
  });
  $('num-motor-rpm').addEventListener('input', e => {
    const v = parseFloat(e.target.value);
    if (!Number.isNaN(v) && v >= 100) {
      state.params.motorNoLoadRpm = v;
      recomputeAndRender();
    }
  });
  $('num-motor-ref-v').addEventListener('input', e => {
    const v = parseFloat(e.target.value);
    if (!Number.isNaN(v) && v >= 5) {
      state.params.motorRefVolt = v;
      recomputeAndRender();
    }
  });
  $('select-official-result').addEventListener('change', e => {
    state.params.officialResultId = e.target.value || '';
    state.presetFeedback = '';
    renderPresetSelector();
    recomputeAndRender();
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

  // Profile telemetry hover -> crosshair + tooltip + track map marker
  const profileCanvas = $('canvas-telemetry');
  profileCanvas.addEventListener('mousemove', e => {
    const info = getHoverDistanceFromEvent(profileCanvas, e.clientX, TELEMETRY_MARGINS);
    if (!info) {
      if (state.profileHoverDistM !== null) {
        state.profileHoverDistM = null;
        updateProfileHoverVisuals();
      }
      return;
    }
    state.profileHoverDistM = info.distM;
    updateProfileHoverVisuals(info);
  });
  profileCanvas.addEventListener('mouseleave', () => {
    if (state.profileHoverDistM !== null) {
      state.profileHoverDistM = null;
      updateProfileHoverVisuals();
    }
  });

  // Generic graph comparison controls
  document.querySelectorAll('[data-compare-preset]').forEach(btn => {
    btn.addEventListener('click', () => {
      const mode = btn.dataset.comparePreset;
      const makeSeries = items =>
        items.map(it => ({
          uid: `cmp_${state.compare.nextUid++}`,
          source: it.source,
          lap: it.lap,
          visible: true,
        }));

      if (mode === 'laps') {
        state.compare.series = makeSeries([
          { source: 'current', lap: 0 },
          { source: 'current', lap: 1 },
          { source: 'current', lap: 2 },
        ]);
      } else if (mode === 'ev_years') {
        state.compare.series = makeSeries([
          { source: 'preset:ev_2026', lap: 0 },
          { source: 'preset:ev_2025', lap: 0 },
        ]);
      } else if (mode === 'teams_2026') {
        state.compare.series = makeSeries([
          { source: 'preset:ev_2026', lap: 0 },
          { source: 'preset:mono_2026', lap: 0 },
        ]);
      } else if (mode === 'current_vs_2025') {
        state.compare.series = makeSeries([
          { source: 'current', lap: state.activeLap },
          { source: 'preset:ev_2025', lap: state.activeLap },
        ]);
      }
      renderCompareTab();
    });
  });

  $('btn-compare-add').addEventListener('click', () => {
    if (state.compare.series.length >= MAX_COMPARE_SERIES) return;
    const used = new Set(state.compare.series.map(s => `${s.source}:${s.lap}`));
    const candidates = [
      { source: 'current', lap: 1 },
      { source: 'current', lap: 2 },
      { source: 'current', lap: 0 },
      { source: 'preset:ev_2025', lap: 0 },
      { source: 'preset:mono_2026', lap: 0 },
    ];
    const picked = candidates.find(c => !used.has(`${c.source}:${c.lap}`)) || { source: 'preset:ev_2026', lap: 0 };
    state.compare.series.push({
      uid: `cmp_${state.compare.nextUid++}`,
      source: picked.source,
      lap: picked.lap,
      visible: true,
    });
    renderCompareTab();
  });

  const seriesListEl = $('compare-series-list');
  seriesListEl.addEventListener('change', e => {
    const target = e.target.closest('[data-cmp-act]');
    if (!target) return;
    const act = target.dataset.cmpAct;
    const item = state.compare.series.find(s => s.uid === target.dataset.uid);
    if (!item) return;

    if (act === 'toggle') {
      item.visible = Boolean(target.checked);
    } else if (act === 'source') {
      item.source = target.value;
    } else if (act === 'lap') {
      item.lap = Math.max(0, Math.min(2, Number(target.value) || 0));
    }
    renderCompareTab();
  });

  seriesListEl.addEventListener('click', e => {
    const btn = e.target.closest('button[data-cmp-act]');
    if (!btn) return;
    const act = btn.dataset.cmpAct;
    const idx = state.compare.series.findIndex(s => s.uid === btn.dataset.uid);
    if (idx < 0) return;

    if (act === 'remove' && state.compare.series.length > 1) {
      state.compare.series.splice(idx, 1);
      renderCompareTab();
    } else if (act === 'make-base' && idx > 0) {
      const [moved] = state.compare.series.splice(idx, 1);
      state.compare.series.unshift(moved);
      renderCompareTab();
    }
  });

  $('compare-metric-chips').addEventListener('click', e => {
    const btn = e.target.closest('.chip[data-cmp-metric]');
    if (!btn) return;
    const key = btn.dataset.cmpMetric;
    const idx = state.compare.metrics.indexOf(key);
    if (idx >= 0) {
      state.compare.metrics.splice(idx, 1);
    } else {
      state.compare.metrics.push(key);
    }
    renderCompareTab();
  });

  $('btn-compare-metrics-all').addEventListener('click', () => {
    state.compare.metrics = COMPARE_METRICS.map(m => m.key);
    renderCompareTab();
  });

  // Synchronized hover across all comparison metric canvases
  const compareContainer = $('compare-charts-container');
  compareContainer.addEventListener('mousemove', e => {
    const canvas = e.target.closest('canvas[data-compare-metric]');
    if (!canvas) return;
    const metricKey = canvas.dataset.compareMetric;
    const info = getHoverDistanceFromEvent(canvas, e.clientX, COMPARE_MARGINS);
    if (!info) {
      if (state.compare.hoverDistM !== null) {
        state.compare.hoverDistM = null;
        state.compare.hoverMetricKey = null;
        updateCompareChartsAndTooltip(buildResolvedCompareSeries());
      }
      return;
    }
    state.compare.hoverDistM = info.distM;
    state.compare.hoverMetricKey = metricKey;
    updateCompareChartsAndTooltip(buildResolvedCompareSeries(), { ...info, metricKey });
  });

  compareContainer.addEventListener('mouseleave', () => {
    if (state.compare.hoverDistM !== null) {
      state.compare.hoverDistM = null;
      state.compare.hoverMetricKey = null;
      updateCompareChartsAndTooltip(buildResolvedCompareSeries());
    }
  });

  // Save to localStorage
  $('btn-save-run').addEventListener('click', () => {
    const input = $('input-save-name');
    const activePreset = getPresetById(state.activePresetId);
    const roadLabel = (ROAD_CONDITIONS[state.params.roadCondition] || ROAD_CONDITIONS.dry).label;
    const baseLabel = activePreset ? activePreset.name.split(' ')[0] : '条件';
    const autoName = `${baseLabel} ${state.simResult.totalMassKg}kg ${state.params.ambientTempC}℃/${roadLabel}`;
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
    if (state.activeTab === 'compare') renderCompareSeriesControls();
  });

  // Export current telemetry CSV & checkpoints Ah CSV
  $('btn-export-current-csv').addEventListener('click', () => {
    if (!state.simResult) return;
    downloadTelemetryCsv(state.simResult.attacks, `${state.activePresetId}_${state.simResult.totalMassKg}kg`);
  });
  $('btn-export-cp-csv').addEventListener('click', () => {
    if (!state.simResult) return;
    downloadCheckpointsCsv(state.simResult, `${state.activePresetId}_${state.simResult.totalMassKg}kg`);
  });

  // Saved runs table actions (event delegation)
  $('tbody-saved').addEventListener('click', e => {
    const btn = e.target.closest('button[data-act]');
    if (!btn) return;
    const act = btn.dataset.act;
    const id = btn.dataset.id;
    const target = state.savedRuns.find(r => r.id === id);
    if (!target) return;

    if (act === 'compare') {
      const sourceKey = `saved:${target.id}`;
      const existing = state.compare.series.find(s => s.source === sourceKey);
      if (existing) {
        existing.visible = true;
      } else {
        const entry = {
          uid: `cmp_${state.compare.nextUid++}`,
          source: sourceKey,
          lap: state.activeLap,
          visible: true,
        };
        if (state.compare.series.length < MAX_COMPARE_SERIES) {
          state.compare.series.push(entry);
        } else {
          state.compare.series[state.compare.series.length - 1] = entry;
        }
      }
      switchTab('compare');
    } else if (act === 'load') {
      const restored = normalizePresetParams(target.params, target.params?.presetId);
      if (target.params?.officialResultId === undefined && OFFICIAL_RESULTS[restored.presetId]) {
        restored.officialResultId = restored.presetId;
      }
      if (getPresetById(restored.presetId)) {
        state.activePresetId = restored.presetId;
      }
      state.params = restored;
      state.presetFeedback = '';
      syncControlsFromParams();
      recomputeAndRender();
      $('save-feedback').textContent = `「${target.name}」の条件を復元しました`;
    } else if (act === 'csv') {
      const rerun = simulateRace(target.params, { recordTelemetry: true });
      downloadTelemetryCsv(rerun.attacks, target.name);
    } else if (act === 'del') {
      invalidateCompareCache(`saved:${id}`);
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
    invalidateCompareCache('saved:');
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
  populateOfficialSelect();
  state.savedRuns = loadSavedRuns();
  $('saved-count-badge').textContent = String(state.savedRuns.length);
  syncControlsFromParams();
  initEvents();
  recomputeAndRender();
}

bootstrap();
