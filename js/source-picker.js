// Unified data-source picker helpers shared across Profile, Graph Compare, and Weight Sensitivity.
// Deliberately excludes presets (presets belong to the simulator creation sidebar, not data views).
// Source key grammar:
//   - 'live:sim'       : currently edited simulation in the primary sidebar
//   - 'live:measured'  : currently edited measured dataset in the primary sidebar
//   - 'measured:<id>'  : saved measured dataset in localStorage
//   - 'saved:<id>'     : saved simulation run in localStorage

import { escapeHtml, shortenLabel } from './format.js';

export const LIVE_SIM_KEY = 'live:sim';
export const LIVE_MEASURED_KEY = 'live:measured';

export function normalizeSourceKey(key) {
  if (!key || key === 'current') return LIVE_SIM_KEY;
  if (key === 'measured_draft') return LIVE_MEASURED_KEY;
  return key;
}

export function getSourceKindMeta(sourceKey) {
  const key = normalizeSourceKey(sourceKey);
  if (key === LIVE_SIM_KEY) {
    return { kind: 'sim', live: true, badgeText: 'リアルタイム・シミュ', badgeClass: 'pill-live' };
  }
  if (key === LIVE_MEASURED_KEY) {
    return { kind: 'measured', live: true, badgeText: 'リアルタイム・実測', badgeClass: 'pill-measured' };
  }
  if (key.startsWith('measured:')) {
    return { kind: 'measured', live: false, badgeText: '実測データ', badgeClass: 'pill-measured' };
  }
  if (key.startsWith('saved:')) {
    return { kind: 'sim', live: false, badgeText: '保存シミュ', badgeClass: '' };
  }
  return { kind: 'sim', live: false, badgeText: 'データ', badgeClass: '' };
}

export function buildDataSourceOptionsHtml({
  selectedValue = LIVE_SIM_KEY,
  measuredRuns = [],
  savedRuns = [],
  measuredDraftName = '実測データ',
  simDraftLabel = '作成中（シミュレート）',
  includeMeasured = true,
  includeLiveMeasured = true,
} = {}) {
  const selected = normalizeSourceKey(selectedValue);
  const makeOpt = (value, text) =>
    `<option value="${escapeHtml(value)}"${value === selected ? ' selected' : ''}>${escapeHtml(text)}</option>`;

  const liveOpts = [makeOpt(LIVE_SIM_KEY, simDraftLabel)];
  if (includeMeasured && includeLiveMeasured) {
    liveOpts.push(makeOpt(LIVE_MEASURED_KEY, `作成中（実測: ${shortenLabel(measuredDraftName || '未命名', 18)}）`));
  }

  const groups = [
    `<optgroup label="リアルタイム（作成中）">${liveOpts.join('')}</optgroup>`,
  ];

  if (includeMeasured && measuredRuns.length > 0) {
    groups.push(
      `<optgroup label="保存済み実測データ">${measuredRuns
        .map(r => makeOpt(`measured:${r.id}`, `[実測] ${r.name}`))
        .join('')}</optgroup>`
    );
  }

  if (savedRuns.length > 0) {
    groups.push(
      `<optgroup label="保存済みシミュ結果">${savedRuns
        .map(r => makeOpt(`saved:${r.id}`, `[シミュ] ${r.name} (${r.summary.totalMassKg}kg)`))
        .join('')}</optgroup>`
    );
  }

  return groups.join('');
}
