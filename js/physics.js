// KV-Moto Physics Engine (Suzuka 5,807m, 3 Attacks, Panasonic eneloop BK-3MCD x40, no regen)
// Models both gearless in-wheel direct-drive (DD) and single-stage gear-driven BLDC drivetrains,
// separating hardware efficiency from driver throttle/pacing efficiency.

import { COURSE_LENGTH_M, COURSE_POINTS, CHECKPOINTS } from './course-data.js';

const G = 9.80665;
const REF_TEMP_C = 20;
const REF_AIR_DENSITY = 1.20; // kg/m^3 at 20°C (matches Kindai Kosen CFD condition)
const INCH_TO_M = 0.0254;
const DD_BASE_SPEED_MS = 13.5; // ~48.6 km/h nominal no-load wheel speed for DD

export const DRIVE_TYPES = {
  dd: { id: 'dd', label: 'インホイールDD' },
  gear: { id: 'gear', label: 'ギア駆動' },
};

export const ROAD_CONDITIONS = {
  dry: { id: 'dry', label: 'ドライ', crrMult: 1.00 },
  damp: { id: 'damp', label: 'セミウェット', crrMult: 1.10 },
  wet: { id: 'wet', label: 'ウェット', crrMult: 1.20 },
};

export const WEATHER_PRESETS = {
  standard: { id: 'standard', label: '標準 (20℃・ドライ)', ambientTempC: 20, roadCondition: 'dry' },
  race_2025: { id: 'race_2025', label: '2025大会 (13℃・ウェット)', ambientTempC: 13, roadCondition: 'wet' },
  race_2026: { id: 'race_2026', label: '2026大会 (8℃・ウェット)', ambientTempC: 8, roadCondition: 'wet' },
};

// Resolve effective air density, rolling resistance, and battery internal resistance
// from ambient temperature and road surface condition (reference: 20°C, dry).
export function resolveEnvironment(params) {
  const rawTemp = Number(params.ambientTempC);
  const tempC = Number.isFinite(rawTemp) ? Math.max(-5, Math.min(45, rawTemp)) : REF_TEMP_C;
  const road = ROAD_CONDITIONS[params.roadCondition] || ROAD_CONDITIONS.dry;

  // Ideal gas law (constant pressure): rho(T) = rho_ref * (T_ref_K / T_K)
  const airDensity = REF_AIR_DENSITY * ((273.15 + REF_TEMP_C) / (273.15 + tempC));

  // ISO 28580 temperature correction (K = 0.008 / °C) combined with wet-road multiplier
  const crrTempMult = 1 / (1 + 0.008 * (tempC - REF_TEMP_C));
  const crrMult = crrTempMult * road.crrMult;
  const effCrr = params.crr * crrMult;

  // Ni-MH internal resistance rises at low temperatures (voltage sag naturally reduces usable energy)
  const cellOhmMult = Math.max(0.75, Math.exp(0.025 * (REF_TEMP_C - tempC)));
  const effCellInternalOhm = params.cellInternalOhm * cellOhmMult;

  return {
    tempC,
    road,
    airDensity,
    crrTempMult,
    crrMult,
    effCrr,
    cellOhmMult,
    effCellInternalOhm,
  };
}

// Interpolate course elevation, grade, and 2D coordinates at distance d [m]
function sampleCourse(d) {
  const clamped = Math.max(0, Math.min(COURSE_LENGTH_M, d));
  const pts = COURSE_POINTS;
  const n = pts.length;
  let i = Math.min(n - 2, Math.floor(clamped / 25));
  while (i > 0 && pts[i][0] > clamped) i--;
  while (i < n - 2 && pts[i + 1][0] < clamped) i++;

  const p0 = pts[i];
  const p1 = pts[i + 1];
  const ds = Math.max(1e-6, p1[0] - p0[0]);
  const t = (clamped - p0[0]) / ds;
  const elev = p0[1] + (p1[1] - p0[1]) * t;
  const x = p0[2] + (p1[2] - p0[2]) * t;
  const y = p0[3] + (p1[3] - p0[3]) * t;

  const iPrev = Math.max(0, i - 1);
  const iNext = Math.min(n - 1, i + 1);
  const grade = (pts[iNext][1] - pts[iPrev][1]) / Math.max(1, pts[iNext][0] - pts[iPrev][0]);

  return { d: clamped, elev, grade, x, y };
}

