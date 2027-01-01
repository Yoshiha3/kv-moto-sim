// Feature module: Left-panel parameter controls, hints, and preset CRUD UI.
// Uses declarative binding tables to eliminate duplicated DOM sync & input handler boilerplate.

import { OFFICIAL_RESULTS } from '../course-data.js';
import {
  ROAD_CONDITIONS,
  WEATHER_PRESETS,
  resolveEnvironment,
  resolveDrivetrain,
  getBatteryTopology,
} from '../physics.js';
import {
  listPresets,
  getPresetById,
  createCustomPreset,
  updateCustomPreset,
  deleteCustomPreset,
} from '../presets.js';

const $ = id => document.getElementById(id);

const SLIDER_BINDINGS = [
  { rangeId: 'rng-vehicle-mass', numId: 'num-vehicle-mass', key: 'vehicleMassKg', fromUi: v => Math.max(5, v) },
  { rangeId: 'rng-rider-mass', numId: 'num-rider-mass', key: 'riderMassKg', fromUi: v => Math.max(20, v) },
  { rangeId: 'rng-motor-teeth', numId: 'num-motor-teeth', key: 'motorTeeth', rangeClamp: [15, 25], fromUi: v => Math.max(8, Math.round(v)) },
  { rangeId: 'rng-temp', numId: 'num-temp', key: 'ambientTempC', rangeClamp: [0, 35], fromUi: v => Math.max(-5, Math.min(45, v)) },
  { rangeId: 'rng-driver-eff', numId: 'num-driver-eff', key: 'driverEff', toUi: v => +(v * 100).toFixed(1), fromUi: v => Math.min(1.0, Math.max(0.5, v / 100)) },
  { rangeId: 'rng-cda', numId: 'num-cda', key: 'cda', fromUi: v => Math.max(0.05, v) },
  { rangeId: 'rng-crr', numId: 'num-crr', key: 'crr', fromUi: v => Math.max(0.001, v) },
  { rangeId: 'rng-eff', numId: 'num-eff', key: 'driveEff', toUi: v => Math.round(v * 100), fromUi: v => Math.min(0.98, Math.max(0.3, v / 100)) },
];

const NUMBER_BINDINGS = [
  { numId: 'num-wheel-teeth', key: 'wheelTeeth', minValid: 20, fromUi: v => Math.round(v) },
  { numId: 'num-gear-eff', key: 'gearEff', minValid: 50, toUi: v => +(v * 100).toFixed(1), fromUi: v => Math.min(1.0, Math.max(0.5, v / 100)) },
  { numId: 'num-tire-inch', key: 'tireDiameterInch', minValid: 8 },
  { numId: 'num-motor-rpm', key: 'motorNoLoadRpm', minValid: 100 },
  { numId: 'num-motor-ref-v', key: 'motorRefVolt', minValid: 5 },
  { numId: 'num-motor-ohm', key: 'motorOhm', minValid: 0 },
  { numId: 'num-wire-ohm', key: 'wireOhm', minValid: 0 },
  { numId: 'num-cell-mah', key: 'cellCapacityMah', minValid: 500 },
  { numId: 'num-cell-mohm', key: 'cellInternalOhm', minValid: 1, toUi: v => Math.round(v * 1000), fromUi: v => v / 1000 },
  { numId: 'num-max-a', key: 'maxCurrentA', minValid: 3 },
  { numId: 'num-max-w', key: 'maxPowerW', minValid: 50 },
  { numId: 'num-wind', key: 'windMs' },
];

