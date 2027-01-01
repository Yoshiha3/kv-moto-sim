import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { COURSE_LENGTH_M } from '../js/course-data.js';
import { DEFAULT_PARAMS, simulateRace } from '../js/physics.js';
import { DEFAULT_PRESETS } from '../js/presets.js';
import {
  sampleTelemetryAtDistance,
  getHoverDistanceFromEvent,
  distanceToPlotX,
  positionChartTooltip,
} from '../js/chart-core.js';
import { runWeightSweep, drawWeightSweepChart } from '../js/features/weight.js';
import {
  loadSavedRuns,
  saveRun,
  deleteRun,
  clearRuns,
  getStorageStats,
  fitLabelWithSuffix,
  drawSavedComparisonChart,
} from '../js/features/saved.js';
import { TELEMETRY_MARGINS, getTelemetryMargins, drawTrackMap, drawTelemetryChart } from '../js/features/profile.js';
import {
  COMPARE_MARGINS,
  getCompareMargins,
  COMPARE_METRICS,
  createValueSimCache,
  drawCompareMetricChart,
} from '../js/features/compare.js';
import { createMockCanvas, withMockWindowStorage } from './test-helpers.mjs';

const ev2026Sim = simulateRace(DEFAULT_PRESETS[0].params, { recordTelemetry: true });
const mono2025Sim = simulateRace(DEFAULT_PRESETS[3].params, { recordTelemetry: true });

describe('chart-core: telemetry sampling & coordinate conversion boundaries', () => {
  const sampleTel = [
    { d: 0, t: 0, elev: 40, gradePct: -1, x: 10, y: 20, speedKmh: 0, currentA: 10, voltageV: 52, powerW: 520, lapAh: 0, usedAh: 0, socPct: 100 },
    { d: 100, t: 10, elev: 30, gradePct: 2, x: 30, y: 40, speedKmh: 36, currentA: 6, voltageV: 50, powerW: 300, lapAh: 0.02, usedAh: 0.02, socPct: 99 },
    { d: 200, t: 20, elev: 50, gradePct: 0, x: 50, y: 60, speedKmh: 24, currentA: 8, voltageV: 49, powerW: 392, lapAh: 0.04, usedAh: 0.04, socPct: 98 },
  ];

  it('sampleTelemetryAtDistance handles null/empty, interpolation, single-point, and +25m DNF boundary', () => {
    assert.equal(sampleTelemetryAtDistance(null, 50), null);
    assert.equal(sampleTelemetryAtDistance([], 50), null);
    assert.equal(sampleTelemetryAtDistance(sampleTel, null), null);
    assert.equal(sampleTelemetryAtDistance(sampleTel, undefined), null);

    assert.equal(sampleTelemetryAtDistance(sampleTel, 0).speedKmh, 0);
    const mid = sampleTelemetryAtDistance(sampleTel, 50);
    assert.equal(mid.d, 50);
    assert.equal(mid.t, 5);
    assert.equal(mid.speedKmh, 18);
    assert.equal(mid.currentA, 8);

    assert.equal(sampleTelemetryAtDistance(sampleTel, -50).d, 0);
    assert.equal(sampleTelemetryAtDistance(sampleTel, 225).d, 200);
    assert.equal(sampleTelemetryAtDistance(sampleTel, 226), null);
    assert.equal(sampleTelemetryAtDistance([sampleTel[0]], 0).d, 0);
  });

  it('getHoverDistanceFromEvent and distanceToPlotX are consistent inverses with boundary clamping', () => {
    const canvas = createMockCanvas(800, 260);
    const m = TELEMETRY_MARGINS;
    const plotW = 800 - m.left - m.right;

    // Out-of-bounds rejection beyond ±8px tolerance
    assert.equal(getHoverDistanceFromEvent(canvas, 100 + m.left - 9, m), null);
    assert.equal(getHoverDistanceFromEvent(canvas, 100 + 800 - m.right + 9, m), null);
    assert.equal(getHoverDistanceFromEvent(createMockCanvas(50, 260), 125, m), null);

    // Within tolerance clamps to endpoints
    assert.equal(getHoverDistanceFromEvent(canvas, 100 + m.left - 5, m).distM, 0);
    assert.equal(getHoverDistanceFromEvent(canvas, 100 + 800 - m.right + 5, m).distM, COURSE_LENGTH_M);

    // Inverse round-trip check
    for (const d of [0, 1350, 2903, 5807]) {
      const { plotX, width } = distanceToPlotX(canvas, d, m);
      assert.equal(width, 800);
      const back = getHoverDistanceFromEvent(canvas, 100 + plotX, m);
      assert.ok(Math.abs(back.distM - d) <= 1);
    }

    // Out-of-range distance clamping in distanceToPlotX
    assert.equal(distanceToPlotX(canvas, -100, m).plotX, m.left);
    assert.equal(distanceToPlotX(canvas, 99999, m).plotX, m.left + plotW);
  });

  it('positionChartTooltip flips left near right edge and clamps within container margin', () => {
    const tip = { hidden: true, offsetWidth: 200, style: { left: '' } };

    // Near left edge -> placed to the right of cursor
    positionChartTooltip(tip, 60, 800);
    assert.equal(tip.hidden, false);
    assert.equal(tip.style.left, '74px');

    // Near right edge -> flipped to left of cursor
    positionChartTooltip(tip, 700, 800);
    assert.equal(tip.style.left, '486px');

    // Very narrow container -> clamped to minimum margin 12px
    positionChartTooltip(tip, 50, 210);
    assert.equal(tip.style.left, '12px');
  });
});

