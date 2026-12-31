// Temporary persistence in localStorage and on-demand CSV / JSON export.

import { formatTime, ROAD_CONDITIONS, DRIVE_TYPES } from './physics.js';

const STORAGE_KEY = 'kv_moto_sim_runs_v1';
const MAX_SAVED_RUNS = 40;

export function loadSavedRuns() {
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

export function getStorageStats() {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY) || '';
    const runs = raw ? JSON.parse(raw) : [];
    const bytes = new Blob([raw]).size;
    return { count: Array.isArray(runs) ? runs.length : 0, kb: +(bytes / 1024).toFixed(1) };
  } catch {
    return { count: 0, kb: 0 };
  }
}

function triggerDownload(filename, content, mime) {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function csvEscape(v) {
  const s = v === null || v === undefined ? '' : String(v);
  if (/[",\n\r]/.test(s)) return `"${s.replace(/"/g, '""')}"`;
  return s;
}

function stamp() {
  const d = new Date();
  const pad = n => String(n).padStart(2, '0');
  return `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}_${pad(d.getHours())}${pad(d.getMinutes())}`;
}

// Download distance-series telemetry for a single simulation or saved run
export function downloadTelemetryCsv(attacks, name = 'current') {
  const header = [
    'Attack',
    '距離_m',
    '標高_m',
    '勾配_%',
    '速度_kmh',
    '電流_A',
    '電圧_V',
    '電力_W',
    '累積消費_Ah',
    '残容量_SOC_%',
  ];
  const lines = [header.join(',')];
  for (const a of attacks) {
    const rows = a.telemetry || [];
    for (const pt of rows) {
      lines.push([
        `${a.lap}`,
        pt.d,
        pt.elev,
        pt.gradePct,
        pt.speedKmh,
        pt.currentA,
        pt.voltageV,
        pt.powerW,
        pt.usedAh,
        pt.socPct,
      ].join(','));
    }
  }
  const safeName = name.replace(/[^\w\-ぁ-んァ-ヶ一-龠]/g, '_').slice(0, 32) || 'sim';
  triggerDownload(`kvmoto_telemetry_${safeName}_${stamp()}.csv`, '\uFEFF' + lines.join('\r\n'), 'text/csv;charset=utf-8');
}

// Download checkpoint Ah table (7 cyan driver reporting points x 3 attacks)
export function downloadCheckpointsCsv(simResult, name = 'current') {
  const header = [
    '地点',
    '距離_m',
    '標高_m',
    '1st_周回Ah',
    '1st_区間ΔAh',
    '1st_通算Ah',
    '1st_通過秒',
    '2nd_周回Ah',
    '2nd_区間ΔAh',
    '2nd_通算Ah',
    '2nd_通過秒',
    '3rd_周回Ah',
    '3rd_区間ΔAh',
    '3rd_通算Ah',
    '3rd_通過秒',
  ];
  const lines = [header.map(csvEscape).join(',')];
  const cpCount = simResult.attacks[0]?.checkpoints?.length || 0;
  for (let i = 0; i < cpCount; i++) {
    const base = simResult.attacks[0].checkpoints[i];
    const row = [base.name, base.d, base.elev];
    for (let lap = 0; lap < 3; lap++) {
      const cp = simResult.attacks[lap]?.checkpoints?.[i];
      if (cp && cp.reached) {
        row.push(cp.lapAh, cp.segAh, cp.totalAh, cp.timeSec);
      } else {
        row.push('', '', '', '');
      }
    }
    lines.push(row.map(csvEscape).join(','));
  }
  const safeName = name.replace(/[^\w\-ぁ-んァ-ヶ一-龠]/g, '_').slice(0, 32) || 'sim';
  triggerDownload(`kvmoto_checkpoints_${safeName}_${stamp()}.csv`, '\uFEFF' + lines.join('\r\n'), 'text/csv;charset=utf-8');
}

// Download summary comparison CSV of all saved runs
export function downloadSavedSummaryCsv(runs) {
  const header = [
    '条件名',
    '保存日時',
    'バッテリー構成',
    '駆動方式',
    'タイヤ側歯数_T',
    'モーター側歯数_T',
    'ギア効率',
    '気温_C',
    '路面状況',
    '車体重量_kg',
    'ライダー重量_kg',
    '総重量_kg',
    'CdA_m2',
    'Crr',
    'モーター効率',
    '運転出力調整効率',
    'モーター巻線抵抗_Ω',
    '配線抵抗_Ω',
    '目標Ah_1st',
    '目標Ah_2nd',
    '目標Ah_3rd',
    '1st結果',
    '2nd結果',
    '3rd結果',
    '合計結果',
    '合計秒',
    '消費Ah合計',
    '残SOC_%',
    '平均速度_kmh',
  ];
  const lines = [header.map(csvEscape).join(',')];
  for (const r of runs) {
    const p = r.params;
    const s = r.summary;
    const lapStr = idx => {
      const a = r.attacks[idx];
      if (!a) return '';
      return a.finished ? formatTime(a.timeSec) : `${a.distM}m(未完走)`;
    };
    lines.push([
      r.name,
      new Date(r.savedAt).toLocaleString('ja-JP'),
      p.batteryConfig,
      (DRIVE_TYPES[p.driveType] || DRIVE_TYPES.dd).label,
      p.driveType === 'gear' ? (p.wheelTeeth ?? 180) : '',
      p.driveType === 'gear' ? (p.motorTeeth ?? '') : '',
      p.driveType === 'gear' ? (p.gearEff ?? 0.95) : 1.0,
      p.ambientTempC ?? 20,
      (ROAD_CONDITIONS[p.roadCondition] || ROAD_CONDITIONS.dry).label,
      p.vehicleMassKg,
      p.riderMassKg,
      s.totalMassKg,
      p.cda,
      p.crr,
      p.driveEff,
      p.driverEff ?? '',
      p.motorOhm ?? '',
      p.wireOhm ?? '',
      p.targetAhLaps[0],
      p.targetAhLaps[1],
      p.targetAhLaps[2],
      lapStr(0),
      lapStr(1),
      lapStr(2),
      s.totalStr,
      s.totalSec ?? '',
      s.totalUsedAh,
      s.finalSocPct,
      s.avgSpeedKmh,
    ].map(csvEscape).join(','));
  }
  triggerDownload(`kvmoto_saved_summary_${stamp()}.csv`, '\uFEFF' + lines.join('\r\n'), 'text/csv;charset=utf-8');
}

// Download full JSON backup (either all saved runs or a single run)
export function downloadJson(data, prefix = 'kvmoto_runs') {
  triggerDownload(`${prefix}_${stamp()}.json`, JSON.stringify(data, null, 2), 'application/json;charset=utf-8');
}