// Panasonic eneloop BK-3MC series (BK-3MCD / BK-3MCC) single-cell 0A OCV vs SOC (0..1)
// Reconstructed from Panasonic official discharge curves (400mA..6000mA) with rDC ~ 27mOhm.
function cellVoc(soc) {
  const s = Math.max(0, Math.min(1, soc));
  const table = [
    [0.00, 1.00],
    [0.05, 1.12],
    [0.13, 1.195],
    [0.23, 1.235],
    [0.40, 1.260],
    [0.60, 1.275],
    [0.80, 1.285],
    [0.90, 1.305],
    [0.95, 1.345],
    [1.00, 1.430],
  ];
  for (let i = 0; i < table.length - 1; i++) {
    const [s0, v0] = table[i];
    const [s1, v1] = table[i + 1];
    if (s <= s1) {
      const t = (s - s0) / (s1 - s0);
      return v0 + (v1 - v0) * t;
    }
  }
  return 1.43;
}

// Internal resistance rises steeply near depletion
function cellResistance(baseOhm, soc) {
  const s = Math.max(0, Math.min(1, soc));
  if (s > 0.16) return baseOhm;
  return baseOhm * (1 + 2.2 * Math.pow((0.16 - s) / 0.16, 2));
}

export function getBatteryTopology(config) {
  if (config === '20S2P') {
    return { series: 20, parallel: 2, label: '20直×2並列 (公称24V)' };
  }
  return { series: 40, parallel: 1, label: '40直列 (公称48V)' };
}

// Resolve drivetrain geometry, effective mechanical efficiency, and no-load wheel speed.
// When voc is omitted, motorRefVolt is used to compute the reference no-load speed for display.
export function resolveDrivetrain(params, voc = null) {
  const isGear = params.driveType === 'gear';
  const wheelTeeth = Math.max(1, Number(params.wheelTeeth) || 180);
  const motorTeeth = Math.max(1, Number(params.motorTeeth) || 21);
  const gearRatio = isGear ? wheelTeeth / motorTeeth : 1;
  const gearEff = isGear ? Math.max(0.5, Math.min(1.0, Number(params.gearEff) || 0.95)) : 1.0;
  const mechEff = params.driveEff * gearEff;
  const tireDiameterInch = Math.max(8, Number(params.tireDiameterInch) || 20);
  const tireDiameterM = tireDiameterInch * INCH_TO_M;
  const wheelCircumM = Math.PI * tireDiameterM;

  let noLoadSpeedMs = DD_BASE_SPEED_MS;
  if (isGear) {
    const refRpm = Math.max(100, Number(params.motorNoLoadRpm) || 3790);
    const refVolt = Math.max(5, Number(params.motorRefVolt) || 52);
    const vSupply = voc !== null ? voc : refVolt;
    const motorRpm = refRpm * (vSupply / refVolt);
    const wheelRpm = motorRpm / gearRatio;
    noLoadSpeedMs = Math.max(1.0, (wheelRpm / 60) * wheelCircumM);
  }

  return {
    isGear,
    driveType: isGear ? 'gear' : 'dd',
    label: isGear ? DRIVE_TYPES.gear.label : DRIVE_TYPES.dd.label,
    wheelTeeth,
    motorTeeth,
    gearRatio,
    gearEff,
    mechEff,
    tireDiameterInch,
    tireDiameterM,
    noLoadSpeedMs,
    noLoadSpeedKmh: noLoadSpeedMs * 3.6,
  };
}