describe('feature: weight sensitivity boundaries', () => {
  it('computes 13 sweep points with exact baseline sensitivity and clamps vehicleMass >= 6kg', () => {
    const sweep = runWeightSweep(DEFAULT_PRESETS[0].params);
    assert.equal(sweep.points.length, 13);
    assert.equal(sweep.secPerKg, 23.13);

    const base = sweep.points.find(p => p.deltaKg === 0);
    assert.equal(base.totalSec, 2242.318);
    assert.ok(sweep.points.find(p => p.deltaKg === -4).totalSec < base.totalSec);
    assert.ok(sweep.points.find(p => p.deltaKg === 4).totalSec > base.totalSec);

    // Mass floor clamp
    const clamped = runWeightSweep({ ...DEFAULT_PRESETS[0].params, vehicleMassKg: 8 }, [-10, 0, 2]);
    assert.equal(clamped.points[0].vehicleMassKg, 6);
  });

  it('computes one-sided sensitivity when only -2kg or +2kg finishes, and null when none finish', () => {
    const oneSidedMinus = runWeightSweep(DEFAULT_PRESETS[0].params, [-2, 0]);
    assert.ok(oneSidedMinus.secPerKg > 0);

    const oneSidedPlus = runWeightSweep(DEFAULT_PRESETS[0].params, [0, 2]);
    assert.ok(oneSidedPlus.secPerKg > 0);

    const allDnf = runWeightSweep({ ...DEFAULT_PARAMS, cellCapacityMah: 200 }, [-2, 0, 2]);
    assert.equal(allDnf.secPerKg, null);
  });
});

