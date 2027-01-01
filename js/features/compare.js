// Feature module: Multi-series synchronized graph comparison tab.
// Supports arbitrary mixing of live simulation, presets, saved simulation runs,
// and measured checkpoint datasets across any attack lap.

import { COURSE_LENGTH_M, SECTORS } from '../course-data.js';
import { simulateRace } from '../physics.js';
import { listPresets, getPresetById, normalizePresetParams } from '../presets.js';
import { adaptSimRun, adaptMeasuredRun } from '../run-adapter.js';
import {
  prepareCanvas,
  getChartTheme,
  getCanvasCssWidth,
  sampleTelemetryAtDistance,
  getHoverDistanceFromEvent,
  distanceToPlotX,
  positionChartTooltip,
  drawDistanceGrid,
  drawElevationBackground,
  drawCheckpointLines,
  drawSectorLines,
  drawHoverCrosshair,
  drawSeriesDot,
} from '../chart-core.js';
import { formatTime, formatDelta, formatSectorTime, escapeHtml, shortenLabel } from '../format.js';
import { bindChartPointerInteraction } from '../scroll-lock.js';

export const COMPARE_MARGINS = Object.freeze({ left: 54, right: 20, top: 24, bottom: 24 });
const COMPACT_COMPARE_MARGINS = Object.freeze({ left: 42, right: 12, top: 24, bottom: 24 });

export function getCompareMargins(width) {
  return width < 520 ? COMPACT_COMPARE_MARGINS : COMPARE_MARGINS;
}

export const COMPARE_COLORS = Object.freeze(['#38bdf8', '#f59e0b', '#34d399', '#f472b6']);
export const MAX_COMPARE_SERIES = 4;

export const COMPARE_METRICS = Object.freeze([
  { key: 'speedKmh', label: '速度', axisTitle: '速度 [km/h]', compactTitle: '速度 [km/h]', unit: 'km/h', decimals: 1, zeroFloor: true },
  { key: 'lapAh', label: '周回消費Ah', axisTitle: '周回累積消費 [Ah]', compactTitle: '周回消費 [Ah]', unit: 'Ah', decimals: 3, zeroFloor: true },
  { key: 'segAhRate', label: '区間消費率', axisTitle: '区間消費率 [Ah/km]', compactTitle: '消費率 [Ah/km]', unit: 'Ah/km', decimals: 3, zeroFloor: true },
  { key: 'deltaTimeSec', label: 'タイム差 Δt', axisTitle: '基準比タイム差 Δt [秒]（−が先行 / ＋が遅れ）', compactTitle: 'タイム差 Δt [s] (−先行/+遅れ)', unit: 's', decimals: 2, isDelta: true },
  { key: 'currentA', label: '電流', axisTitle: '電流 [A]', compactTitle: '電流 [A]', unit: 'A', decimals: 2, zeroFloor: true },
  { key: 'voltageV', label: '電圧', axisTitle: '端子電圧 [V]', compactTitle: '電圧 [V]', unit: 'V', decimals: 2, zeroFloor: false },
  { key: 'powerW', label: '電力', axisTitle: '消費電力 [W]', compactTitle: '電力 [W]', unit: 'W', decimals: 0, zeroFloor: true },
]);

const LAP_LABELS = ['1st', '2nd', '3rd'];

function isFiniteNum(v) {
  return v !== null && v !== undefined && Number.isFinite(v);
}

// Uniform distance grid (every 50m + exact finish) for aligned delta-time plotting
const COMPARE_SAMPLE_DISTANCES = (() => {
  const ds = [];
  for (let d = 0; d < COURSE_LENGTH_M; d += 50) ds.push(d);
  ds.push(COURSE_LENGTH_M);
  return ds;
})();

// Bounded LRU-style cache keyed by normalized params value.
export function createValueSimCache(maxEntries = 16, runner = p => adaptSimRun(simulateRace(p, { recordTelemetry: true }))) {
  const map = new Map();
  return {
    get(params) {
      const key = JSON.stringify(params);
      if (map.has(key)) {
        const val = map.get(key);
        map.delete(key);
        map.set(key, val);
        return val;
      }
      const sim = runner(params);
      map.set(key, sim);
      if (map.size > maxEntries) {
        const oldestKey = map.keys().next().value;
        map.delete(oldestKey);
      }
      return sim;
    },
    get size() {
      return map.size;
    },
    clear() {
      map.clear();
    },
  };
}

