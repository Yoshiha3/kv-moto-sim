// Core Canvas 2D primitives and distance-axis helpers shared across chart features.
// Hides high-DPI scaling, Suzuka distance/elevation geometry, and coordinate conversion.

import { COURSE_LENGTH_M, COURSE_POINTS, CHECKPOINTS, SECTORS } from './course-data.js';
import { getResolvedTheme } from './theme.js';

export const CHART_THEMES = Object.freeze({
  dark: Object.freeze({
    grid: 'rgba(148, 163, 184, 0.14)',
    gridLight: 'rgba(148, 163, 184, 0.12)',
    axisText: '#94a3b8',
    titleText: '#e2e8f0',
    subTitleText: '#cbd5e1',
    strongText: '#f8fafc',
    elevationFill: 'rgba(148, 163, 184, 0.15)',
    elevationStroke: 'rgba(148, 163, 184, 0.45)',
    compareElevationFill: 'rgba(148, 163, 184, 0.10)',
    checkpointStroke: 'rgba(34, 211, 238, 0.42)',
    checkpointText: '#67e8f9',
    compareCheckpointStroke: 'rgba(34, 211, 238, 0.30)',
    compareCheckpointText: 'rgba(103, 232, 249, 0.78)',
    sectorStroke: 'rgba(167, 139, 250, 0.45)',
    sectorText: '#c4b5fd',
    lapAhColor: '#a78bfa',
    lapAhStroke: 'rgba(167, 139, 250, 0.90)',
    crosshair: 'rgba(226, 232, 240, 0.7)',
    zeroLine: 'rgba(226, 232, 240, 0.45)',
    dotStroke: '#f8fafc',
    trackBase: '#334155',
    checkpointFill: '#22d3ee',
    checkpointRing: '#0f172a',
    hoverHalo: 'rgba(248, 250, 252, 0.25)',
    hoverDotFill: '#f8fafc',
    hoverDotStroke: '#0284c7',
    hoverTagBg: 'rgba(15, 23, 42, 0.92)',
    hoverTagBorder: 'rgba(56, 189, 248, 0.75)',
    hoverTagText: '#f8fafc',
    speedColor: '#38bdf8',
    currentColor: '#f59e0b',
    currentStroke: 'rgba(245, 158, 11, 0.85)',
    officialStroke: 'rgba(16, 185, 129, 0.75)',
    officialText: '#34d399',
    highlightPoint: '#f59e0b',
    highlightPointStroke: '#ffffff',
    highlightPointText: '#fde68a',
    dangerColor: '#ef4444',
    dangerText: '#fca5a5',
    dangerFill: 'rgba(239, 68, 68, 0.35)',
    lapBarColors: Object.freeze(['#38bdf8', '#818cf8', '#f59e0b']),
    compareColors: Object.freeze(['#38bdf8', '#f59e0b', '#34d399', '#f472b6']),
  }),
  light: Object.freeze({
    grid: 'rgba(15, 23, 42, 0.10)',
    gridLight: 'rgba(15, 23, 42, 0.08)',
    axisText: '#64748b',
    titleText: '#0f172a',
    subTitleText: '#334155',
    strongText: '#0f172a',
    elevationFill: 'rgba(100, 116, 139, 0.14)',
    elevationStroke: 'rgba(100, 116, 139, 0.42)',
    compareElevationFill: 'rgba(100, 116, 139, 0.10)',
    checkpointStroke: 'rgba(8, 145, 178, 0.40)',
    checkpointText: '#0e7490',
    compareCheckpointStroke: 'rgba(8, 145, 178, 0.28)',
    compareCheckpointText: 'rgba(14, 116, 144, 0.85)',
    sectorStroke: 'rgba(124, 58, 237, 0.36)',
    sectorText: '#6d28d9',
    lapAhColor: '#7c3aed',
    lapAhStroke: 'rgba(124, 58, 237, 0.90)',
    crosshair: 'rgba(15, 23, 42, 0.55)',
    zeroLine: 'rgba(15, 23, 42, 0.35)',
    dotStroke: '#ffffff',
    trackBase: '#cbd5e1',
    checkpointFill: '#06b6d4',
    checkpointRing: '#ffffff',
    hoverHalo: 'rgba(2, 132, 199, 0.20)',
    hoverDotFill: '#ffffff',
    hoverDotStroke: '#0284c7',
    hoverTagBg: 'rgba(255, 255, 255, 0.95)',
    hoverTagBorder: 'rgba(2, 132, 199, 0.6)',
    hoverTagText: '#0f172a',
    speedColor: '#0284c7',
    currentColor: '#d97706',
    currentStroke: 'rgba(217, 119, 6, 0.90)',
    officialStroke: 'rgba(5, 150, 105, 0.78)',
    officialText: '#059669',
    highlightPoint: '#d97706',
    highlightPointStroke: '#ffffff',
    highlightPointText: '#b45309',
    dangerColor: '#dc2626',
    dangerText: '#dc2626',
    dangerFill: 'rgba(220, 38, 38, 0.16)',
    lapBarColors: Object.freeze(['#0284c7', '#6366f1', '#d97706']),
    compareColors: Object.freeze(['#0284c7', '#d97706', '#059669', '#db2777']),
  }),
});