describe('feature: saved runs persistence boundaries', () => {
  it('returns safe empty results when window/localStorage is unavailable', () => {
    assert.deepEqual(loadSavedRuns(), []);
    assert.deepEqual(getStorageStats(), { count: 0, kb: 0 });
  });

  it('supports save, cap at 40, delete, clear, and corrupted/quota recovery', () => {
    withMockWindowStorage(storage => {
      const s1 = saveRun('  条件A  ', ev2026Sim);
      assert.equal(s1.ok, true);
      assert.equal(s1.entry.name, '条件A');

      const s2 = saveRun('', ev2026Sim);
      assert.equal(s2.entry.name, '条件 #2');
      assert.equal(getStorageStats().count, 2);

      // Delete & clear
      assert.equal(deleteRun(s1.entry.id).length, 1);
      assert.deepEqual(clearRuns(), []);

      // 40-entry cap
      for (let i = 0; i < 45; i++) saveRun(`Run ${i}`, ev2026Sim);
      const runs = loadSavedRuns();
      assert.equal(runs.length, 40);
      assert.equal(runs[0].name, 'Run 44');

      // Corrupted & quota fail
      storage.setItem('kv_moto_sim_runs_v1', '{bad');
      assert.deepEqual(loadSavedRuns(), []);
      storage.setQuotaFail(true);
      assert.equal(saveRun('Fail', ev2026Sim).ok, false);
    });
  });

  it('fitLabelWithSuffix truncates long names by measured pixel width without clipping suffix', () => {
    const mockCtx = createMockCanvas(400, 200).getContext();
    const fitted = fitLabelWithSuffix(mockCtx, '近大高専ソーラーカー・EV部 2026軽量化テスト案', ' (72kg)', 96);
    assert.ok(fitted.endsWith(' (72kg)'));
    assert.ok(fitted.includes('…'));
    assert.ok(mockCtx.measureText(fitted).width <= 96);

    const short = fitLabelWithSuffix(mockCtx, 'EV案', ' (72kg)', 120);
    assert.equal(short, 'EV案 (72kg)');
  });
});

describe('feature: compare value-based simulation cache boundaries', () => {
  it('hits cache on identical params value, misses on changed params, and evicts oldest beyond maxEntries', () => {
    let calls = 0;
    const cache = createValueSimCache(2, p => ({ callNo: ++calls, mass: p.vehicleMassKg }));

    const r1 = cache.get({ vehicleMassKg: 14 });
    const r2 = cache.get({ vehicleMassKg: 14 }); // different object instance, same value -> HIT
    assert.equal(calls, 1);
    assert.equal(r1, r2);

    cache.get({ vehicleMassKg: 15 }); // size = 2
    assert.equal(calls, 2);
    assert.equal(cache.size, 2);

    // Touch 14 again so 15 becomes oldest (LRU)
    cache.get({ vehicleMassKg: 14 });
    assert.equal(calls, 2);

    // Add 16 -> evicts 15, keeps 14 and 16
    cache.get({ vehicleMassKg: 16 });
    assert.equal(cache.size, 2);
    assert.equal(calls, 3);

    cache.get({ vehicleMassKg: 14 }); // still cached
    assert.equal(calls, 3);

    cache.get({ vehicleMassKg: 15 }); // was evicted -> recomputes
    assert.equal(calls, 4);

    cache.clear();
    assert.equal(cache.size, 0);
  });
});

