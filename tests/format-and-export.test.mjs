import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { simulateRace } from '../js/physics.js';
import { DEFAULT_PRESETS } from '../js/presets.js';
import { formatTime, formatDelta, escapeHtml, shortenLabel } from '../js/format.js';
import {
  csvEscape,
  sanitizeFilename,
  buildTelemetryCsv,
  buildCheckpointsCsv,
  buildSavedSummaryCsv,
} from '../js/export.js';

describe('format: pure string & time formatting boundaries', () => {
  it('formatTime handles null, NaN, zero, negative, and 999.9ms rounding edge', () => {
    assert.equal(formatTime(null), '---');
    assert.equal(formatTime(undefined), '---');
    assert.equal(formatTime(NaN), '---');
    assert.equal(formatTime(0), "0'00.000");
    assert.equal(formatTime(65.5), "1'05.500");
    assert.equal(formatTime(-12.345), "-0'12.345");
    assert.equal(formatTime(59.9999), "0'59.999");
  });

  it('formatDelta handles boundary at exactly 60s, negatives, and invalid inputs', () => {
    assert.equal(formatDelta(null), '---');
    assert.equal(formatDelta(undefined), '---');
    assert.equal(formatDelta(NaN), '---');
    assert.equal(formatDelta(0), '+0.00秒');
    assert.equal(formatDelta(59.99), '+59.99秒');
    assert.equal(formatDelta(60), '+1分00.0秒');
    assert.equal(formatDelta(-125.4), '-2分05.4秒');
  });

  it('escapeHtml escapes HTML metacharacters cleanly', () => {
    assert.equal(escapeHtml('<script>"a&b"</script>'), '&lt;script&gt;&quot;a&amp;b&quot;&lt;/script&gt;');
    assert.equal(escapeHtml(123), '123');
  });

  it('shortenLabel preserves boundary length and truncates with ellipsis above maxLen', () => {
    assert.equal(shortenLabel('12345', 5), '12345');
    assert.equal(shortenLabel('123456', 5), '1234…');
    assert.equal(shortenLabel('', 5), '');
    assert.equal(shortenLabel(null, 5), '');
  });
});

describe('export: CSV escaping & serialization boundaries', () => {
  const ev2026Sim = simulateRace(DEFAULT_PRESETS[0].params, { recordTelemetry: true });
  const mono2025Sim = simulateRace(DEFAULT_PRESETS[3].params, { recordTelemetry: true });

  it('csvEscape quotes commas, double quotes, and newlines properly', () => {
    assert.equal(csvEscape(null), '');
    assert.equal(csvEscape(undefined), '');
    assert.equal(csvEscape('plain'), 'plain');
    assert.equal(csvEscape('a,b'), '"a,b"');
    assert.equal(csvEscape('a"b'), '"a""b"');
    assert.equal(csvEscape('a\nb'), '"a\nb"');
  });

  it('sanitizeFilename keeps Japanese/alphanumeric chars and falls back to sim', () => {
    assert.equal(sanitizeFilename('テスト_2026-案'), 'テスト_2026-案');
    assert.equal(sanitizeFilename('a/b:c*d?'), 'a_b_c_d_');
    assert.equal(sanitizeFilename(''), 'sim');
    assert.equal(sanitizeFilename('x'.repeat(50)).length, 32);
  });

  it('buildTelemetryCsv includes UTF-8 BOM, CRLF, and all 3 laps telemetry rows', () => {
    const csv = buildTelemetryCsv(ev2026Sim.attacks);
    assert.ok(csv.startsWith('\uFEFFAttack,距離_m,'));
    const lines = csv.slice(1).split('\r\n');
    const expectedRows = ev2026Sim.attacks.reduce((s, a) => s + a.telemetry.length, 0);
    assert.equal(lines.length, 1 + expectedRows);
    assert.equal(buildTelemetryCsv([]), '\uFEFFAttack,距離_m,標高_m,勾配_%,速度_kmh,電流_A,電圧_V,電力_W,累積消費_Ah,残容量_SOC_%');
  });

  it('buildCheckpointsCsv outputs 8 checkpoints and blanks unreached DNF cells', () => {
    const csvFin = buildCheckpointsCsv(ev2026Sim);
    const linesFin = csvFin.slice(1).split('\r\n');
    assert.equal(linesFin.length, 1 + 8);
    assert.ok(linesFin[8].startsWith('18番 (ゴール),5807,'));

    // mono_2025 stops at 5190m on 3rd lap -> checkpoints 17 (5480m) & 18 (5807m) must have blank 3rd columns
    const csvDnf = buildCheckpointsCsv(mono2025Sim);
    const linesDnf = csvDnf.slice(1).split('\r\n');
    const cp18Cols = linesDnf[8].split(',');
    assert.equal(cp18Cols.length, 15);
    assert.deepEqual(cp18Cols.slice(11), ['', '', '', '']);
  });

  it('buildSavedSummaryCsv escapes special run names and handles DD vs gear fields', () => {
    const runs = [
      {
        name: 'EV部, "2026" 案',
        savedAt: '2026-03-01T09:00:00.000Z',
        params: ev2026Sim.params,
        summary: {
          totalMassKg: ev2026Sim.totalMassKg,
          totalStr: ev2026Sim.totalStr,
          totalSec: ev2026Sim.totalSec,
          totalUsedAh: ev2026Sim.totalUsedAh,
          finalSocPct: ev2026Sim.finalSocPct,
          avgSpeedKmh: ev2026Sim.avgSpeedKmh,
        },
        attacks: ev2026Sim.attacks,
      },
      {
        name: '工房2025未完走',
        savedAt: '2026-03-01T09:05:00.000Z',
        params: mono2025Sim.params,
        summary: {
          totalMassKg: mono2025Sim.totalMassKg,
          totalStr: mono2025Sim.totalStr,
          totalSec: mono2025Sim.totalSec,
          totalUsedAh: mono2025Sim.totalUsedAh,
          finalSocPct: mono2025Sim.finalSocPct,
          avgSpeedKmh: mono2025Sim.avgSpeedKmh,
        },
        attacks: mono2025Sim.attacks,
      },
    ];
    const csv = buildSavedSummaryCsv(runs);
    assert.ok(csv.startsWith('\uFEFF条件名,'));
    const lines = csv.slice(1).split('\r\n');
    assert.equal(lines.length, 3);
    assert.ok(lines[1].startsWith('"EV部, ""2026"" 案",'));
    assert.ok(lines[2].includes('5190m(未完走)'));
    assert.ok(lines[2].includes('ギア駆動,180,19,0.95'));
  });
});
