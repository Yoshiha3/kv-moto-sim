// Measured run datasets: schema normalization, helpers, and localStorage persistence.
// Stores real-world Suzuka telemetry reported at the 8 official checkpoints
// (cumulative per-lap Ah + rough 1 km/h speed) alongside lap times, per-lap total Ah,
// and official 4-sector times (S1..S4).

import { COURSE_LENGTH_M, CHECKPOINTS, SECTORS } from './course-data.js';
import { parseTimeInput } from './format.js';

export const MEASURED_STORAGE_KEY = 'kv_moto_measured_runs_v1';
export const MAX_MEASURED_RUNS = 30;

let cachedRaw = undefined;
let cachedRuns = [];

function hasStorage() {
  return typeof window !== 'undefined' && Boolean(window.localStorage);
}

function toNullableNonNeg(val, digits = 4) {
  if (val === null || val === undefined || val === '') return null;
  const num = Number(val);
  if (!Number.isFinite(num) || num < 0) return null;
  return +num.toFixed(digits);
}

function toNullableSpeed(val) {
  if (val === null || val === undefined || val === '') return null;
  const num = Number(val);
  if (!Number.isFinite(num) || num < 0) return null;
  return Math.round(Math.min(120, num));
}

function toNullableDist(val) {
  if (val === null || val === undefined || val === '') return null;
  const num = Number(val);
  if (!Number.isFinite(num) || num < 0) return null;
  return Math.round(Math.min(COURSE_LENGTH_M, num));
}

export function createEmptyMeasuredAttack(lap = 1) {
  return {
    lap,
    finished: true,
    distM: COURSE_LENGTH_M,
    timeSec: null,
    lapAh: null,
    sectorTimes: SECTORS.map(() => null),
    checkpoints: CHECKPOINTS.map(cp => ({
      post: cp.post,
      short: cp.short,
      d: cp.d,
      lapAh: null,
      speedKmh: null,
    })),
  };
}

export function createEmptyMeasuredRun(name = '', note = '') {
  const now = new Date().toISOString();
  return {
    id: `meas_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    name: (name || '').trim() || '新規実測データ',
    note: (note || '').trim(),
    batteryConfig: '40S1P',
    createdAt: now,
    updatedAt: now,
    attacks: [1, 2, 3].map(lap => createEmptyMeasuredAttack(lap)),
  };
}

export function normalizeMeasuredAttack(raw, lapNumber) {
  const base = createEmptyMeasuredAttack(lapNumber);
  if (!raw || typeof raw !== 'object') return base;

  const finished = raw.finished !== false;
  const rawDist = toNullableDist(raw.distM);
  const distM = finished ? COURSE_LENGTH_M : rawDist;
  const timeSec = parseTimeInput(raw.timeSec);
  const lapAh = toNullableNonNeg(raw.lapAh, 4);

  const rawSectors = Array.isArray(raw.sectorTimes) ? raw.sectorTimes : [];
  const sectorTimes = SECTORS.map((_, idx) => parseTimeInput(rawSectors[idx]));

  const rawCps = Array.isArray(raw.checkpoints) ? raw.checkpoints : [];
  const byPost = new Map();
  const byShort = new Map();
  for (const item of rawCps) {
    if (!item || typeof item !== 'object') continue;
    if (item.post) byPost.set(String(item.post), item);
    if (item.short) byShort.set(String(item.short), item);
  }

  const checkpoints = CHECKPOINTS.map((meta, idx) => {
    const positional = rawCps[idx];
    const positionalAllowed = positional && !positional.post && !positional.short;
    const matched = byPost.get(meta.post) || byShort.get(meta.short) || (positionalAllowed ? positional : null);
    return {
      post: meta.post,
      short: meta.short,
      d: meta.d,
      lapAh: matched ? toNullableNonNeg(matched.lapAh, 4) : null,
      speedKmh: matched ? toNullableSpeed(matched.speedKmh) : null,
    };
  });

  return {
    lap: lapNumber,
    finished,
    distM,
    timeSec,
    lapAh,
    sectorTimes,
    checkpoints,
  };
}

export function normalizeMeasuredRun(raw) {
  const now = new Date().toISOString();
  const id = raw && typeof raw.id === 'string' && raw.id.trim()
    ? raw.id.trim()
    : `meas_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
  const name = raw && typeof raw.name === 'string' && raw.name.trim()
    ? raw.name.trim().slice(0, 50)
    : '実測データ';
  const note = raw && typeof raw.note === 'string' ? raw.note.trim().slice(0, 120) : '';
  const batteryConfig = raw?.batteryConfig === '20S2P' ? '20S2P' : raw?.batteryConfig === '' ? '' : '40S1P';
  const rawAttacks = Array.isArray(raw?.attacks) ? raw.attacks : [];

  return {
    id,
    name,
    note,
    batteryConfig,
    createdAt: typeof raw?.createdAt === 'string' ? raw.createdAt : now,
    updatedAt: typeof raw?.updatedAt === 'string' ? raw.updatedAt : now,
    attacks: [1, 2, 3].map((lap, idx) => normalizeMeasuredAttack(rawAttacks[idx], lap)),
  };
}

export function resolveAttackLapAh(attack) {
  if (!attack) return null;
  if (attack.lapAh !== null && attack.lapAh !== undefined && Number.isFinite(attack.lapAh)) {
    return +attack.lapAh.toFixed(4);
  }
  const cps = Array.isArray(attack.checkpoints) ? attack.checkpoints : [];
  const finishCp = cps[cps.length - 1];
  if (finishCp && finishCp.lapAh !== null && Number.isFinite(finishCp.lapAh)) {
    return +finishCp.lapAh.toFixed(4);
  }
  let furthestAh = null;
  for (const cp of cps) {
    if (cp && cp.lapAh !== null && Number.isFinite(cp.lapAh)) {
      furthestAh = cp.lapAh;
    }
  }
  return furthestAh !== null ? +furthestAh.toFixed(4) : null;
}

export function resolveAttackTimeSec(attack) {
  if (!attack) return null;
  if (attack.timeSec !== null && attack.timeSec !== undefined && Number.isFinite(attack.timeSec)) {
    return +attack.timeSec.toFixed(3);
  }
  const secs = Array.isArray(attack.sectorTimes) ? attack.sectorTimes : [];
  if (secs.length === SECTORS.length && secs.every(v => v !== null && v !== undefined && Number.isFinite(v) && v > 0)) {
    return +secs.reduce((sum, v) => sum + v, 0).toFixed(3);
  }
  return null;
}

export function hasAnyAttackData(attack) {
  if (!attack) return false;
  if (!attack.finished) return true;
  if (attack.timeSec !== null || attack.lapAh !== null) return true;
  if (Array.isArray(attack.sectorTimes) && attack.sectorTimes.some(v => v !== null)) return true;
  if (Array.isArray(attack.checkpoints) && attack.checkpoints.some(cp => cp.lapAh !== null || cp.speedKmh !== null)) {
    return true;
  }
  return false;
}

export function loadMeasuredRuns() {
  if (!hasStorage()) return [];
  try {
    const raw = window.localStorage.getItem(MEASURED_STORAGE_KEY);
    if (raw === cachedRaw) {
      return structuredClone(cachedRuns);
    }
    if (!raw) {
      cachedRaw = raw;
      cachedRuns = [];
      return [];
    }
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) {
      cachedRaw = raw;
      cachedRuns = [];
      return [];
    }
    cachedRuns = parsed
      .filter(item => item && typeof item === 'object')
      .map(item => normalizeMeasuredRun(item));
    cachedRaw = raw;
    return structuredClone(cachedRuns);
  } catch {
    cachedRaw = undefined;
    cachedRuns = [];
    return [];
  }
}

