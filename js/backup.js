// Full-app JSON backup & import (measured runs, custom presets, saved simulation runs).
// Supports exporting everything into a single portable JSON file, exporting a single
// measured dataset, and importing either format (plus legacy saved-runs arrays) via
// non-destructive merge or full replace.

import { loadMeasuredRuns, normalizeMeasuredRun, replaceMeasuredRuns, MAX_MEASURED_RUNS } from './measured-data.js';
import { loadCustomPresets, normalizePresetParams, replaceCustomPresets } from './presets.js';
import { loadSavedRuns, normalizeSavedRun, replaceSavedRuns } from './features/saved.js';
import { downloadJson, sanitizeFilename } from './export.js';

export const BACKUP_APP_ID = 'kv-moto-sim';
export const BACKUP_SCHEMA_VERSION = 1;

export function buildFullBackupPayload() {
  return {
    app: BACKUP_APP_ID,
    schemaVersion: BACKUP_SCHEMA_VERSION,
    kind: 'full-backup',
    exportedAt: new Date().toISOString(),
    data: {
      measuredRuns: loadMeasuredRuns(),
      customPresets: loadCustomPresets(),
      savedRuns: loadSavedRuns(),
    },
  };
}

export function buildMeasuredSinglePayload(measuredRun) {
  return {
    app: BACKUP_APP_ID,
    schemaVersion: BACKUP_SCHEMA_VERSION,
    kind: 'measured-run',
    exportedAt: new Date().toISOString(),
    data: {
      measuredRuns: [normalizeMeasuredRun(measuredRun)],
    },
  };
}

export function downloadFullBackupJson() {
  downloadJson(buildFullBackupPayload(), 'kvmoto_backup');
}

export function downloadMeasuredRunJson(measuredRun) {
  if (!measuredRun) return;
  downloadJson(
    buildMeasuredSinglePayload(measuredRun),
    `kvmoto_measured_${sanitizeFilename(measuredRun.name || 'data')}`
  );
}

function isLegacySavedRun(item) {
  return Boolean(item && typeof item === 'object' && item.params && item.summary && Array.isArray(item.attacks));
}

function isMeasuredRunLike(item) {
  return Boolean(
    item &&
    typeof item === 'object' &&
    Array.isArray(item.attacks) &&
    !item.params &&
    item.attacks.some(a => a && (Array.isArray(a.checkpoints) || Array.isArray(a.sectorTimes)))
  );
}

