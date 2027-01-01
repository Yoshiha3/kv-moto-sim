import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { COURSE_LENGTH_M, MAP_BOUNDS, CHECKPOINTS, SECTORS, sampleCourseGeometry } from '../js/course-data.js';
import { simulateRace } from '../js/physics.js';
import { DEFAULT_PRESETS } from '../js/presets.js';
import { parseTimeInput, formatSectorTime } from '../js/format.js';
import {
  createEmptyMeasuredRun,
  normalizeMeasuredRun,
  resolveAttackLapAh,
  resolveAttackTimeSec,
  loadMeasuredRuns,
  saveMeasuredRun,
  duplicateMeasuredRun,
  deleteMeasuredRun,
  clearMeasuredRuns,
  getMeasuredStorageStats,
  MEASURED_STORAGE_KEY,
} from '../js/measured-data.js';
import { adaptSimRun, adaptMeasuredRun } from '../js/run-adapter.js';
import {
  LIVE_SIM_KEY,
  LIVE_MEASURED_KEY,
  normalizeSourceKey,
  getSourceKindMeta,
  buildDataSourceOptionsHtml,
} from '../js/source-picker.js';
import { drawTrackMap, drawTelemetryChart } from '../js/visualizer.js';
import { COMPARE_METRICS, drawCompareMetricChart } from '../js/features/compare.js';
import { createMockCanvas, withMockWindowStorage } from './test-helpers.mjs';

const ev2026Sim = simulateRace(DEFAULT_PRESETS[0].params, { recordTelemetry: true });
const mono2025Sim = simulateRace(DEFAULT_PRESETS[3].params, { recordTelemetry: true });

describe('course-data: official 4 sectors & geometry interpolation', () => {
  it('SECTORS defines 4 official Suzuka 4-wheel sectors matching PDF distances', () => {
    assert.equal(SECTORS.length, 4);
    assert.deepEqual(
      SECTORS.map(s => s.officialLengthM),
      [1658, 936, 2130, 1084]
    );
    assert.equal(SECTORS[0].startM, 0);
    assert.equal(SECTORS[3].endM, COURSE_LENGTH_M);
    for (let i = 0; i < SECTORS.length; i++) {
      const s = SECTORS[i];
      assert.ok(s.endM > s.startM);
      assert.ok(s.x >= 0 && s.x <= MAP_BOUNDS.width);
      assert.ok(s.y >= 0 && s.y <= MAP_BOUNDS.height);
      if (i > 0) assert.equal(s.startM, SECTORS[i - 1].endM);
    }
  });

  it('sampleCourseGeometry interpolates smoothly across endpoints and sector boundaries', () => {
    const start = sampleCourseGeometry(0);
    const end = sampleCourseGeometry(COURSE_LENGTH_M);
    const s1End = sampleCourseGeometry(1658);
    assert.equal(start.d, 0);
    assert.equal(end.d, COURSE_LENGTH_M);
    assert.ok(s1End.elev > 30 && s1End.elev < 45);
    assert.ok(Math.abs(s1End.x - SECTORS[0].x) < 1.0);
  });

  it('simulateRace records 4 official sectors summing to lap time and handles DNF laps', () => {
    const lap1 = ev2026Sim.attacks[0];
    assert.equal(lap1.sectors.length, 4);
    assert.ok(lap1.sectors.every(s => s.reached && s.sectorSec > 0 && s.avgSpeedKmh > 0));
    const secSum = lap1.sectors.reduce((s, x) => s + x.sectorSec, 0);
    assert.ok(Math.abs(secSum - lap1.timeSec) < 0.05);

    // mono_2025 3rd lap stops around 5,190m -> S1..S3 reached, S4 unreached
    const dnfLap = mono2025Sim.attacks[2];
    assert.equal(dnfLap.sectors[0].reached, true);
    assert.equal(dnfLap.sectors[1].reached, true);
    assert.equal(dnfLap.sectors[2].reached, true);
    assert.equal(dnfLap.sectors[3].reached, false);
    assert.equal(dnfLap.sectors[3].sectorSec, null);
  });
});

