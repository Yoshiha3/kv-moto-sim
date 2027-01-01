import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  THEME_STORAGE_KEY,
  normalizeThemeMode,
  getNextThemeMode,
  resolveTheme,
  loadThemeMode,
  saveThemeMode,
  getResolvedTheme,
  applyTheme,
  initTheme,
} from '../js/theme.js';
import { CHART_THEMES, getChartTheme } from '../js/chart-core.js';
import { DEFAULT_PRESETS } from '../js/presets.js';
import { simulateRace } from '../js/physics.js';
import { drawTrackMap, drawTelemetryChart } from '../js/features/profile.js';
import { COMPARE_METRICS, drawCompareMetricChart } from '../js/features/compare.js';
import { runWeightSweep, drawWeightSweepChart } from '../js/features/weight.js';
import { drawSavedComparisonChart } from '../js/features/saved.js';
import { createMockCanvas, createMockLocalStorage } from './test-helpers.mjs';

function withMockBrowserEnv({ systemLight = false, quotaFail = false } = {}, fn) {
  const prevWindow = globalThis.window;
  const prevDocument = globalThis.document;

  const storage = createMockLocalStorage({ quotaFail });
  const listeners = new Set();
  let isLight = systemLight;

  const mediaQuery = {
    get matches() {
      return isLight;
    },
    addEventListener(type, cb) {
      if (type === 'change') listeners.add(cb);
    },
    removeEventListener(type, cb) {
      if (type === 'change') listeners.delete(cb);
    },
  };

  const docEl = { dataset: {}, style: {} };
  globalThis.window = {
    localStorage: storage,
    matchMedia(query) {
      assert.equal(query, '(prefers-color-scheme: light)');
      return mediaQuery;
    },
  };
  globalThis.document = { documentElement: docEl };

  const emitSystemLight = nextLight => {
    isLight = Boolean(nextLight);
    for (const cb of [...listeners]) {
      cb({ matches: isLight });
    }
  };

  try {
    return fn({ storage, docEl, emitSystemLight, listenerCount: () => listeners.size });
  } finally {
    if (prevWindow === undefined) delete globalThis.window;
    else globalThis.window = prevWindow;
    if (prevDocument === undefined) delete globalThis.document;
    else globalThis.document = prevDocument;
  }
}

describe('theme: mode normalization, resolution, and storage boundaries', () => {
  it('normalizes valid modes and falls back invalid inputs to auto', () => {
    assert.equal(normalizeThemeMode('auto'), 'auto');
    assert.equal(normalizeThemeMode('light'), 'light');
    assert.equal(normalizeThemeMode('dark'), 'dark');
    assert.equal(normalizeThemeMode(null), 'auto');
    assert.equal(normalizeThemeMode(undefined), 'auto');
    assert.equal(normalizeThemeMode('sepia'), 'auto');
  });

  it('resolves auto against system preference and honors explicit light/dark overrides', () => {
    assert.equal(resolveTheme('auto', 'light'), 'light');
    assert.equal(resolveTheme('auto', 'dark'), 'dark');
    assert.equal(resolveTheme('light', 'dark'), 'light');
    assert.equal(resolveTheme('dark', 'light'), 'dark');
    assert.equal(resolveTheme('invalid', 'light'), 'light');
  });

  it('defaults to auto and handles storage errors gracefully when browser globals are absent or full', () => {
    assert.equal(loadThemeMode(), 'auto');
    assert.equal(saveThemeMode('light'), false);
    assert.equal(getResolvedTheme(), 'dark');

    withMockBrowserEnv({ systemLight: true, quotaFail: true }, ({ storage }) => {
      assert.equal(loadThemeMode(), 'auto');
      assert.equal(saveThemeMode('light'), false);
      storage.setQuotaFail(false);
      assert.equal(saveThemeMode('light'), true);
      assert.equal(storage.getItem(THEME_STORAGE_KEY), 'light');
      assert.equal(loadThemeMode(), 'light');

      storage.setItem(THEME_STORAGE_KEY, 'corrupted');
      assert.equal(loadThemeMode(), 'auto');
    });
  });
});