export function getChartTheme(theme = getResolvedTheme()) {
  return theme === 'light' ? CHART_THEMES.light : CHART_THEMES.dark;
}

export function prepareCanvas(canvas) {
  const rect = canvas.getBoundingClientRect();
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const w = Math.max(240, Math.round(rect.width || canvas.clientWidth || 640));
  const h = Math.max(160, Math.round(rect.height || canvas.clientHeight || 260));
  if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) {
    canvas.width = Math.round(w * dpr);
    canvas.height = Math.round(h * dpr);
  }
  const ctx = canvas.getContext('2d');
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, w, h);
  return { ctx, w, h };
}

// Linearly interpolate telemetry values at distance distM [m].
// Returns null if telemetry is empty or distM is beyond the recorded end (e.g. DNF).
export function sampleTelemetryAtDistance(telemetry, distM) {
  if (!telemetry || telemetry.length === 0 || distM === null || distM === undefined) {
    return null;
  }
  const first = telemetry[0];
  const last = telemetry[telemetry.length - 1];
  if (distM > last.d + 25) return null;
  const clamped = Math.max(first.d, Math.min(last.d, distM));

  let lo = 0;
  let hi = telemetry.length - 1;
  while (lo + 1 < hi) {
    const mid = (lo + hi) >> 1;
    if (telemetry[mid].d <= clamped) lo = mid;
    else hi = mid;
  }
  const a = telemetry[lo];
  const b = telemetry[hi];
  const span = b.d - a.d;
  const u = span > 1e-6 ? Math.max(0, Math.min(1, (clamped - a.d) / span)) : 0;
  const lerp = (va, vb) => (va ?? 0) + ((vb ?? 0) - (va ?? 0)) * u;
  const lerpNullable = (va, vb, digits) => {
    if (va === null || va === undefined || vb === null || vb === undefined) return null;
    if (!Number.isFinite(va) || !Number.isFinite(vb)) return null;
    const val = va + (vb - va) * u;
    return digits === undefined ? val : +val.toFixed(digits);
  };

  return {
    d: Math.round(clamped),
    t: lerpNullable(a.t, b.t, 2),
    elev: +lerp(a.elev, b.elev).toFixed(1),
    gradePct: +lerp(a.gradePct, b.gradePct).toFixed(2),
    x: lerp(a.x, b.x),
    y: lerp(a.y, b.y),
    speedKmh: lerpNullable(a.speedKmh, b.speedKmh, 1),
    currentA: lerpNullable(a.currentA, b.currentA, 2),
    voltageV: lerpNullable(a.voltageV, b.voltageV, 2),
    powerW: lerpNullable(a.powerW, b.powerW, 1),
    lapAh: lerpNullable(a.lapAh, b.lapAh, 4),
    usedAh: lerpNullable(a.usedAh, b.usedAh, 4),
    socPct: lerpNullable(a.socPct, b.socPct, 1),
    segAhRate: lerpNullable(a.segAhRate, b.segAhRate, 4),
  };
}

// Convert a pointer clientX over a distance-based canvas into distance [m] and pixel X.
export function getHoverDistanceFromEvent(canvas, clientX, margins) {
  const rect = canvas.getBoundingClientRect();
  const relX = clientX - rect.left;
  const plotW = rect.width - margins.left - margins.right;
  if (plotW <= 10 || relX < margins.left - 8 || relX > rect.width - margins.right + 8) {
    return null;
  }
  const frac = Math.max(0, Math.min(1, (relX - margins.left) / plotW));
  return {
    distM: Math.round(frac * COURSE_LENGTH_M),
    plotX: margins.left + frac * plotW,
    width: rect.width,
  };
}

// Inverse of getHoverDistanceFromEvent: convert distance [m] to plot pixel X on a distance-based canvas.
export function distanceToPlotX(canvas, distM, margins) {
  const rect = canvas.getBoundingClientRect();
  const plotW = Math.max(0, rect.width - margins.left - margins.right);
  const clamped = Math.max(0, Math.min(COURSE_LENGTH_M, distM));
  return {
    plotX: margins.left + (clamped / COURSE_LENGTH_M) * plotW,
    width: rect.width,
  };
}

export function getCanvasCssWidth(canvas) {
  const rect = canvas.getBoundingClientRect();
  return Math.max(240, Math.round(rect.width || canvas.clientWidth || 640));
}

export function positionChartTooltip(tooltipEl, plotX, containerWidth) {
  tooltipEl.hidden = false;
  const tipW = tooltipEl.offsetWidth || 210;
  const margin = 12;
  let left = plotX + 14;
  if (left + tipW > containerWidth - margin) {
    left = plotX - tipW - 14;
  }
  const maxLeft = Math.max(margin, containerWidth - tipW - margin);
  left = Math.max(margin, Math.min(maxLeft, left));
  tooltipEl.style.left = `${Math.round(left)}px`;
}

export function createDistanceXScale(mL, plotW) {
  return d => mL + (d / COURSE_LENGTH_M) * plotW;
}

