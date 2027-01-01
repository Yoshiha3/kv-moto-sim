// Source-agnostic run adapter: normalizes both simulation results and measured datasets
// into a unified VisualRun / VisualAttack format consumed by visualizers and comparison charts.

import { COURSE_LENGTH_M, COURSE_POINTS, CHECKPOINTS, SECTORS, sampleCourseGeometry } from './course-data.js';
import { getBatteryTopology, ROAD_CONDITIONS } from './physics.js';
import { formatTime } from './format.js';
import { resolveAttackLapAh, resolveAttackTimeSec, hasAnyAttackData } from './measured-data.js';

const LAP_ORD = ['1st', '2nd', '3rd'];

// Precompute sorted distance anchors (25m grid + exact checkpoints + exact sector boundaries)
const BASE_SAMPLE_DISTANCES = (() => {
  const set = new Set();
  for (const p of COURSE_POINTS) set.add(p[0]);
  for (const cp of CHECKPOINTS) set.add(cp.d);
  for (const sec of SECTORS) {
    set.add(sec.startM);
    set.add(sec.endM);
  }
  return Array.from(set).sort((a, b) => a - b);
})();

function interpolateKnots(knots, d) {
  if (!knots || knots.length === 0) return null;
  if (knots.length === 1) {
    return Math.abs(d - knots[0].d) <= 1 ? knots[0].v : null;
  }
  const first = knots[0];
  const last = knots[knots.length - 1];
  if (d < first.d - 1e-6 || d > last.d + 1e-6) return null;
  if (d <= first.d) return first.v;
  if (d >= last.d) return last.v;

  for (let i = 0; i < knots.length - 1; i++) {
    const a = knots[i];
    const b = knots[i + 1];
    if (d <= b.d) {
      const span = b.d - a.d;
      const u = span > 1e-6 ? (d - a.d) / span : 0;
      return a.v + (b.v - a.v) * u;
    }
  }
  return last.v;
}

function lookupSegAhRate(ahKnots, d) {
  if (!ahKnots || ahKnots.length < 2) return null;
  const first = ahKnots[0];
  const last = ahKnots[ahKnots.length - 1];
  if (d < first.d - 1e-6 || d > last.d + 1e-6) return null;

  for (let i = 0; i < ahKnots.length - 1; i++) {
    const a = ahKnots[i];
    const b = ahKnots[i + 1];
    if (d <= b.d + 1e-6) {
      const distKm = (b.d - a.d) / 1000;
      if (distKm <= 1e-6) return null;
      return Math.max(0, (b.v - a.v) / distKm);
    }
  }
  return null;
}

function enrichSimTelemetrySegRate(attack) {
  const tel = attack?.telemetry;
  if (!Array.isArray(tel) || tel.length === 0) return [];

  // Build checkpoint Ah knots for smooth Ah/km segment rate comparable with measured data
  const ahKnots = [{ d: 0, v: 0 }];
  for (const cp of attack.checkpoints || []) {
    if (cp && cp.reached && cp.lapAh !== null && cp.lapAh !== undefined) {
      ahKnots.push({ d: cp.d, v: cp.lapAh });
    }
  }
  const lastTel = tel[tel.length - 1];
  if (lastTel && lastTel.d > ahKnots[ahKnots.length - 1].d + 10) {
    ahKnots.push({ d: lastTel.d, v: lastTel.lapAh ?? 0 });
  }

  return tel.map(pt => {
    const rate = lookupSegAhRate(ahKnots, pt.d);
    return {
      ...pt,
      segAhRate: rate !== null ? +rate.toFixed(4) : null,
    };
  });
}

export function adaptSimRun(simResult, meta = {}) {
  if (!simResult) return null;
  const p = simResult.params || {};
  const roadLabel = (ROAD_CONDITIONS[p.roadCondition] || ROAD_CONDITIONS.dry).label;
  const driveText = p.driveType === 'gear' ? `${p.wheelTeeth}:${p.motorTeeth}T` : 'DD';
  const condSummary = `${simResult.totalMassKg}kg / ${driveText} / ${p.ambientTempC ?? 20}℃・${roadLabel}`;

  const attacks = (simResult.attacks || []).map(a => {
    const telemetry = enrichSimTelemetrySegRate(a);
    return {
      ...a,
      kind: 'sim',
      hasData: true,
      telemetry,
      observedPoints: null,
      timeSource: 'sim',
      capabilities: {
        speedKmh: telemetry.length > 1,
        lapAh: telemetry.length > 1,
        segAhRate: telemetry.length > 1,
        currentA: telemetry.length > 1,
        voltageV: telemetry.length > 1,
        powerW: telemetry.length > 1,
        t: telemetry.length > 1,
        socPct: telemetry.length > 1,
        sectors: Array.isArray(a.sectors) && a.sectors.some(s => s.reached),
      },
    };
  });

  return {
    kind: 'sim',
    id: meta.id || p.presetId || 'current',
    name: meta.name || 'シミュレーション結果',
    note: meta.note || '',
    conditionSummary: condSummary,
    batteryConfig: p.batteryConfig || '40S1P',
    topology: simResult.topology || getBatteryTopology(p.batteryConfig),
    totalMassKg: simResult.totalMassKg,
    packCapAh: simResult.packCapAh,
    allFinished: simResult.allFinished,
    totalSec: simResult.totalSec,
    totalStr: simResult.totalStr,
    totalUsedAh: simResult.totalUsedAh,
    finalSocPct: simResult.finalSocPct,
    totalEnergyWh: simResult.totalEnergyWh,
    avgSpeedKmh: simResult.avgSpeedKmh,
    params: simResult.params,
    attacks,
  };
}