describe('feature charts: canvas smoke tests (finished, DNF, empty, hover)', () => {
  it('renders all 5 chart types across normal, DNF, empty, and hover states without throwing', () => {
    const prevWindow = globalThis.window;
    globalThis.window = { devicePixelRatio: 2 };
    try {
      const mapCanvas = createMockCanvas(800, 270);
      drawTrackMap(mapCanvas, ev2026Sim.attacks[0], 'speedKmh', null);
      drawTrackMap(mapCanvas, ev2026Sim.attacks[0], 'currentA', 2500);
      drawTrackMap(mapCanvas, mono2025Sim.attacks[2], 'speedKmh', 5500);
      drawTrackMap(mapCanvas, { telemetry: [], finished: false, distM: 0 }, 'speedKmh', 100);

      const telCanvas = createMockCanvas(800, 230);
      drawTelemetryChart(telCanvas, ev2026Sim.attacks[0], null);
      drawTelemetryChart(telCanvas, ev2026Sim.attacks[0], 1990);
      drawTelemetryChart(telCanvas, mono2025Sim.attacks[2], 5500);
      drawTelemetryChart(telCanvas, { telemetry: [] }, 100);

      const sweepCanvas = createMockCanvas(800, 280);
      const sweep = runWeightSweep(DEFAULT_PRESETS[0].params, [-4, -2, 0, 2, 4]);
      drawWeightSweepChart(sweepCanvas, sweep, 2241.264);
      drawWeightSweepChart(sweepCanvas, { points: [], secPerKg: null }, null);
      drawWeightSweepChart(sweepCanvas, { points: [{ deltaKg: 0, totalMassKg: 72, allFinished: false, totalSec: null }], secPerKg: null }, null);

      const savedCanvas = createMockCanvas(800, 230);
      drawSavedComparisonChart(savedCanvas, []);
      drawSavedComparisonChart(savedCanvas, [
        { name: '長いテスト条件名サンプル123456', summary: { totalMassKg: 72, allFinished: true, totalSec: 2242, totalStr: "37'22.318" }, attacks: ev2026Sim.attacks },
        { name: '未完走テスト', summary: { totalMassKg: 75, allFinished: false, totalSec: null, totalStr: '未完走' }, attacks: mono2025Sim.attacks },
      ]);

      const cmpCanvas = createMockCanvas(800, 175);
      const series = [
        { visible: true, color: '#38bdf8', attack: ev2026Sim.attacks[0] },
        { visible: true, color: '#f59e0b', attack: mono2025Sim.attacks[2] },
        { visible: false, color: '#34d399', attack: ev2026Sim.attacks[2] },
      ];
      for (const metric of COMPARE_METRICS) {
        drawCompareMetricChart(cmpCanvas, series, metric, null);
        drawCompareMetricChart(cmpCanvas, series, metric, 2000);
        drawCompareMetricChart(cmpCanvas, series, metric, 5600);
      }
      drawCompareMetricChart(cmpCanvas, [{ visible: false, color: '#fff', attack: ev2026Sim.attacks[0] }], COMPARE_METRICS[0], 1000);
      assert.ok(COMPARE_MARGINS.left > 0 && mapCanvas._calls.length > 0 && cmpCanvas._calls.length > 0);
    } finally {
      if (prevWindow === undefined) delete globalThis.window;
      else globalThis.window = prevWindow;
    }
  });

  it('renders all 5 chart types cleanly on compact mobile widths (< 520px) with responsive margins', () => {
    const prevWindow = globalThis.window;
    globalThis.window = { devicePixelRatio: 2 };
    try {
      assert.ok(getTelemetryMargins(340).left < TELEMETRY_MARGINS.left);
      assert.deepEqual(getTelemetryMargins(600), TELEMETRY_MARGINS);
      assert.ok(getCompareMargins(340).left < COMPARE_MARGINS.left);
      assert.deepEqual(getCompareMargins(600), COMPARE_MARGINS);

      const mobileMap = createMockCanvas(340, 225);
      drawTrackMap(mobileMap, ev2026Sim.attacks[0], 'speedKmh', 2500);
      drawTrackMap(mobileMap, mono2025Sim.attacks[2], 'currentA', null);

      const mobileTel = createMockCanvas(340, 215);
      drawTelemetryChart(mobileTel, ev2026Sim.attacks[0], 1990);

      const mobileSweep = createMockCanvas(340, 245);
      const sweep = runWeightSweep(DEFAULT_PRESETS[0].params, [-4, -2, 0, 2, 4]);
      drawWeightSweepChart(mobileSweep, sweep, 2241.264);
      drawWeightSweepChart(mobileSweep, { points: [{ deltaKg: 0, totalMassKg: 72, allFinished: false, totalSec: null }], secPerKg: null }, null);

      const mobileSaved = createMockCanvas(340, 240);
      drawSavedComparisonChart(mobileSaved, []);
      drawSavedComparisonChart(mobileSaved, [
        { name: '長いモバイル検証条件名12345', summary: { totalMassKg: 72, allFinished: true, totalSec: 2242, totalStr: "37'22.318" }, attacks: ev2026Sim.attacks },
      ]);

      const mobileCmp = createMockCanvas(340, 165);
      const series = [
        { visible: true, color: '#38bdf8', attack: ev2026Sim.attacks[0] },
        { visible: true, color: '#f59e0b', attack: mono2025Sim.attacks[2] },
      ];
      for (const metric of COMPARE_METRICS) {
        drawCompareMetricChart(mobileCmp, series, metric, 2000);
      }

      assert.ok(mobileMap._calls.length > 0 && mobileTel._calls.length > 0 && mobileSaved._calls.length > 0);
    } finally {
      if (prevWindow === undefined) delete globalThis.window;
      else globalThis.window = prevWindow;
    }
  });
});
