// Core Canvas 2D primitives and distance-axis helpers shared across chart features.
// Hides high-DPI scaling, Suzuka distance/elevation geometry, and coordinate conversion.

import { COURSE_LENGTH_M, COURSE_POINTS, CHECKPOINTS } from './course-data.js';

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

  return {
    d: Math.round(clamped),
    t: +lerp(a.t, b.t).toFixed(2),
    elev: +lerp(a.elev, b.elev).toFixed(1),
    gradePct: +lerp(a.gradePct, b.gradePct).toFixed(2),
    x: lerp(a.x, b.x),
    y: lerp(a.y, b.y),
    speedKmh: +lerp(a.speedKmh, b.speedKmh).toFixed(1),
    currentA: +lerp(a.currentA, b.currentA).toFixed(2),
    voltageV: +lerp(a.voltageV, b.voltageV).toFixed(2),
    powerW: +lerp(a.powerW, b.powerW).toFixed(1),
    lapAh: +lerp(a.lapAh, b.lapAh).toFixed(4),
    usedAh: +lerp(a.usedAh, b.usedAh).toFixed(4),
    socPct: +lerp(a.socPct, b.socPct).toFixed(1),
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

export function drawDistanceGrid(ctx, { h, mL, mT, plotW, plotH, labelBottomOffset = 8 }) {
  const xOf = createDistanceXScale(mL, plotW);
  const compact = plotW < 340;
  ctx.strokeStyle = 'rgba(148, 163, 184, 0.14)';
  ctx.lineWidth = 1;
  ctx.font = compact ? '9.5px system-ui, sans-serif' : '10px system-ui, sans-serif';
  ctx.textAlign = 'center';
  for (let km = 0; km <= 5; km++) {
    const x = xOf(km * 1000);
    ctx.beginPath();
    ctx.moveTo(x, mT);
    ctx.lineTo(x, mT + plotH);
    ctx.stroke();
    ctx.fillStyle = '#94a3b8';
    const label = compact ? (km === 0 ? '0' : `${km}k`) : `${km}km`;
    ctx.fillText(label, x, h - labelBottomOffset);
  }
  ctx.fillStyle = '#94a3b8';
  ctx.fillText(compact ? '5.8k' : '5.8km', xOf(COURSE_LENGTH_M), h - labelBottomOffset);
  return xOf;
}

export function drawElevationBackground(ctx, {
  xOf,
  mT,
  plotH,
  heightRatio = 0.65,
  fillStyle = 'rgba(148, 163, 184, 0.15)',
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
  strokeStyle = 'rgba(34, 211, 238, 0.42)',
  textStyle = '#67e8f9',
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

export function drawHoverCrosshair(ctx, { distM, xOf, mT, plotH }) {
  const clampedD = Math.max(0, Math.min(COURSE_LENGTH_M, distM));
  const hx = xOf(clampedD);
  ctx.save();
  ctx.strokeStyle = 'rgba(226, 232, 240, 0.7)';
  ctx.lineWidth = 1;
  ctx.setLineDash([4, 3]);
  ctx.beginPath();
  ctx.moveTo(hx, mT);
  ctx.lineTo(hx, mT + plotH);
  ctx.stroke();
  ctx.restore();
  return { clampedD, hx };
}

export function drawSeriesDot(ctx, x, y, radius, fillColor) {
  ctx.beginPath();
  ctx.arc(x, y, radius, 0, Math.PI * 2);
  ctx.fillStyle = fillColor;
  ctx.fill();
  ctx.strokeStyle = '#f8fafc';
  ctx.lineWidth = 1.5;
  ctx.stroke();
}
