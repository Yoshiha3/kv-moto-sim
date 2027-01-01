// Pure CSV/JSON serializers and browser download triggers.

import { DRIVE_TYPES, ROAD_CONDITIONS } from './physics.js';
import { formatTime } from './format.js';

export function csvEscape(v) {
  const s = v === null || v === undefined ? '' : String(v);
  if (/[",\n\r]/.test(s)) return `"${s.replace(/"/g, '""')}"`;
  return s;
}

export function sanitizeFilename(name) {
  return String(name || '').replace(/[^\w\-ぁ-んァ-ヶ一-龠]/g, '_').slice(0, 32) || 'sim';
}

function stamp() {
  const d = new Date();
  const pad = n => String(n).padStart(2, '0');
  return `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}_${pad(d.getHours())}${pad(d.getMinutes())}`;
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

export function buildTelemetryCsv(attacks) {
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
  for (const a of attacks || []) {
    for (const pt of a.telemetry || []) {
      lines.push([
        `${a.lap}`,
        pt.d,
        pt.elev ?? '',
        pt.gradePct ?? '',
        pt.speedKmh ?? '',
        pt.currentA ?? '',
        pt.voltageV ?? '',
        pt.powerW ?? '',
        pt.usedAh ?? pt.lapAh ?? '',
        pt.socPct ?? '',
      ].join(','));
    }
  }
  return '\uFEFF' + lines.join('\r\n');
}

export function buildCheckpointsCsv(simResult) {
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
  const cpCount = simResult?.attacks?.[0]?.checkpoints?.length || 0;
  for (let i = 0; i < cpCount; i++) {
    const base = simResult.attacks[0].checkpoints[i];
    const row = [base.name, base.d, base.elev];
    for (let lap = 0; lap < 3; lap++) {
      const cp = simResult.attacks[lap]?.checkpoints?.[i];
      if (cp && cp.reached) {
        row.push(
          cp.lapAh ?? '',
          cp.segAh ?? '',
          cp.totalAh ?? '',
          cp.timeSec ?? ''
        );
      } else {
        row.push('', '', '', '');
      }
    }
    lines.push(row.map(csvEscape).join(','));
  }
  return '\uFEFF' + lines.join('\r\n');
}

export function buildSavedSummaryCsv(runs) {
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
  for (const r of runs || []) {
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
  return '\uFEFF' + lines.join('\r\n');
}

export function downloadTelemetryCsv(attacks, name = 'current') {
  triggerDownload(
    `kvmoto_telemetry_${sanitizeFilename(name)}_${stamp()}.csv`,
    buildTelemetryCsv(attacks),
    'text/csv;charset=utf-8'
  );
}

export function downloadCheckpointsCsv(simResult, name = 'current') {
  triggerDownload(
    `kvmoto_checkpoints_${sanitizeFilename(name)}_${stamp()}.csv`,
    buildCheckpointsCsv(simResult),
    'text/csv;charset=utf-8'
  );
}

export function downloadSavedSummaryCsv(runs) {
  triggerDownload(
    `kvmoto_saved_summary_${stamp()}.csv`,
    buildSavedSummaryCsv(runs),
    'text/csv;charset=utf-8'
  );
}

export function downloadJson(data, prefix = 'kvmoto_runs') {
  triggerDownload(
    `${prefix}_${stamp()}.json`,
    JSON.stringify(data, null, 2),
    'application/json;charset=utf-8'
  );
}