function buildMetricPoints(seriesItem, baseItem, metricDef) {
  const tel = seriesItem?.attack?.telemetry || [];
  if (tel.length < 2) return [];

  if (!metricDef.isDelta) {
    const pts = [];
    for (const pt of tel) {
      const v = pt[metricDef.key];
      if (isFiniteNum(v)) {
        pts.push({ d: pt.d, v });
      }
    }
    return pts;
  }

  const baseTel = baseItem?.attack?.telemetry || [];
  if (baseTel.length < 2) return [];
  const pts = [];
  for (const d of COMPARE_SAMPLE_DISTANCES) {
    const pBase = sampleTelemetryAtDistance(baseTel, d);
    const pCur = sampleTelemetryAtDistance(tel, d);
    if (!pBase || !pCur || !isFiniteNum(pBase.t) || !isFiniteNum(pCur.t)) continue;
    pts.push({ d, v: +(pCur.t - pBase.t).toFixed(3) });
  }
  return pts;
}

function niceStep(range, targetSteps = 4) {
  if (range <= 0) return 1;
  const rough = range / targetSteps;
  const mag = Math.pow(10, Math.floor(Math.log10(rough)));
  const norm = rough / mag;
  if (norm <= 1.2) return 1 * mag;
  if (norm <= 2.2) return 2 * mag;
  if (norm <= 3.2) return 2.5 * mag;
  if (norm <= 6.0) return 5 * mag;
  return 10 * mag;
}

