// Feature module: Measured dataset manager & editor panel (Visualizer mode left panel).
// Lets users create, edit, duplicate, delete, and export real-world Suzuka checkpoint logs
// (per-lap cumulative Ah, rough 1 km/h speed, lap time, S1..S4 sector times, per-lap total Ah, DNF).

import { COURSE_LENGTH_M, CHECKPOINTS, SECTORS } from '../course-data.js';
import {
  createEmptyMeasuredRun,
  loadMeasuredRuns,
  saveMeasuredRun,
  duplicateMeasuredRun,
  deleteMeasuredRun,
  resolveAttackTimeSec,
  resolveAttackLapAh,
} from '../measured-data.js';
import { downloadMeasuredRunJson } from '../backup.js';
import { formatTime, formatTimeInput, parseTimeInput, escapeHtml } from '../format.js';

function createSampleMeasuredRun() {
  const sample = createEmptyMeasuredRun('サンプル実測 (2026想定)', '計測地点Ah＋大まかな速度の入力例');
  sample.batteryConfig = '40S1P';
  const templates = [
    {
      timeSec: 666.4,
      lapAh: 0.66,
      sectors: [179.0, 113.5, 248.2, 125.7],
      cps: [
        [0.14, 34], [0.26, 26], [0.31, 32], [0.41, 25],
        [0.50, 29], [0.58, 36], [0.64, 29], [0.66, 35],
      ],
    },
    {
      timeSec: 791.5,
      lapAh: 0.66,
      sectors: [211.0, 134.5, 296.0, 150.0],
      cps: [
        [0.13, 30], [0.25, 23], [0.30, 28], [0.40, 22],
        [0.49, 25], [0.57, 30], [0.63, 25], [0.66, 30],
      ],
    },
    {
      timeSec: 783.4,
      lapAh: 0.65,
      sectors: [208.5, 132.8, 293.6, 148.5],
      cps: [
        [0.13, 30], [0.24, 23], [0.29, 28], [0.39, 22],
        [0.48, 25], [0.56, 31], [0.62, 26], [0.65, 31],
      ],
    },
  ];
  templates.forEach((tpl, li) => {
    const a = sample.attacks[li];
    a.finished = true;
    a.distM = COURSE_LENGTH_M;
    a.timeSec = tpl.timeSec;
    a.lapAh = tpl.lapAh;
    a.sectorTimes = [...tpl.sectors];
    a.checkpoints.forEach((cp, ci) => {
      cp.lapAh = tpl.cps[ci][0];
      cp.speedKmh = tpl.cps[ci][1];
    });
  });
  return sample;
}