describe('format: time parser & sector formatter', () => {
  it('parseTimeInput supports mm\'ss.ms, mm:ss, plain seconds, and rejects invalid inputs', () => {
    assert.equal(parseTimeInput("11'06.396"), 666.396);
    assert.equal(parseTimeInput('11:06.4'), 666.4);
    assert.equal(parseTimeInput('3:00'), 180);
    assert.equal(parseTimeInput('195.25'), 195.25);
    assert.equal(parseTimeInput('0'), 0);
    assert.equal(parseTimeInput(123.4567), 123.457);
    assert.equal(parseTimeInput(''), null);
    assert.equal(parseTimeInput(null), null);
    assert.equal(parseTimeInput('11:65'), null);
    assert.equal(parseTimeInput('abc'), null);
  });

  it('formatSectorTime formats sub-minute and multi-minute durations cleanly', () => {
    assert.equal(formatSectorTime(null), '---');
    assert.equal(formatSectorTime(45.2), '45.20s');
    assert.equal(formatSectorTime(185.5), "3'05.500");
  });
});

describe('measured-data: normalization, resolution, and localStorage persistence', () => {
  it('normalizes sparse checkpoints, rounds rough speed to 1 km/h, and derives fallback Ah & time', () => {
    const norm = normalizeMeasuredRun({
      name: '  テスト実測  ',
      batteryConfig: '40S1P',
      attacks: [
        {
          lap: 1,
          finished: true,
          sectorTimes: ["3'00", "2'00", "4'00", "2'00"],
          checkpoints: [
            { short: '4', lapAh: 0.15, speedKmh: 33.6 },
            { short: '18', lapAh: 0.66, speedKmh: 31.2 },
          ],
        },
        {
          lap: 2,
          finished: false,
          distM: 5400,
          checkpoints: [{ post: '15番', lapAh: 0.58, speedKmh: 28 }],
        },
      ],
    });

    assert.equal(norm.name, 'テスト実測');
    assert.equal(norm.attacks.length, 3);
    assert.equal(norm.attacks[0].checkpoints.length, CHECKPOINTS.length);
    assert.equal(norm.attacks[0].checkpoints[0].speedKmh, 34);
    assert.equal(norm.attacks[0].checkpoints[1].lapAh, null);
    assert.equal(resolveAttackTimeSec(norm.attacks[0]), 660);
    assert.equal(resolveAttackLapAh(norm.attacks[0]), 0.66);

    assert.equal(norm.attacks[1].finished, false);
    assert.equal(norm.attacks[1].distM, 5400);
    assert.equal(resolveAttackLapAh(norm.attacks[1]), 0.58);
  });

  it('supports save, update, duplicate, delete, clear, 30-item cap, and corrupted/quota recovery', () => {
    assert.deepEqual(loadMeasuredRuns(), []);
    assert.deepEqual(getMeasuredStorageStats(), { count: 0, kb: 0 });

    withMockWindowStorage(storage => {
      const draft = createEmptyMeasuredRun('2026 EV実測');
      draft.attacks[0].lapAh = 0.65;
      const s1 = saveMeasuredRun(draft);
      assert.equal(s1.ok, true);
      assert.equal(loadMeasuredRuns().length, 1);

      // Update in place
      const updated = { ...s1.run, note: '更新テスト' };
      saveMeasuredRun(updated);
      assert.equal(loadMeasuredRuns().length, 1);
      assert.equal(loadMeasuredRuns()[0].note, '更新テスト');

      // Duplicate & delete
      const dup = duplicateMeasuredRun(s1.run.id);
      assert.equal(dup.ok, true);
      assert.equal(loadMeasuredRuns().length, 2);
      deleteMeasuredRun(dup.run.id);
      assert.equal(loadMeasuredRuns().length, 1);
      clearMeasuredRuns();
      assert.equal(loadMeasuredRuns().length, 0);

      // 30-entry cap
      for (let i = 0; i < 35; i++) {
        saveMeasuredRun(createEmptyMeasuredRun(`Meas ${i}`));
      }
      assert.equal(loadMeasuredRuns().length, 30);

      // Corrupted & quota fail
      storage.setItem(MEASURED_STORAGE_KEY, '{broken');
      assert.deepEqual(loadMeasuredRuns(), []);
      storage.setQuotaFail(true);
      assert.equal(saveMeasuredRun(createEmptyMeasuredRun('Fail')).ok, false);
    });
  });
});