describe('theme: DOM application and OS preference reactivity', () => {
  it('initializes to auto following OS preference and reacts to OS changes only in auto mode', () => {
    withMockBrowserEnv({ systemLight: true }, ({ storage, docEl, emitSystemLight, listenerCount }) => {
      const changes = [];
      const ctrl = initTheme({ onChange: payload => changes.push(payload) });

      assert.equal(ctrl.getMode(), 'auto');
      assert.equal(ctrl.getResolved(), 'light');
      assert.equal(docEl.dataset.theme, 'light');
      assert.equal(docEl.dataset.themeMode, 'auto');
      assert.equal(docEl.style.colorScheme, 'light');
      assert.equal(getResolvedTheme(), 'light');
      assert.equal(listenerCount(), 1);

      // OS switches to dark while in auto mode -> updates DOM and notifies callback
      emitSystemLight(false);
      assert.equal(ctrl.getResolved(), 'dark');
      assert.equal(docEl.dataset.theme, 'dark');
      assert.equal(changes.length, 1);
      assert.deepEqual(changes[0], { mode: 'auto', resolved: 'dark' });

      // Explicit light override persists and ignores OS changes
      ctrl.setMode('light');
      assert.equal(storage.getItem(THEME_STORAGE_KEY), 'light');
      assert.equal(ctrl.getMode(), 'light');
      assert.equal(ctrl.getResolved(), 'light');
      assert.equal(docEl.dataset.theme, 'light');
      assert.equal(changes.length, 2);

      emitSystemLight(false);
      emitSystemLight(true);
      assert.equal(ctrl.getResolved(), 'light');
      assert.equal(changes.length, 2);

      // Switching back to auto adopts current OS preference
      ctrl.setMode('auto');
      assert.equal(storage.getItem(THEME_STORAGE_KEY), 'auto');
      assert.equal(ctrl.getResolved(), 'light');
      assert.equal(changes.length, 3);

      // Cycle helper progresses auto -> light -> dark -> auto
      assert.equal(getNextThemeMode('auto'), 'light');
      assert.equal(getNextThemeMode('light'), 'dark');
      assert.equal(getNextThemeMode('dark'), 'auto');
      assert.equal(getNextThemeMode('invalid'), 'light');

      ctrl.cycleMode();
      assert.equal(ctrl.getMode(), 'light');
      ctrl.cycleMode();
      assert.equal(ctrl.getMode(), 'dark');
      ctrl.cycleMode();
      assert.equal(ctrl.getMode(), 'auto');

      ctrl.dispose();
      assert.equal(listenerCount(), 0);
    });
  });

  it('switches chart palettes and renders all 5 canvas charts cleanly in light mode', () => {
    const sim = simulateRace(DEFAULT_PRESETS[0].params, { recordTelemetry: true });
    const sweep = runWeightSweep(DEFAULT_PRESETS[0].params, [-4, 0, 4]);

    withMockBrowserEnv({ systemLight: true }, () => {
      applyTheme('light');
      const lightPalette = getChartTheme();
      assert.equal(lightPalette, CHART_THEMES.light);
      assert.notEqual(CHART_THEMES.light.titleText, CHART_THEMES.dark.titleText);

      const canvas = createMockCanvas(800, 260);
      drawTrackMap(canvas, sim.attacks[0], 'speedKmh', 1200);
      drawTelemetryChart(canvas, sim.attacks[0], 1200);
      drawCompareMetricChart(
        canvas,
        [{ visible: true, color: lightPalette.compareColors[0], attack: sim.attacks[0] }],
        COMPARE_METRICS[0],
        1200
      );
      drawWeightSweepChart(canvas, sweep, 2242);
      drawSavedComparisonChart(canvas, [
        {
          name: 'ライト確認',
          summary: { totalMassKg: 72, allFinished: true, totalSec: 2242, totalStr: "37'22.00" },
          attacks: sim.attacks,
        },
      ]);
      assert.ok(canvas._calls.length > 50);

      applyTheme('dark');
      assert.equal(getChartTheme(), CHART_THEMES.dark);
    });
  });
});
