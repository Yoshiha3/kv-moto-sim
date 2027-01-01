// Feature module: Driving profile tab (2D Suzuka heatmap, telemetry chart, hover sync, checkpoint table).

import { COURSE_POINTS, CHECKPOINTS, MAP_BOUNDS } from '../course-data.js';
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
  drawHoverCrosshair,
  drawSeriesDot,
} from '../chart-core.js';
import { formatTime } from '../format.js';
import { downloadCheckpointsCsv } from '../export.js';
import { bindChartPointerInteraction } from '../scroll-lock.js';

export const TELEMETRY_MARGINS = Object.freeze({ left: 44, right: 46, top: 24, bottom: 28 });
const COMPACT_TELEMETRY_MARGINS = Object.freeze({ left: 32, right: 32, top: 24, bottom: 26 });

export function getTelemetryMargins(width) {
  return width < 520 ? COMPACT_TELEMETRY_MARGINS : TELEMETRY_MARGINS;
}

const LAP_LABELS = ['1st', '2nd', '3rd'];

function heatColor(t) {
  // 0 (blue/cyan) -> 0.5 (emerald/amber) -> 1 (red)
  const c = Math.max(0, Math.min(1, t));
  if (c < 0.5) {
    const u = c * 2;
    const r = Math.round(37 + (34 - 37) * u);
    const g = Math.round(99 + (197 - 99) * u);
    const b = Math.round(235 + (94 - 235) * u);
    return `rgb(${r},${g},${b})`;
  }
  const u = (c - 0.5) * 2;
  const r = Math.round(34 + (239 - 34) * u);
  const g = Math.round(197 + (68 - 197) * u);
  const b = Math.round(94 + (68 - 94) * u);
  return `rgb(${r},${g},${b})`;
}

