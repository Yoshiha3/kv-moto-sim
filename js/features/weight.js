// Feature module: Weight sensitivity analysis (sweep calculation + Canvas chart + table UI).

import { simulateRace } from '../physics.js';
import { prepareCanvas, getChartTheme } from '../chart-core.js';
import { formatTime, formatDelta } from '../format.js';

export const DEFAULT_WEIGHT_DELTAS = Object.freeze([-10, -8, -6, -4, -2, 0, 2, 4, 6, 8, 10, 12, 15]);

export function runWeightSweep(baseParams, deltas = DEFAULT_WEIGHT_DELTAS) {
  const results = [];
  for (const delta of deltas) {
    const newVehMass = Math.max(6, baseParams.vehicleMassKg + delta);
    const p = { ...baseParams, vehicleMassKg: newVehMass };
    const sim = simulateRace(p, { recordTelemetry: false });
    results.push({
      deltaKg: delta,
      vehicleMassKg: +newVehMass.toFixed(1),
      totalMassKg: sim.totalMassKg,
      allFinished: sim.allFinished,
      totalSec: sim.totalSec,
      totalStr: sim.totalStr,
      lapTimes: sim.attacks.map(a => (a.finished ? a.timeSec : null)),
      finalSocPct: sim.finalSocPct,
      lastDistM: sim.attacks[2].distM,
    });
  }

  const base = results.find(r => r.deltaKg === 0);
  const minus = results.find(r => r.deltaKg === -2 && r.allFinished);
  const plus = results.find(r => r.deltaKg === 2 && r.allFinished);
  let secPerKg = null;
  if (minus && plus) {
    secPerKg = +((plus.totalSec - minus.totalSec) / 4).toFixed(2);
  } else if (base && base.allFinished && minus) {
    secPerKg = +((base.totalSec - minus.totalSec) / 2).toFixed(2);
  } else if (base && base.allFinished && plus) {
    secPerKg = +((plus.totalSec - base.totalSec) / 2).toFixed(2);
  }

  return { points: results, secPerKg };
}

