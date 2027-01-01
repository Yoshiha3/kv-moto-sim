import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { COURSE_LENGTH_M, CHECKPOINTS } from '../js/course-data.js';
import {
  DEFAULT_PARAMS,
  ROAD_CONDITIONS,
  WEATHER_PRESETS,
  resolveEnvironment,
  resolveDrivetrain,
  getBatteryTopology,
  simulateRace,
} from '../js/physics.js';
import { DEFAULT_PRESETS } from '../js/presets.js';

describe('physics: resolveEnvironment boundaries', () => {
  it('returns exact reference values at 20C dry', () => {
    const env = resolveEnvironment({ ambientTempC: 20, roadCondition: 'dry', crr: 0.0028, cellInternalOhm: 0.028 });
    assert.equal(env.tempC, 20);
    assert.equal(env.road.id, 'dry');
    assert.ok(Math.abs(env.airDensity - 1.20) < 1e-9);
    assert.ok(Math.abs(env.crrTempMult - 1.0) < 1e-9);
    assert.ok(Math.abs(env.crrMult - 1.0) < 1e-9);
    assert.ok(Math.abs(env.effCrr - 0.0028) < 1e-9);
    assert.ok(Math.abs(env.cellOhmMult - 1.0) < 1e-9);
    assert.ok(Math.abs(env.effCellInternalOhm - 0.028) < 1e-9);
  });

  it('clamps extreme temperatures (-5C..45C) and falls back safely on invalid inputs', () => {
    const atMin = resolveEnvironment({ ambientTempC: -5, roadCondition: 'dry', crr: 0.0028, cellInternalOhm: 0.028 });
    const belowMin = resolveEnvironment({ ambientTempC: -50, roadCondition: 'dry', crr: 0.0028, cellInternalOhm: 0.028 });
    assert.equal(belowMin.tempC, -5);
    assert.equal(belowMin.airDensity, atMin.airDensity);

    const atMax = resolveEnvironment({ ambientTempC: 45, roadCondition: 'dry', crr: 0.0028, cellInternalOhm: 0.028 });
    const aboveMax = resolveEnvironment({ ambientTempC: 120, roadCondition: 'dry', crr: 0.0028, cellInternalOhm: 0.028 });
    assert.equal(aboveMax.tempC, 45);
    assert.equal(aboveMax.effCellInternalOhm, atMax.effCellInternalOhm);
    assert.ok(aboveMax.cellOhmMult >= 0.75, 'cellOhmMult must respect lower floor 0.75');

    const invalid = resolveEnvironment({ ambientTempC: NaN, roadCondition: 'unknown', crr: 0.0028, cellInternalOhm: 0.028 });
    assert.equal(invalid.tempC, 20);
    assert.equal(invalid.road.id, 'dry');
  });

  it('preserves physical monotonicity across temperature and road wetness', () => {
    const t8 = resolveEnvironment({ ...DEFAULT_PARAMS, ambientTempC: 8, roadCondition: 'dry' });
    const t20 = resolveEnvironment({ ...DEFAULT_PARAMS, ambientTempC: 20, roadCondition: 'dry' });
    const t35 = resolveEnvironment({ ...DEFAULT_PARAMS, ambientTempC: 35, roadCondition: 'dry' });

    assert.ok(t8.airDensity > t20.airDensity && t20.airDensity > t35.airDensity);
    assert.ok(t8.effCrr > t20.effCrr && t20.effCrr > t35.effCrr);
    assert.ok(t8.effCellInternalOhm > t20.effCellInternalOhm && t20.effCellInternalOhm > t35.effCellInternalOhm);

    const dry = resolveEnvironment({ ...DEFAULT_PARAMS, roadCondition: 'dry' });
    const damp = resolveEnvironment({ ...DEFAULT_PARAMS, roadCondition: 'damp' });
    const wet = resolveEnvironment({ ...DEFAULT_PARAMS, roadCondition: 'wet' });
    assert.ok(dry.effCrr < damp.effCrr && damp.effCrr < wet.effCrr);
    assert.equal(Object.keys(ROAD_CONDITIONS).length, 3);
    assert.equal(Object.keys(WEATHER_PRESETS).length, 3);
  });
});