// 2D Suzuka Circuit Map colored by speed or current
export function drawTrackMap(canvas, attack, metric = 'speedKmh', hoverDistM = null) {
  const { ctx, w, h } = prepareCanvas(canvas);
  const theme = getChartTheme();
  const compact = w < 520;
  const padX = compact ? 14 : 28;
  const padTop = compact ? 24 : 24;
  const padBot = compact ? 34 : 34;
  const availW = w - padX * 2;
  const availH = h - padTop - padBot;

  const scale = Math.min(availW / MAP_BOUNDS.width, availH / MAP_BOUNDS.height);
  const ox = padX + (availW - MAP_BOUNDS.width * scale) * 0.5;
  const oy = padTop + (availH - MAP_BOUNDS.height * scale) * 0.5;
  const toX = x => ox + x * scale;
  const toY = y => oy + y * scale;

  ctx.save();
  ctx.beginPath();
  COURSE_POINTS.forEach((p, idx) => {
    const px = toX(p[2]);
    const py = toY(p[3]);
    if (idx === 0) ctx.moveTo(px, py);
    else ctx.lineTo(px, py);
  });
  ctx.closePath();
  ctx.strokeStyle = theme.trackBase;
  ctx.lineWidth = 8;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.stroke();

  const tel = attack?.telemetry || [];
  let minVal = 0;
  let maxVal = metric === 'speedKmh' ? 50 : 14;
  if (tel.length > 1) {
    const vals = tel.map(pt => pt[metric] ?? 0);
    minVal = metric === 'speedKmh' ? Math.min(12, Math.min(...vals)) : 0;
    maxVal = Math.max(minVal + 1, Math.max(...vals));

    ctx.lineWidth = 5;
    for (let i = 0; i < tel.length - 1; i++) {
      const a = tel[i];
      const b = tel[i + 1];
      const v = 0.5 * ((a[metric] ?? 0) + (b[metric] ?? 0));
      const norm = (v - minVal) / (maxVal - minVal);
      ctx.beginPath();
      ctx.moveTo(toX(a.x), toY(a.y));
      ctx.lineTo(toX(b.x), toY(b.y));
      ctx.strokeStyle = heatColor(norm);
      ctx.stroke();
    }

    if (!attack.finished) {
      const last = tel[tel.length - 1];
      const lx = toX(last.x);
      const ly = toY(last.y);
      ctx.beginPath();
      ctx.arc(lx, ly, 7, 0, Math.PI * 2);
      ctx.fillStyle = theme.dangerColor;
      ctx.fill();
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = 2;
      ctx.stroke();

      ctx.fillStyle = theme.dangerText;
      ctx.font = 'bold 11px system-ui, sans-serif';
      ctx.fillText(`電欠 ${attack.distM}m`, lx + 10, ly - 6);
    }
  }

  for (const cp of CHECKPOINTS) {
    const cx = toX(cp.x);
    const cy = toY(cp.y);
    ctx.beginPath();
    ctx.arc(cx, cy, 5.5, 0, Math.PI * 2);
    ctx.fillStyle = theme.checkpointFill;
    ctx.fill();
    ctx.strokeStyle = theme.checkpointRing;
    ctx.lineWidth = 1.8;
    ctx.stroke();

    ctx.fillStyle = theme.checkpointText;
    ctx.font = compact ? 'bold 9px system-ui, sans-serif' : 'bold 10px system-ui, sans-serif';
    ctx.textAlign = 'center';
    const yOff = cp.short === '8' || cp.short === '14' ? 14 : -9;
    ctx.fillText(cp.short === '18' ? (compact ? 'S/18' : 'START/18') : cp.short, cx, cy + yOff);
  }

  if (hoverDistM !== null && hoverDistM !== undefined) {
    const hoverPt = sampleTelemetryAtDistance(tel, hoverDistM);
    if (hoverPt) {
      const hx = toX(hoverPt.x);
      const hy = toY(hoverPt.y);
      ctx.beginPath();
      ctx.arc(hx, hy, 11, 0, Math.PI * 2);
      ctx.fillStyle = theme.hoverHalo;
      ctx.fill();

      ctx.beginPath();
      ctx.arc(hx, hy, 5.5, 0, Math.PI * 2);
      ctx.fillStyle = theme.hoverDotFill;
      ctx.fill();
      ctx.strokeStyle = theme.hoverDotStroke;
      ctx.lineWidth = 2.2;
      ctx.stroke();

      const tag = `${hoverPt.d.toLocaleString()}m / ${hoverPt.speedKmh.toFixed(1)}km/h`;
      ctx.font = 'bold 10.5px system-ui, sans-serif';
      const tw = ctx.measureText(tag).width + 12;
      const th = 20;
      let bx = hx + 12;
      if (bx + tw > w - 8) bx = hx - tw - 12;
      bx = Math.max(8, Math.min(w - tw - 8, bx));
      let by = hy - th - 8;
      if (by < 8) by = hy + 12;

      ctx.fillStyle = theme.hoverTagBg;
      ctx.strokeStyle = theme.hoverTagBorder;
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.roundRect(bx, by, tw, th, 5);
      ctx.fill();
      ctx.stroke();

      ctx.fillStyle = theme.hoverTagText;
      ctx.textAlign = 'left';
      ctx.fillText(tag, bx + 6, by + 13.5);
    }
  }

  const barW = compact ? Math.min(180, Math.max(110, w - padX * 2)) : Math.min(180, w * 0.42);
  const barX = compact ? w - padX - barW : w - padX - barW;
  const barY = h - 16;
  const grad = ctx.createLinearGradient(barX, 0, barX + barW, 0);
  grad.addColorStop(0, heatColor(0));
  grad.addColorStop(0.5, heatColor(0.5));
  grad.addColorStop(1, heatColor(1));
  ctx.fillStyle = grad;
  ctx.fillRect(barX, barY, barW, 7);

  ctx.fillStyle = theme.axisText;
  ctx.font = compact ? '9.5px system-ui, sans-serif' : '10px system-ui, sans-serif';
  const unit = metric === 'speedKmh' ? 'km/h' : 'A';
  ctx.textAlign = 'left';
  ctx.fillText(`${minVal.toFixed(0)} ${unit}`, barX, barY - 3);
  ctx.textAlign = 'right';
  ctx.fillText(`${maxVal.toFixed(1)} ${unit}`, barX + barW, barY - 3);
  ctx.textAlign = 'left';
  ctx.fillStyle = theme.subTitleText;
  if (compact) {
    ctx.fillText('鈴鹿 5,807m（水色点: 計測地点）', padX, 14);
  } else {
    ctx.fillText('鈴鹿フルコース 5,807m（水色点: 計測地点 4,7,8,11,14,15,17,18）', padX, h - 10);
  }
  ctx.restore();
}