export function drawDistanceGrid(ctx, { h, mL, mT, plotW, plotH, labelBottomOffset = 8, theme = getChartTheme() }) {
  const xOf = createDistanceXScale(mL, plotW);
  const compact = plotW < 340;
  ctx.strokeStyle = theme.grid;
  ctx.lineWidth = 1;
  ctx.font = compact ? '9.5px system-ui, sans-serif' : '10px system-ui, sans-serif';
  ctx.textAlign = 'center';
  for (let km = 0; km <= 5; km++) {
    const x = xOf(km * 1000);
    ctx.beginPath();
    ctx.moveTo(x, mT);
    ctx.lineTo(x, mT + plotH);
    ctx.stroke();
    ctx.fillStyle = theme.axisText;
    const label = compact ? (km === 0 ? '0' : `${km}k`) : `${km}km`;
    ctx.fillText(label, x, h - labelBottomOffset);
  }
  ctx.fillStyle = theme.axisText;
  ctx.fillText(compact ? '5.8k' : '5.8km', xOf(COURSE_LENGTH_M), h - labelBottomOffset);
  return xOf;
}

export function drawElevationBackground(ctx, {
  xOf,
  mT,
  plotH,
  heightRatio = 0.65,
  theme = getChartTheme(),
  fillStyle = theme.elevationFill,
  strokeStyle = null,
}) {
  const elevMin = 10;
  const elevMax = 65;
  const yElev = e => mT + plotH - ((e - elevMin) / (elevMax - elevMin)) * plotH * heightRatio;

  ctx.beginPath();
  ctx.moveTo(xOf(0), mT + plotH);
  for (const p of COURSE_POINTS) {
    ctx.lineTo(xOf(p[0]), yElev(p[1]));
  }
  ctx.lineTo(xOf(COURSE_LENGTH_M), mT + plotH);
  ctx.closePath();
  ctx.fillStyle = fillStyle;
  ctx.fill();
  if (strokeStyle) {
    ctx.strokeStyle = strokeStyle;
    ctx.lineWidth = 1;
    ctx.stroke();
  }
}

export function drawCheckpointLines(ctx, {
  xOf,
  mT,
  plotH,
  theme = getChartTheme(),
  strokeStyle = theme.checkpointStroke,
  textStyle = theme.checkpointText,
  font = 'bold 9.5px system-ui, sans-serif',
  labelOffsetY = 11,
}) {
  ctx.save();
  ctx.setLineDash([3, 3]);
  ctx.strokeStyle = strokeStyle;
  ctx.lineWidth = 1;
  ctx.font = font;
  ctx.textAlign = 'center';
  for (const cp of CHECKPOINTS) {
    const cx = xOf(cp.d);
    ctx.beginPath();
    ctx.moveTo(cx, mT);
    ctx.lineTo(cx, mT + plotH);
    ctx.stroke();
    ctx.fillStyle = textStyle;
    ctx.fillText(cp.short, cx, mT + labelOffsetY);
  }
  ctx.restore();
}

export function drawSectorLines(ctx, {
  xOf,
  mT,
  plotH,
  theme = getChartTheme(),
  strokeStyle = theme.sectorStroke,
  textStyle = theme.sectorText,
  font = 'bold 9px system-ui, sans-serif',
}) {
  ctx.save();
  ctx.setLineDash([6, 4]);
  ctx.strokeStyle = strokeStyle;
  ctx.lineWidth = 1;
  ctx.font = font;
  ctx.textAlign = 'center';
  // Draw interior sector boundaries (end of S1, S2, S3)
  for (let i = 0; i < SECTORS.length - 1; i++) {
    const sec = SECTORS[i];
    const sx = xOf(sec.endM);
    ctx.beginPath();
    ctx.moveTo(sx, mT);
    ctx.lineTo(sx, mT + plotH);
    ctx.stroke();
    ctx.fillStyle = textStyle;
    ctx.fillText(`S${sec.id}|S${sec.id + 1}`, sx, mT + plotH - 5);
  }
  ctx.restore();
}

export function drawHoverCrosshair(ctx, { distM, xOf, mT, plotH, theme = getChartTheme() }) {
  const clampedD = Math.max(0, Math.min(COURSE_LENGTH_M, distM));
  const hx = xOf(clampedD);
  ctx.save();
  ctx.strokeStyle = theme.crosshair;
  ctx.lineWidth = 1;
  ctx.setLineDash([4, 3]);
  ctx.beginPath();
  ctx.moveTo(hx, mT);
  ctx.lineTo(hx, mT + plotH);
  ctx.stroke();
  ctx.restore();
  return { clampedD, hx };
}

export function drawSeriesDot(ctx, x, y, radius, fillColor, strokeColor = getChartTheme().dotStroke) {
  ctx.beginPath();
  ctx.arc(x, y, radius, 0, Math.PI * 2);
  ctx.fillStyle = fillColor;
  ctx.fill();
  ctx.strokeStyle = strokeColor;
  ctx.lineWidth = 1.5;
  ctx.stroke();
}
