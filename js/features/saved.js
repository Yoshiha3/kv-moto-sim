// Feature module: Saved simulation runs (localStorage persistence, bar chart, table & export actions).

import { ROAD_CONDITIONS, simulateRace } from '../physics.js';
import { getPresetById, normalizePresetParams } from '../presets.js';
import { adaptMeasuredRun } from '../run-adapter.js';
import { prepareCanvas, getChartTheme } from '../chart-core.js';
import { formatTime, escapeHtml } from '../format.js';
import {
  downloadTelemetryCsv,
  downloadSavedSummaryCsv,
} from '../export.js';

const STORAGE_KEY = 'kv_moto_sim_runs_v1';
const MAX_SAVED_RUNS = 40;

function hasStorage() {
  return typeof window !== 'undefined' && Boolean(window.localStorage);
}

export function loadSavedRuns() {
  if (!hasStorage()) return [];
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function writeSavedRuns(runs) {
  if (!hasStorage()) return false;
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(runs));
    return true;
  } catch {
    return false;
  }
}

export function saveRun(name, simResult) {
  const runs = loadSavedRuns();
  const now = new Date();
  const id = `run_${now.getTime()}_${Math.random().toString(36).slice(2, 6)}`;
  const entry = {
    id,
    name: (name || '').trim() || `条件 #${runs.length + 1}`,
    savedAt: now.toISOString(),
    params: structuredClone(simResult.params),
    summary: {
      totalMassKg: simResult.totalMassKg,
      batteryConfig: simResult.params.batteryConfig,
      ambientTempC: simResult.params.ambientTempC ?? 20,
      roadCondition: simResult.params.roadCondition ?? 'dry',
      allFinished: simResult.allFinished,
      totalSec: simResult.totalSec,
      totalStr: simResult.totalStr,
      totalUsedAh: simResult.totalUsedAh,
      finalSocPct: simResult.finalSocPct,
      totalEnergyWh: simResult.totalEnergyWh,
      avgSpeedKmh: simResult.avgSpeedKmh,
    },
    attacks: simResult.attacks.map(a => ({
      lap: a.lap,
      targetAh: a.targetAh,
      finished: a.finished,
      timeSec: a.timeSec,
      distM: a.distM,
      lapAh: a.lapAh,
      endSocPct: a.endSocPct,
      energyWh: a.energyWh,
      avgSpeedKmh: a.avgSpeedKmh,
      maxSpeedKmh: a.maxSpeedKmh,
    })),
  };

  runs.unshift(entry);
  if (runs.length > MAX_SAVED_RUNS) {
    runs.length = MAX_SAVED_RUNS;
  }
  const ok = writeSavedRuns(runs);
  return { ok, entry, runs };
}

export function deleteRun(id) {
  const runs = loadSavedRuns().filter(r => r.id !== id);
  writeSavedRuns(runs);
  return runs;
}

export function clearRuns() {
  writeSavedRuns([]);
  return [];
}