// Distance-based telemetry chart: elevation background + speed + current + hover crosshair
export function drawTelemetryChart(canvas, attack, hoverDistM = null) {
  const { ctx, w, h } = prepareCanvas(canvas);
  const theme = getChartTheme();
  const compact = w < 520;
  const margins = getTelemetryMargins(w);
  const mL = margins.left;
  const mR = margins.right;
  const mT = margins.top;
  const mB = margins.bottom;
  const plotW = w - mL - mR;
  const plotH = h - mT - mB;

  const xOf = drawDistanceGrid(ctx, { h, mL, mT, plotW, plotH, labelBottomOffset: 8, theme });
  drawElevationBackground(ctx, {
    xOf,
    mT,
    plotH,
    heightRatio: 0.65,
    theme,
    fillStyle: theme.elevationFill,
    strokeStyle: theme.elevationStroke,
  });

  const tel = attack?.telemetry || [];
  if (tel.length < 2) return;

  const maxSpeed = Math.max(45, Math.ceil(Math.max(...tel.map(p => p.speedKmh)) / 10) * 10);
  const maxCurr = Math.max(12, Math.ceil(Math.max(...tel.map(p => p.currentA)) / 4) * 4);
  const ySpeed = v => mT + plotH - (v / maxSpeed) * plotH;
  const yCurr = a => mT + plotH - (a / maxCurr) * plotH;

  ctx.font = '10px system-ui, sans-serif';
  for (let i = 0; i <= 4; i++) {
    const frac = i / 4;
    const y = mT + plotH - frac * plotH;
    ctx.strokeStyle = theme.gridLight;
    ctx.beginPath();
    ctx.moveTo(mL, y);
    ctx.lineTo(mL + plotW, y);
    ctx.stroke();

    ctx.fillStyle = theme.speedColor;
    ctx.textAlign = 'right';
    ctx.fillText(`${Math.round(maxSpeed * frac)}`, mL - 6, y + 3);

    ctx.fillStyle = theme.currentColor;
    ctx.textAlign = 'left';
    ctx.fillText(`${(maxCurr * frac).toFixed(0)}`, mL + plotW + 6, y + 3);
  }

  ctx.textAlign = 'left';
  ctx.fillStyle = theme.speedColor;
  if (compact) {
    ctx.fillText('速度[km/h]', mL, 14);
    ctx.fillStyle = theme.currentColor;
    ctx.fillText('電流[A]', mL + 66, 14);
    ctx.fillStyle = theme.axisText;
    ctx.fillText('標高(背景)', mL + 114, 14);
  } else {
    ctx.fillText('速度 [km/h]', mL, 14);
    ctx.fillStyle = theme.currentColor;
    ctx.fillText('電流 [A]', mL + 78, 14);
    ctx.fillStyle = theme.axisText;
    ctx.fillText('背景: 標高 (18〜58m)', mL + 136, 14);
  }

  // Current line
  ctx.beginPath();
  tel.forEach((pt, idx) => {
    const x = xOf(pt.d);
    const y = yCurr(pt.currentA);
    if (idx === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  });
  ctx.strokeStyle = theme.currentStroke;
  ctx.lineWidth = 1.6;
  ctx.stroke();

  // Speed line
  ctx.beginPath();
  tel.forEach((pt, idx) => {
    const x = xOf(pt.d);
    const y = ySpeed(pt.speedKmh);
    if (idx === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  });
  ctx.strokeStyle = theme.speedColor;
  ctx.lineWidth = 2.2;
  ctx.stroke();

  drawCheckpointLines(ctx, { xOf, mT, plotH, theme });

  if (hoverDistM !== null && hoverDistM !== undefined) {
    const { clampedD, hx } = drawHoverCrosshair(ctx, { distM: hoverDistM, xOf, mT, plotH, theme });
    const pt = sampleTelemetryAtDistance(tel, clampedD);
    if (pt) {
      drawSeriesDot(ctx, hx, yCurr(pt.currentA), 4, theme.currentColor, theme.dotStroke);
      drawSeriesDot(ctx, hx, ySpeed(pt.speedKmh), 4.5, theme.speedColor, theme.dotStroke);
    }
  }
}

export function createProfileTab({ getSimResult, getActivePresetId }) {
  let activeLap = 0;
  let mapMetric = 'speedKmh';
  let hoverDistM = null;

  function updateHoverVisuals(hoverInfo = null) {
    const sim = getSimResult();
    if (!sim) return;
    const attack = sim.attacks[activeLap] || sim.attacks[0];
    const distM = hoverInfo ? hoverInfo.distM : hoverDistM;

    const mapCanvas = document.getElementById('canvas-map');
    const telCanvas = document.getElementById('canvas-telemetry');
    drawTrackMap(mapCanvas, attack, mapMetric, distM);
    drawTelemetryChart(telCanvas, attack, distM);

    const tooltip = document.getElementById('tooltip-profile');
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
        <div class="text-muted">電欠停止地点 (${attack.distM.toLocaleString()} m) より先です</div>
      `;
    } else {
      const theme = getChartTheme();
      const gradeSign = pt.gradePct > 0 ? '+' : '';
      tooltip.innerHTML = `
        <div class="chart-tooltip-head">
          <span>${pt.d.toLocaleString()} m</span>
          <span>${formatTime(pt.t)}</span>
        </div>
        <div class="chart-tooltip-grid">
          <span class="chart-tooltip-label">標高 / 勾配</span>
          <span class="chart-tooltip-val">${pt.elev.toFixed(1)} m (${gradeSign}${pt.gradePct.toFixed(1)}%)</span>
          <span class="chart-tooltip-label"><span class="tooltip-dot" style="background:${theme.speedColor};"></span>速度</span>
          <span class="chart-tooltip-val">${pt.speedKmh.toFixed(1)} km/h</span>
          <span class="chart-tooltip-label"><span class="tooltip-dot" style="background:${theme.currentColor};"></span>電流</span>
          <span class="chart-tooltip-val">${pt.currentA.toFixed(2)} A</span>
          <span class="chart-tooltip-label">電圧 / 電力</span>
          <span class="chart-tooltip-val">${pt.voltageV.toFixed(1)} V / ${pt.powerW.toFixed(0)} W</span>
          <span class="chart-tooltip-label">周回消費 / SOC</span>
          <span class="chart-tooltip-val">${pt.lapAh.toFixed(3)} Ah / ${pt.socPct.toFixed(1)}%</span>
        </div>
      `;
    }

    const margins = getTelemetryMargins(getCanvasCssWidth(telCanvas));
    const pos = hoverInfo || distanceToPlotX(telCanvas, distM, margins);
    positionChartTooltip(tooltip, pos.plotX, pos.width);
  }

  function render() {
    const sim = getSimResult();
    if (!sim) return;
    const attack = sim.attacks[activeLap] || sim.attacks[0];
    updateHoverVisuals();

    const ord = LAP_LABELS[activeLap];
    const timeText = attack.finished ? formatTime(attack.timeSec) : `未完走 (${attack.distM}m)`;
    document.getElementById('lap-detail-bar').innerHTML = `
      <span><strong>${ord} Attack</strong>: ${timeText}</span>
      <span>消費電流: <strong>${attack.lapAh.toFixed(3)} Ah</strong> (目標 ${attack.targetAh.toFixed(2)} Ah)</span>
      <span>消費電力: <strong>${attack.energyWh.toFixed(1)} Wh</strong></span>
      <span>平均速度: <strong>${attack.avgSpeedKmh.toFixed(1)} km/h</strong> / 最高: <strong>${attack.maxSpeedKmh.toFixed(1)} km/h</strong></span>
      <span>終了時SOC: <strong>${attack.endSocPct.toFixed(1)}%</strong></span>
    `;

    document.getElementById('th-cp-selected').textContent = `${ord} 通過タイム / 速度 / 残SOC`;
    const fmtCpCell = cp => {
      if (!cp || !cp.reached) return '<span class="text-danger">未到達</span>';
      return `<strong>${cp.lapAh.toFixed(3)}</strong> <span class="text-meta-inline">(+${cp.segAh.toFixed(3)})</span>`;
    };
    document.getElementById('tbody-checkpoints').innerHTML = CHECKPOINTS.map((meta, idx) => {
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

  function init() {
    const lapSel = document.getElementById('lap-selector');
    lapSel.addEventListener('click', e => {
      const btn = e.target.closest('.chip[data-lap]');
      if (!btn) return;
      activeLap = Number(btn.dataset.lap);
      lapSel.querySelectorAll('.chip').forEach(c => c.classList.toggle('active', c === btn));
      render();
    });

    const metricSel = document.getElementById('metric-selector');
    metricSel.addEventListener('click', e => {
      const btn = e.target.closest('.chip[data-metric]');
      if (!btn) return;
      mapMetric = btn.dataset.metric;
      metricSel.querySelectorAll('.chip').forEach(c => c.classList.toggle('active', c === btn));
      render();
    });

    const profileCanvas = document.getElementById('canvas-telemetry');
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

    document.getElementById('btn-export-cp-csv').addEventListener('click', () => {
      const sim = getSimResult();
      if (!sim) return;
      downloadCheckpointsCsv(sim, `${getActivePresetId()}_${sim.totalMassKg}kg`);
    });
  }

  return {
    init,
    render,
    getActiveLap: () => activeLap,
  };
}
