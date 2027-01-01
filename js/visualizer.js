// Source-agnostic Canvas 2D visualizers for Suzuka driving profiles.
// Renders both dense simulation telemetry and sparse checkpoint-based measured data
// (with observed-point markers, official sector dividers, and nullable metric handling).

import { COURSE_POINTS, CHECKPOINTS, SECTORS, MAP_BOUNDS } from './course-data.js';
import {
  prepareCanvas,
  getChartTheme,
  sampleTelemetryAtDistance,
  drawDistanceGrid,
  drawElevationBackground,
  drawCheckpointLines,
  drawSectorLines,
  drawHoverCrosshair,
  drawSeriesDot,
} from './chart-core.js';

export const TELEMETRY_MARGINS = Object.freeze({ left: 44, right: 48, top: 24, bottom: 28 });
const COMPACT_TELEMETRY_MARGINS = Object.freeze({ left: 32, right: 34, top: 24, bottom: 26 });

export function getTelemetryMargins(width) {
  return width < 520 ? COMPACT_TELEMETRY_MARGINS : TELEMETRY_MARGINS;
}

export const MAP_METRICS = Object.freeze({
  speedKmh: Object.freeze({ key: 'speedKmh', label: '速度 [km/h]', unit: 'km/h', decimals: 1, minFloor: 12, defaultMax: 50 }),
  currentA: Object.freeze({ key: 'currentA', label: '電流 [A]', unit: 'A', decimals: 1, minFloor: 0, defaultMax: 14 }),
  lapAh: Object.freeze({ key: 'lapAh', label: '周回消費 [Ah]', unit: 'Ah', decimals: 3, minFloor: 0, defaultMax: 0.7 }),
  segAhRate: Object.freeze({ key: 'segAhRate', label: '区間消費率 [Ah/km]', unit: 'Ah/km', decimals: 3, minFloor: 0, defaultMax: 0.2 }),
});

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

function isFiniteNum(v) {
  return v !== null && v !== undefined && Number.isFinite(v);
}

