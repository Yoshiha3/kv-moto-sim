// Default race/vehicle presets and localStorage persistence for user-defined custom presets.

import { OFFICIAL_RESULTS } from './course-data.js';
import { DEFAULT_PARAMS } from './physics.js';

const CUSTOM_PRESETS_KEY = 'kv_moto_sim_presets_v1';
const MAX_CUSTOM_PRESETS = 30;
let cachedRawCustom = undefined;
let cachedCustomPresets = [];

function hasStorage() {
  return typeof window !== 'undefined' && Boolean(window.localStorage);
}

export function normalizePresetParams(raw, presetId) {
  const merged = {
    ...DEFAULT_PARAMS,
    ...(raw || {}),
  };
  if (presetId) {
    merged.presetId = presetId;
  }
  merged.targetAhLaps = Array.isArray(raw?.targetAhLaps) && raw.targetAhLaps.length === 3
    ? raw.targetAhLaps.map(v => Number(v) || 0.66)
    : [...DEFAULT_PARAMS.targetAhLaps];
  if (raw && !Object.hasOwn(raw, 'officialResultId') && OFFICIAL_RESULTS[merged.presetId]) {
    merged.officialResultId = merged.presetId;
  }
  if (merged.officialResultId === undefined) {
    merged.officialResultId = '';
  }
  return merged;
}

function makeDefaultPreset({ id, name, note, params }) {
  return Object.freeze({
    id,
    name,
    isDefault: true,
    note,
    params: normalizePresetParams({ ...params, presetId: id }, id),
  });
}

// Built-in presets grounded in 2025 & 2026 race specs for both Kindai Kosen teams.
// Driver efficiencies are calibrated to match official race times under each race's weather.
export const DEFAULT_PRESETS = Object.freeze([
  makeDefaultPreset({
    id: 'ev_2026',
    name: '近大高専ソーラーカー・EV部 (2026 / 40直列)',
    note: '2026年 クラスb 1位 / 総合4位（8℃・ウェット / インホイールDD）',
    params: {
      officialResultId: 'ev_2026',
      vehicleMassKg: 14.0,
      riderMassKg: 58.0,
      ambientTempC: 8,
      roadCondition: 'wet',
      batteryConfig: '40S1P',
      cellCapacityMah: 2050,
      cellInternalOhm: 0.028,
      wireOhm: 0.18,
      motorOhm: 0.12,
      driveType: 'dd',
      gearEff: 1.0,
      tireDiameterInch: 20,
      driveEff: 0.90,
      driverEff: 0.83,
      cda: 0.140,
      crr: 0.0028,
      maxCurrentA: 20,
      maxPowerW: 600,
      targetAhLaps: [0.66, 0.66, 0.66],
    },
  }),
  makeDefaultPreset({
    id: 'ev_2025',
    name: '近大高専ソーラーカー・EV部 (2025 / 40直列)',
    note: '2025年 クラスb 2位 / 総合6位（13℃・ウェット / インホイールDD）',
    params: {
      officialResultId: 'ev_2025',
      vehicleMassKg: 18.0,
      riderMassKg: 55.0,
      ambientTempC: 13,
      roadCondition: 'wet',
      batteryConfig: '40S1P',
      cellCapacityMah: 2050,
      cellInternalOhm: 0.028,
      wireOhm: 0.18,
      motorOhm: 0.12,
      driveType: 'dd',
      gearEff: 1.0,
      tireDiameterInch: 20,
      driveEff: 0.90,
      driverEff: 0.77,
      cda: 0.140,
      crr: 0.0028,
      maxCurrentA: 20,
      maxPowerW: 600,
      targetAhLaps: [0.66, 0.66, 0.66],
    },
  }),
  makeDefaultPreset({
    id: 'mono_2026',
    name: '近大高専ものづくり工房 (2026 / 40直列・21T)',
    note: '2026年 クラスb 2位 / 総合8位（8℃・ウェット / 平歯車 180T:21T）',
    params: {
      officialResultId: 'mono_2026',
      vehicleMassKg: 14.0,
      riderMassKg: 56.0,
      ambientTempC: 8,
      roadCondition: 'wet',
      batteryConfig: '40S1P',
      cellCapacityMah: 2050,
      cellInternalOhm: 0.028,
      wireOhm: 0.18,
      motorOhm: 0.12,
      driveType: 'gear',
      wheelTeeth: 180,
      motorTeeth: 21,
      gearEff: 0.95,
      tireDiameterInch: 20,
      motorNoLoadRpm: 3790,
      motorRefVolt: 52,
      driveEff: 0.90,
      driverEff: 0.747,
      cda: 0.140,
      crr: 0.0028,
      maxCurrentA: 20,
      maxPowerW: 600,
      targetAhLaps: [0.66, 0.66, 0.66],
    },
  }),
  makeDefaultPreset({
    id: 'mono_2025',
    name: '近大高専ものづくり工房 (2025 / 20直×2並・19T)',
    note: '2025年 総合18位（13℃・ウェット / 平歯車 180T:19T / 20S2P+昇圧相当仮置き）',
    params: {
      officialResultId: 'mono_2025',
      vehicleMassKg: 15.0,
      riderMassKg: 60.0,
      ambientTempC: 13,
      roadCondition: 'wet',
      batteryConfig: '20S2P',
      cellCapacityMah: 2050,
      cellInternalOhm: 0.028,
      wireOhm: 0.14,
      motorOhm: 0.05,
      driveType: 'gear',
      wheelTeeth: 180,
      motorTeeth: 19,
      gearEff: 0.95,
      tireDiameterInch: 20,
      motorNoLoadRpm: 3790,
      motorRefVolt: 26, // 20S2P+昇圧回路相当（約2倍昇圧）の仮置き基準電圧
      driveEff: 0.90,
      driverEff: 0.715,
      cda: 0.140,
      crr: 0.0028,
      maxCurrentA: 38,
      maxPowerW: 600,
      targetAhLaps: [1.32, 1.32, 1.32],
    },
  }),
]);