function buildMeasuredAttack(rawAttack, prevUsedAh) {
  const hasData = hasAnyAttackData(rawAttack);
  const finished = rawAttack.finished !== false;
  const lapTimeSec = resolveAttackTimeSec(rawAttack);
  const lapAhTotal = resolveAttackLapAh(rawAttack);

  // Determine furthest observed distance for DNF / partial laps
  let furthestObservedD = 0;
  for (const cp of rawAttack.checkpoints || []) {
    if (cp && (cp.lapAh !== null || cp.speedKmh !== null)) {
      furthestObservedD = Math.max(furthestObservedD, cp.d);
    }
  }
  const endDistM = finished
    ? COURSE_LENGTH_M
    : (rawAttack.distM !== null && rawAttack.distM > 0 ? rawAttack.distM : furthestObservedD);

  // Build observed Ah knots (start 0 -> observed checkpoints -> finish lapAh if needed)
  const ahKnots = [];
  const hasAnyAh =
    lapAhTotal !== null ||
    (rawAttack.checkpoints || []).some(cp => cp.lapAh !== null);
  if (hasAnyAh) {
    ahKnots.push({ d: 0, v: 0 });
    for (const cp of rawAttack.checkpoints || []) {
      if (cp.lapAh !== null && (finished || cp.d <= endDistM)) {
        ahKnots.push({ d: cp.d, v: cp.lapAh });
      }
    }
    const lastAhKnot = ahKnots[ahKnots.length - 1];
    if (finished && lapAhTotal !== null && lastAhKnot.d < COURSE_LENGTH_M) {
      ahKnots.push({ d: COURSE_LENGTH_M, v: lapAhTotal });
    } else if (!finished && lapAhTotal !== null && endDistM > lastAhKnot.d) {
      ahKnots.push({ d: endDistM, v: lapAhTotal });
    }
  }

  // Build observed speed knots
  const speedKnots = [];
  for (const cp of rawAttack.checkpoints || []) {
    if (cp.speedKmh !== null && (finished || cp.d <= endDistM)) {
      speedKnots.push({ d: cp.d, v: cp.speedKmh });
    }
  }

  // Build official sector records & timing knots
  let cumSplit = 0;
  let consecutiveValid = true;
  const sectors = SECTORS.map((meta, idx) => {
    const secTime = rawAttack.sectorTimes?.[idx] ?? null;
    const reached = finished || meta.endM <= endDistM;
    let splitSec = null;
    if (consecutiveValid && secTime !== null && secTime > 0) {
      cumSplit += secTime;
      splitSec = +cumSplit.toFixed(3);
    } else {
      consecutiveValid = false;
    }
    const avgSpeedKmh = secTime !== null && secTime > 0
      ? +((meta.officialLengthM / secTime) * 3.6).toFixed(2)
      : null;
    const endAh = ahKnots.length > 1 ? interpolateKnots(ahKnots, meta.endM) : null;
    const startAh = ahKnots.length > 1 ? interpolateKnots(ahKnots, meta.startM) : null;
    return {
      id: meta.id,
      short: meta.short,
      name: meta.name,
      startM: meta.startM,
      endM: meta.endM,
      officialLengthM: meta.officialLengthM,
      reached,
      splitSec,
      sectorSec: secTime !== null ? +secTime.toFixed(3) : null,
      lapAh: endAh !== null ? +endAh.toFixed(4) : null,
      segAh: endAh !== null && startAh !== null ? +(endAh - startAh).toFixed(4) : null,
      avgSpeedKmh,
    };
  });

  // Timing knots: 0m -> consecutive sector splits -> finish lapTimeSec
  const timeKnots = [];
  let timeSource = 'none';
  const sectorSplits = sectors.filter(s => s.splitSec !== null);
  if (sectorSplits.length > 0 || (finished && lapTimeSec !== null && lapTimeSec > 0)) {
    timeKnots.push({ d: 0, v: 0 });
    for (const s of sectorSplits) {
      if (s.endM <= endDistM) {
        timeKnots.push({ d: s.endM, v: s.splitSec });
      }
    }
    if (sectorSplits.length > 0) {
      timeSource = 'sectors';
    }
    if (finished && lapTimeSec !== null && lapTimeSec > 0) {
      const lastT = timeKnots[timeKnots.length - 1];
      if (lastT.d < COURSE_LENGTH_M) {
        timeKnots.push({ d: COURSE_LENGTH_M, v: lapTimeSec });
        if (timeSource === 'none') timeSource = 'lap_linear';
      } else {
        // Explicit lapTime overrides or matches S1+S2+S3+S4 at finish
        lastT.v = lapTimeSec;
      }
    }
  }

  // Build checkpoint records with segment deltas between consecutive observed Ah points
  let prevObsAh = 0;
  let prevObsPost = 'START';
  const checkpoints = CHECKPOINTS.map((meta, idx) => {
    const rawCp = rawAttack.checkpoints?.[idx] || {};
    const reached = finished || meta.d <= endDistM;
    const obsAh = reached ? (rawCp.lapAh ?? null) : null;
    const obsSpeed = reached ? (rawCp.speedKmh ?? null) : null;
    let segAh = null;
    let segFrom = null;
    if (obsAh !== null) {
      segAh = +(obsAh - prevObsAh).toFixed(4);
      segFrom = prevObsPost;
      prevObsAh = obsAh;
      prevObsPost = meta.short;
    }
    const interpTime = reached && timeKnots.length > 1 ? interpolateKnots(timeKnots, meta.d) : null;
    const totalAh = obsAh !== null && prevUsedAh !== null ? +(prevUsedAh + obsAh).toFixed(4) : null;

    return {
      post: meta.post,
      short: meta.short,
      name: meta.name,
      d: meta.d,
      elev: meta.elev,
      reached,
      timeSec: interpTime !== null ? +interpTime.toFixed(2) : null,
      speedKmh: obsSpeed,
      lapAh: obsAh,
      segAh,
      segFrom,
      totalAh,
      socPct: null,
      isObservedAh: obsAh !== null,
      isObservedSpeed: obsSpeed !== null,
    };
  });

  // Sample dense track-following telemetry up to endDistM
  const telemetry = [];
  if (hasData && (ahKnots.length > 1 || speedKnots.length > 0 || timeKnots.length > 1)) {
    const distList = BASE_SAMPLE_DISTANCES.filter(d => d <= endDistM);
    if (endDistM > 0 && distList[distList.length - 1] !== endDistM) {
      distList.push(endDistM);
    }
    for (const d of distList) {
      const geo = sampleCourseGeometry(d);
      const lapAhVal = ahKnots.length > 1 ? interpolateKnots(ahKnots, d) : null;
      const speedVal = speedKnots.length > 0 ? interpolateKnots(speedKnots, d) : null;
      const timeVal = timeKnots.length > 1 ? interpolateKnots(timeKnots, d) : null;
      const rateVal = ahKnots.length > 1 ? lookupSegAhRate(ahKnots, d) : null;
      telemetry.push({
        d: Math.round(d),
        t: timeVal !== null ? +timeVal.toFixed(2) : null,
        elev: +geo.elev.toFixed(2),
        gradePct: +(geo.grade * 100).toFixed(2),
        x: geo.x,
        y: geo.y,
        speedKmh: speedVal !== null ? +speedVal.toFixed(1) : null,
        currentA: null,
        voltageV: null,
        powerW: null,
        lapAh: lapAhVal !== null ? +lapAhVal.toFixed(4) : null,
        usedAh: lapAhVal !== null && prevUsedAh !== null ? +(prevUsedAh + lapAhVal).toFixed(4) : null,
        socPct: null,
        segAhRate: rateVal !== null ? +rateVal.toFixed(4) : null,
      });
    }
  }

  // Average & max speed summary
  let avgSpeedKmh = null;
  if (lapTimeSec !== null && lapTimeSec > 0 && endDistM > 0) {
    avgSpeedKmh = +((endDistM / lapTimeSec) * 3.6).toFixed(2);
  } else if (speedKnots.length > 0) {
    avgSpeedKmh = +(speedKnots.reduce((s, k) => s + k.v, 0) / speedKnots.length).toFixed(1);
  }
  const maxSpeedKmh = speedKnots.length > 0
    ? Math.max(...speedKnots.map(k => k.v))
    : null;

  const endUsedAh = prevUsedAh !== null && lapAhTotal !== null
    ? +(prevUsedAh + lapAhTotal).toFixed(4)
    : null;

  return {
    lap: rawAttack.lap,
    kind: 'measured',
    hasData,
    finished,
    timeSec: finished ? lapTimeSec : null,
    elapsedSec: lapTimeSec,
    distM: endDistM,
    lapAh: lapAhTotal,
    targetAh: null,
    endUsedAh,
    endSocPct: null,
    energyWh: null,
    avgSpeedKmh,
    maxSpeedKmh,
    checkpoints,
    sectors,
    telemetry,
    timeSource,
    observedPoints: {
      speedKmh: speedKnots,
      lapAh: ahKnots.filter(k => k.d > 0),
      t: timeKnots.filter(k => k.d > 0),
    },
    capabilities: {
      speedKmh: speedKnots.length > 0,
      lapAh: ahKnots.length > 1,
      segAhRate: ahKnots.length > 1,
      currentA: false,
      voltageV: false,
      powerW: false,
      t: timeKnots.length > 1,
      socPct: false,
      sectors: sectors.some(s => s.sectorSec !== null),
    },
  };
}