export const DEFAULT_PARAMS = {
  presetId: 'ev_2026',
  officialResultId: 'ev_2026', // 比較対象の公式実績ID (null/'' で比較なし)
  vehicleMassKg: 14.0,       // 車体重量 [kg] (2026年 EV部 実測)
  riderMassKg: 58.0,         // ドライバー重量 [kg] (2026年 EV部 実測)
  batteryConfig: '40S1P',    // '40S1P' | '20S2P'
  cellCapacityMah: 2050,     // BK-3MCD (min. 2000mAh / Typical ~2050mAh) [mAh]
  cellInternalOhm: 0.028,    // 20℃基準セル内部抵抗 [Ω/cell] (25℃: ~27mΩ, 13℃: ~33mΩ, 8℃: ~38mΩ)
  wireOhm: 0.18,             // 電池ホルダー接点・配線・コントローラ等価抵抗 [Ω]
  motorOhm: 0.12,            // モーター巻線抵抗 [Ω]
  driveType: 'dd',           // 'dd' (インホイールDD) | 'gear' (ギア駆動)
  wheelTeeth: 180,           // タイヤ側ギア歯数 [T] (ギア駆動時)
  motorTeeth: 21,            // モーター側ギア歯数 [T] (ギア駆動時: 15〜25T)
  gearEff: 0.95,             // ギア伝達効率 [-] (平歯車1段目安: 0.95, DD時は1.0扱い)
  tireDiameterInch: 20,      // タイヤ外径 [inch]
  motorNoLoadRpm: 3790,      // ギア駆動モーター無負荷回転数 [rpm]
  motorRefVolt: 52,          // 無負荷回転数の基準電圧 [V]
  driveEff: 0.90,            // モーター単体効率 (銅損除く磁気/機械効率) [-]
  driverEff: 0.80,           // 運転・出力調整効率 (1.00=熟練最適, ~0.80=初心者操作ロス) [-]
  cda: 0.140,                // 空気抵抗 CdA [m^2] (曲面A: 0.140 / 平板: 0.154)
  crr: 0.0028,               // 20℃・ドライ基準 転がり抵抗 Crr (IRC 20inch エコランタイヤ実路目安) [-]
  ambientTempC: 20,          // 気温 [℃] (デフォルト: 20℃)
  roadCondition: 'dry',      // 路面状況 ('dry' | 'damp' | 'wet')
  maxPowerW: 600,            // 最大電気出力上限 [W] (ミツバキット定格300W/最大1400W)
  maxCurrentA: 20,           // コントローラ最大電流上限 [A]
  windMs: 0.0,               // 風速 (+: 向かい風, -: 追い風) [m/s]
  coastDownhillGrade: -0.012,// 下り惰性切替勾配 (回生ブレーキなし)
  targetAhLaps: [0.66, 0.66, 0.66], // 各周の目標消費電流量 (40S1P: 0.66Ah/周, 20S2P: 1.32Ah/周)
};

// Baseline presets grounded in real 2026 EV team specs + MITSUBA in-wheel DD + BK-3MCD.
// Year-over-year differences within the same team are represented primarily by mass
// (and 20S2P vs 40S1P for mono_2025).
export const TEAM_PRESETS = {
  ev_2026: {
    ...DEFAULT_PARAMS,
    presetId: 'ev_2026',
    vehicleMassKg: 14.0,
    riderMassKg: 58.0,
    batteryConfig: '40S1P',
    cellCapacityMah: 2050,
    cellInternalOhm: 0.028,
    wireOhm: 0.18,
    motorOhm: 0.12,
    driveEff: 0.90,
    driverEff: 0.80,
    cda: 0.140,
    crr: 0.0028,
    targetAhLaps: [0.66, 0.66, 0.66],
  },
  ev_2025: {
    ...DEFAULT_PARAMS,
    presetId: 'ev_2025',
    vehicleMassKg: 20.5,
    riderMassKg: 58.0,
    batteryConfig: '40S1P',
    cellCapacityMah: 2050,
    cellInternalOhm: 0.028,
    wireOhm: 0.18,
    motorOhm: 0.12,
    driveEff: 0.90,
    driverEff: 0.80,
    cda: 0.140,
    crr: 0.0028,
    targetAhLaps: [0.66, 0.66, 0.66],
  },
  mono_2026: {
    ...DEFAULT_PARAMS,
    presetId: 'mono_2026',
    vehicleMassKg: 20.0,
    riderMassKg: 58.0,
    batteryConfig: '40S1P',
    cellCapacityMah: 2050,
    cellInternalOhm: 0.028,
    wireOhm: 0.20,
    motorOhm: 0.14,
    driveEff: 0.89,
    driverEff: 0.785,
    cda: 0.165,
    crr: 0.0032,
    targetAhLaps: [0.66, 0.66, 0.66],
  },
  mono_2025: {
    ...DEFAULT_PARAMS,
    presetId: 'mono_2025',
    vehicleMassKg: 20.0,
    riderMassKg: 58.0,
    batteryConfig: '20S2P',
    cellCapacityMah: 2050,
    cellInternalOhm: 0.028,
    wireOhm: 0.14,
    motorOhm: 0.05,
    driveEff: 0.89,
    driverEff: 0.88,
    cda: 0.165,
    crr: 0.0032,
    maxCurrentA: 38,
    targetAhLaps: [1.56, 1.32, 1.32],
  },
};