export function drawWeightSweepChart(canvas, sweep, officialTotalSec = null) {
  const { ctx, w, h } = prepareCanvas(canvas);
  const theme = getChartTheme();
  const pts = sweep?.points || [];
  if (!pts.length) return;

  const compact = w < 520;
  const mL = compact ? 44 : 56;
  const mR = compact ? 14 : 24;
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
    ctx.fillStyle = theme.dangerText;
    ctx.font = compact ? '11.5px system-ui, sans-serif' : '13px system-ui, sans-serif';
    ctx.textAlign = 'center';
    if (compact) {
      ctx.fillText('この条件範囲では完走する重量がありません', w / 2, h / 2 - 8);
      ctx.fillText('（目標Ahまたは電池条件を調整してください）', w / 2, h / 2 + 12);
    } else {
      ctx.fillText('この条件範囲では完走する重量がありません（目標Ahまたは電池条件を調整してください）', w / 2, h / 2);
    }
    return;
  }

  const minS = Math.floor((Math.min(...finSecs) - 30) / 60) * 60;
  const maxS = Math.ceil((Math.max(...finSecs) + 30) / 60) * 60;
  const yOf = s => mT + plotH - ((s - minS) / Math.max(60, maxS - minS)) * plotH;

  ctx.font = '10px system-ui, sans-serif';
  const ySteps = 5;
  for (let i = 0; i <= ySteps; i++) {
    const sec = minS + ((maxS - minS) * i) / ySteps;
    const y = yOf(sec);
    ctx.strokeStyle = theme.grid;
    ctx.beginPath();
    ctx.moveTo(mL, y);
    ctx.lineTo(mL + plotW, y);
    ctx.stroke();
    ctx.fillStyle = theme.axisText;
    ctx.textAlign = 'right';
    ctx.fillText(`${Math.floor(sec / 60)}'${String(Math.round(sec % 60)).padStart(2, '0')}`, mL - 8, y + 3);
  }

  if (officialTotalSec && officialTotalSec >= minS && officialTotalSec <= maxS) {
    const oy = yOf(officialTotalSec);
    ctx.save();
    ctx.setLineDash([5, 4]);
    ctx.strokeStyle = theme.officialStroke;
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(mL, oy);
    ctx.lineTo(mL + plotW, oy);
    ctx.stroke();
    ctx.fillStyle = theme.officialText;
    ctx.textAlign = 'right';
    ctx.fillText(`公式実績 ${formatTime(officialTotalSec)}`, mL + plotW, oy - 5);
    ctx.restore();
  }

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
  ctx.strokeStyle = theme.speedColor;
  ctx.lineWidth = 2.4;
  ctx.stroke();

  for (let i = 0; i < pts.length; i++) {
    const p = pts[i];
    const x = xOf(p.totalMassKg);
    if (p.allFinished) {
      const y = yOf(p.totalSec);
      ctx.beginPath();
      ctx.arc(x, y, p.deltaKg === 0 ? 6 : 3.8, 0, Math.PI * 2);
      ctx.fillStyle = p.deltaKg === 0 ? theme.highlightPoint : theme.speedColor;
      ctx.fill();
      if (p.deltaKg === 0) {
        ctx.strokeStyle = theme.highlightPointStroke;
        ctx.lineWidth = 2;
        ctx.stroke();
        ctx.fillStyle = theme.highlightPointText;
        ctx.textAlign = 'center';
        ctx.fillText(`現在 (${p.totalMassKg}kg)`, x, y - 10);
      }
    } else {
      const y = mT + 14;
      ctx.strokeStyle = theme.dangerColor;
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(x - 4, y - 4);
      ctx.lineTo(x + 4, y + 4);
      ctx.moveTo(x + 4, y - 4);
      ctx.lineTo(x - 4, y + 4);
      ctx.stroke();
    }

    const labelStep = compact ? 3 : 2;
    if (i % labelStep === 0 || p.deltaKg === 0) {
      ctx.fillStyle = p.deltaKg === 0 ? theme.highlightPointText : theme.axisText;
      ctx.textAlign = 'center';
      ctx.fillText(compact ? `${p.totalMassKg}` : `${p.totalMassKg}kg`, x, h - 10);
    }
  }

  ctx.fillStyle = theme.subTitleText;
  ctx.textAlign = 'left';
  const sensText = sweep.secPerKg !== null ? `1kgあたり約 ${sweep.secPerKg} 秒` : '感度算出不可';
  ctx.fillText(
    compact ? `総重量[kg] vs 合計 (${sensText})` : `総重量 [kg] vs 3アタック合計タイム  (${sensText})`,
    mL,
    15
  );
}

export function createWeightTab({ getTargetParams, getParams, getOfficialResult }) {
  let cachedKey = null;
  let cachedSweep = null;

  function invalidate() {
    cachedKey = null;
    cachedSweep = null;
  }

  function render() {
    const params = getTargetParams ? getTargetParams() : getParams?.();
    if (!params) return;
    const key = JSON.stringify(params);
    if (!cachedSweep || cachedKey !== key) {
      cachedSweep = runWeightSweep(params);
      cachedKey = key;
    }
    const sweep = cachedSweep;
    const off = getOfficialResult ? getOfficialResult(params) : null;
    drawWeightSweepChart(document.getElementById('canvas-sweep'), sweep, off?.totalSec ?? null);

    const noteEl = document.getElementById('weight-sensitivity-note');
    if (noteEl) {
      noteEl.textContent =
        sweep.secPerKg !== null
          ? `1kg軽量化あたり 約 ${sweep.secPerKg.toFixed(1)} 秒短縮（-5kgで 約 ${(sweep.secPerKg * 5).toFixed(0)} 秒短縮）`
          : '現在条件周辺に未完走点を含むため感度算出不可';
    }

    const basePt = sweep.points.find(p => p.deltaKg === 0);
    const tbody = document.getElementById('tbody-sweep');
    if (!tbody) return;
    tbody.innerHTML = sweep.points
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

  return { render, invalidate };
}