export function loadCustomPresets() {
  if (!hasStorage()) return [];
  try {
    const raw = window.localStorage.getItem(CUSTOM_PRESETS_KEY);
    if (raw === cachedRawCustom) {
      return cachedCustomPresets.slice();
    }
    if (!raw) {
      cachedRawCustom = raw;
      cachedCustomPresets = [];
      return [];
    }
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) {
      cachedRawCustom = raw;
      cachedCustomPresets = [];
      return [];
    }
    cachedCustomPresets = parsed
      .filter(p => p && typeof p.id === 'string' && typeof p.name === 'string')
      .map(p => ({
        id: p.id,
        name: p.name,
        isDefault: false,
        note: typeof p.note === 'string' ? p.note : '',
        createdAt: p.createdAt || null,
        params: normalizePresetParams(p.params, p.id),
      }));
    cachedRawCustom = raw;
    return cachedCustomPresets.slice();
  } catch {
    cachedRawCustom = undefined;
    cachedCustomPresets = [];
    return [];
  }
}

function writeCustomPresets(list) {
  if (!hasStorage()) return false;
  try {
    const serialized = JSON.stringify(list);
    window.localStorage.setItem(CUSTOM_PRESETS_KEY, serialized);
    cachedRawCustom = serialized;
    cachedCustomPresets = list.slice();
    return true;
  } catch {
    return false;
  }
}

export function listPresets() {
  return {
    defaults: DEFAULT_PRESETS,
    custom: loadCustomPresets(),
  };
}

export function getPresetById(id) {
  const def = DEFAULT_PRESETS.find(p => p.id === id);
  if (def) {
    return {
      ...def,
      params: normalizePresetParams(structuredClone(def.params), def.id),
    };
  }
  const custom = loadCustomPresets().find(p => p.id === id);
  if (custom) {
    return {
      ...custom,
      params: normalizePresetParams(structuredClone(custom.params), custom.id),
    };
  }
  return null;
}

export function createCustomPreset(name, params, note = '') {
  const custom = loadCustomPresets();
  const cleanName = (name || '').trim() || `カスタムプリセット #${custom.length + 1}`;
  const id = `custom_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
  const entry = {
    id,
    name: cleanName,
    isDefault: false,
    note: (note || '').trim(),
    createdAt: new Date().toISOString(),
    params: normalizePresetParams(structuredClone(params), id),
  };
  custom.unshift(entry);
  if (custom.length > MAX_CUSTOM_PRESETS) {
    custom.length = MAX_CUSTOM_PRESETS;
  }
  const ok = writeCustomPresets(custom);
  return { ok, preset: entry, custom };
}

export function updateCustomPreset(id, params, name = null, note = null) {
  const custom = loadCustomPresets();
  const idx = custom.findIndex(p => p.id === id);
  if (idx < 0) return { ok: false, preset: null, custom };
  const target = custom[idx];
  const updated = {
    ...target,
    name: name !== null && name.trim() ? name.trim() : target.name,
    note: note !== null ? note.trim() : target.note,
    updatedAt: new Date().toISOString(),
    params: normalizePresetParams(structuredClone(params), id),
  };
  custom[idx] = updated;
  const ok = writeCustomPresets(custom);
  return { ok, preset: updated, custom };
}

export function deleteCustomPreset(id) {
  const custom = loadCustomPresets();
  const next = custom.filter(p => p.id !== id);
  if (next.length === custom.length) return { ok: false, custom };
  const ok = writeCustomPresets(next);
  return { ok, custom: next };
}

export function replaceCustomPresets(list) {
  const sanitized = Array.isArray(list)
    ? list
        .filter(p => p && typeof p === 'object' && typeof p.name === 'string' && p.name.trim())
        .slice(0, MAX_CUSTOM_PRESETS)
        .map(p => {
          const id = typeof p.id === 'string' && p.id.trim()
            ? p.id.trim()
            : `custom_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
          return {
            id,
            name: p.name.trim().slice(0, 40),
            isDefault: false,
            note: typeof p.note === 'string' ? p.note.trim().slice(0, 80) : '',
            createdAt: typeof p.createdAt === 'string' ? p.createdAt : new Date().toISOString(),
            updatedAt: typeof p.updatedAt === 'string' ? p.updatedAt : undefined,
            params: normalizePresetParams(p.params, id),
          };
        })
    : [];
  const ok = writeCustomPresets(sanitized);
  return { ok, custom: loadCustomPresets() };
}