export function createMeasuredPanel({
  onDraftChanged,
  onRunsChanged,
  onSaveAndView,
  onCompareMeasured,
  onEditLapChanged,
}) {
  let runs = loadMeasuredRuns();
  let activeId = runs[0]?.id || null;
  let draft = runs[0] ? structuredClone(runs[0]) : createEmptyMeasuredRun('実測データ #1');
  let isPersisted = Boolean(runs[0]);
  let isDirty = false;
  let editLap = 0;

  function setFeedback(text, isError = false) {
    const el = document.getElementById('meas-feedback');
    if (!el) return;
    el.textContent = text;
    el.classList.toggle('text-danger', Boolean(isError));
  }

  function renderSelectOptions() {
    const sel = document.getElementById('meas-select');
    if (!sel) return;
    const opts = [];
    if (!isPersisted) {
      opts.push(`<option value="__draft__" selected>（未保存）${escapeHtml(draft.name)}</option>`);
    }
    for (const r of runs) {
      const selected = isPersisted && r.id === activeId ? ' selected' : '';
      opts.push(`<option value="${escapeHtml(r.id)}"${selected}>${escapeHtml(r.name)}</option>`);
    }
    sel.innerHTML = opts.join('');

    const dupBtn = document.getElementById('btn-meas-duplicate');
    const delBtn = document.getElementById('btn-meas-delete');
    const expBtn = document.getElementById('btn-meas-export-json');
    if (dupBtn) dupBtn.hidden = !isPersisted;
    if (delBtn) delBtn.hidden = !isPersisted;
    if (expBtn) expBtn.hidden = !isPersisted;
  }

  function renderDirtyBadge() {
    const pill = document.getElementById('meas-status-pill');
    if (!pill) return;
    if (!isPersisted) {
      pill.textContent = '未保存';
      pill.classList.add('pill-warn');
    } else if (isDirty) {
      pill.textContent = '変更あり';
      pill.classList.add('pill-warn');
    } else {
      pill.textContent = '保存済み';
      pill.classList.remove('pill-warn');
    }
  }

  function renderCheckpointRows() {
    const tbody = document.getElementById('tbody-meas-cp-inputs');
    if (!tbody) return;
    const attack = draft.attacks[editLap];
    tbody.innerHTML = CHECKPOINTS.map((meta, idx) => {
      const cp = attack.checkpoints[idx];
      const ahVal = cp.lapAh !== null && cp.lapAh !== undefined ? String(cp.lapAh) : '';
      const spdVal = cp.speedKmh !== null && cp.speedKmh !== undefined ? String(cp.speedKmh) : '';
      return `
        <tr>
          <td class="meas-cp-name">
            <strong class="text-cyan">${meta.short}</strong>
            <span class="text-meta-inline">${escapeHtml(meta.name.replace(/^\d+番\s*/, ''))}</span>
            <div class="text-meta">${meta.d.toLocaleString()}m</div>
          </td>
          <td>
            <input type="number" class="meas-cell-input" data-cp-idx="${idx}" data-cp-field="lapAh"
              min="0" max="5" step="0.01" placeholder="---" value="${ahVal}" />
          </td>
          <td>
            <input type="number" class="meas-cell-input" data-cp-idx="${idx}" data-cp-field="speedKmh"
              min="0" max="120" step="1" placeholder="---" value="${spdVal}" />
          </td>
        </tr>
      `;
    }).join('');
  }

  function updateDerivedHints() {
    const attack = draft.attacks[editLap];
    const hintEl = document.getElementById('meas-lap-derived-hint');
    if (!hintEl) return;

    const resolvedTime = resolveAttackTimeSec(attack);
    const resolvedAh = resolveAttackLapAh(attack);
    const parts = [];
    if (attack.timeSec === null && resolvedTime !== null) {
      parts.push(`セクタ合計からラップタイム自動算出: ${formatTime(resolvedTime)}`);
    }
    if (attack.lapAh === null && resolvedAh !== null) {
      parts.push(`地点Ahから周回消費Ahを参照: ${resolvedAh.toFixed(3)} Ah`);
    }
    hintEl.textContent = parts.join(' / ');
  }

  function syncFormFromDraft() {
    renderSelectOptions();
    renderDirtyBadge();

    const nameEl = document.getElementById('input-meas-name');
    const noteEl = document.getElementById('input-meas-note');
    const battEl = document.getElementById('select-meas-batt');
    if (nameEl) nameEl.value = draft.name;
    if (noteEl) noteEl.value = draft.note || '';
    if (battEl) battEl.value = draft.batteryConfig || '';

    document.querySelectorAll('#meas-lap-tabs [data-meas-lap]').forEach(btn => {
      btn.classList.toggle('active', Number(btn.dataset.measLap) === editLap);
    });

    const attack = draft.attacks[editLap];
    document.querySelectorAll('#meas-finish-seg [data-meas-finished]').forEach(btn => {
      const wantFinished = btn.dataset.measFinished === 'true';
      btn.classList.toggle('active', attack.finished === wantFinished);
    });

    const distWrap = document.getElementById('meas-dnf-dist-wrap');
    const distInput = document.getElementById('input-meas-dist');
    if (distWrap) distWrap.hidden = attack.finished;
    if (distInput) distInput.value = !attack.finished && attack.distM !== null ? String(attack.distM) : '';

    const lapTimeEl = document.getElementById('input-meas-lap-time');
    const lapAhEl = document.getElementById('input-meas-lap-ah');
    if (lapTimeEl) lapTimeEl.value = formatTimeInput(attack.timeSec);
    if (lapAhEl) lapAhEl.value = attack.lapAh !== null ? String(attack.lapAh) : '';

    SECTORS.forEach((_, idx) => {
      const secEl = document.getElementById(`input-meas-s${idx + 1}`);
      if (secEl) secEl.value = formatTimeInput(attack.sectorTimes[idx]);
    });

    renderCheckpointRows();
    updateDerivedHints();
  }

  function markDraftUpdated() {
    isDirty = true;
    renderDirtyBadge();
    updateDerivedHints();
    onDraftChanged?.(structuredClone(draft));
  }

  function selectRunById(id) {
    const found = runs.find(r => r.id === id);
    if (!found) return;
    activeId = found.id;
    draft = structuredClone(found);
    isPersisted = true;
    isDirty = false;
    syncFormFromDraft();
    setFeedback('');
    onDraftChanged?.(structuredClone(draft));
  }

  function startNewDraft() {
    const nextNum = runs.length + 1;
    draft = createEmptyMeasuredRun(`実測データ #${nextNum}`);
    activeId = null;
    isPersisted = false;
    isDirty = true;
    editLap = 0;
    syncFormFromDraft();
    setFeedback('新規作成中です。数値を入力して「保存」を押してください。');
    onDraftChanged?.(structuredClone(draft));
  }

  function saveCurrentDraft() {
    const nameInput = document.getElementById('input-meas-name');
    const cleanName = (nameInput?.value || draft.name || '').trim();
    if (!cleanName) {
      setFeedback('データ名を入力してください。', true);
      nameInput?.focus();
      return null;
    }
    draft.name = cleanName;
    const { ok, run, runs: nextRuns } = saveMeasuredRun(draft);
    runs = nextRuns;
    if (!ok) {
      setFeedback('保存に失敗しました（ブラウザ容量上限を確認してください）。', true);
      return null;
    }
    activeId = run.id;
    draft = structuredClone(run);
    isPersisted = true;
    isDirty = false;
    syncFormFromDraft();
    setFeedback(`「${run.name}」をlocalStorageに保存しました（計${runs.length}件）`);
    onRunsChanged?.(runs, run.id);
    onDraftChanged?.(structuredClone(draft));
    return run;
  }

  function reloadFromStorage(preferredId = null) {
    runs = loadMeasuredRuns();
    const targetId = preferredId || activeId;
    const found = targetId ? runs.find(r => r.id === targetId) : runs[0];
    if (found) {
      activeId = found.id;
      draft = structuredClone(found);
      isPersisted = true;
      isDirty = false;
    } else if (runs.length > 0) {
      activeId = runs[0].id;
      draft = structuredClone(runs[0]);
      isPersisted = true;
      isDirty = false;
    } else {
      activeId = null;
      draft = createEmptyMeasuredRun('実測データ #1');
      isPersisted = false;
      isDirty = false;
    }
    syncFormFromDraft();
    onDraftChanged?.(structuredClone(draft));
  }

  function init() {
    syncFormFromDraft();

    document.getElementById('meas-select')?.addEventListener('change', e => {
      const val = e.target.value;
      if (val === '__draft__') return;
      selectRunById(val);
    });

    document.getElementById('btn-meas-new')?.addEventListener('click', () => {
      startNewDraft();
      document.getElementById('input-meas-name')?.focus();
    });

    document.getElementById('btn-meas-sample')?.addEventListener('click', () => {
      const sample = createSampleMeasuredRun();
      const { ok, run, runs: nextRuns } = saveMeasuredRun(sample);
      if (!ok) return;
      runs = nextRuns;
      activeId = run.id;
      draft = structuredClone(run);
      isPersisted = true;
      isDirty = false;
      editLap = 0;
      syncFormFromDraft();
      setFeedback('サンプル実測データを登録しました。グラフや比較機能をお試しいただけます。');
      onRunsChanged?.(runs, run.id);
      onDraftChanged?.(structuredClone(draft));
    });

    document.getElementById('btn-meas-duplicate')?.addEventListener('click', () => {
      if (!isPersisted || !activeId) return;
      const { ok, run, runs: nextRuns } = duplicateMeasuredRun(activeId);
      if (!ok || !run) return;
      runs = nextRuns;
      activeId = run.id;
      draft = structuredClone(run);
      isPersisted = true;
      isDirty = false;
      syncFormFromDraft();
      setFeedback(`「${run.name}」として複製しました。`);
      onRunsChanged?.(runs, run.id);
      onDraftChanged?.(structuredClone(draft));
    });

    document.getElementById('btn-meas-delete')?.addEventListener('click', () => {
      if (!isPersisted || !activeId) return;
      if (!window.confirm(`実測データ「${draft.name}」を削除しますか？`)) return;
      const { runs: nextRuns } = deleteMeasuredRun(activeId);
      runs = nextRuns;
      reloadFromStorage();
      setFeedback('実測データを削除しました。');
      onRunsChanged?.(runs, activeId);
    });

    document.getElementById('btn-meas-export-json')?.addEventListener('click', () => {
      downloadMeasuredRunJson(draft);
    });

    document.getElementById('input-meas-name')?.addEventListener('input', e => {
      draft.name = e.target.value;
      markDraftUpdated();
    });

    document.getElementById('input-meas-note')?.addEventListener('input', e => {
      draft.note = e.target.value;
      markDraftUpdated();
    });

    document.getElementById('select-meas-batt')?.addEventListener('change', e => {
      draft.batteryConfig = e.target.value;
      markDraftUpdated();
    });

    document.getElementById('meas-lap-tabs')?.addEventListener('click', e => {
      const btn = e.target.closest('[data-meas-lap]');
      if (!btn) return;
      editLap = Number(btn.dataset.measLap);
      syncFormFromDraft();
      onEditLapChanged?.(editLap);
    });

    document.getElementById('meas-finish-seg')?.addEventListener('click', e => {
      const btn = e.target.closest('[data-meas-finished]');
      if (!btn) return;
      const finished = btn.dataset.measFinished === 'true';
      const attack = draft.attacks[editLap];
      attack.finished = finished;
      if (finished) {
        attack.distM = COURSE_LENGTH_M;
      } else if (attack.distM === COURSE_LENGTH_M) {
        attack.distM = null;
      }
      syncFormFromDraft();
      markDraftUpdated();
    });

    document.getElementById('input-meas-dist')?.addEventListener('input', e => {
      const attack = draft.attacks[editLap];
      const raw = e.target.value.trim();
      attack.distM = raw === '' ? null : Math.max(0, Math.min(COURSE_LENGTH_M, Math.round(Number(raw) || 0)));
      markDraftUpdated();
    });

    document.getElementById('input-meas-lap-time')?.addEventListener('change', e => {
      const attack = draft.attacks[editLap];
      const parsed = parseTimeInput(e.target.value);
      attack.timeSec = parsed;
      if (parsed !== null) e.target.value = formatTimeInput(parsed);
      markDraftUpdated();
    });

    document.getElementById('input-meas-lap-ah')?.addEventListener('input', e => {
      const attack = draft.attacks[editLap];
      const raw = e.target.value.trim();
      const num = Number(raw);
      attack.lapAh = raw === '' || !Number.isFinite(num) || num < 0 ? null : +num.toFixed(4);
      markDraftUpdated();
    });

    SECTORS.forEach((_, idx) => {
      document.getElementById(`input-meas-s${idx + 1}`)?.addEventListener('change', e => {
        const attack = draft.attacks[editLap];
        const parsed = parseTimeInput(e.target.value);
        attack.sectorTimes[idx] = parsed;
        if (parsed !== null) e.target.value = formatTimeInput(parsed);
        markDraftUpdated();
      });
    });

    document.getElementById('tbody-meas-cp-inputs')?.addEventListener('input', e => {
      const input = e.target.closest('input[data-cp-idx]');
      if (!input) return;
      const idx = Number(input.dataset.cpIdx);
      const field = input.dataset.cpField;
      const attack = draft.attacks[editLap];
      const cp = attack.checkpoints[idx];
      if (!cp) return;
      const raw = input.value.trim();
      if (raw === '') {
        cp[field] = null;
      } else {
        const num = Number(raw);
        if (!Number.isFinite(num) || num < 0) return;
        cp[field] = field === 'speedKmh' ? Math.round(Math.min(120, num)) : +num.toFixed(4);
      }
      markDraftUpdated();
    });

    document.getElementById('btn-meas-save')?.addEventListener('click', () => {
      saveCurrentDraft();
    });

    document.getElementById('btn-meas-save-and-view')?.addEventListener('click', () => {
      const saved = saveCurrentDraft();
      if (saved) onSaveAndView?.(saved.id, editLap);
    });

    document.getElementById('btn-meas-compare-now')?.addEventListener('click', () => {
      let targetId = activeId;
      if (!isPersisted || isDirty) {
        const saved = saveCurrentDraft();
        if (!saved) return;
        targetId = saved.id;
      }
      if (targetId) {
        onCompareMeasured?.(targetId, editLap);
      }
    });
  }

  function removeById(id) {
    const target = runs.find(r => r.id === id);
    if (!target) return false;
    if (!window.confirm(`実測データ「${target.name}」を削除しますか？`)) return false;
    const { runs: nextRuns } = deleteMeasuredRun(id);
    runs = nextRuns;
    reloadFromStorage();
    setFeedback('実測データを削除しました。');
    onRunsChanged?.(runs, activeId);
    return true;
  }

  return {
    init,
    reloadFromStorage,
    selectRunById,
    removeById,
    getRuns: () => runs,
    getDraft: () => structuredClone(draft),
    getActiveId: () => (isPersisted ? activeId : null),
    setEditLap(lap) {
      const next = Math.max(0, Math.min(2, Number(lap) || 0));
      if (next !== editLap) {
        editLap = next;
        syncFormFromDraft();
      }
    },
  };
}
