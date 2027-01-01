// Feature module: Reusable Driving Profile View (2D Suzuka heatmap, telemetry chart,
// hover/touch sync, official sector table, and 8-checkpoint table).
// Works with any adapted VisualRun (simulation or measured data) via its DOM prefix.

import { CHECKPOINTS, SECTORS } from '../course-data.js';
import {
  getChartTheme,
  getCanvasCssWidth,
  sampleTelemetryAtDistance,
  getHoverDistanceFromEvent,
  distanceToPlotX,
  positionChartTooltip,
} from '../chart-core.js';
import {
  TELEMETRY_MARGINS,
  getTelemetryMargins,
  MAP_METRICS,
  drawTrackMap,
  drawTelemetryChart,
} from '../visualizer.js';
import { formatTime, formatSectorTime } from '../format.js';
import { downloadCheckpointsCsv, downloadTelemetryCsv } from '../export.js';
import { bindChartPointerInteraction } from '../scroll-lock.js';

export { TELEMETRY_MARGINS, getTelemetryMargins, MAP_METRICS, drawTrackMap, drawTelemetryChart };

const LAP_LABELS = ['1st', '2nd', '3rd'];

function isFiniteNum(v) {
  return v !== null && v !== undefined && Number.isFinite(v);
}

// Generic profile view that can be instantiated for Simulator mode and Visualizer mode independently.
export function createProfileView({
  getRun,
  getExportName,
  ids,
  onLapChange,
}) {
  let activeLap = 0;
  let mapMetric = 'speedKmh';
  let hoverDistM = null;

  const el = key => (ids[key] ? document.getElementById(ids[key]) : null);

  function pickEffectiveMetric(attack) {
    const caps = attack?.capabilities || {};
    if (caps[mapMetric]) return mapMetric;
    if (caps.speedKmh) return 'speedKmh';
    if (caps.lapAh) return 'lapAh';
    if (caps.segAhRate) return 'segAhRate';
    if (caps.currentA) return 'currentA';
    return mapMetric;
  }

  function syncMetricChips(attack) {
    const metricSel = el('metricSelector');
    if (!metricSel) return;
    const caps = attack?.capabilities || {};
    const effective = pickEffectiveMetric(attack);
    if (effective !== mapMetric) {
      mapMetric = effective;
    }
    metricSel.querySelectorAll('.chip[data-metric]').forEach(btn => {
      const m = btn.dataset.metric;
      const supported = Boolean(caps[m]);
      btn.disabled = !supported;
      btn.classList.toggle('active', m === mapMetric && supported);
    });
  }

  function updateHoverVisuals(hoverInfo = null) {
    const run = getRun();
    const mapCanvas = el('mapCanvas');
    const telCanvas = el('telemetryCanvas');
    const tooltip = el('tooltip');
    if (!mapCanvas || !telCanvas) return;

    if (!run) {
      drawTrackMap(mapCanvas, { telemetry: [], finished: true, distM: 0 }, mapMetric, null);
      drawTelemetryChart(telCanvas, { telemetry: [] }, null);
      if (tooltip) tooltip.hidden = true;
      return;
    }

    const attack = run.attacks[activeLap] || run.attacks[0];
    const effectiveMetric = pickEffectiveMetric(attack);
    const distM = hoverInfo ? hoverInfo.distM : hoverDistM;

    drawTrackMap(mapCanvas, attack, effectiveMetric, distM);
    drawTelemetryChart(telCanvas, attack, distM);

    if (!tooltip) return;
    if (distM === null || distM === undefined) {
      tooltip.hidden = true;
      return;
    }

    const pt = sampleTelemetryAtDistance(attack?.telemetry, distM);
    if (!pt) {
      tooltip.innerHTML = `
        <div class="chart-tooltip-head">
          <span>${distM.toLocaleString()} m</span>
          <span class="text-danger">${attack.finished ? 'データなし' : '未到達'}</span>
        </div>
        <div class="text-muted">${
          attack.finished
            ? 'このアタックの距離データが未入力です'
            : `停止地点 (${(attack.distM ?? 0).toLocaleString()} m) より先です`
        }</div>
      `;
    } else {
      const theme = getChartTheme();
      const gradeSign = pt.gradePct > 0 ? '+' : '';
      const rows = [
        `<span class="chart-tooltip-label">標高 / 勾配</span>
         <span class="chart-tooltip-val">${pt.elev.toFixed(1)} m (${gradeSign}${pt.gradePct.toFixed(1)}%)</span>`,
      ];
      if (isFiniteNum(pt.speedKmh)) {
        const suffix = attack.kind === 'measured' ? ' (補間/実測)' : '';
        rows.push(
          `<span class="chart-tooltip-label"><span class="tooltip-dot" style="background:${theme.speedColor};"></span>速度</span>
           <span class="chart-tooltip-val">${pt.speedKmh.toFixed(1)} km/h${suffix}</span>`
        );
      }
      if (isFiniteNum(pt.currentA)) {
        rows.push(
          `<span class="chart-tooltip-label"><span class="tooltip-dot" style="background:${theme.currentColor};"></span>電流</span>
           <span class="chart-tooltip-val">${pt.currentA.toFixed(2)} A</span>`
        );
      }
      if (isFiniteNum(pt.voltageV) && isFiniteNum(pt.powerW)) {
        rows.push(
          `<span class="chart-tooltip-label">電圧 / 電力</span>
           <span class="chart-tooltip-val">${pt.voltageV.toFixed(1)} V / ${pt.powerW.toFixed(0)} W</span>`
        );
      }
      if (isFiniteNum(pt.lapAh)) {
        const ahRight = isFiniteNum(pt.socPct)
          ? `${pt.lapAh.toFixed(3)} Ah / ${pt.socPct.toFixed(1)}%`
          : `${pt.lapAh.toFixed(3)} Ah`;
        const ahLabel = isFiniteNum(pt.socPct) ? '周回消費 / SOC' : '周回累積消費';
        rows.push(
          `<span class="chart-tooltip-label"><span class="tooltip-dot" style="background:${theme.lapAhColor};"></span>${ahLabel}</span>
           <span class="chart-tooltip-val">${ahRight}</span>`
        );
      }
      if (isFiniteNum(pt.segAhRate)) {
        rows.push(
          `<span class="chart-tooltip-label">区間消費率</span>
           <span class="chart-tooltip-val">${pt.segAhRate.toFixed(3)} Ah/km</span>`
        );
      }

      const timeHead = isFiniteNum(pt.t)
        ? `${formatTime(pt.t)}${attack.kind === 'measured' ? ' (推定)' : ''}`
        : '---';

      tooltip.innerHTML = `
        <div class="chart-tooltip-head">
          <span>${pt.d.toLocaleString()} m</span>
          <span>${timeHead}</span>
        </div>
        <div class="chart-tooltip-grid">${rows.join('')}</div>
      `;
    }

    const margins = getTelemetryMargins(getCanvasCssWidth(telCanvas));
    const pos = hoverInfo || distanceToPlotX(telCanvas, distM, margins);
    positionChartTooltip(tooltip, pos.plotX, pos.width);
  }

  function renderSectorTable(run, attack, ord) {
    const tbody = el('tbodySectors');
    if (!tbody) return;
    const thSel = el('thSecSelected');
    if (thSel) thSel.textContent = `${ord} スプリット / 平均速度 / 区間Ah`;

    const fmtSecCell = sec => {
      if (!sec || !sec.reached) return '<span class="text-danger">未到達</span>';
      if (!isFiniteNum(sec.sectorSec)) return '<span class="text-muted">---</span>';
      return `<strong>${formatSectorTime(sec.sectorSec)}</strong>`;
    };

    tbody.innerHTML = SECTORS.map((meta, idx) => {
      const s1 = run.attacks[0]?.sectors?.[idx];
      const s2 = run.attacks[1]?.sectors?.[idx];
      const s3 = run.attacks[2]?.sectors?.[idx];
      const sel = attack.sectors?.[idx];
      let selInfo;
      if (!sel || !sel.reached) {
        selInfo = '<span class="text-danger">未到達</span>';
      } else {
        const parts = [];
        parts.push(isFiniteNum(sel.splitSec) ? formatTime(sel.splitSec) : '---');
        parts.push(isFiniteNum(sel.avgSpeedKmh) ? `${sel.avgSpeedKmh.toFixed(1)}km/h` : '---');
        parts.push(isFiniteNum(sel.segAh) ? `+${sel.segAh.toFixed(3)}Ah` : '---');
        selInfo = parts.join(' / ');
      }
      return `
        <tr>
          <td><strong class="text-sector">${meta.short}</strong> <span class="text-meta-inline">${meta.name.replace(/^Sector \d+ /, '')}</span></td>
          <td>${meta.officialLengthM.toLocaleString()}m <span class="text-meta-inline">(${meta.startM.toLocaleString()}–${meta.endM.toLocaleString()}m)</span></td>
          <td>${fmtSecCell(s1)}</td>
          <td>${fmtSecCell(s2)}</td>
          <td>${fmtSecCell(s3)}</td>
          <td>${selInfo}</td>
        </tr>
      `;
    }).join('');
  }

  function render() {
    const run = getRun();
    const detailBar = el('detailBar');
    const tbodyCp = el('tbodyCheckpoints');
    const tbodySec = el('tbodySectors');

    if (!run) {
      updateHoverVisuals();
      if (detailBar) detailBar.innerHTML = '<span class="text-muted">表示するデータを選択してください。</span>';
      if (tbodyCp) tbodyCp.innerHTML = '<tr><td colspan="6" class="table-empty-cell">データがありません。</td></tr>';
      if (tbodySec) tbodySec.innerHTML = '<tr><td colspan="6" class="table-empty-cell">データがありません。</td></tr>';
      return;
    }

    const attack = run.attacks[activeLap] || run.attacks[0];
    syncMetricChips(attack);
    updateHoverVisuals();

    const ord = LAP_LABELS[activeLap];
    if (detailBar) {
      const timeText = attack.finished
        ? (isFiniteNum(attack.timeSec) ? formatTime(attack.timeSec) : 'タイム未入力')
        : `未完走 (${attack.distM ?? 0}m)`;
      const pieces = [`<span><strong>${ord} Attack</strong>: ${timeText}</span>`];
      if (isFiniteNum(attack.lapAh)) {
        const targetNote = isFiniteNum(attack.targetAh) ? ` (目標 ${attack.targetAh.toFixed(2)} Ah)` : '';
        pieces.push(`<span>消費電流: <strong>${attack.lapAh.toFixed(3)} Ah</strong>${targetNote}</span>`);
      } else {
        pieces.push('<span>消費電流: <strong>---</strong></span>');
      }
      if (isFiniteNum(attack.energyWh)) {
        pieces.push(`<span>消費電力: <strong>${attack.energyWh.toFixed(1)} Wh</strong></span>`);
      }
      const avgStr = isFiniteNum(attack.avgSpeedKmh) ? `${attack.avgSpeedKmh.toFixed(1)} km/h` : '---';
      const maxStr = isFiniteNum(attack.maxSpeedKmh) ? `${attack.maxSpeedKmh.toFixed(1)} km/h` : '---';
      pieces.push(`<span>平均速度: <strong>${avgStr}</strong> / 最高: <strong>${maxStr}</strong></span>`);
      if (isFiniteNum(attack.endSocPct)) {
        pieces.push(`<span>終了時SOC: <strong>${attack.endSocPct.toFixed(1)}%</strong></span>`);
      } else if (attack.kind === 'measured') {
        const obsAhCnt = (attack.checkpoints || []).filter(c => c.isObservedAh).length;
        const obsSpdCnt = (attack.checkpoints || []).filter(c => c.isObservedSpeed).length;
        pieces.push(`<span>観測点: <strong>Ah ${obsAhCnt}/8</strong>・<strong>速度 ${obsSpdCnt}/8</strong></span>`);
      }
      detailBar.innerHTML = pieces.join('');
    }

    renderSectorTable(run, attack, ord);

    const thCp = el('thCpSelected');
    if (thCp) {
      thCp.textContent = run.kind === 'measured'
        ? `${ord} 速度(実測) / 推定通過タイム`
        : `${ord} 通過タイム / 速度 / 残SOC`;
    }

    if (tbodyCp) {
      const fmtCpCell = cp => {
        if (!cp || !cp.reached) return '<span class="text-danger">未到達</span>';
        if (!isFiniteNum(cp.lapAh)) return '<span class="text-muted">---</span>';
        const segPart = isFiniteNum(cp.segAh)
          ? ` <span class="text-meta-inline">(+${cp.segAh.toFixed(3)})</span>`
          : '';
        return `<strong>${cp.lapAh.toFixed(3)}</strong>${segPart}`;
      };
      tbodyCp.innerHTML = CHECKPOINTS.map((meta, idx) => {
        const c1 = run.attacks[0]?.checkpoints?.[idx];
        const c2 = run.attacks[1]?.checkpoints?.[idx];
        const c3 = run.attacks[2]?.checkpoints?.[idx];
        const sel = attack.checkpoints?.[idx];
        let selInfo;
        if (!sel || !sel.reached) {
          selInfo = '<span class="text-danger">未到達</span>';
        } else if (run.kind === 'measured') {
          const spd = isFiniteNum(sel.speedKmh) ? `<strong>${sel.speedKmh.toFixed(0)} km/h</strong>` : '<span class="text-muted">---</span>';
          const tm = isFiniteNum(sel.timeSec) ? formatTime(sel.timeSec) : '---';
          selInfo = `${spd} / ${tm}`;
        } else {
          selInfo = `${formatTime(sel.timeSec)} / ${sel.speedKmh.toFixed(1)}km/h / ${sel.socPct.toFixed(1)}%`;
        }
        return `
          <tr>
            <td><strong class="text-cyan">${meta.name}</strong></td>
            <td>${meta.d.toLocaleString()}m / ${meta.elev.toFixed(1)}m</td>
            <td>${fmtCpCell(c1)}</td>
            <td>${fmtCpCell(c2)}</td>
            <td>${fmtCpCell(c3)}</td>
            <td>${selInfo}</td>
          </tr>
        `;
      }).join('');
    }
  }

  function init() {
    const lapSel = el('lapSelector');
    if (lapSel) {
      lapSel.addEventListener('click', e => {
        const btn = e.target.closest('.chip[data-lap]');
        if (!btn) return;
        activeLap = Number(btn.dataset.lap);
        lapSel.querySelectorAll('.chip').forEach(c => c.classList.toggle('active', c === btn));
        const lapSelectEl = el('lapSelect');
        if (lapSelectEl) lapSelectEl.value = String(activeLap);
        onLapChange?.(activeLap);
        render();
      });
    }

    const lapSelectEl = el('lapSelect');
    if (lapSelectEl) {
      lapSelectEl.addEventListener('change', e => {
        activeLap = Math.max(0, Math.min(2, Number(e.target.value) || 0));
        if (lapSel) {
          lapSel.querySelectorAll('.chip[data-lap]').forEach(c => {
            c.classList.toggle('active', Number(c.dataset.lap) === activeLap);
          });
        }
        onLapChange?.(activeLap);
        render();
      });
    }

    const metricSel = el('metricSelector');
    if (metricSel) {
      metricSel.addEventListener('click', e => {
        const btn = e.target.closest('.chip[data-metric]');
        if (!btn || btn.disabled) return;
        mapMetric = btn.dataset.metric;
        metricSel.querySelectorAll('.chip').forEach(c => c.classList.toggle('active', c === btn));
        render();
      });
    }

    const profileCanvas = el('telemetryCanvas');
    if (profileCanvas) {
      const clearHover = () => {
        if (hoverDistM !== null) {
          hoverDistM = null;
          updateHoverVisuals();
        }
      };
      const updateFromClientX = clientX => {
        const margins = getTelemetryMargins(getCanvasCssWidth(profileCanvas));
        const info = getHoverDistanceFromEvent(profileCanvas, clientX, margins);
        if (!info) {
          clearHover();
          return;
        }
        hoverDistM = info.distM;
        updateHoverVisuals(info);
      };

      bindChartPointerInteraction(profileCanvas, {
        resolveTarget: target => (target === profileCanvas ? profileCanvas : null),
        onScrub: clientX => updateFromClientX(clientX),
        onClear: clearHover,
      });
    }

    const btnExportTel = el('btnExportTelCsv');
    if (btnExportTel) {
      btnExportTel.addEventListener('click', () => {
        const run = getRun();
        if (!run) return;
        downloadTelemetryCsv(run.attacks, getExportName ? getExportName(run) : run.name);
      });
    }

    const btnExportCp = el('btnExportCpCsv');
    if (btnExportCp) {
      btnExportCp.addEventListener('click', () => {
        const run = getRun();
        if (!run) return;
        downloadCheckpointsCsv(run, getExportName ? getExportName(run) : run.name);
      });
    }
  }

  return {
    init,
    render,
    getActiveLap: () => activeLap,
    setActiveLap(lap) {
      activeLap = Math.max(0, Math.min(2, Number(lap) || 0));
      const lapSel = el('lapSelector');
      if (lapSel) {
        lapSel.querySelectorAll('.chip[data-lap]').forEach(c => {
          c.classList.toggle('active', Number(c.dataset.lap) === activeLap);
        });
      }
      const lapSelectEl = el('lapSelect');
      if (lapSelectEl) lapSelectEl.value = String(activeLap);
      render();
    },
  };
}

// Backward-compatible simulator profile tab wrapper
export function createProfileTab({ getVisualRun, getSimResult, getActivePresetId, onLapChange }) {
  return createProfileView({
    getRun: () => (getVisualRun ? getVisualRun() : getSimResult?.()),
    getExportName: run => `${getActivePresetId?.() || run.id}_${run.totalMassKg ?? 'run'}`,
    onLapChange,
    ids: {
      lapSelector: 'lap-selector',
      lapSelect: 'profile-lap-select',
      metricSelector: 'metric-selector',
      mapCanvas: 'canvas-map',
      telemetryCanvas: 'canvas-telemetry',
      tooltip: 'tooltip-profile',
      detailBar: 'lap-detail-bar',
      thCpSelected: 'th-cp-selected',
      tbodyCheckpoints: 'tbody-checkpoints',
      thSecSelected: 'th-sec-selected',
      tbodySectors: 'tbody-sectors',
      btnExportTelCsv: 'btn-export-current-csv',
      btnExportCpCsv: 'btn-export-cp-csv',
    },
  });
}