export function createControls({
  getParams,
  getActivePresetId,
  getOfficialResult,
  setParams,
  setActivePresetId,
  onParamsChanged,
  onPresetsChanged,
}) {
  let presetFeedback = '';

  function populateOfficialSelect() {
    const sel = $('select-official-result');
    sel.innerHTML = '';
    const noneOpt = document.createElement('option');
    noneOpt.value = '';
    noneOpt.textContent = '比較なし';
    sel.appendChild(noneOpt);
    for (const res of Object.values(OFFICIAL_RESULTS)) {
      const opt = document.createElement('option');
      opt.value = res.id;
      opt.textContent = res.label;
      sel.appendChild(opt);
    }
  }

  function renderPresetSelector() {
    const { defaults, custom } = listPresets();
    const sel = $('preset-select');
    sel.innerHTML = '';

    const defGroup = document.createElement('optgroup');
    defGroup.label = 'デフォルトプリセット';
    for (const p of defaults) {
      const opt = document.createElement('option');
      opt.value = p.id;
      opt.textContent = p.name;
      defGroup.appendChild(opt);
    }
    sel.appendChild(defGroup);

    if (custom.length) {
      const customGroup = document.createElement('optgroup');
      customGroup.label = 'カスタムプリセット';
      for (const p of custom) {
        const opt = document.createElement('option');
        opt.value = p.id;
        opt.textContent = p.name;
        customGroup.appendChild(opt);
      }
      sel.appendChild(customGroup);
    }

    const active = getPresetById(getActivePresetId()) || defaults[0];
    setActivePresetId(active.id);
    sel.value = active.id;

    const isCustom = !active.isDefault;
    $('btn-preset-overwrite').hidden = !isCustom;
    $('btn-preset-delete').hidden = !isCustom;

    if (presetFeedback) {
      $('preset-note').textContent = presetFeedback;
    } else {
      const off = getOfficialResult();
      const parts = [];
      if (active.note) parts.push(active.note);
      if (off) parts.push(`公式: ${off.totalStr}`);
      $('preset-note').textContent = parts.join(' / ');
    }
  }

  function updateHints() {
    const p = getParams();
    $('total-mass-display').textContent = (p.vehicleMassKg + p.riderMassKg).toFixed(1);

    const dt = resolveDrivetrain(p);
    $('gear-fields').hidden = !dt.isGear;
    $('gear-ratio-pill').hidden = !dt.isGear;
    if (dt.isGear) {
      $('gear-ratio-display').textContent = dt.gearRatio.toFixed(2);
      $('drivetrain-hint').textContent =
        `無負荷車速 ${dt.noLoadSpeedKmh.toFixed(1)} km/h (@${p.motorRefVolt}V) / 実効機械効率 ${(dt.mechEff * 100).toFixed(1)}%`;
    } else {
      $('drivetrain-hint').textContent =
        `ギアなし直結 / 実効機械効率 ${(dt.mechEff * 100).toFixed(1)}%`;
    }

    document.querySelectorAll('.weather-preset-btn[data-weather]').forEach(btn => {
      const preset = WEATHER_PRESETS[btn.dataset.weather];
      const matched =
        preset &&
        Math.abs(p.ambientTempC - preset.ambientTempC) < 1e-6 &&
        p.roadCondition === preset.roadCondition;
      btn.classList.toggle('active', Boolean(matched));
    });

    const env = resolveEnvironment(p);
    const crrPct = Math.round((env.crrMult - 1) * 100);
    const ohmPct = Math.round((env.cellOhmMult - 1) * 100);
    const fmtPct = v => (v === 0 ? '±0%' : `${v > 0 ? '+' : ''}${v}%`);
    $('env-effect-hint').textContent =
      `実効値: 空気密度 ${env.airDensity.toFixed(2)} kg/m³ / Crr ${env.effCrr.toFixed(4)} (${fmtPct(crrPct)}) / セル抵抗 ${Math.round(env.effCellInternalOhm * 1000)}mΩ (${fmtPct(ohmPct)})`;

    const topo = getBatteryTopology(p.batteryConfig);
    const packAh = ((p.cellCapacityMah / 1000) * topo.parallel).toFixed(2);
    const sumTarget = p.targetAhLaps.reduce((s, v) => s + v, 0).toFixed(2);
    $('pack-cap-hint').textContent =
      `${topo.label} / パック容量 ${packAh} Ah（3周目標計 ${sumTarget} Ah）`;
  }

  function syncFromParams({ clearFeedback = false } = {}) {
    if (clearFeedback) presetFeedback = '';
    const p = getParams();
    renderPresetSelector();

    for (const b of SLIDER_BINDINGS) {
      const uiVal = b.toUi ? b.toUi(p[b.key]) : p[b.key];
      $(b.numId).value = uiVal;
      $(b.rangeId).value = b.rangeClamp
        ? Math.max(b.rangeClamp[0], Math.min(b.rangeClamp[1], uiVal))
        : uiVal;
    }

    for (const b of NUMBER_BINDINGS) {
      $(b.numId).value = b.toUi ? b.toUi(p[b.key]) : p[b.key];
    }

    document.querySelectorAll('.seg-btn[data-drive]').forEach(btn => {
      btn.classList.toggle('active', btn.dataset.drive === p.driveType);
    });
    document.querySelectorAll('.seg-btn[data-road]').forEach(btn => {
      btn.classList.toggle('active', btn.dataset.road === p.roadCondition);
    });
    document.querySelectorAll('.seg-btn[data-batt]').forEach(btn => {
      btn.classList.toggle('active', btn.dataset.batt === p.batteryConfig);
    });

    $('num-ah-1').value = p.targetAhLaps[0];
    $('num-ah-2').value = p.targetAhLaps[1];
    $('num-ah-3').value = p.targetAhLaps[2];
    $('select-official-result').value = p.officialResultId || '';

    updateHints();
  }

  function init() {
    populateOfficialSelect();
    syncFromParams();

    // Preset selector & custom CRUD
    $('preset-select').addEventListener('change', e => {
      const preset = getPresetById(e.target.value);
      if (!preset) return;
      setActivePresetId(preset.id);
      setParams(preset.params);
      presetFeedback = '';
      $('preset-create-form').hidden = true;
      syncFromParams();
      onParamsChanged();
    });

    $('btn-preset-new-toggle').addEventListener('click', () => {
      const form = $('preset-create-form');
      form.hidden = !form.hidden;
      if (!form.hidden) {
        const current = getPresetById(getActivePresetId());
        $('input-preset-name').value = '';
        $('input-preset-note').value = '';
        $('input-preset-name').placeholder = current ? `例: ${current.name.slice(0, 14)} 改` : 'プリセット名';
        $('input-preset-name').focus();
      }
    });

    $('btn-preset-cancel-new').addEventListener('click', () => {
      $('preset-create-form').hidden = true;
    });

    $('btn-preset-save-new').addEventListener('click', () => {
      const name = $('input-preset-name').value.trim();
      const note = $('input-preset-note').value.trim();
      const { ok, preset } = createCustomPreset(name, getParams(), note);
      if (ok && preset) {
        setActivePresetId(preset.id);
        setParams(preset.params);
        presetFeedback = `「${preset.name}」をカスタムプリセットに保存しました`;
        $('preset-create-form').hidden = true;
        syncFromParams();
        onParamsChanged();
        onPresetsChanged?.();
      } else {
        presetFeedback = 'プリセットの保存に失敗しました（ブラウザ容量上限を確認してください）';
        renderPresetSelector();
      }
    });

    $('btn-preset-overwrite').addEventListener('click', () => {
      const { ok, preset } = updateCustomPreset(getActivePresetId(), getParams());
      if (ok && preset) {
        setParams(preset.params);
        presetFeedback = `「${preset.name}」を現在の設定で上書きしました`;
        renderPresetSelector();
        onPresetsChanged?.();
      }
    });

    $('btn-preset-delete').addEventListener('click', () => {
      const current = getPresetById(getActivePresetId());
      if (!current || current.isDefault) return;
      if (!window.confirm(`カスタムプリセット「${current.name}」を削除しますか？`)) return;
      const { ok } = deleteCustomPreset(current.id);
      if (ok) {
        const fallback = getPresetById('ev_2026');
        setActivePresetId(fallback.id);
        setParams(fallback.params);
        presetFeedback = `「${current.name}」を削除しました`;
        syncFromParams();
        onParamsChanged();
        onPresetsChanged?.();
      }
    });

    // Declarative slider + number bindings
    for (const b of SLIDER_BINDINGS) {
      const rng = $(b.rangeId);
      const num = $(b.numId);
      const apply = rawVal => {
        const v = parseFloat(rawVal);
        if (Number.isNaN(v)) return;
        getParams()[b.key] = b.fromUi ? b.fromUi(v) : v;
        onParamsChanged({ defer: true });
      };
      rng.addEventListener('input', () => {
        num.value = rng.value;
        apply(rng.value);
      });
      num.addEventListener('input', () => {
        const v = parseFloat(num.value);
        if (!Number.isNaN(v)) {
          rng.value = b.rangeClamp ? Math.max(b.rangeClamp[0], Math.min(b.rangeClamp[1], v)) : v;
        }
        apply(num.value);
      });
    }

    // Declarative numeric-only bindings
    for (const b of NUMBER_BINDINGS) {
      $(b.numId).addEventListener('input', e => {
        const v = parseFloat(e.target.value);
        if (Number.isNaN(v)) return;
        if (b.minValid !== undefined && v < b.minValid) return;
        getParams()[b.key] = b.fromUi ? b.fromUi(v) : v;
        onParamsChanged({ defer: true });
      });
    }

    // Segmented controls & quick buttons
    document.querySelectorAll('.seg-btn[data-drive]').forEach(btn => {
      btn.addEventListener('click', () => {
        const next = btn.dataset.drive;
        const p = getParams();
        if ((next !== 'dd' && next !== 'gear') || p.driveType === next) return;
        p.driveType = next;
        if (next === 'gear' && p.gearEff >= 0.999) {
          p.gearEff = 0.95;
        }
        syncFromParams();
        onParamsChanged();
      });
    });

    document.querySelectorAll('.weather-preset-btn[data-weather]').forEach(btn => {
      btn.addEventListener('click', () => {
        const preset = WEATHER_PRESETS[btn.dataset.weather];
        if (!preset) return;
        const p = getParams();
        p.ambientTempC = preset.ambientTempC;
        p.roadCondition = preset.roadCondition;
        syncFromParams();
        onParamsChanged();
      });
    });

    document.querySelectorAll('.seg-btn[data-road]').forEach(btn => {
      btn.addEventListener('click', () => {
        const next = btn.dataset.road;
        const p = getParams();
        if (!ROAD_CONDITIONS[next] || p.roadCondition === next) return;
        p.roadCondition = next;
        syncFromParams();
        onParamsChanged();
      });
    });

    document.querySelectorAll('.seg-btn[data-batt]').forEach(btn => {
      btn.addEventListener('click', () => {
        const next = btn.dataset.batt;
        const p = getParams();
        if (p.batteryConfig === next) return;
        const oldPar = getBatteryTopology(p.batteryConfig).parallel;
        const newPar = getBatteryTopology(next).parallel;
        const ratio = newPar / oldPar;
        p.batteryConfig = next;
        p.targetAhLaps = p.targetAhLaps.map(v => +(v * ratio).toFixed(2));
        p.maxCurrentA = Math.round(p.maxCurrentA * ratio);
        syncFromParams();
        onParamsChanged();
      });
    });

    $('btn-equal-ah').addEventListener('click', () => {
      const p = getParams();
      const par = getBatteryTopology(p.batteryConfig).parallel;
      const perLap = +(0.66 * par).toFixed(2);
      p.targetAhLaps = [perLap, perLap, perLap];
      syncFromParams();
      onParamsChanged();
    });

    ['num-ah-1', 'num-ah-2', 'num-ah-3'].forEach((id, idx) => {
      $(id).addEventListener('input', e => {
        const v = parseFloat(e.target.value);
        if (!Number.isNaN(v) && v > 0) {
          getParams().targetAhLaps[idx] = v;
          onParamsChanged({ defer: true });
        }
      });
    });

    $('btn-driver-beginner').addEventListener('click', () => {
      getParams().driverEff = 0.80;
      syncFromParams();
      onParamsChanged();
    });

    $('btn-driver-pro').addEventListener('click', () => {
      getParams().driverEff = 1.0;
      syncFromParams();
      onParamsChanged();
    });

    $('select-official-result').addEventListener('change', e => {
      getParams().officialResultId = e.target.value || '';
      presetFeedback = '';
      renderPresetSelector();
      onParamsChanged();
    });
  }

  return {
    init,
    syncFromParams,
    updateHints,
    refreshPresets: renderPresetSelector,
  };
}
