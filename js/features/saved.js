// Feature module: Saved simulation runs (localStorage persistence, bar chart, table & export actions).

import { ROAD_CONDITIONS, simulateRace } from '../physics.js';
import { getPresetById, normalizePresetParams } from '../presets.js';
import { prepareCanvas, getChartTheme } from '../chart-core.js';
import { formatTime, escapeHtml, shortenLabel } from '../format.js';
import {
  downloadTelemetryCsv,
  downloadSavedSummaryCsv,
  downloadJson,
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
      ctx.fillText('「条件設定」下部の保存ボタンで記録できます。', w / 2, h / 2 + 12);
    } else {
      ctx.fillText('まだ保存された結果がありません。左パネルの「この結果を保存」で記録すると比較できます。', w / 2, h / 2);
    }
    return;
  }

  const shown = runs.slice(0, 8);
  const mL = compact ? Math.max(92, Math.min(118, Math.round(w * 0.34))) : 140;
  const mR = compact ? 64 : 86;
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
  ctx.font = compact ? '10px system-ui, sans-serif' : '11px system-ui, sans-serif';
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
    ctx.font = compact ? '10px system-ui, sans-serif' : '11px system-ui, sans-serif';
    const shortName = shortenLabel(run.name, compact ? 7 : 14);
    const massSuffix = compact ? `${run.summary.totalMassKg}k` : `${run.summary.totalMassKg}kg`;
    ctx.fillText(`${shortName} (${massSuffix})`, mL - 8, y + barH * 0.72);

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
  onLoadParams,
  onCompareRun,
  onRunsChanged,
}) {
  let runs = loadSavedRuns();

  function updateBadge() {
    document.getElementById('saved-count-badge').textContent = String(runs.length);
  }

  function render() {
    const stats = getStorageStats();
    updateBadge();
    document.getElementById('storage-usage').textContent = `（${stats.count}件保存中 / 約 ${stats.kb} KB）`;

    drawSavedComparisonChart(document.getElementById('canvas-compare'), runs);

    const tbody = document.getElementById('tbody-saved');
    if (!runs.length) {
      tbody.innerHTML =
        '<tr><td colspan="6" class="table-empty-cell">保存された結果はありません。左パネル下部の「保存」ボタンで記録できます。</td></tr>';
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
            <td><strong>${escapeHtml(r.name)}</strong><div class="text-meta">${dateStr}</div></td>
            <td>${r.summary.totalMassKg}kg / ${r.summary.batteryConfig}<div class="text-meta">${escapeHtml(envLine)}</div></td>
            <td>${laps}</td>
            <td class="${r.summary.allFinished ? '' : 'text-danger'}"><strong>${r.summary.totalStr}</strong></td>
            <td>${r.summary.totalUsedAh.toFixed(2)}Ah / ${r.summary.finalSocPct.toFixed(1)}%</td>
            <td class="action-cell">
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

  function init() {
    updateBadge();

    document.getElementById('btn-save-run').addEventListener('click', () => {
      const simResult = getSimResult();
      if (!simResult) return;
      const params = getParams();
      const input = document.getElementById('input-save-name');
      const activePreset = getPresetById(getActivePresetId());
      const roadLabel = (ROAD_CONDITIONS[params.roadCondition] || ROAD_CONDITIONS.dry).label;
      const baseLabel = activePreset ? activePreset.name.split(' ')[0] : '条件';
      const autoName = `${baseLabel} ${simResult.totalMassKg}kg ${params.ambientTempC}℃/${roadLabel}`;
      const name = input.value.trim() || autoName;
      const { ok, runs: nextRuns } = saveRun(name, simResult);
      runs = nextRuns;
      const stats = getStorageStats();
      updateBadge();
      document.getElementById('save-feedback').textContent = ok
        ? `「${name}」をlocalStorageに保存しました（計${stats.count}件）`
        : '保存に失敗しました（ブラウザ容量上限を確認してください）';
      input.value = '';
      onRunsChanged?.();
    });

    document.getElementById('tbody-saved').addEventListener('click', e => {
      const btn = e.target.closest('button[data-act]');
      if (!btn) return;
      const act = btn.dataset.act;
      const target = runs.find(r => r.id === btn.dataset.id);
      if (!target) return;

      if (act === 'compare') {
        onCompareRun?.(target.id);
      } else if (act === 'load') {
        const restored = normalizePresetParams(target.params, target.params?.presetId);
        onLoadParams?.(restored, target.name);
        document.getElementById('save-feedback').textContent = `「${target.name}」の条件を復元しました`;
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

    document.getElementById('btn-export-summary-csv').addEventListener('click', () => {
      if (!runs.length) return;
      downloadSavedSummaryCsv(runs);
    });

    document.getElementById('btn-export-all-json').addEventListener('click', () => {
      if (!runs.length) return;
      downloadJson(runs, 'kvmoto_saved_runs');
    });

    document.getElementById('btn-clear-saved').addEventListener('click', () => {
      if (!runs.length) return;
      if (!window.confirm('localStorageに一時保存されている全シミュレーション結果を削除しますか？')) return;
      runs = clearRuns();
      render();
      onRunsChanged?.();
    });
  }

  return {
    init,
    render,
    reload() {
      runs = loadSavedRuns();
      updateBadge();
    },
    getRuns: () => runs,
  };
}