describe('run-adapter & visualizer: measured + sim unification and canvas smoke tests', () => {
  it('adapts sparse measured runs with accurate segment deltas, null missing metrics, and sector averages', () => {
    const raw = createEmptyMeasuredRun('実測テスト');
    const a1 = raw.attacks[0];
    a1.timeSec = 660;
    a1.sectorTimes = [180, 110, 250, 120];
    a1.checkpoints[0].lapAh = 0.14;
    a1.checkpoints[0].speedKmh = 34;
    // Skip CP7 (index 1) intentionally to test sparse interpolation
    a1.checkpoints[2].lapAh = 0.30;
    a1.checkpoints[2].speedKmh = 30;
    a1.checkpoints[7].lapAh = 0.66;
    a1.checkpoints[7].speedKmh = 32;

    const visual = adaptMeasuredRun(raw);
    assert.equal(visual.kind, 'measured');
    const va1 = visual.attacks[0];
    assert.equal(va1.capabilities.speedKmh, true);
    assert.equal(va1.capabilities.lapAh, true);
    assert.equal(va1.capabilities.currentA, false);
    assert.equal(va1.capabilities.t, true);
    assert.equal(va1.timeSource, 'sectors');
    assert.equal(va1.observedPoints.speedKmh.length, 3);
    assert.equal(va1.observedPoints.lapAh.length, 3);

    // Sparse segment delta at CP8 (index 2) is 0.30 - 0.14 = 0.16
    assert.equal(va1.checkpoints[1].lapAh, null);
    assert.equal(va1.checkpoints[2].segAh, 0.16);
    assert.equal(va1.checkpoints[2].segFrom, '4');

    // Telemetry before first speed observation (d=0) keeps speedKmh=null, while lapAh=0
    const pt0 = va1.telemetry[0];
    assert.equal(pt0.d, 0);
    assert.equal(pt0.lapAh, 0);
    assert.equal(pt0.speedKmh, null);
    assert.equal(pt0.currentA, null);

    // Empty attack 2 has no telemetry and capabilities=false
    assert.equal(visual.attacks[1].telemetry.length, 0);
    assert.equal(visual.attacks[1].capabilities.lapAh, false);
  });

  it('renders measured and simulated runs cleanly on map, telemetry, and mixed comparison charts', () => {
    const prevWindow = globalThis.window;
    globalThis.window = { devicePixelRatio: 2 };
    try {
      const raw = createEmptyMeasuredRun('実測混合テスト');
      raw.attacks[0].timeSec = 670;
      raw.attacks[0].sectorTimes = [182, 112, 252, 124];
      raw.attacks[0].checkpoints[0].lapAh = 0.15;
      raw.attacks[0].checkpoints[0].speedKmh = 33;
      raw.attacks[0].checkpoints[3].lapAh = 0.42;
      raw.attacks[0].checkpoints[3].speedKmh = 25;
      raw.attacks[0].checkpoints[7].lapAh = 0.65;
      raw.attacks[0].checkpoints[7].speedKmh = 31;

      raw.attacks[1].finished = false;
      raw.attacks[1].distM = 4500;
      raw.attacks[1].checkpoints[0].lapAh = 0.18;
      raw.attacks[1].checkpoints[4].lapAh = 0.55;

      const measuredVisual = adaptMeasuredRun(raw);
      const simVisual = adaptSimRun(ev2026Sim, { id: 'ev_2026', name: 'EV 2026' });

      const mapCanvas = createMockCanvas(760, 260);
      for (const metric of ['speedKmh', 'lapAh', 'segAhRate', 'currentA']) {
        drawTrackMap(mapCanvas, measuredVisual.attacks[0], metric, 2000);
        drawTrackMap(mapCanvas, measuredVisual.attacks[1], metric, 4000);
        drawTrackMap(mapCanvas, measuredVisual.attacks[2], metric, 1000);
        drawTrackMap(mapCanvas, simVisual.attacks[0], metric, 2000);
      }

      const telCanvas = createMockCanvas(760, 230);
      drawTelemetryChart(telCanvas, measuredVisual.attacks[0], 2500);
      drawTelemetryChart(telCanvas, measuredVisual.attacks[1], 3000);
      drawTelemetryChart(telCanvas, measuredVisual.attacks[2], null);
      drawTelemetryChart(telCanvas, simVisual.attacks[0], 2500, { secondaryMetric: 'lapAh' });

      const cmpCanvas = createMockCanvas(760, 175);
      const mixedSeries = [
        { visible: true, color: '#38bdf8', attack: measuredVisual.attacks[0] },
        { visible: true, color: '#f59e0b', attack: simVisual.attacks[0] },
        { visible: true, color: '#34d399', attack: measuredVisual.attacks[1] },
      ];
      for (const metricDef of COMPARE_METRICS) {
        drawCompareMetricChart(cmpCanvas, mixedSeries, metricDef, 2500);
      }

      // Measured-only comparison on sim-only metric (currentA) should render empty hint safely
      drawCompareMetricChart(
        cmpCanvas,
        [{ visible: true, color: '#38bdf8', attack: measuredVisual.attacks[0] }],
        COMPARE_METRICS.find(m => m.key === 'currentA'),
        2000
      );

      assert.ok(mapCanvas._calls.length > 0 && telCanvas._calls.length > 0 && cmpCanvas._calls.length > 0);
    } finally {
      if (prevWindow === undefined) delete globalThis.window;
      else globalThis.window = prevWindow;
    }
  });
});