// Solve pack current I required to deliver mechanical wheel power P_wheel_req [W]
// Direct-drive BLDC model:
//   V_term = Voc - I * R_batt
//   P_loss_drive = I^2 * (R_wire + R_motor / duty^2)
//   P_wheel = (driveEff * driverEff) * (V_term * I - P_loss_drive)
function solveCurrentForWheelPower(pWheelReq, voc, rTot, effTotal, iMax) {
  if (pWheelReq <= 0 || voc <= 0.5) return 0;
  const pElecReq = pWheelReq / Math.max(0.1, effTotal);
  const maxDeliverable = (voc * voc) / (4 * rTot);
  if (pElecReq >= maxDeliverable) {
    return Math.min(iMax, voc / (2 * rTot));
  }
  const disc = Math.sqrt(Math.max(0, voc * voc - 4 * rTot * pElecReq));
  const iSol = (voc - disc) / (2 * rTot);
  return Math.max(0, Math.min(iMax, iSol));
}

// Simulate a single lap targeting cruise speed vTarget [m/s] (coasting downhill, no regen).
function simulateLapWithCruise(params, startUsedAh, vTarget, recordTelemetry = false) {
  const topo = getBatteryTopology(params.batteryConfig);
  const env = resolveEnvironment(params);
  const drivetrainRef = resolveDrivetrain(params);
  const packCapAh = (params.cellCapacityMah / 1000) * topo.parallel;
  const totalMass = Math.max(20, params.vehicleMassKg + params.riderMassKg);
  const effMass = totalMass * 1.03;
  const cutoffV = 0.96 * topo.series;
  const effTotal = Math.max(0.2, drivetrainRef.mechEff * params.driverEff);
  const minDuty = drivetrainRef.isGear ? 0.35 : 0.40;

  const dt = 0.5;
  const maxTime = 2400;

  let d = 0;
  let v = 0.0;
  let t = 0;
  let usedAh = startUsedAh;
  let energyWh = 0;
  let maxSpeedMs = 0;
  let depleted = false;
  let lowSpeedSec = 0;

  const telemetry = recordTelemetry ? [] : null;
  let nextSampleD = 0;

  // Checkpoint tracking (7 cyan driver reporting points)
  const cpRecords = recordTelemetry
    ? CHECKPOINTS.map(cp => ({
        post: cp.post,
        short: cp.short,
        name: cp.name,
        d: cp.d,
        elev: cp.elev,
        reached: false,
        timeSec: null,
        speedKmh: null,
        lapAh: null,
        segAh: null,
        totalAh: null,
        socPct: null,
      }))
    : null;
  let nextCpIdx = 0;
  let prevCpLapAh = 0;

  while (d < COURSE_LENGTH_M && t < maxTime) {
    const pt = sampleCourse(d);
    const soc = Math.max(0, 1 - usedAh / packCapAh);
    const voc = topo.series * cellVoc(soc);
    const rBatt = (topo.series / topo.parallel) * cellResistance(env.effCellInternalOhm, soc);

    // No-load wheel speed at current battery voltage determines PWM duty and gear speed ceiling
    const vBase = drivetrainRef.isGear ? resolveDrivetrain(params, voc).noLoadSpeedMs : DD_BASE_SPEED_MS;
    const duty = Math.max(minDuty, Math.min(1.0, v / vBase));
    const rDrive = params.wireOhm + params.motorOhm / (duty * duty);
    const rTot = rBatt + rDrive;

    const cosT = 1 / Math.sqrt(1 + pt.grade * pt.grade);
    const sinT = pt.grade * cosT;
    const fRoll = env.effCrr * totalMass * G * cosT;
    const fGrade = totalMass * G * sinT;
    const vRel = v + params.windMs;
    const fAero = 0.5 * env.airDensity * params.cda * vRel * Math.abs(vRel);
    const fResist = fRoll + fGrade + fAero;

    const uphillRelax = pt.grade > 0.015 ? Math.max(0.58, 1 - (pt.grade - 0.015) * 6.0) : 1.0;
    const vRef = vTarget * uphillRelax;

    let iPack = 0;
    const speedLimitedByMotor = drivetrainRef.isGear && v >= vBase * 0.995;
    const shouldCoast =
      speedLimitedByMotor ||
      (pt.grade <= params.coastDownhillGrade && v >= vTarget * 0.72) ||
      v >= vRef + 0.15;

    if (!depleted && !shouldCoast) {
      const desiredAccel = Math.min(0.65, Math.max(0, (vRef - v) * 0.45));
      const fReq = Math.max(0, fResist + effMass * desiredAccel);
      const maxTraction = 0.22 * totalMass * G;
      const fClamped = Math.min(fReq, maxTraction);
      const pWheelReq = fClamped * Math.max(1.5, v);

      const iByPower = params.maxPowerW / Math.max(8, voc * 0.88);
      const iMaxSafe = (voc - cutoffV) / Math.max(0.05, rBatt);
      const iMaxBackEmf = drivetrainRef.isGear
        ? (voc * Math.max(0, 1 - v / vBase)) / Math.max(0.05, rBatt + params.wireOhm + params.motorOhm)
        : Infinity;
      if (soc <= 0.002 || iMaxSafe <= 0.25) {
        depleted = true;
        iPack = 0;
      } else {
        const iCap = Math.min(params.maxCurrentA, iByPower, iMaxSafe, iMaxBackEmf);
        iPack = solveCurrentForWheelPower(pWheelReq, voc, rTot, effTotal, iCap);
      }
    }

    const vTerm = Math.max(0, voc - iPack * rBatt);
    const pBatt = vTerm * iPack;
    const pNetElec = Math.max(0, pBatt - iPack * iPack * rDrive);
    const pWheel = pNetElec * effTotal;
    const fDrive = iPack > 0 ? Math.min(0.22 * totalMass * G, pWheel / Math.max(1.5, v)) : 0;

    const fNet = fDrive - fResist;
    const a = fNet / effMass;
    let vNext = Math.max(0, v + a * dt);

    if (vNext < 0.35 && d > 20) {
      lowSpeedSec += dt;
      if (lowSpeedSec >= 8) {
        depleted = true;
        break;
      }
    } else {
      lowSpeedSec = 0;
    }

    const prevD = d;
    const prevT = t;
    const prevUsedAh = usedAh;
    const prevV = v;
    const vAvg = 0.5 * (v + vNext);
    const ds = vAvg * dt;

    let stepDt = dt;
    if (d + ds >= COURSE_LENGTH_M && ds > 1e-6) {
      stepDt = dt * ((COURSE_LENGTH_M - d) / ds);
      d = COURSE_LENGTH_M;
    } else {
      d += ds;
    }

    t += stepDt;
    const dAh = (iPack * stepDt) / 3600;
    usedAh += dAh;
    energyWh += (pBatt * stepDt) / 3600;
    v = vNext;
    if (v > maxSpeedMs) maxSpeedMs = v;

    if (usedAh >= packCapAh) {
      usedAh = packCapAh;
      depleted = true;
    }

    // Interpolate exact passage at any cyan checkpoint crossed in this step
    if (cpRecords) {
      while (nextCpIdx < cpRecords.length && d >= cpRecords[nextCpIdx].d - 1e-6) {
        const cp = cpRecords[nextCpIdx];
        const frac = d > prevD ? Math.max(0, Math.min(1, (cp.d - prevD) / (d - prevD))) : 1;
        const cpT = prevT + (t - prevT) * frac;
        const cpUsedAh = prevUsedAh + (usedAh - prevUsedAh) * frac;
        const cpLapAh = cpUsedAh - startUsedAh;
        const cpV = prevV + (v - prevV) * frac;
        cp.reached = true;
        cp.timeSec = +cpT.toFixed(2);
        cp.speedKmh = +(cpV * 3.6).toFixed(1);
        cp.lapAh = +cpLapAh.toFixed(4);
        cp.segAh = +(cpLapAh - prevCpLapAh).toFixed(4);
        cp.totalAh = +cpUsedAh.toFixed(4);
        cp.socPct = +(Math.max(0, 1 - cpUsedAh / packCapAh) * 100).toFixed(1);
        prevCpLapAh = cpLapAh;
        nextCpIdx++;
      }
    }

    if (recordTelemetry && (d >= nextSampleD || d >= COURSE_LENGTH_M)) {
      telemetry.push({
        d: Math.round(d),
        elev: pt.elev,
        gradePct: +(pt.grade * 100).toFixed(2),
        x: pt.x,
        y: pt.y,
        speedKmh: +(v * 3.6).toFixed(1),
        currentA: +iPack.toFixed(2),
        voltageV: +vTerm.toFixed(2),
        powerW: +pBatt.toFixed(1),
        usedAh: +usedAh.toFixed(4),
        socPct: +(Math.max(0, 1 - usedAh / packCapAh) * 100).toFixed(1),
      });
      nextSampleD += 50;
    }
  }

  const finished = d >= COURSE_LENGTH_M - 0.5;
  return {
    finished,
    timeSec: finished ? +t.toFixed(3) : null,
    elapsedSec: +t.toFixed(3),
    distM: finished ? COURSE_LENGTH_M : Math.round(d),
    lapAh: +(usedAh - startUsedAh).toFixed(4),
    endUsedAh: +usedAh.toFixed(4),
    endSocPct: +(Math.max(0, 1 - usedAh / packCapAh) * 100).toFixed(1),
    energyWh: +energyWh.toFixed(2),
    avgSpeedKmh: t > 0 ? +((d / t) * 3.6).toFixed(2) : 0,
    maxSpeedKmh: +(maxSpeedMs * 3.6).toFixed(2),
    targetCruiseKmh: +(vTarget * 3.6).toFixed(1),
    checkpoints: cpRecords,
    telemetry,
  };
}