// 2D Suzuka Circuit Map colored by speed, current, cumulative lapAh, or segment Ah/km rate.
export function drawTrackMap(canvas, attack, metric = 'speedKmh', hoverDistM = null) {
  const { ctx, w, h } = prepareCanvas(canvas);
  const theme = getChartTheme();
  const compact = w < 520;
  const padX = compact ? 14 : 28;
  const padTop = 24;
  const padBot = 34;
  const availW = w - padX * 2;
  const availH = h - padTop - padBot;

  const scale = Math.min(availW / MAP_BOUNDS.width, availH / MAP_BOUNDS.height);
  const ox = padX + (availW - MAP_BOUNDS.width * scale) * 0.5;
  const oy = padTop + (availH - MAP_BOUNDS.height * scale) * 0.5;
  const toX = x => ox + x * scale;
  const toY = y => oy + y * scale;

  ctx.save();
  // Base track silhouette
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

  const metricDef = MAP_METRICS[metric] || MAP_METRICS.speedKmh;
  const tel = attack?.telemetry || [];
  const validVals = tel.map(pt => pt[metricDef.key]).filter(isFiniteNum);

  let minVal = 0;
  let maxVal = metricDef.defaultMax;
  if (validVals.length > 0 && tel.length > 1) {
    minVal = metricDef.key === 'speedKmh' ? Math.min(metricDef.minFloor, Math.min(...validVals)) : 0;
    const rawMax = Math.max(...validVals);
    const minSpan = metricDef.key === 'lapAh' || metricDef.key === 'segAhRate' ? 0.05 : 1;
    maxVal = Math.max(minVal + minSpan, rawMax);

    ctx.lineWidth = 5;
    for (let i = 0; i < tel.length - 1; i++) {
      const a = tel[i];
      const b = tel[i + 1];
      const va = a[metricDef.key];
      const vb = b[metricDef.key];
      if (!isFiniteNum(va) || !isFiniteNum(vb)) continue;
      const v = 0.5 * (va + vb);
      const norm = (v - minVal) / (maxVal - minVal);
      ctx.beginPath();
      ctx.moveTo(toX(a.x), toY(a.y));
      ctx.lineTo(toX(b.x), toY(b.y));
      ctx.strokeStyle = heatColor(norm);
      ctx.stroke();
    }

    if (attack && attack.finished === false && tel.length > 0) {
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
      const stopLabel = attack.kind === 'measured' ? '停止' : '電欠';
      ctx.fillText(`${stopLabel} ${attack.distM}m`, lx + 10, ly - 6);
    }
  }

  // Interior official sector boundary markers (S1|S2, S2|S3, S3|S4)
  for (let i = 0; i < SECTORS.length - 1; i++) {
    const sec = SECTORS[i];
    const sx = toX(sec.x);
    const sy = toY(sec.y);
    const r = 4.6;
    ctx.beginPath();
    ctx.moveTo(sx, sy - r);
    ctx.lineTo(sx + r, sy);
    ctx.lineTo(sx, sy + r);
    ctx.lineTo(sx - r, sy);
    ctx.closePath();
    ctx.fillStyle = theme.lapAhColor;
    ctx.fill();
    ctx.strokeStyle = theme.checkpointRing;
    ctx.lineWidth = 1.4;
    ctx.stroke();

    ctx.fillStyle = theme.sectorText;
    ctx.font = compact ? 'bold 8.5px system-ui, sans-serif' : 'bold 9.5px system-ui, sans-serif';
    ctx.textAlign = 'center';
    const secYOff = sec.id === 1 ? -10 : 14;
    ctx.fillText(`S${sec.id}/S${sec.id + 1}`, sx, sy + secYOff);
  }

  // 8 official cyan checkpoints
  const isMeasured = attack?.kind === 'measured';
  for (let idx = 0; idx < CHECKPOINTS.length; idx++) {
    const cp = CHECKPOINTS[idx];
    const cpData = attack?.checkpoints?.[idx];
    const hasObs = !isMeasured || Boolean(cpData && (cpData.isObservedAh || cpData.isObservedSpeed));
    const cx = toX(cp.x);
    const cy = toY(cp.y);
    ctx.beginPath();
    ctx.arc(cx, cy, hasObs ? 5.5 : 4.2, 0, Math.PI * 2);
    ctx.fillStyle = hasObs ? theme.checkpointFill : theme.trackBase;
    ctx.fill();
    ctx.strokeStyle = hasObs ? theme.checkpointRing : theme.checkpointFill;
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

      let valText = '';
      if (isFiniteNum(hoverPt[metricDef.key])) {
        valText = `${hoverPt[metricDef.key].toFixed(metricDef.decimals)}${metricDef.unit}`;
      } else if (isFiniteNum(hoverPt.speedKmh)) {
        valText = `${hoverPt.speedKmh.toFixed(1)}km/h`;
      } else if (isFiniteNum(hoverPt.lapAh)) {
        valText = `${hoverPt.lapAh.toFixed(3)}Ah`;
      }
      const tag = valText ? `${hoverPt.d.toLocaleString()}m / ${valText}` : `${hoverPt.d.toLocaleString()}m`;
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

  // Legend color bar
  const barW = compact ? Math.min(180, Math.max(110, w - padX * 2)) : Math.min(180, w * 0.42);
  const barX = w - padX - barW;
  const barY = h - 16;
  const grad = ctx.createLinearGradient(barX, 0, barX + barW, 0);
  grad.addColorStop(0, heatColor(0));
  grad.addColorStop(0.5, heatColor(0.5));
  grad.addColorStop(1, heatColor(1));
  ctx.fillStyle = grad;
  ctx.fillRect(barX, barY, barW, 7);

  ctx.fillStyle = theme.axisText;
  ctx.font = compact ? '9.5px system-ui, sans-serif' : '10px system-ui, sans-serif';
  const minFmt = metricDef.decimals >= 3 ? minVal.toFixed(2) : minVal.toFixed(0);
  const maxFmt = metricDef.decimals >= 3 ? maxVal.toFixed(2) : maxVal.toFixed(1);
  ctx.textAlign = 'left';
  ctx.fillText(`${minFmt} ${metricDef.unit}`, barX, barY - 3);
  ctx.textAlign = 'right';
  ctx.fillText(`${maxFmt} ${metricDef.unit}`, barX + barW, barY - 3);
  ctx.textAlign = 'left';
  ctx.fillStyle = theme.subTitleText;
  if (compact) {
    ctx.fillText('鈴鹿 5,807m（水色: 地点 / 紫: セクタ）', padX, 14);
  } else {
    ctx.fillText('鈴鹿フルコース 5,807m（水色点: 計測地点 / 紫ひし形: 公式セクタ境界）', padX, h - 10);
  }
  ctx.restore();
}

function strokeNullableSeries(ctx, points, xOf, yOf, key, color, lineWidth, dashed = false) {
  ctx.save();
  if (dashed) ctx.setLineDash([5, 4]);
  ctx.strokeStyle = color;
  ctx.lineWidth = lineWidth;
  ctx.beginPath();
  let penDown = false;
  for (const pt of points) {
    const val = pt[key];
    if (!isFiniteNum(val)) {
      penDown = false;
      continue;
    }
    const x = xOf(pt.d);
    const y = yOf(val);
    if (!penDown) {
      ctx.moveTo(x, y);
      penDown = true;
    } else {
      ctx.lineTo(x, y);
    }
  }
  ctx.stroke();
  ctx.restore();
}

// Distance-based telemetry chart: elevation background + speed + secondary metric (current or lapAh)
// Automatically draws observed-point markers for measured datasets and official sector dividers.
export function drawTelemetryChart(canvas, attack, hoverDistM = null, options = {}) {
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
  const hasCurrent = tel.some(p => isFiniteNum(p.currentA));
  const hasLapAh = tel.some(p => isFiniteNum(p.lapAh));
  const hasSpeed = tel.some(p => isFiniteNum(p.speedKmh));

  if (tel.length < 2 || (!hasSpeed && !hasCurrent && !hasLapAh)) {
    drawSectorLines(ctx, { xOf, mT, plotH, theme });
    drawCheckpointLines(ctx, { xOf, mT, plotH, theme });
    ctx.fillStyle = theme.axisText;
    ctx.font = compact ? '11px system-ui, sans-serif' : '12.5px system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText('このアタックには表示可能な速度・Ahデータがまだありません', mL + plotW / 2, mT + plotH / 2);
    return;
  }

  const secondaryKey = options.secondaryMetric
    ? options.secondaryMetric
    : (hasCurrent ? 'currentA' : 'lapAh');
  const useLapAh = secondaryKey === 'lapAh';
  const secColor = useLapAh ? theme.lapAhColor : theme.currentColor;
  const secStroke = useLapAh ? theme.lapAhStroke : theme.currentStroke;

  const speedVals = tel.map(p => p.speedKmh).filter(isFiniteNum);
  const secVals = tel.map(p => p[secondaryKey]).filter(isFiniteNum);

  const maxSpeed = speedVals.length
    ? Math.max(45, Math.ceil(Math.max(...speedVals) / 10) * 10)
    : 50;
  let maxSec;
  if (useLapAh) {
    const rawMax = secVals.length ? Math.max(...secVals) : 0.7;
    maxSec = Math.max(0.4, Math.ceil((rawMax * 1.1) * 5) / 5);
  } else {
    const rawMax = secVals.length ? Math.max(...secVals) : 12;
    maxSec = Math.max(12, Math.ceil(rawMax / 4) * 4);
  }

  const ySpeed = v => mT + plotH - (v / maxSpeed) * plotH;
  const ySec = a => mT + plotH - (a / maxSec) * plotH;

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

    ctx.fillStyle = secColor;
    ctx.textAlign = 'left';
    const secTick = useLapAh ? (maxSec * frac).toFixed(2) : (maxSec * frac).toFixed(0);
    ctx.fillText(secTick, mL + plotW + 6, y + 3);
  }

  ctx.textAlign = 'left';
  ctx.fillStyle = theme.speedColor;
  const secLabel = useLapAh ? (compact ? '消費[Ah]' : '周回消費 [Ah]') : (compact ? '電流[A]' : '電流 [A]');
  if (compact) {
    ctx.fillText('速度[km/h]', mL, 14);
    ctx.fillStyle = secColor;
    ctx.fillText(secLabel, mL + 66, 14);
    ctx.fillStyle = theme.axisText;
    ctx.fillText('標高(背景)', mL + 122, 14);
  } else {
    ctx.fillText('速度 [km/h]', mL, 14);
    ctx.fillStyle = secColor;
    ctx.fillText(secLabel, mL + 78, 14);
    ctx.fillStyle = theme.axisText;
    ctx.fillText('背景: 標高 (18〜58m)', mL + (useLapAh ? 176 : 136), 14);
  }

  const isMeasured = attack?.kind === 'measured';

  // Secondary line (current or lapAh)
  if (secVals.length >= 2) {
    strokeNullableSeries(ctx, tel, xOf, ySec, secondaryKey, secStroke, useLapAh ? 2.0 : 1.6, false);
  }

  // Speed line
  if (speedVals.length >= 2) {
    strokeNullableSeries(ctx, tel, xOf, ySpeed, 'speedKmh', theme.speedColor, 2.2, isMeasured);
  }

  // Observed markers for measured datasets
  if (isMeasured && attack.observedPoints) {
    if (useLapAh && Array.isArray(attack.observedPoints.lapAh)) {
      for (const kp of attack.observedPoints.lapAh) {
        drawSeriesDot(ctx, xOf(kp.d), ySec(kp.v), 4.2, secColor, theme.dotStroke);
      }
    }
    if (Array.isArray(attack.observedPoints.speedKmh)) {
      for (const kp of attack.observedPoints.speedKmh) {
        drawSeriesDot(ctx, xOf(kp.d), ySpeed(kp.v), 4.5, theme.speedColor, theme.dotStroke);
      }
    }
  }

  drawSectorLines(ctx, { xOf, mT, plotH, theme });
  drawCheckpointLines(ctx, { xOf, mT, plotH, theme });

  if (hoverDistM !== null && hoverDistM !== undefined) {
    const { clampedD, hx } = drawHoverCrosshair(ctx, { distM: hoverDistM, xOf, mT, plotH, theme });
    const pt = sampleTelemetryAtDistance(tel, clampedD);
    if (pt) {
      if (isFiniteNum(pt[secondaryKey])) {
        drawSeriesDot(ctx, hx, ySec(pt[secondaryKey]), 4, secColor, theme.dotStroke);
      }
      if (isFiniteNum(pt.speedKmh)) {
        drawSeriesDot(ctx, hx, ySpeed(pt.speedKmh), 4.5, theme.speedColor, theme.dotStroke);
      }
    }
  }
}