export function normalizeSavedRun(raw) {
  if (!raw || typeof raw !== 'object' || !raw.params || !raw.summary || !Array.isArray(raw.attacks)) {
    return null;
  }
  const id = typeof raw.id === 'string' && raw.id.trim()
    ? raw.id.trim()
    : `run_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
  return {
    id,
    name: typeof raw.name === 'string' && raw.name.trim() ? raw.name.trim().slice(0, 50) : '保存結果',
    savedAt: typeof raw.savedAt === 'string' ? raw.savedAt : new Date().toISOString(),
    params: normalizePresetParams(raw.params, raw.params?.presetId),
    summary: structuredClone(raw.summary),
    attacks: structuredClone(raw.attacks),
  };
}

export function replaceSavedRuns(list) {
  const sanitized = Array.isArray(list)
    ? list.map(normalizeSavedRun).filter(Boolean).slice(0, MAX_SAVED_RUNS)
    : [];
  const ok = writeSavedRuns(sanitized);
  return { ok, runs: loadSavedRuns() };
}

export function getStorageStats() {
  if (!hasStorage()) return { count: 0, kb: 0 };
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY) || '';
    const runs = raw ? JSON.parse(raw) : [];
    const bytes = new Blob([raw]).size;
    return { count: Array.isArray(runs) ? runs.length : 0, kb: +(bytes / 1024).toFixed(1) };
  } catch {
    return { count: 0, kb: 0 };
  }
}

export function fitLabelWithSuffix(ctx, name, suffix, maxWidth) {
  const safeName = String(name || '');
  const safeSuffix = String(suffix || '');
  const full = `${safeName}${safeSuffix}`;
  if (ctx.measureText(full).width <= maxWidth) return full;

  const avail = maxWidth - ctx.measureText(safeSuffix).width;
  if (avail <= ctx.measureText('…').width) {
    let s = full;
    while (s.length > 1 && ctx.measureText(`${s}…`).width > maxWidth) {
      s = s.slice(0, -1);
    }
    return `${s}…`;
  }

  let lo = 1;
  let hi = safeName.length;
  let best = '…';
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    const candidate = `${safeName.slice(0, mid)}…`;
    if (ctx.measureText(candidate).width <= avail) {
      best = candidate;
      lo = mid + 1;
    } else {
      hi = mid - 1;
    }
  }
  return `${best}${safeSuffix}`;
}

export function drawSavedComparisonChart(canvas, runs) {
  const { ctx, w, h } = prepareCanvas(canvas);
  const theme = getChartTheme();
  const compact = w < 520;
  if (!runs.length) {
    ctx.fillStyle = theme.axisText;
    ctx.font = compact ? '11.5px system-ui, sans-serif' : '13px system-ui, sans-serif';
    ctx.textAlign = 'center';
    if (compact) {
      ctx.fillText('まだ保存された結果がありません。', w / 2, h / 2 - 8);
      ctx.fillText('「データ作成」下部の「保存」で記録できます。', w / 2, h / 2 + 12);
    } else {
      ctx.fillText('まだ保存された結果がありません。データ作成「シミュレート」下部の「保存」で記録できます。', w / 2, h / 2);
    }
    return;
  }

  const shown = runs.slice(0, 8);
  const labelFont = compact ? '10px system-ui, sans-serif' : '11px system-ui, sans-serif';
  ctx.font = labelFont;

  const suffixOf = run => (compact ? ` (${run.summary.totalMassKg}k)` : ` (${run.summary.totalMassKg}kg)`);
  const measuredMaxL = Math.max(...shown.map(r => ctx.measureText(`${r.name}${suffixOf(r)}`).width));
  const minLeft = compact ? 96 : 140;
  const maxLeft = compact ? Math.min(148, Math.round(w * 0.40)) : Math.min(230, Math.round(w * 0.34));
  const mL = Math.max(minLeft, Math.min(maxLeft, Math.ceil(measuredMaxL) + 18));
  const maxLabelW = Math.max(40, mL - 16);

  const measuredMaxR = Math.max(...shown.map(r => ctx.measureText(r.summary.totalStr || '').width));
  const mR = Math.max(compact ? 64 : 86, Math.min(compact ? 112 : 156, Math.ceil(measuredMaxR) + 16));
  const mT = 24;
  const mB = 16;
  const plotW = Math.max(60, w - mL - mR);
  const rowH = Math.min(34, (h - mT - mB) / shown.length);

  const maxSec = Math.max(
    2400,
    ...shown.map(r => r.summary.totalSec || r.attacks.reduce((s, a) => s + (a.timeSec || 600), 0))
  );

  const colors = theme.lapBarColors;
  const labels = ['1st', '2nd', '3rd'];
  ctx.font = labelFont;
  const legendGap = compact ? 44 : 56;
  labels.forEach((lb, i) => {
    const lx = mL + i * legendGap;
    ctx.fillStyle = colors[i];
    ctx.fillRect(lx, 6, 10, 10);
    ctx.fillStyle = theme.subTitleText;
    ctx.textAlign = 'left';
    ctx.fillText(lb, lx + 14, 15);
  });

  shown.forEach((run, idx) => {
    const y = mT + idx * rowH;
    const barH = Math.max(14, rowH - 10);

    ctx.fillStyle = theme.titleText;
    ctx.textAlign = 'right';
    ctx.font = labelFont;
    const labelText = fitLabelWithSuffix(ctx, run.name, suffixOf(run), maxLabelW);
    ctx.fillText(labelText, mL - 8, y + barH * 0.72);

    let cx = mL;
    if (run.summary.allFinished) {
      run.attacks.forEach((a, li) => {
        const bw = ((a.timeSec || 0) / maxSec) * plotW;
        ctx.fillStyle = colors[li];
        ctx.fillRect(cx, y + 2, Math.max(1, bw - 1), barH);
        cx += bw;
      });
      ctx.fillStyle = theme.strongText;
      ctx.textAlign = 'left';
      ctx.fillText(run.summary.totalStr, cx + 8, y + barH * 0.72);
    } else {
      ctx.fillStyle = theme.dangerFill;
      ctx.fillRect(mL, y + 2, plotW * 0.65, barH);
      ctx.strokeStyle = theme.dangerColor;
      ctx.strokeRect(mL, y + 2, plotW * 0.65, barH);
      ctx.fillStyle = theme.dangerText;
      ctx.textAlign = 'left';
      ctx.fillText(run.summary.totalStr, mL + 8, y + barH * 0.72);
    }
  });
}

export function createSavedTab({
  getParams,
  getSimResult,
  getActivePresetId,
  getMeasuredRuns = () => [],
  onViewSource,
  onLoadParams,
  onCompareRun,
  onEditMeasured,
  onCompareMeasured,
  onDeleteMeasured,
  onRunsChanged,
}) {
  let runs = loadSavedRuns();

  function updateBadge() {
    const badge = document.getElementById('saved-count-badge');
    if (badge) {
      const total = runs.length + getMeasuredRuns().length;
      badge.textContent = String(total);
    }
  }

  function renderMeasuredTable() {
    const tbody = document.getElementById('tbody-saved-measured');
    if (!tbody) return;
    const measList = getMeasuredRuns();
    const countEl = document.getElementById('measured-storage-usage');
    if (countEl) countEl.textContent = `（${measList.length}件保存中）`;

    if (!measList.length) {
      tbody.innerHTML =
        '<tr><td colspan="5" class="table-empty-cell">保存された実測データはありません。「データ作成」の「実測入力」下部の「保存」で登録できます。</td></tr>';
      return;
    }

    tbody.innerHTML = measList
      .map(m => {
        const adapted = adaptMeasuredRun(m);
        const laps = adapted.attacks
          .map(a => (!a.finished ? `${a.distM ?? 0}m` : (a.timeSec !== null ? formatTime(a.timeSec) : '---')))
          .join(' / ');
        const ahStr = adapted.totalUsedAh !== null ? `${adapted.totalUsedAh.toFixed(3)} Ah` : '---';
        const dateStr = new Date(m.updatedAt || m.createdAt).toLocaleString('ja-JP', {
          month: '2-digit',
          day: '2-digit',
          hour: '2-digit',
          minute: '2-digit',
        });
        return `
          <tr>
            <td><strong>${escapeHtml(m.name)}</strong><div class="text-meta">${dateStr}${m.note ? ` · ${escapeHtml(m.note)}` : ''}</div></td>
            <td>${laps}</td>
            <td><strong>${escapeHtml(adapted.totalStr)}</strong></td>
            <td>${ahStr}</td>
            <td class="action-cell">
              <button type="button" class="btn btn-secondary btn-xs" data-meas-act="view" data-id="${escapeHtml(m.id)}">見る</button>
              <button type="button" class="btn btn-secondary btn-xs" data-meas-act="compare" data-id="${escapeHtml(m.id)}">比較</button>
              <button type="button" class="btn btn-secondary btn-xs" data-meas-act="edit" data-id="${escapeHtml(m.id)}">編集</button>
              <button type="button" class="btn btn-danger btn-xs" data-meas-act="del" data-id="${escapeHtml(m.id)}">削除</button>
            </td>
          </tr>
        `;
      })
      .join('');
  }

  function render() {
    const stats = getStorageStats();
    updateBadge();
    const usageEl = document.getElementById('storage-usage');
    if (usageEl) usageEl.textContent = `（${stats.count}件保存中 / 約 ${stats.kb} KB）`;

    const canvas = document.getElementById('canvas-compare');
    if (canvas) drawSavedComparisonChart(canvas, runs);

    const tbody = document.getElementById('tbody-saved');
    if (tbody) {
      if (!runs.length) {
        tbody.innerHTML =
          '<tr><td colspan="6" class="table-empty-cell">保存されたシミュレーション結果はありません。「データ作成」の「シミュレート」下部の「保存」で記録できます。</td></tr>';
      } else {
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
                <td><strong>${escapeHtml(r.name)}</strong><div class="text-meta">${dateStr}</div></td>
                <td>${r.summary.totalMassKg}kg / ${r.summary.batteryConfig}<div class="text-meta">${escapeHtml(envLine)}</div></td>
                <td>${laps}</td>
                <td class="${r.summary.allFinished ? '' : 'text-danger'}"><strong>${r.summary.totalStr}</strong></td>
                <td>${r.summary.totalUsedAh.toFixed(2)}Ah / ${r.summary.finalSocPct.toFixed(1)}%</td>
                <td class="action-cell">
                  <button type="button" class="btn btn-secondary btn-xs" data-act="view" data-id="${escapeHtml(r.id)}">見る</button>
                  <button type="button" class="btn btn-secondary btn-xs" data-act="compare" data-id="${escapeHtml(r.id)}">比較</button>
                  <button type="button" class="btn btn-secondary btn-xs" data-act="load" data-id="${escapeHtml(r.id)}">復元</button>
                  <button type="button" class="btn btn-secondary btn-xs" data-act="csv" data-id="${escapeHtml(r.id)}">CSV</button>
                  <button type="button" class="btn btn-danger btn-xs" data-act="del" data-id="${escapeHtml(r.id)}">削除</button>
                </td>
              </tr>
            `;
          })
          .join('');
      }
    }

    renderMeasuredTable();
  }

  function saveCurrentFromSidebar(customName = '') {
    const simResult = getSimResult();
    if (!simResult) return { ok: false, entry: null, message: '' };
    const params = getParams();
    const activePreset = getPresetById(getActivePresetId());
    const roadLabel = (ROAD_CONDITIONS[params.roadCondition] || ROAD_CONDITIONS.dry).label;
    const baseLabel = activePreset ? activePreset.name.split(' ')[0] : '条件';
    const autoName = `${baseLabel} ${simResult.totalMassKg}kg ${params.ambientTempC}℃/${roadLabel}`;
    const name = (customName || '').trim() || autoName;
    const { ok, entry, runs: nextRuns } = saveRun(name, simResult);
    runs = nextRuns;
    const stats = getStorageStats();
    updateBadge();
    onRunsChanged?.();
    return {
      ok,
      entry: ok ? entry : null,
      message: ok
        ? `「${name}」を保存しました（計${stats.count}件）`
        : '保存に失敗しました（ブラウザ容量上限を確認してください）',
    };
  }

  function init() {
    updateBadge();

    document.getElementById('tbody-saved')?.addEventListener('click', e => {
      const btn = e.target.closest('button[data-act]');
      if (!btn) return;
      const act = btn.dataset.act;
      const target = runs.find(r => r.id === btn.dataset.id);
      if (!target) return;

      if (act === 'view') {
        onViewSource?.(`saved:${target.id}`);
      } else if (act === 'compare') {
        onCompareRun?.(target.id);
      } else if (act === 'load') {
        const restored = normalizePresetParams(target.params, target.params?.presetId);
        onLoadParams?.(restored, target.name);
      } else if (act === 'csv') {
        const normalized = normalizePresetParams(target.params, target.params?.presetId);
        const rerun = simulateRace(normalized, { recordTelemetry: true });
        downloadTelemetryCsv(rerun.attacks, target.name);
      } else if (act === 'del') {
        runs = deleteRun(target.id);
        render();
        onRunsChanged?.();
      }
    });

    document.getElementById('tbody-saved-measured')?.addEventListener('click', e => {
      const btn = e.target.closest('button[data-meas-act]');
      if (!btn) return;
      const act = btn.dataset.measAct;
      const id = btn.dataset.id;
      if (!id) return;

      if (act === 'view') {
        onViewSource?.(`measured:${id}`);
      } else if (act === 'compare') {
        onCompareMeasured?.(id);
      } else if (act === 'edit') {
        onEditMeasured?.(id);
      } else if (act === 'del') {
        onDeleteMeasured?.(id);
      }
    });

    document.getElementById('btn-export-summary-csv')?.addEventListener('click', () => {
      if (!runs.length) return;
      downloadSavedSummaryCsv(runs);
    });

    document.getElementById('btn-clear-saved')?.addEventListener('click', () => {
      if (!runs.length) return;
      if (!window.confirm('保存されている全シミュレーション結果を削除しますか？')) return;
      runs = clearRuns();
      render();
      onRunsChanged?.();
    });
  }

  return {
    init,
    render,
    updateBadge,
    saveCurrentFromSidebar,
    reload() {
      runs = loadSavedRuns();
      updateBadge();
    },
    getRuns: () => runs,
  };
}