function solveLapForTargetAh(params, startUsedAh, targetAh, recordTelemetry = true) {
  const topo = getBatteryTopology(params.batteryConfig);
  const packCapAh = (params.cellCapacityMah / 1000) * topo.parallel;
  const remAh = Math.max(0, packCapAh - startUsedAh);

  if (remAh < 0.02) {
    return simulateLapWithCruise(params, startUsedAh, 4.0, recordTelemetry);
  }

  const vMin = 3.5;
  const vMax = 18.0;

  const minProbe = simulateLapWithCruise(params, startUsedAh, vMin, false);
  if (!minProbe.finished) {
    return simulateLapWithCruise(params, startUsedAh, vMin + 1.5, recordTelemetry);
  }

  if (targetAh > remAh + 0.015) {
    const virtualParams = { ...params, cellCapacityMah: params.cellCapacityMah * 3 };
    let lo = vMin;
    let hi = vMax;
    for (let iter = 0; iter < 14; iter++) {
      const mid = 0.5 * (lo + hi);
      const r = simulateLapWithCruise(virtualParams, startUsedAh, mid, false);
      if (!r.finished || r.lapAh > targetAh) hi = mid;
      else lo = mid;
    }
    return simulateLapWithCruise(params, startUsedAh, 0.5 * (lo + hi), recordTelemetry);
  }

  const desiredAh = Math.min(targetAh, remAh * 0.998);
  if (minProbe.lapAh >= desiredAh) {
    return simulateLapWithCruise(params, startUsedAh, vMin, recordTelemetry);
  }

  let lo = vMin;
  let hi = vMax;
  let bestV = vMin;
  for (let iter = 0; iter < 15; iter++) {
    const mid = 0.5 * (lo + hi);
    const r = simulateLapWithCruise(params, startUsedAh, mid, false);
    if (!r.finished || r.lapAh > desiredAh) {
      hi = mid;
    } else {
      bestV = mid;
      lo = mid;
    }
  }

  return simulateLapWithCruise(params, startUsedAh, bestV, recordTelemetry);
}