describe('physics: resolveDrivetrain & getBatteryTopology boundaries', () => {
  it('resolves DD drivetrain with unity gear ratio and fixed no-load speed', () => {
    const dt = resolveDrivetrain({ ...DEFAULT_PARAMS, driveType: 'dd', driveEff: 0.9, gearEff: 0.8 });
    assert.equal(dt.isGear, false);
    assert.equal(dt.gearRatio, 1);
    assert.equal(dt.gearEff, 1.0);
    assert.ok(Math.abs(dt.mechEff - 0.9) < 1e-9);
    assert.equal(dt.noLoadSpeedMs, 13.5);
    assert.equal(resolveDrivetrain({ ...DEFAULT_PARAMS, driveType: 'dd' }, 30).noLoadSpeedMs, 13.5);
  });

  it('resolves gear drivetrain ratio, efficiency, and voltage-scaled no-load speed', () => {
    const base = {
      ...DEFAULT_PARAMS,
      driveType: 'gear',
      wheelTeeth: 180,
      motorTeeth: 21,
      gearEff: 0.95,
      driveEff: 0.90,
      tireDiameterInch: 20,
      motorNoLoadRpm: 3790,
      motorRefVolt: 52,
    };
    const dtRef = resolveDrivetrain(base);
    const dtHalf = resolveDrivetrain(base, 26);

    assert.equal(dtRef.isGear, true);
    assert.ok(Math.abs(dtRef.gearRatio - 180 / 21) < 1e-9);
    assert.ok(Math.abs(dtRef.mechEff - 0.90 * 0.95) < 1e-9);
    assert.ok(Math.abs(dtHalf.noLoadSpeedMs - dtRef.noLoadSpeedMs * 0.5) < 1e-6);
  });

  it('clamps extreme/invalid gear parameters safely', () => {
    const dt = resolveDrivetrain({
      ...DEFAULT_PARAMS,
      driveType: 'gear',
      wheelTeeth: -10,
      motorTeeth: 0,
      gearEff: 0.1,
      tireDiameterInch: 2,
      motorNoLoadRpm: 10,
      motorRefVolt: 1,
    }, 0.1);
    assert.ok(dt.wheelTeeth >= 1);
    assert.ok(dt.motorTeeth >= 1);
    assert.ok(dt.gearEff >= 0.5 && dt.gearEff <= 1.0);
    assert.ok(dt.tireDiameterInch >= 8);
    assert.ok(dt.noLoadSpeedMs >= 1.0);

    const overEff = resolveDrivetrain({ ...DEFAULT_PARAMS, driveType: 'gear', gearEff: 1.5 });
    assert.equal(overEff.gearEff, 1.0);
  });

  it('resolves 40S1P, 20S2P, and unknown fallback topology', () => {
    assert.deepEqual(getBatteryTopology('40S1P'), { series: 40, parallel: 1, label: '40直列 (公称48V)' });
    assert.deepEqual(getBatteryTopology('20S2P'), { series: 20, parallel: 2, label: '20直×2並列 (公称24V)' });
    assert.equal(getBatteryTopology('invalid').series, 40);
    assert.equal(getBatteryTopology(undefined).parallel, 1);
  });
});

describe('physics: baseline regression for all 4 default presets', () => {
  const expected = {
    ev_2026: {
      allFinished: true,
      totalSec: 2242.318,
      totalStr: "37'22.318",
      totalUsedAh: 1.9798,
      finalSocPct: 3.4,
      lapTimes: [720.229, 741.175, 780.914],
    },
    ev_2025: {
      allFinished: true,
      totalSec: 2425.084,
      totalStr: "40'25.084",
      totalUsedAh: 1.9795,
      finalSocPct: 3.4,
      lapTimes: [774.298, 803.979, 846.807],
    },
    mono_2026: {
      allFinished: true,
      totalSec: 2685.691,
      totalStr: "44'45.691",
      totalUsedAh: 1.9787,
      finalSocPct: 3.5,
      lapTimes: [850.714, 886.057, 948.92],
    },
    mono_2025: {
      allFinished: false,
      totalSec: null,
      totalStr: '未完走 (3rd 5190m)',
      totalUsedAh: 4.0834,
      finalSocPct: 0.4,
      lapTimes: [1155.136, 1231.464, null],
      lastDistM: 5190,
    },
  };

  for (const preset of DEFAULT_PRESETS) {
    it(`matches golden baseline for preset ${preset.id}`, () => {
      const exp = expected[preset.id];
      const sim = simulateRace(preset.params, { recordTelemetry: true });

      assert.equal(sim.allFinished, exp.allFinished);
      assert.equal(sim.totalSec, exp.totalSec);
      assert.equal(sim.totalStr, exp.totalStr);
      assert.equal(sim.totalUsedAh, exp.totalUsedAh);
      assert.equal(sim.finalSocPct, exp.finalSocPct);
      assert.deepEqual(sim.attacks.map(a => a.timeSec), exp.lapTimes);
      if (exp.lastDistM !== undefined) {
        assert.equal(sim.attacks[2].distM, exp.lastDistM);
      }

      for (const a of sim.attacks) {
        assert.ok(Array.isArray(a.telemetry) && a.telemetry.length > 10);
        assert.equal(a.checkpoints.length, CHECKPOINTS.length);
        for (let i = 0; i < a.telemetry.length; i++) {
          const pt = a.telemetry[i];
          assert.ok(Number.isFinite(pt.t) && Number.isFinite(pt.speedKmh) && Number.isFinite(pt.currentA));
          assert.ok(pt.socPct >= 0 && pt.socPct <= 100);
          if (i > 0) {
            assert.ok(pt.d >= a.telemetry[i - 1].d);
            assert.ok(pt.t >= a.telemetry[i - 1].t);
          }
        }
        if (a.finished) {
          assert.equal(a.telemetry[a.telemetry.length - 1].d, COURSE_LENGTH_M);
          assert.ok(a.checkpoints.every(cp => cp.reached));
          const segSum = a.checkpoints.reduce((s, cp) => s + cp.segAh, 0);
          const lastCp = a.checkpoints[a.checkpoints.length - 1];
          assert.ok(Math.abs(segSum - lastCp.lapAh) < 0.002, `checkpoint segAh sum mismatch for ${preset.id} lap ${a.lap}`);
        }
      }

      const light = simulateRace(preset.params, { recordTelemetry: false });
      assert.equal(light.totalSec, sim.totalSec);
      assert.equal(light.totalUsedAh, sim.totalUsedAh);
      assert.equal(light.finalSocPct, sim.finalSocPct);
      assert.equal(light.attacks[0].telemetry, null);
      assert.equal(light.attacks[0].checkpoints, null);
    });
  }
});