describe('source-picker: unified data source options without presets', () => {
  it('normalizes legacy source keys and returns distinct metadata for live/measured/saved sources', () => {
    assert.equal(normalizeSourceKey('current'), LIVE_SIM_KEY);
    assert.equal(normalizeSourceKey('measured_draft'), LIVE_MEASURED_KEY);
    assert.equal(normalizeSourceKey('measured:m1'), 'measured:m1');
    assert.equal(normalizeSourceKey('saved:r1'), 'saved:r1');

    assert.equal(getSourceKindMeta(LIVE_SIM_KEY).live, true);
    assert.equal(getSourceKindMeta(LIVE_MEASURED_KEY).kind, 'measured');
    assert.equal(getSourceKindMeta('measured:m1').live, false);
    assert.equal(getSourceKindMeta('saved:r1').kind, 'sim');
  });

  it('builds consistent optgroups containing only live + saved data (no presets) and supports sim-only filtering', () => {
    const htmlAll = buildDataSourceOptionsHtml({
      selectedValue: 'measured:m1',
      measuredRuns: [{ id: 'm1', name: '2026実測' }],
      savedRuns: [{ id: 'r1', name: '軽量案', summary: { totalMassKg: 70 } }],
      measuredDraftName: '入力中実測',
      includeMeasured: true,
      includeLiveMeasured: true,
    });
    assert.ok(htmlAll.includes('value="live:sim"'));
    assert.ok(htmlAll.includes('value="live:measured"'));
    assert.ok(htmlAll.includes('value="measured:m1" selected'));
    assert.ok(htmlAll.includes('value="saved:r1"'));
    assert.equal(htmlAll.includes('preset:'), false);

    const htmlSimOnly = buildDataSourceOptionsHtml({
      selectedValue: 'saved:r1',
      measuredRuns: [{ id: 'm1', name: '2026実測' }],
      savedRuns: [{ id: 'r1', name: '軽量案', summary: { totalMassKg: 70 } }],
      includeMeasured: false,
      includeLiveMeasured: false,
    });
    assert.ok(htmlSimOnly.includes('value="live:sim"'));
    assert.ok(htmlSimOnly.includes('value="saved:r1" selected'));
    assert.equal(htmlSimOnly.includes('measured:'), false);
    assert.equal(htmlSimOnly.includes('live:measured'), false);
  });
});