export function simulateRace(inputParams, options = {}) {
  const params = { ...DEFAULT_PARAMS, ...inputParams };
  const recordTelemetry = options.recordTelemetry !== false;
  const topo = getBatteryTopology(params.batteryConfig);
  const packCapAh = (params.cellCapacityMah / 1000) * topo.parallel;

  let usedAh = 0;
  const attacks = [];
  let allFinished = true;
  let totalSec = 0;
  let totalEnergyWh = 0;

  for (let lap = 0; lap < 3; lap++) {
    const targetAh = params.targetAhLaps[lap] ?? 0.66 * topo.parallel;
    const res = solveLapForTargetAh(params, usedAh, targetAh, recordTelemetry);
    attacks.push({ lap: lap + 1, targetAh: +targetAh.toFixed(3), ...res });
    usedAh = res.endUsedAh;
    totalEnergyWh += res.energyWh;
    if (res.finished) {
      totalSec += res.timeSec;
    } else {
      allFinished = false;
    }
  }

  const totalDistM = attacks.reduce((s, a) => s + a.distM, 0);
  const totalElapsedSec = attacks.reduce((s, a) => s + a.elapsedSec, 0);

  let totalStr;
  if (allFinished) {
    totalStr = formatTime(totalSec);
  } else {
    const failIdx = attacks.findIndex(a => !a.finished);
    const ord = ['1st', '2nd', '3rd'][failIdx] || `${failIdx + 1}`;
    totalStr = `未完走 (${ord} ${attacks[failIdx].distM}m)`;
  }

  return {
    params,
    environment: resolveEnvironment(params),
    drivetrain: resolveDrivetrain(params),
    topology: topo,
    packCapAh: +packCapAh.toFixed(3),
    totalMassKg: +(params.vehicleMassKg + params.riderMassKg).toFixed(1),
    allFinished,
    totalSec: allFinished ? +totalSec.toFixed(3) : null,
    totalStr,
    totalUsedAh: +usedAh.toFixed(4),
    finalSocPct: +(Math.max(0, 1 - usedAh / packCapAh) * 100).toFixed(1),
    totalEnergyWh: +totalEnergyWh.toFixed(2),
    avgSpeedKmh: totalElapsedSec > 0 ? +((totalDistM / totalElapsedSec) * 3.6).toFixed(2) : 0,
    attacks,
  };
}