function formatAxisTick(v, metricDef) {
  if (metricDef.isDelta) {
    if (Math.abs(v) < 1e-6) return '0s';
    const sign = v > 0 ? '+' : '';
    const digits = Math.abs(v) < 10 && !Number.isInteger(v) ? 1 : 0;
    return `${sign}${v.toFixed(digits)}s`;
  }
  if (metricDef.key === 'lapAh' || metricDef.key === 'segAhRate') return v.toFixed(2);
  if (metricDef.key === 'voltageV') return v.toFixed(1);
  if (metricDef.key === 'currentA') return Math.abs(v) < 10 && !Number.isInteger(v) ? v.toFixed(1) : v.toFixed(0);
  return String(Math.round(v));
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

export function drawCompareMetricChart(canvas, seriesList, metricDef, hoverDistM = null) {
  const { ctx, w, h } = prepareCanvas(canvas);
  const theme = getChartTheme();
  const compact = w < 520;
  const margins = getCompareMargins(w);
  const mL = margins.left;
  const mR = margins.right;
  const mT = margins.top;
  const mB = margins.bottom;
  const plotW = w - mL - mR;
  const plotH = h - mT - mB;

  const xOf = drawDistanceGrid(ctx, { h, mL, mT, plotW, plotH, labelBottomOffset: 7, theme });
  drawElevationBackground(ctx, {
    xOf,
    mT,
    plotH,
    heightRatio: 0.55,
    theme,
    fillStyle: theme.compareElevationFill,
  });

  const visibleSeries = seriesList.filter(s => s && s.visible && s.attack);
  const baseItem = visibleSeries[0] || null;

  ctx.textAlign = 'left';
  ctx.font = compact ? 'bold 10.5px system-ui, sans-serif' : 'bold 11px system-ui, sans-serif';
  ctx.fillStyle = theme.titleText;
  ctx.fillText(compact && metricDef.compactTitle ? metricDef.compactTitle : metricDef.axisTitle, mL, 15);

  if (!visibleSeries.length) return;

  const seriesPoints = visibleSeries.map(s => ({
    item: s,
    points: buildMetricPoints(s, baseItem, metricDef),
  }));

  const allVals = [];
  for (const sp of seriesPoints) {
    for (const pt of sp.points) allVals.push(pt.v);
  }
  if (!allVals.length) {
    drawSectorLines(ctx, { xOf, mT, plotH, theme });
    drawCheckpointLines(ctx, {
      xOf,
      mT,
      plotH,
      theme,
      strokeStyle: theme.compareCheckpointStroke,
      textStyle: theme.compareCheckpointText,
      font: 'bold 9px system-ui, sans-serif',
      labelOffsetY: 10,
    });
    ctx.fillStyle = theme.axisText;
    ctx.font = compact ? '10.5px system-ui, sans-serif' : '11.5px system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText('選択中の系列にはこの指標のデータがありません', mL + plotW / 2, mT + plotH / 2);
    return;
  }

  let minV = Math.min(...allVals);
  let maxV = Math.max(...allVals);

  if (metricDef.isDelta) {
    const absMax = Math.max(2, Math.abs(minV), Math.abs(maxV));
    const step = niceStep(absMax * 2, 4);
    const bound = Math.ceil(absMax / step) * step;
    minV = -bound;
    maxV = bound;
  } else if (metricDef.zeroFloor) {
    minV = 0;
    const floorMax = metricDef.key === 'lapAh' || metricDef.key === 'segAhRate' ? 0.2 : 5;
    const rawMax = Math.max(maxV, floorMax);
    const step = niceStep(rawMax, 4);
    maxV = Math.ceil((rawMax * 1.05) / step) * step;
  } else {
    const pad = Math.max(1.0, (maxV - minV) * 0.15);
    const step = niceStep(maxV - minV + pad * 2, 4);
    minV = Math.floor((minV - pad) / step) * step;
    maxV = Math.ceil((maxV + pad) / step) * step;
    if (maxV - minV < 2) {
      minV -= 1;
      maxV += 1;
    }
  }

  const yOf = v => mT + plotH - ((v - minV) / Math.max(1e-6, maxV - minV)) * plotH;

  ctx.font = '10px system-ui, sans-serif';
  const ySteps = 4;
  for (let i = 0; i <= ySteps; i++) {
    const frac = i / ySteps;
    const val = minV + (maxV - minV) * frac;
    const y = mT + plotH - frac * plotH;
    ctx.strokeStyle = theme.gridLight;
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(mL, y);
    ctx.lineTo(mL + plotW, y);
    ctx.stroke();

    ctx.fillStyle = theme.axisText;
    ctx.textAlign = 'right';
    ctx.fillText(formatAxisTick(val, metricDef), mL - 7, y + 3);
  }

  if (metricDef.isDelta) {
    const y0 = yOf(0);
    ctx.save();
    ctx.strokeStyle = theme.zeroLine;
    ctx.lineWidth = 1.2;
    ctx.setLineDash([5, 4]);
    ctx.beginPath();
    ctx.moveTo(mL, y0);
    ctx.lineTo(mL + plotW, y0);
    ctx.stroke();
    ctx.restore();
  }

  drawSectorLines(ctx, { xOf, mT, plotH, theme });
  drawCheckpointLines(ctx, {
    xOf,
    mT,
    plotH,
    theme,
    strokeStyle: theme.compareCheckpointStroke,
    textStyle: theme.compareCheckpointText,
    font: 'bold 9px system-ui, sans-serif',
    labelOffsetY: 10,
  });

  // Draw series lines (reverse order so Base series stays cleanly visible on top)
  for (let i = seriesPoints.length - 1; i >= 0; i--) {
    const { item, points } = seriesPoints[i];
    const isMeasured = item.attack?.kind === 'measured';
    if (points.length >= 2) {
      ctx.save();
      if (isMeasured) ctx.setLineDash([5, 3]);
      ctx.beginPath();
      points.forEach((pt, idx) => {
        const x = xOf(pt.d);
        const y = yOf(pt.v);
        if (idx === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      });
      ctx.strokeStyle = item.color;
      ctx.lineWidth = i === 0 ? 2.2 : 1.9;
      ctx.stroke();
      ctx.restore();
    }

    // Draw observed checkpoint / sector dots for measured series
    if (isMeasured && item.attack.observedPoints) {
      if (metricDef.isDelta) {
        const baseTel = baseItem?.attack?.telemetry || [];
        for (const kp of item.attack.observedPoints.t || []) {
          const pBase = sampleTelemetryAtDistance(baseTel, kp.d);
          if (pBase && isFiniteNum(pBase.t)) {
            drawSeriesDot(ctx, xOf(kp.d), yOf(kp.v - pBase.t), 3.8, item.color, theme.dotStroke);
          }
        }
      } else {
        const obs = item.attack.observedPoints[metricDef.key];
        if (Array.isArray(obs)) {
          for (const kp of obs) {
            drawSeriesDot(ctx, xOf(kp.d), yOf(kp.v), 3.8, item.color, theme.dotStroke);
          }
        }
      }
    }

    if (item.attack.finished === false && points.length > 0) {
      const lastPt = points[points.length - 1];
      drawSeriesDot(ctx, xOf(lastPt.d), yOf(lastPt.v), 4, theme.dangerColor, theme.dotStroke);
    }
  }

  if (hoverDistM !== null && hoverDistM !== undefined) {
    const { clampedD, hx } = drawHoverCrosshair(ctx, { distM: hoverDistM, xOf, mT, plotH, theme });
    const basePt = baseItem ? sampleTelemetryAtDistance(baseItem.attack.telemetry, clampedD) : null;
    for (let i = visibleSeries.length - 1; i >= 0; i--) {
      const s = visibleSeries[i];
      const pt = sampleTelemetryAtDistance(s.attack.telemetry, clampedD);
      if (!pt) continue;
      let val;
      if (metricDef.isDelta) {
        if (!basePt || !isFiniteNum(basePt.t) || !isFiniteNum(pt.t)) continue;
        val = pt.t - basePt.t;
      } else {
        val = pt[metricDef.key];
      }
      if (!isFiniteNum(val)) continue;
      drawSeriesDot(ctx, hx, yOf(val), 4.2, s.color, theme.dotStroke);
    }
  }
}

export function createCompareTab({
  getParams,
  getVisualSimRun,
  getSimResult,
  getSavedRuns,
  getMeasuredRuns = () => [],
  getActiveLap,
}) {
  const simCache = createValueSimCache(16);
  let series = [
    { uid: 'cmp_1', source: 'current', lap: 0, visible: true },
    { uid: 'cmp_2', source: 'current', lap: 2, visible: true },
  ];
  let nextUid = 3;
  let metrics = COMPARE_METRICS.map(m => m.key);
  let hoverDistM = null;
  let hoverMetricKey = null;
  let renderedMetricSignature = '';
  let cachedResolved = [];

  function resolveSource(sourceKey) {
    if (sourceKey === 'current') {
      const visualRun = getVisualSimRun
        ? getVisualSimRun()
        : adaptSimRun(getSimResult?.(), { id: 'current', name: '現在の設定' });
      return {
        sourceKey: 'current',
        kind: 'sim',
        label: '現在の設定',
        shortLabel: '現在',
        visualRun,
      };
    }
    if (sourceKey.startsWith('measured:')) {
      const id = sourceKey.slice('measured:'.length);
      const raw = getMeasuredRuns().find(r => r.id === id);
      if (!raw) return null;
      const visualRun = adaptMeasuredRun(raw);
      return {
        sourceKey,
        kind: 'measured',
        label: raw.name,
        shortLabel: shortenLabel(raw.name, 16),
        visualRun,
      };
    }
    if (sourceKey.startsWith('preset:')) {
      const id = sourceKey.slice('preset:'.length);
      const preset = getPresetById(id);
      if (!preset) return null;
      return {
        sourceKey,
        kind: 'sim',
        label: preset.name,
        shortLabel: shortenLabel(preset.name.replace('近大高専', ''), 18),
        visualRun: simCache.get(preset.params),
      };
    }
    if (sourceKey.startsWith('saved:')) {
      const id = sourceKey.slice('saved:'.length);
      const run = getSavedRuns().find(r => r.id === id);
      if (!run) return null;
      const params = normalizePresetParams(run.params, run.params?.presetId);
      return {
        sourceKey,
        kind: 'sim',
        label: run.name,
        shortLabel: shortenLabel(run.name, 18),
        visualRun: simCache.get(params),
      };
    }
    return null;
  }

  function buildResolvedSeries() {
    const palette = getChartTheme().compareColors;
    for (const s of series) {
      if (s.source !== 'current' && !resolveSource(s.source)) {
        s.source = 'current';
      }
    }
    return series
      .map((s, idx) => {
        const resolved = resolveSource(s.source);
        if (!resolved || !resolved.visualRun) return null;
        const lapIdx = Math.max(0, Math.min(2, Number(s.lap) || 0));
        const attack = resolved.visualRun.attacks[lapIdx] || resolved.visualRun.attacks[0];
        return {
          uid: s.uid,
          index: idx,
          source: s.source,
          kind: resolved.kind,
          lap: lapIdx,
          lapLabel: LAP_LABELS[lapIdx],
          visible: s.visible,
          color: palette[idx % palette.length],
          label: resolved.label,
          shortLabel: resolved.shortLabel,
          visualRun: resolved.visualRun,
          attack,
        };
      })
      .filter(Boolean);
  }

  function buildSourceOptionsHtml(selectedValue) {
    const { defaults, custom } = listPresets();
    const savedRuns = getSavedRuns();
    const measuredRuns = getMeasuredRuns();
    const makeOpt = (value, text) =>
      `<option value="${escapeHtml(value)}"${value === selectedValue ? ' selected' : ''}>${escapeHtml(text)}</option>`;

    const groups = [];
    if (measuredRuns.length) {
      groups.push(
        `<optgroup label="実測データ">${measuredRuns
          .map(r => makeOpt(`measured:${r.id}`, `[実測] ${r.name}`))
          .join('')}</optgroup>`
      );
    }
    groups.push(
      `<optgroup label="リアルタイム（シミュ）">${makeOpt('current', '現在の設定（左パネル連動）')}</optgroup>`,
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
    return groups.join('');
  }

  function renderSeriesControls() {
    const listEl = document.getElementById('compare-series-list');
    if (!listEl) return;
    const canDelete = series.length > 1;
    const palette = getChartTheme().compareColors;

    listEl.innerHTML = series
      .map((s, idx) => {
        const color = palette[idx % palette.length];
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
              ${buildSourceOptionsHtml(s.source)}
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

    const addBtn = document.getElementById('btn-compare-add');
    if (addBtn) addBtn.disabled = series.length >= MAX_COMPARE_SERIES;
  }

  function renderMetricChips() {
    const chipsEl = document.getElementById('compare-metric-chips');
    if (!chipsEl) return;
    const activeSet = new Set(metrics);
    chipsEl.innerHTML = COMPARE_METRICS.map(
      m => `<button type="button" class="chip${activeSet.has(m.key) ? ' active' : ''}" data-cmp-metric="${m.key}">${m.label}</button>`
    ).join('');
  }

  function ensureChartStages(activeMetrics, hasVisibleSeries) {
    const container = document.getElementById('compare-charts-container');
    if (!container) return;
    const sig = hasVisibleSeries ? activeMetrics.map(m => m.key).join('|') : '__empty__';

    container.classList.toggle('count-1', activeMetrics.length === 1);
    container.classList.toggle('count-2', activeMetrics.length === 2);

    if (renderedMetricSignature === sig) return;
    renderedMetricSignature = sig;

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

  function updateChartsAndTooltip(resolvedSeries, hoverInfo = null) {
    const activeMetrics = COMPARE_METRICS.filter(m => metrics.includes(m.key));
    const visibleSeries = resolvedSeries.filter(s => s.visible);
    ensureChartStages(activeMetrics, visibleSeries.length > 0);
    if (!visibleSeries.length || !activeMetrics.length) return;

    const distM = hoverInfo ? hoverInfo.distM : hoverDistM;
    const activeHoverKey = hoverInfo ? hoverInfo.metricKey : hoverMetricKey;
    const container = document.getElementById('compare-charts-container');
    if (!container) return;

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
        const tag = item.kind === 'measured' ? '[実測] ' : '';
        const labelHtml = `<span class="chart-tooltip-label"><span class="tooltip-dot" style="background:${item.color};"></span>${tag}${escapeHtml(item.shortLabel)} (${item.lapLabel})</span>`;
        if (!pt) {
          return `${labelHtml}<span class="chart-tooltip-val text-danger">${item.attack.finished ? 'データなし' : '未到達'}</span>`;
        }

        if (hoveredMetric.isDelta) {
          if (!isFiniteNum(pt.t)) {
            return `${labelHtml}<span class="chart-tooltip-val text-muted">時刻なし</span>`;
          }
          if (!basePt || !isFiniteNum(basePt.t)) {
            return `${labelHtml}<span class="chart-tooltip-val">${formatTime(pt.t)}</span>`;
          }
          const dt = pt.t - basePt.t;
          const valText = idx === 0
            ? `基準 (${formatTime(pt.t)})`
            : `<span class="${dt <= 0 ? 'text-good' : 'text-danger'}">${formatMetricNumber(dt, hoveredMetric)}</span> <span class="text-muted-normal">(${formatTime(pt.t)})</span>`;
          return `${labelHtml}<span class="chart-tooltip-val">${valText}</span>`;
        }

        const val = pt[hoveredMetric.key];
        if (!isFiniteNum(val)) {
          return `${labelHtml}<span class="chart-tooltip-val text-muted">---</span>`;
        }
        let diffSuffix = '';
        if (idx > 0 && basePt && isFiniteNum(basePt[hoveredMetric.key])) {
          const diff = val - basePt[hoveredMetric.key];
          diffSuffix = ` <span class="text-muted-normal">(${formatMetricDiff(diff, hoveredMetric)})</span>`;
        }
        return `${labelHtml}<span class="chart-tooltip-val">${formatMetricNumber(val, hoveredMetric)}${diffSuffix}</span>`;
      })
      .join('');

    tipEl.innerHTML = `
      <div class="chart-tooltip-head">
        <span>${distM.toLocaleString()} m</span>
        <span class="text-muted-medium">${elevText}</span>
      </div>
      <div class="chart-tooltip-grid">${rowsHtml}</div>
    `;

    const margins = getCompareMargins(getCanvasCssWidth(canvasEl));
    const pos = hoverInfo || distanceToPlotX(canvasEl, distM, margins);
    positionChartTooltip(tipEl, pos.plotX, pos.width);
  }

  function renderSummaryTable(resolvedSeries) {
    const tbody = document.getElementById('tbody-compare-summary');
    if (!tbody) return;
    const visible = resolvedSeries.filter(s => s.visible);
    if (!visible.length) {
      tbody.innerHTML =
        '<tr><td colspan="7" class="table-empty-cell">表示ONの系列がありません。</td></tr>';
      return;
    }

    const base = visible[0];
    tbody.innerHTML = visible
      .map((s, idx) => {
        const a = s.attack;
        const vr = s.visualRun;
        const kindBadge = s.kind === 'measured'
          ? '<span class="pill pill-compact pill-measured">実測</span>'
          : '<span class="pill pill-compact">シミュ</span>';

        let timeHtml;
        if (!a.finished) {
          timeHtml = `<span class="text-danger">未完走 (${a.distM ?? 0}m)</span>`;
        } else if (isFiniteNum(a.timeSec)) {
          timeHtml = `<strong>${formatTime(a.timeSec)}</strong>`;
        } else {
          timeHtml = '<span class="text-muted">---</span>';
        }
        if (idx === 0) {
          timeHtml += '<span class="compare-delta-note text-sky">基準</span>';
        } else if (a.finished && base.attack.finished && isFiniteNum(a.timeSec) && isFiniteNum(base.attack.timeSec)) {
          const diff = a.timeSec - base.attack.timeSec;
          timeHtml += `<span class="compare-delta-note ${diff <= 0 ? 'text-good' : 'text-danger'}">(${formatDelta(diff)})</span>`;
        }

        let ahHtml = isFiniteNum(a.lapAh) ? `${a.lapAh.toFixed(3)} Ah` : '<span class="text-muted">---</span>';
        if (idx > 0 && isFiniteNum(a.lapAh) && isFiniteNum(base.attack.lapAh)) {
          const dAh = a.lapAh - base.attack.lapAh;
          const sign = dAh > 0 ? '+' : '';
          ahHtml += `<span class="compare-delta-note text-muted">(${sign}${dAh.toFixed(3)})</span>`;
        }

        const whText = isFiniteNum(a.energyWh) ? `${a.energyWh.toFixed(1)} Wh` : '---';
        const avgStr = isFiniteNum(a.avgSpeedKmh) ? a.avgSpeedKmh.toFixed(1) : '--';
        const maxStr = isFiniteNum(a.maxSpeedKmh) ? a.maxSpeedKmh.toFixed(1) : '--';
        const speedText = avgStr === '--' && maxStr === '--' ? '---' : `${avgStr} / ${maxStr} km/h`;
        const socText = isFiniteNum(a.endSocPct) ? `${a.endSocPct.toFixed(1)}%` : '---';

        return `
          <tr class="${idx === 0 ? 'row-current' : ''}">
            <td>
              <span class="compare-summary-name">
                <span class="series-swatch" style="background:${s.color};"></span>
                ${kindBadge}
                <strong>${escapeHtml(s.shortLabel)}</strong>
                <span class="pill pill-compact">${s.lapLabel}</span>
              </span>
            </td>
            <td>${escapeHtml(vr.conditionSummary)}</td>
            <td>${timeHtml}</td>
            <td>${ahHtml}</td>
            <td>${whText}</td>
            <td>${speedText}</td>
            <td>${socText}</td>
          </tr>
        `;
      })
      .join('');

    renderSectorComparisonTable(visible);
  }

  function renderSectorComparisonTable(visible) {
    const tbody = document.getElementById('tbody-compare-sectors');
    if (!tbody) return;
    if (!visible.length) {
      tbody.innerHTML = '<tr><td colspan="5" class="table-empty-cell">表示ONの系列がありません。</td></tr>';
      return;
    }
    const base = visible[0];
    tbody.innerHTML = visible
      .map((s, idx) => {
        const cols = SECTORS.map((_, si) => {
          const curSec = s.attack?.sectors?.[si]?.sectorSec;
          if (!isFiniteNum(curSec)) return '<span class="text-muted">---</span>';
          let html = `<strong>${formatSectorTime(curSec)}</strong>`;
          if (idx > 0) {
            const baseSec = base.attack?.sectors?.[si]?.sectorSec;
            if (isFiniteNum(baseSec)) {
              const d = curSec - baseSec;
              html += `<span class="compare-delta-note ${d <= 0 ? 'text-good' : 'text-danger'}">(${formatDelta(d)})</span>`;
            }
          }
          return html;
        });
        return `
          <tr class="${idx === 0 ? 'row-current' : ''}">
            <td>
              <span class="compare-summary-name">
                <span class="series-swatch" style="background:${s.color};"></span>
                <strong>${escapeHtml(s.shortLabel)}</strong>
                <span class="pill pill-compact">${s.lapLabel}</span>
              </span>
            </td>
            <td>${cols[0]}</td>
            <td>${cols[1]}</td>
            <td>${cols[2]}</td>
            <td>${cols[3]}</td>
          </tr>
        `;
      })
      .join('');
  }

  function render() {
    cachedResolved = buildResolvedSeries();
    renderSeriesControls();
    renderMetricChips();
    updateChartsAndTooltip(cachedResolved);
    renderSummaryTable(cachedResolved);
  }

  function addSourceSeries(sourceKey, lapIdx = null) {
    const lap = lapIdx !== null ? lapIdx : getActiveLap();
    const existing = series.find(s => s.source === sourceKey && s.lap === lap);
    if (existing) {
      existing.visible = true;
      return;
    }
    const entry = {
      uid: `cmp_${nextUid++}`,
      source: sourceKey,
      lap: Math.max(0, Math.min(2, Number(lap) || 0)),
      visible: true,
    };
    if (series.length < MAX_COMPARE_SERIES) {
      series.push(entry);
    } else {
      series[series.length - 1] = entry;
    }
  }

  function compareMeasuredWithCurrent(measuredId, lapIdx = 0) {
    const lap = Math.max(0, Math.min(2, Number(lapIdx) || 0));
    series = [
      { uid: `cmp_${nextUid++}`, source: `measured:${measuredId}`, lap, visible: true },
      { uid: `cmp_${nextUid++}`, source: 'current', lap, visible: true },
    ];
    metrics = ['speedKmh', 'lapAh', 'segAhRate', 'deltaTimeSec'];
    render();
  }

  function init() {
    document.querySelectorAll('[data-compare-preset]').forEach(btn => {
      btn.addEventListener('click', () => {
        const mode = btn.dataset.comparePreset;
        const makeSeries = items =>
          items.map(it => ({
            uid: `cmp_${nextUid++}`,
            source: it.source,
            lap: it.lap,
            visible: true,
          }));

        if (mode === 'laps') {
          series = makeSeries([
            { source: 'current', lap: 0 },
            { source: 'current', lap: 1 },
            { source: 'current', lap: 2 },
          ]);
        } else if (mode === 'ev_years') {
          series = makeSeries([
            { source: 'preset:ev_2026', lap: 0 },
            { source: 'preset:ev_2025', lap: 0 },
          ]);
        } else if (mode === 'teams_2026') {
          series = makeSeries([
            { source: 'preset:ev_2026', lap: 0 },
            { source: 'preset:mono_2026', lap: 0 },
          ]);
        } else if (mode === 'measured_vs_current') {
          const meas = getMeasuredRuns();
          const lap = getActiveLap();
          if (meas.length > 0) {
            series = makeSeries([
              { source: `measured:${meas[0].id}`, lap },
              { source: 'current', lap },
            ]);
            metrics = ['speedKmh', 'lapAh', 'segAhRate', 'deltaTimeSec'];
          } else {
            series = makeSeries([
              { source: 'current', lap },
              { source: 'preset:ev_2025', lap },
            ]);
          }
        }
        render();
      });
    });

    document.getElementById('btn-compare-add')?.addEventListener('click', () => {
      if (series.length >= MAX_COMPARE_SERIES) return;
      const used = new Set(series.map(s => `${s.source}:${s.lap}`));
      const measuredRuns = getMeasuredRuns();
      const candidates = [
        ...(measuredRuns.length ? [{ source: `measured:${measuredRuns[0].id}`, lap: 0 }] : []),
        { source: 'current', lap: 1 },
        { source: 'current', lap: 2 },
        { source: 'current', lap: 0 },
        { source: 'preset:ev_2025', lap: 0 },
        { source: 'preset:mono_2026', lap: 0 },
      ];
      const picked = candidates.find(c => !used.has(`${c.source}:${c.lap}`)) || { source: 'preset:ev_2026', lap: 0 };
      series.push({
        uid: `cmp_${nextUid++}`,
        source: picked.source,
        lap: picked.lap,
        visible: true,
      });
      render();
    });

    const seriesListEl = document.getElementById('compare-series-list');
    seriesListEl?.addEventListener('change', e => {
      const target = e.target.closest('[data-cmp-act]');
      if (!target) return;
      const act = target.dataset.cmpAct;
      const item = series.find(s => s.uid === target.dataset.uid);
      if (!item) return;

      if (act === 'toggle') {
        item.visible = Boolean(target.checked);
      } else if (act === 'source') {
        item.source = target.value;
      } else if (act === 'lap') {
        item.lap = Math.max(0, Math.min(2, Number(target.value) || 0));
      }
      render();
    });

    seriesListEl?.addEventListener('click', e => {
      const btn = e.target.closest('button[data-cmp-act]');
      if (!btn) return;
      const act = btn.dataset.cmpAct;
      const idx = series.findIndex(s => s.uid === btn.dataset.uid);
      if (idx < 0) return;

      if (act === 'remove' && series.length > 1) {
        series.splice(idx, 1);
        render();
      } else if (act === 'make-base' && idx > 0) {
        const [moved] = series.splice(idx, 1);
        series.unshift(moved);
        render();
      }
    });

    document.getElementById('compare-metric-chips')?.addEventListener('click', e => {
      const btn = e.target.closest('.chip[data-cmp-metric]');
      if (!btn) return;
      const key = btn.dataset.cmpMetric;
      const idx = metrics.indexOf(key);
      if (idx >= 0) metrics.splice(idx, 1);
      else metrics.push(key);
      render();
    });

    document.getElementById('btn-compare-metrics-all')?.addEventListener('click', () => {
      metrics = COMPARE_METRICS.map(m => m.key);
      render();
    });

    const compareContainer = document.getElementById('compare-charts-container');
    if (compareContainer) {
      const clearHover = () => {
        if (hoverDistM !== null) {
          hoverDistM = null;
          hoverMetricKey = null;
          updateChartsAndTooltip(cachedResolved);
        }
      };
      const updateFromCanvas = (clientX, canvas) => {
        const metricKey = canvas.dataset.compareMetric;
        const margins = getCompareMargins(getCanvasCssWidth(canvas));
        const info = getHoverDistanceFromEvent(canvas, clientX, margins);
        if (!info) {
          clearHover();
          return;
        }
        hoverDistM = info.distM;
        hoverMetricKey = metricKey;
        updateChartsAndTooltip(cachedResolved, { ...info, metricKey });
      };

      bindChartPointerInteraction(compareContainer, {
        resolveTarget: target => target?.closest?.('#compare-charts-container canvas[data-compare-metric]') || null,
        onScrub: updateFromCanvas,
        onClear: clearHover,
      });
    }
  }

  return {
    init,
    render,
    refreshControls: renderSeriesControls,
    addSavedRun: runId => addSourceSeries(`saved:${runId}`),
    addSourceSeries,
    compareMeasuredWithCurrent,
  };
}