function writeMeasuredRuns(list) {
  if (!hasStorage()) return false;
  try {
    const normalized = list.slice(0, MAX_MEASURED_RUNS).map(item => normalizeMeasuredRun(item));
    const serialized = JSON.stringify(normalized);
    window.localStorage.setItem(MEASURED_STORAGE_KEY, serialized);
    cachedRaw = serialized;
    cachedRuns = normalized;
    return true;
  } catch {
    return false;
  }
}

export function getMeasuredRunById(id) {
  if (!id) return null;
  const found = loadMeasuredRuns().find(r => r.id === id);
  return found ? structuredClone(found) : null;
}

export function saveMeasuredRun(rawRun) {
  const list = loadMeasuredRuns();
  const normalized = normalizeMeasuredRun({
    ...rawRun,
    updatedAt: new Date().toISOString(),
  });
  const idx = list.findIndex(r => r.id === normalized.id);
  if (idx >= 0) {
    normalized.createdAt = list[idx].createdAt || normalized.createdAt;
    list[idx] = normalized;
  } else {
    list.unshift(normalized);
  }
  if (list.length > MAX_MEASURED_RUNS) {
    list.length = MAX_MEASURED_RUNS;
  }
  const ok = writeMeasuredRuns(list);
  return { ok, run: structuredClone(normalized), runs: structuredClone(list) };
}

export function duplicateMeasuredRun(id) {
  const src = getMeasuredRunById(id);
  if (!src) return { ok: false, run: null, runs: loadMeasuredRuns() };
  const now = new Date().toISOString();
  const copy = {
    ...src,
    id: `meas_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    name: `${src.name} (コピー)`.slice(0, 50),
    createdAt: now,
    updatedAt: now,
  };
  return saveMeasuredRun(copy);
}

export function deleteMeasuredRun(id) {
  const next = loadMeasuredRuns().filter(r => r.id !== id);
  const ok = writeMeasuredRuns(next);
  return { ok, runs: next };
}

export function replaceMeasuredRuns(list) {
  const sanitized = Array.isArray(list) ? list.map(item => normalizeMeasuredRun(item)) : [];
  const ok = writeMeasuredRuns(sanitized);
  return { ok, runs: loadMeasuredRuns() };
}

export function clearMeasuredRuns() {
  writeMeasuredRuns([]);
  return [];
}

export function getMeasuredStorageStats() {
  if (!hasStorage()) return { count: 0, kb: 0 };
  try {
    const raw = window.localStorage.getItem(MEASURED_STORAGE_KEY) || '';
    const runs = raw ? JSON.parse(raw) : [];
    const bytes = new Blob([raw]).size;
    return { count: Array.isArray(runs) ? runs.length : 0, kb: +(bytes / 1024).toFixed(1) };
  } catch {
    return { count: 0, kb: 0 };
  }
}