export function runWeightSweep(baseParams, deltas = [-10, -8, -6, -4, -2, 0, 2, 4, 6, 8, 10, 12, 15]) {
  const results = [];
  for (const delta of deltas) {
    const newVehMass = Math.max(6, baseParams.vehicleMassKg + delta);
    const p = { ...baseParams, vehicleMassKg: newVehMass };
    const sim = simulateRace(p, { recordTelemetry: false });
    results.push({
      deltaKg: delta,
      vehicleMassKg: +newVehMass.toFixed(1),
      totalMassKg: sim.totalMassKg,
      allFinished: sim.allFinished,
      totalSec: sim.totalSec,
      totalStr: sim.totalStr,
      lapTimes: sim.attacks.map(a => (a.finished ? a.timeSec : null)),
      finalSocPct: sim.finalSocPct,
      lastDistM: sim.attacks[2].distM,
    });
  }

  const base = results.find(r => r.deltaKg === 0);
  const minus = results.find(r => r.deltaKg === -2 && r.allFinished);
  const plus = results.find(r => r.deltaKg === 2 && r.allFinished);
  let secPerKg = null;
  if (minus && plus) {
    secPerKg = +((plus.totalSec - minus.totalSec) / 4).toFixed(2);
  } else if (base && base.allFinished && minus) {
    secPerKg = +((base.totalSec - minus.totalSec) / 2).toFixed(2);
  } else if (base && base.allFinished && plus) {
    secPerKg = +((plus.totalSec - base.totalSec) / 2).toFixed(2);
  }

  return { points: results, secPerKg };
}

export function formatTime(sec) {
  if (sec === null || sec === undefined || Number.isNaN(sec)) return '---';
  const sign = sec < 0 ? '-' : '';
  const abs = Math.abs(sec);
  const mins = Math.floor(abs / 60);
  const rem = abs - mins * 60;
  const whole = Math.floor(rem);
  const ms = Math.round((rem - whole) * 1000);
  const secStr = String(whole).padStart(2, '0');
  const msStr = String(ms === 1000 ? 999 : ms).padStart(3, '0');
  return `${sign}${mins}'${secStr}.${msStr}`;
}

export function formatDelta(diffSec) {
  if (diffSec === null || diffSec === undefined || Number.isNaN(diffSec)) return '---';
  const sign = diffSec >= 0 ? '+' : '-';
  const abs = Math.abs(diffSec);
  if (abs >= 60) {
    const m = Math.floor(abs / 60);
    const s = (abs - m * 60).toFixed(1).padStart(4, '0');
    return `${sign}${m}分${s}秒`;
  }
  return `${sign}${abs.toFixed(2)}秒`;
}