function sanitizeCustomPreset(raw) {
  if (!raw || typeof raw !== 'object' || typeof raw.name !== 'string' || !raw.name.trim()) return null;
  const id = typeof raw.id === 'string' && raw.id.trim()
    ? raw.id.trim()
    : `custom_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
  return {
    id,
    name: raw.name.trim().slice(0, 40),
    isDefault: false,
    note: typeof raw.note === 'string' ? raw.note.trim().slice(0, 80) : '',
    createdAt: typeof raw.createdAt === 'string' ? raw.createdAt : new Date().toISOString(),
    updatedAt: typeof raw.updatedAt === 'string' ? raw.updatedAt : undefined,
    params: normalizePresetParams(raw.params, id),
  };
}

// Parse JSON text or object into normalized import buckets.
// Preserves `present` flags so partial imports (e.g., single measured run) don't wipe unrelated stores.
export function parseBackupPayload(input) {
  let raw = input;
  if (typeof input === 'string') {
    try {
      raw = JSON.parse(input);
    } catch {
      return { ok: false, error: 'JSONの構文が不正です。ファイル内容を確認してください。' };
    }
  }
  if (!raw || typeof raw !== 'object') {
    return { ok: false, error: 'サポートされていないデータ形式です。' };
  }

  const buckets = {
    measuredRuns: { present: false, items: [] },
    customPresets: { present: false, items: [] },
    savedRuns: { present: false, items: [] },
  };

  // Case 1: Standard backup wrapper ({ data: { measuredRuns?, customPresets?, savedRuns? } })
  if (raw.data && typeof raw.data === 'object' && !Array.isArray(raw.data)) {
    const d = raw.data;
    if (Array.isArray(d.measuredRuns)) {
      buckets.measuredRuns.present = true;
      buckets.measuredRuns.items = d.measuredRuns.filter(x => x && typeof x === 'object').map(normalizeMeasuredRun);
    }
    if (Array.isArray(d.customPresets)) {
      buckets.customPresets.present = true;
      buckets.customPresets.items = d.customPresets.map(sanitizeCustomPreset).filter(Boolean);
    }
    if (Array.isArray(d.savedRuns)) {
      buckets.savedRuns.present = true;
      buckets.savedRuns.items = d.savedRuns.map(normalizeSavedRun).filter(Boolean);
    }
  } else if (Array.isArray(raw)) {
    // Case 2: Raw array (legacy savedRuns JSON or measuredRuns array)
    const saved = raw.filter(isLegacySavedRun).map(normalizeSavedRun).filter(Boolean);
    const measured = raw.filter(isMeasuredRunLike).map(normalizeMeasuredRun);
    if (saved.length > 0) {
      buckets.savedRuns.present = true;
      buckets.savedRuns.items = saved;
    }
    if (measured.length > 0) {
      buckets.measuredRuns.present = true;
      buckets.measuredRuns.items = measured;
    }
  } else if (isMeasuredRunLike(raw)) {
    // Case 3: Single bare measured run object
    buckets.measuredRuns.present = true;
    buckets.measuredRuns.items = [normalizeMeasuredRun(raw)];
  } else if (isLegacySavedRun(raw)) {
    // Case 4: Single bare saved run object
    const item = normalizeSavedRun(raw);
    if (item) {
      buckets.savedRuns.present = true;
      buckets.savedRuns.items = [item];
    }
  }

  const totalCount =
    buckets.measuredRuns.items.length +
    buckets.customPresets.items.length +
    buckets.savedRuns.items.length;

  if (!buckets.measuredRuns.present && !buckets.customPresets.present && !buckets.savedRuns.present) {
    return { ok: false, error: '取り込み可能なデータ（実測データ・プリセット・保存結果）が見つかりませんでした。' };
  }

  return {
    ok: true,
    kind: raw.kind || 'imported',
    exportedAt: typeof raw.exportedAt === 'string' ? raw.exportedAt : null,
    buckets,
    counts: {
      measuredRuns: buckets.measuredRuns.items.length,
      customPresets: buckets.customPresets.items.length,
      savedRuns: buckets.savedRuns.items.length,
      total: totalCount,
    },
  };
}

function mergeById(existing, incoming, maxItems) {
  const byId = new Map();
  let added = 0;
  let updated = 0;
  const order = [];

  for (const item of existing) {
    byId.set(item.id, item);
    order.push(item.id);
  }
  const newEntries = [];
  for (const item of incoming) {
    if (byId.has(item.id)) {
      byId.set(item.id, item);
      updated++;
    } else {
      byId.set(item.id, item);
      newEntries.push(item.id);
      added++;
    }
  }
  const merged = [...newEntries, ...order]
    .map(id => byId.get(id))
    .filter(Boolean)
    .slice(0, maxItems);
  return { merged, added, updated };
}

export function applyBackupImport(parsed, { mode = 'merge' } = {}) {
  if (!parsed || !parsed.ok || !parsed.buckets) {
    return { ok: false, error: parsed?.error || '不正なインポートデータです。' };
  }

  const { buckets } = parsed;
  const summary = {
    measuredRuns: { added: 0, updated: 0, total: loadMeasuredRuns().length },
    customPresets: { added: 0, updated: 0, total: loadCustomPresets().length },
    savedRuns: { added: 0, updated: 0, total: loadSavedRuns().length },
  };
  let allOk = true;

  if (buckets.measuredRuns.present) {
    if (mode === 'replace') {
      const res = replaceMeasuredRuns(buckets.measuredRuns.items);
      allOk = allOk && res.ok;
      summary.measuredRuns = { added: res.runs.length, updated: 0, total: res.runs.length };
    } else {
      const { merged, added, updated } = mergeById(loadMeasuredRuns(), buckets.measuredRuns.items, MAX_MEASURED_RUNS);
      const res = replaceMeasuredRuns(merged);
      allOk = allOk && res.ok;
      summary.measuredRuns = { added, updated, total: res.runs.length };
    }
  }

  if (buckets.customPresets.present) {
    if (mode === 'replace') {
      const res = replaceCustomPresets(buckets.customPresets.items);
      allOk = allOk && res.ok;
      summary.customPresets = { added: res.custom.length, updated: 0, total: res.custom.length };
    } else {
      const { merged, added, updated } = mergeById(loadCustomPresets(), buckets.customPresets.items, 30);
      const res = replaceCustomPresets(merged);
      allOk = allOk && res.ok;
      summary.customPresets = { added, updated, total: res.custom.length };
    }
  }

  if (buckets.savedRuns.present) {
    if (mode === 'replace') {
      const res = replaceSavedRuns(buckets.savedRuns.items);
      allOk = allOk && res.ok;
      summary.savedRuns = { added: res.runs.length, updated: 0, total: res.runs.length };
    } else {
      const { merged, added, updated } = mergeById(loadSavedRuns(), buckets.savedRuns.items, 40);
      const res = replaceSavedRuns(merged);
      allOk = allOk && res.ok;
      summary.savedRuns = { added, updated, total: res.runs.length };
    }
  }

  return {
    ok: allOk,
    mode,
    summary,
    error: allOk ? null : '一部のデータの保存に失敗しました（ブラウザ容量上限を確認してください）。',
  };
}
