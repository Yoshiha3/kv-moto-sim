// Lightweight Canvas visualizations (2D Suzuka map, telemetry profile, weight sweep, saved comparison).
// Zero external dependencies; scales cleanly for high-DPI displays.

import { COURSE_LENGTH_M, COURSE_POINTS, CHECKPOINTS, MAP_BOUNDS } from './course-data.js';
import { formatTime } from './physics.js';

function prepareCanvas(canvas) {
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

export const TELEMETRY_MARGINS = Object.freeze({ left: 44, right: 46, top: 24, bottom: 28 });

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
export function getHoverDistanceFromEvent(canvas, clientX, margins = TELEMETRY_MARGINS) {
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

// 1. 2D Suzuka Circuit Map colored by speed or current
export function drawTrackMap(canvas, attack, metric = 'speedKmh', hoverDistM = null) {
  const { ctx, w, h } = prepareCanvas(canvas);
  const padX = 28;
  const padTop = 24;
  const padBot = 34;
  const availW = w - padX * 2;
  const availH = h - padTop - padBot;

  const scale = Math.min(availW / MAP_BOUNDS.width, availH / MAP_BOUNDS.height);
  const ox = padX + (availW - MAP_BOUNDS.width * scale) * 0.5;
  const oy = padTop + (availH - MAP_BOUNDS.height * scale) * 0.5;
  const toX = x => ox + x * scale;
  const toY = y => oy + y * scale;

  // Base full course outline (light gray so unfinished portions remain visible)
  ctx.save();
  ctx.beginPath();
  COURSE_POINTS.forEach((p, idx) => {
    const px = toX(p[2]);
    const py = toY(p[3]);
    if (idx === 0) ctx.moveTo(px, py);
    else ctx.lineTo(px, py);
  });
  ctx.closePath();
  ctx.strokeStyle = '#334155';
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

    // Mark DNF stop point if not finished
    if (!attack.finished) {
      const last = tel[tel.length - 1];
      const lx = toX(last.x);
      const ly = toY(last.y);
      ctx.beginPath();
      ctx.arc(lx, ly, 7, 0, Math.PI * 2);
      ctx.fillStyle = '#ef4444';
      ctx.fill();
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = 2;
      ctx.stroke();

      ctx.fillStyle = '#fca5a5';
      ctx.font = 'bold 11px system-ui, sans-serif';
      ctx.fillText(`電欠 ${attack.distM}m`, lx + 10, ly - 6);
    }
  }

  // 8 driver reporting checkpoints (cyan dots matching annotated PDF)
  for (const cp of CHECKPOINTS) {
    const cx = toX(cp.x);
    const cy = toY(cp.y);
    ctx.beginPath();
    ctx.arc(cx, cy, 5.5, 0, Math.PI * 2);
    ctx.fillStyle = '#22d3ee';
    ctx.fill();
    ctx.strokeStyle = '#0f172a';
    ctx.lineWidth = 1.8;
    ctx.stroke();

    ctx.fillStyle = '#67e8f9';
    ctx.font = 'bold 10px system-ui, sans-serif';
    ctx.textAlign = 'center';
    const yOff = cp.short === '8' || cp.short === '14' ? 15 : -10;
    ctx.fillText(cp.short === '18' ? 'START/18' : cp.short, cx, cy + yOff);
  }

  // Synchronized hover marker from telemetry chart
  if (hoverDistM !== null && hoverDistM !== undefined) {
    const hoverPt = sampleTelemetryAtDistance(tel, hoverDistM);
    if (hoverPt) {
      const hx = toX(hoverPt.x);
      const hy = toY(hoverPt.y);
      ctx.beginPath();
      ctx.arc(hx, hy, 11, 0, Math.PI * 2);
      ctx.fillStyle = 'rgba(248, 250, 252, 0.25)';
      ctx.fill();

      ctx.beginPath();
      ctx.arc(hx, hy, 5.5, 0, Math.PI * 2);
      ctx.fillStyle = '#f8fafc';
      ctx.fill();
      ctx.strokeStyle = '#0284c7';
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

      ctx.fillStyle = 'rgba(15, 23, 42, 0.92)';
      ctx.strokeStyle = 'rgba(56, 189, 248, 0.75)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.roundRect(bx, by, tw, th, 5);
      ctx.fill();
      ctx.stroke();

      ctx.fillStyle = '#f8fafc';
      ctx.textAlign = 'left';
      ctx.fillText(tag, bx + 6, by + 13.5);
    }
  }

  // Colorbar legend at bottom
  const barW = Math.min(180, w * 0.42);
  const barX = w - padX - barW;
  const barY = h - 18;
  const grad = ctx.createLinearGradient(barX, 0, barX + barW, 0);
  grad.addColorStop(0, heatColor(0));
  grad.addColorStop(0.5, heatColor(0.5));
  grad.addColorStop(1, heatColor(1));
  ctx.fillStyle = grad;
  ctx.fillRect(barX, barY, barW, 7);

  ctx.fillStyle = '#94a3b8';
  ctx.font = '10px system-ui, sans-serif';
  const unit = metric === 'speedKmh' ? 'km/h' : 'A';
  ctx.textAlign = 'left';
  ctx.fillText(`${minVal.toFixed(0)} ${unit}`, barX, barY - 3);
  ctx.textAlign = 'right';
  ctx.fillText(`${maxVal.toFixed(1)} ${unit}`, barX + barW, barY - 3);
  ctx.textAlign = 'left';
  ctx.fillStyle = '#cbd5e1';
  ctx.fillText('鈴鹿フルコース 5,807m（水色点: 計測地点 4,7,8,11,14,15,17,18）', padX, h - 10);
  ctx.restore();
}

// 2. Distance-based telemetry chart: elevation background + speed + current + hover crosshair
export function drawTelemetryChart(canvas, attack, hoverDistM = null) {
  const { ctx, w, h } = prepareCanvas(canvas);
  const mL = TELEMETRY_MARGINS.left;
  const mR = TELEMETRY_MARGINS.right;
  const mT = TELEMETRY_MARGINS.top;
  const mB = TELEMETRY_MARGINS.bottom;
  const plotW = w - mL - mR;
  const plotH = h - mT - mB;

  const xOf = d => mL + (d / COURSE_LENGTH_M) * plotW;

  // Background grid
  ctx.strokeStyle = 'rgba(148, 163, 184, 0.14)';
  ctx.lineWidth = 1;
  for (let km = 0; km <= 5; km++) {
    const x = xOf(km * 1000);
    ctx.beginPath();
    ctx.moveTo(x, mT);
    ctx.lineTo(x, mT + plotH);
    ctx.stroke();
    ctx.fillStyle = '#94a3b8';
    ctx.font = '10px system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText(`${km}km`, x, h - 8);
  }
  ctx.fillText('5.8km', xOf(COURSE_LENGTH_M), h - 8);

  // Elevation shaded profile (10m..65m)
  const elevMin = 10;
  const elevMax = 65;
  const yElev = e => mT + plotH - ((e - elevMin) / (elevMax - elevMin)) * plotH * 0.65;

  ctx.beginPath();
  ctx.moveTo(xOf(0), mT + plotH);
  for (const p of COURSE_POINTS) {
    ctx.lineTo(xOf(p[0]), yElev(p[1]));
  }
  ctx.lineTo(xOf(COURSE_LENGTH_M), mT + plotH);
  ctx.closePath();
  ctx.fillStyle = 'rgba(148, 163, 184, 0.15)';
  ctx.fill();
  ctx.strokeStyle = 'rgba(148, 163, 184, 0.45)';
  ctx.lineWidth = 1;
  ctx.stroke();

  const tel = attack?.telemetry || [];
  if (tel.length < 2) return;

  const maxSpeed = Math.max(45, Math.ceil(Math.max(...tel.map(p => p.speedKmh)) / 10) * 10);
  const maxCurr = Math.max(12, Math.ceil(Math.max(...tel.map(p => p.currentA)) / 4) * 4);
  const ySpeed = v => mT + plotH - (v / maxSpeed) * plotH;
  const yCurr = a => mT + plotH - (a / maxCurr) * plotH;

  // Horizontal grid + Left axis (Speed km/h) + Right axis (Current A)
  ctx.font = '10px system-ui, sans-serif';
  for (let i = 0; i <= 4; i++) {
    const frac = i / 4;
    const y = mT + plotH - frac * plotH;
    ctx.strokeStyle = 'rgba(148, 163, 184, 0.12)';
    ctx.beginPath();
    ctx.moveTo(mL, y);
    ctx.lineTo(mL + plotW, y);
    ctx.stroke();

    ctx.fillStyle = '#38bdf8';
    ctx.textAlign = 'right';
    ctx.fillText(`${Math.round(maxSpeed * frac)}`, mL - 6, y + 3);

    ctx.fillStyle = '#f59e0b';
    ctx.textAlign = 'left';
    ctx.fillText(`${(maxCurr * frac).toFixed(0)}`, mL + plotW + 6, y + 3);
  }

  // Axis headers
  ctx.textAlign = 'left';
  ctx.fillStyle = '#38bdf8';
  ctx.fillText('速度 [km/h]', mL, 14);
  ctx.fillStyle = '#f59e0b';
  ctx.fillText('電流 [A]', mL + 78, 14);
  ctx.fillStyle = '#94a3b8';
  ctx.fillText('背景: 標高 (18〜58m)', mL + 136, 14);

  // Current line
  ctx.beginPath();
  tel.forEach((pt, idx) => {
    const x = xOf(pt.d);
    const y = yCurr(pt.currentA);
    if (idx === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  });
  ctx.strokeStyle = 'rgba(245, 158, 11, 0.85)';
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
  ctx.strokeStyle = '#38bdf8';
  ctx.lineWidth = 2.2;
  ctx.stroke();

  // Cyan checkpoint vertical dashed markers
  ctx.save();
  ctx.setLineDash([3, 3]);
  ctx.strokeStyle = 'rgba(34, 211, 238, 0.42)';
  ctx.lineWidth = 1;
  ctx.font = 'bold 9.5px system-ui, sans-serif';
  ctx.textAlign = 'center';
  for (const cp of CHECKPOINTS) {
    const cx = xOf(cp.d);
    ctx.beginPath();
    ctx.moveTo(cx, mT);
    ctx.lineTo(cx, mT + plotH);
    ctx.stroke();
    ctx.fillStyle = '#67e8f9';
    ctx.fillText(cp.short, cx, mT + 11);
  }
  ctx.restore();

  // Interactive hover crosshair & value dots
  if (hoverDistM !== null && hoverDistM !== undefined) {
    const clampedD = Math.max(0, Math.min(COURSE_LENGTH_M, hoverDistM));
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

    const pt = sampleTelemetryAtDistance(tel, clampedD);
    if (pt) {
      const sy = ySpeed(pt.speedKmh);
      const cy = yCurr(pt.currentA);
      // Current dot
      ctx.beginPath();
      ctx.arc(hx, cy, 4, 0, Math.PI * 2);
      ctx.fillStyle = '#f59e0b';
      ctx.fill();
      ctx.strokeStyle = '#f8fafc';
      ctx.lineWidth = 1.5;
      ctx.stroke();
      // Speed dot
      ctx.beginPath();
      ctx.arc(hx, sy, 4.5, 0, Math.PI * 2);
      ctx.fillStyle = '#38bdf8';
      ctx.fill();
      ctx.strokeStyle = '#f8fafc';
      ctx.lineWidth = 1.5;
      ctx.stroke();
    }
  }
}

// 3. Weight sensitivity sweep chart
export function drawWeightSweepChart(canvas, sweep, officialTotalSec = null) {
  const { ctx, w, h } = prepareCanvas(canvas);
  const pts = sweep?.points || [];
  if (!pts.length) return;

  const mL = 56;
  const mR = 24;
  const mT = 26;
  const mB = 34;
  const plotW = w - mL - mR;
  const plotH = h - mT - mB;

  const masses = pts.map(p => p.totalMassKg);
  const minM = Math.min(...masses);
  const maxM = Math.max(...masses);
  const xOf = m => mL + ((m - minM) / Math.max(1, maxM - minM)) * plotW;

  const finSecs = pts.filter(p => p.allFinished).map(p => p.totalSec);
  if (officialTotalSec) finSecs.push(officialTotalSec);
  if (!finSecs.length) {
    ctx.fillStyle = '#fca5a5';
    ctx.font = '13px system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText('この条件範囲では完走する重量がありません（目標Ahまたは電池条件を調整してください）', w / 2, h / 2);
    return;
  }

  const minS = Math.floor((Math.min(...finSecs) - 30) / 60) * 60;
  const maxS = Math.ceil((Math.max(...finSecs) + 30) / 60) * 60;
  const yOf = s => mT + plotH - ((s - minS) / Math.max(60, maxS - minS)) * plotH;

  // Grid lines
  ctx.font = '10px system-ui, sans-serif';
  const ySteps = 5;
  for (let i = 0; i <= ySteps; i++) {
    const sec = minS + ((maxS - minS) * i) / ySteps;
    const y = yOf(sec);
    ctx.strokeStyle = 'rgba(148, 163, 184, 0.14)';
    ctx.beginPath();
    ctx.moveTo(mL, y);
    ctx.lineTo(mL + plotW, y);
    ctx.stroke();
    ctx.fillStyle = '#94a3b8';
    ctx.textAlign = 'right';
    ctx.fillText(`${Math.floor(sec / 60)}'${String(Math.round(sec % 60)).padStart(2, '0')}`, mL - 8, y + 3);
  }

  // Official baseline dashed line
  if (officialTotalSec && officialTotalSec >= minS && officialTotalSec <= maxS) {
    const oy = yOf(officialTotalSec);
    ctx.save();
    ctx.setLineDash([5, 4]);
    ctx.strokeStyle = 'rgba(16, 185, 129, 0.75)';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(mL, oy);
    ctx.lineTo(mL + plotW, oy);
    ctx.stroke();
    ctx.fillStyle = '#34d399';
    ctx.textAlign = 'right';
    ctx.fillText(`公式実績 ${formatTime(officialTotalSec)}`, mL + plotW, oy - 5);
    ctx.restore();
  }

  // Curve for finished points
  ctx.beginPath();
  let started = false;
  for (const p of pts) {
    if (!p.allFinished) continue;
    const x = xOf(p.totalMassKg);
    const y = yOf(p.totalSec);
    if (!started) {
      ctx.moveTo(x, y);
      started = true;
    } else {
      ctx.lineTo(x, y);
    }
  }
  ctx.strokeStyle = '#38bdf8';
  ctx.lineWidth = 2.4;
  ctx.stroke();

  // Dots + X axis labels
  for (let i = 0; i < pts.length; i++) {
    const p = pts[i];
    const x = xOf(p.totalMassKg);
    if (p.allFinished) {
      const y = yOf(p.totalSec);
      ctx.beginPath();
      ctx.arc(x, y, p.deltaKg === 0 ? 6 : 3.8, 0, Math.PI * 2);
      ctx.fillStyle = p.deltaKg === 0 ? '#f59e0b' : '#38bdf8';
      ctx.fill();
      if (p.deltaKg === 0) {
        ctx.strokeStyle = '#ffffff';
        ctx.lineWidth = 2;
        ctx.stroke();
        ctx.fillStyle = '#fde68a';
        ctx.textAlign = 'center';
        ctx.fillText(`現在 (${p.totalMassKg}kg)`, x, y - 10);
      }
    } else {
      // Unfinished marker near top
      const y = mT + 14;
      ctx.strokeStyle = '#ef4444';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(x - 4, y - 4);
      ctx.lineTo(x + 4, y + 4);
      ctx.moveTo(x + 4, y - 4);
      ctx.lineTo(x - 4, y + 4);
      ctx.stroke();
    }

    if (i % 2 === 0 || p.deltaKg === 0) {
      ctx.fillStyle = p.deltaKg === 0 ? '#fde68a' : '#94a3b8';
      ctx.textAlign = 'center';
      ctx.fillText(`${p.totalMassKg}kg`, x, h - 10);
    }
  }

  ctx.fillStyle = '#cbd5e1';
  ctx.textAlign = 'left';
  const sensText = sweep.secPerKg !== null ? `1kgあたり約 ${sweep.secPerKg} 秒` : '感度算出不可';
  ctx.fillText(`総重量 [kg] vs 3アタック合計タイム  (${sensText})`, mL, 15);
}

// 4. Horizontal stacked bar comparison for saved runs
export function drawSavedComparisonChart(canvas, runs) {
  const { ctx, w, h } = prepareCanvas(canvas);
  if (!runs.length) {
    ctx.fillStyle = '#94a3b8';
    ctx.font = '13px system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText('まだ保存された結果がありません。左パネルの「この結果を保存」で記録すると比較できます。', w / 2, h / 2);
    return;
  }

  const shown = runs.slice(0, 8);
  const mL = 140;
  const mR = 86;
  const mT = 24;
  const mB = 16;
  const plotW = Math.max(80, w - mL - mR);
  const rowH = Math.min(34, (h - mT - mB) / shown.length);

  const maxSec = Math.max(
    2400,
    ...shown.map(r => r.summary.totalSec || r.attacks.reduce((s, a) => s + (a.timeSec || 600), 0))
  );

  // Legend
  const colors = ['#38bdf8', '#818cf8', '#f59e0b'];
  const labels = ['1st', '2nd', '3rd'];
  ctx.font = '11px system-ui, sans-serif';
  labels.forEach((lb, i) => {
    const lx = mL + i * 56;
    ctx.fillStyle = colors[i];
    ctx.fillRect(lx, 6, 10, 10);
    ctx.fillStyle = '#cbd5e1';
    ctx.textAlign = 'left';
    ctx.fillText(lb, lx + 14, 15);
  });

  shown.forEach((run, idx) => {
    const y = mT + idx * rowH;
    const barH = Math.max(14, rowH - 10);

    // Run label
    ctx.fillStyle = '#e2e8f0';
    ctx.textAlign = 'right';
    ctx.font = '11px system-ui, sans-serif';
    const shortName = run.name.length > 14 ? run.name.slice(0, 13) + '…' : run.name;
    ctx.fillText(`${shortName} (${run.summary.totalMassKg}kg)`, mL - 10, y + barH * 0.72);

    let cx = mL;
    if (run.summary.allFinished) {
      run.attacks.forEach((a, li) => {
        const bw = ((a.timeSec || 0) / maxSec) * plotW;
        ctx.fillStyle = colors[li];
        ctx.fillRect(cx, y + 2, Math.max(1, bw - 1), barH);
        cx += bw;
      });
      ctx.fillStyle = '#f8fafc';
      ctx.textAlign = 'left';
      ctx.fillText(run.summary.totalStr, cx + 8, y + barH * 0.72);
    } else {
      ctx.fillStyle = 'rgba(239, 68, 68, 0.35)';
      ctx.fillRect(mL, y + 2, plotW * 0.65, barH);
      ctx.strokeStyle = '#ef4444';
      ctx.strokeRect(mL, y + 2, plotW * 0.65, barH);
      ctx.fillStyle = '#fca5a5';
      ctx.textAlign = 'left';
      ctx.fillText(run.summary.totalStr, mL + 8, y + barH * 0.72);
    }
  });
}