describe('physics: simulateRace extreme & edge-case boundaries', () => {
  it('handles severe battery depletion cleanly on lap 1 without NaN or infinite loop', () => {
    const sim = simulateRace({ ...DEFAULT_PARAMS, cellCapacityMah: 150, targetAhLaps: [0.5, 0.5, 0.5] });
    assert.equal(sim.allFinished, false);
    assert.equal(sim.totalSec, null);
    assert.match(sim.totalStr, /^未完走 \(1st \d+m\)$/);
    assert.equal(sim.attacks[0].finished, false);
    assert.ok(sim.totalUsedAh <= sim.packCapAh + 1e-4);
    assert.ok(sim.finalSocPct >= 0);
  });

  it('handles targetAh exceeding pack capacity (virtual-capacity search branch)', () => {
    const sim = simulateRace({ ...DEFAULT_PARAMS, targetAhLaps: [1.5, 1.5, 1.5] });
    assert.equal(sim.allFinished, false);
    assert.ok(sim.totalUsedAh <= sim.packCapAh + 1e-4);
    assert.ok(sim.attacks.every(a => Number.isFinite(a.lapAh) && Number.isFinite(a.elapsedSec)));
  });

  it('handles ultra-low targetAh (minProbe >= desiredAh branch)', () => {
    const sim = simulateRace({ ...DEFAULT_PARAMS, targetAhLaps: [0.05, 0.05, 0.05] });
    assert.equal(sim.allFinished, true);
    assert.ok(sim.totalSec > 0);
    assert.ok(sim.finalSocPct > 30);
  });

  it('handles stall / low-power cutoff cleanly', () => {
    const sim = simulateRace({ ...DEFAULT_PARAMS, maxCurrentA: 1, maxPowerW: 20 });
    assert.equal(sim.allFinished, false);
    assert.ok(sim.attacks[0].distM < COURSE_LENGTH_M);
    assert.ok(sim.attacks[0].elapsedSec < 2400);
  });

  it('reflects wind direction and driver efficiency monotonically', () => {
    const tail = simulateRace({ ...DEFAULT_PARAMS, windMs: -5 }, { recordTelemetry: false });
    const calm = simulateRace({ ...DEFAULT_PARAMS, windMs: 0 }, { recordTelemetry: false });
    const head = simulateRace({ ...DEFAULT_PARAMS, windMs: 5 }, { recordTelemetry: false });
    assert.ok(tail.allFinished && calm.allFinished && head.allFinished);
    assert.ok(tail.totalSec < calm.totalSec && calm.totalSec < head.totalSec);

    const pro = simulateRace({ ...DEFAULT_PARAMS, driverEff: 1.0 }, { recordTelemetry: false });
    const beg = simulateRace({ ...DEFAULT_PARAMS, driverEff: 0.75 }, { recordTelemetry: false });
    assert.ok(pro.totalSec < beg.totalSec);
  });

  it('respects minimum total mass clamp and gear back-EMF speed limit', () => {
    const tiny = simulateRace({ ...DEFAULT_PARAMS, vehicleMassKg: 1, riderMassKg: 1 }, { recordTelemetry: false });
    assert.equal(tiny.allFinished, true);
    assert.ok(Number.isFinite(tiny.totalSec) && tiny.totalSec > 0);

    // Low-geared motor (high ratio) should cap powered speed by back-EMF / no-load speed
    const highRatio = simulateRace({
      ...DEFAULT_PARAMS,
      driveType: 'gear',
      wheelTeeth: 240,
      motorTeeth: 12,
      motorNoLoadRpm: 2500,
      motorRefVolt: 52,
    }, { recordTelemetry: true });
    assert.ok(highRatio.attacks[0].telemetry.every(pt => Number.isFinite(pt.speedKmh) && pt.currentA >= 0));
  });
});