export function adaptMeasuredRun(measuredRun) {
  if (!measuredRun) return null;

  let runningAh = 0;
  let ahTrackable = true;
  const attacks = [];

  for (let i = 0; i < 3; i++) {
    const rawAttack = measuredRun.attacks?.[i] || { lap: i + 1, finished: true, checkpoints: [], sectorTimes: [] };
    const adapted = buildMeasuredAttack(rawAttack, ahTrackable ? runningAh : null);
    if (adapted.lapAh !== null && ahTrackable) {
      runningAh = +(runningAh + adapted.lapAh).toFixed(4);
    } else if (adapted.hasData) {
      ahTrackable = false;
    }
    attacks.push(adapted);
  }

  const enteredAttacks = attacks.filter(a => a.hasData);
  const allFinished = enteredAttacks.length > 0 && attacks.every(a => a.finished);
  const allHaveTime = attacks.every(a => a.finished && a.timeSec !== null);
  const totalSec = allHaveTime
    ? +attacks.reduce((sum, a) => sum + a.timeSec, 0).toFixed(3)
    : null;

  let totalStr;
  if (allHaveTime) {
    totalStr = formatTime(totalSec);
  } else {
    const failIdx = attacks.findIndex(a => !a.finished);
    if (failIdx >= 0) {
      totalStr = `未完走 (${LAP_ORD[failIdx]} ${attacks[failIdx].distM}m)`;
    } else {
      const timed = attacks.filter(a => a.timeSec !== null);
      if (timed.length > 0) {
        const sumPart = timed.reduce((s, a) => s + a.timeSec, 0);
        totalStr = `${formatTime(sumPart)} (${timed.length}周計)`;
      } else {
        totalStr = 'タイム未入力';
      }
    }
  }

  const lapAhs = attacks.map(a => a.lapAh).filter(v => v !== null);
  const totalUsedAh = lapAhs.length > 0 ? +lapAhs.reduce((s, v) => s + v, 0).toFixed(4) : null;

  const timedDist = attacks.reduce((s, a) => s + (a.timeSec ? a.distM : 0), 0);
  const timedSec = attacks.reduce((s, a) => s + (a.timeSec || 0), 0);
  let avgSpeedKmh = null;
  if (timedSec > 0 && timedDist > 0) {
    avgSpeedKmh = +((timedDist / timedSec) * 3.6).toFixed(2);
  } else {
    const speedVals = attacks.map(a => a.avgSpeedKmh).filter(v => v !== null);
    if (speedVals.length > 0) {
      avgSpeedKmh = +(speedVals.reduce((s, v) => s + v, 0) / speedVals.length).toFixed(1);
    }
  }

  const topo = measuredRun.batteryConfig ? getBatteryTopology(measuredRun.batteryConfig) : null;
  const condParts = ['実測データ'];
  if (measuredRun.batteryConfig) condParts.push(measuredRun.batteryConfig);
  if (measuredRun.note) condParts.push(measuredRun.note);

  return {
    kind: 'measured',
    id: measuredRun.id,
    name: measuredRun.name,
    note: measuredRun.note || '',
    conditionSummary: condParts.join(' / '),
    batteryConfig: measuredRun.batteryConfig || '',
    topology: topo,
    totalMassKg: null,
    packCapAh: null,
    allFinished,
    totalSec,
    totalStr,
    totalUsedAh,
    finalSocPct: null,
    totalEnergyWh: null,
    avgSpeedKmh,
    params: null,
    attacks,
  };
}
