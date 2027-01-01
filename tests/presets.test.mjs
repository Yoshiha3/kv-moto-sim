import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULT_PARAMS } from '../js/physics.js';
import {
  DEFAULT_PRESETS,
  normalizePresetParams,
  loadCustomPresets,
  listPresets,
  getPresetById,
  createCustomPreset,
  updateCustomPreset,
  deleteCustomPreset,
} from '../js/presets.js';
import { withMockWindowStorage } from './test-helpers.mjs';

describe('presets: defaults and normalization boundaries', () => {
  it('exposes 4 frozen default presets with distinct IDs', () => {
    assert.equal(DEFAULT_PRESETS.length, 4);
    assert.ok(Object.isFrozen(DEFAULT_PRESETS));
    assert.deepEqual(
      DEFAULT_PRESETS.map(p => p.id),
      ['ev_2026', 'ev_2025', 'mono_2026', 'mono_2025']
    );
    for (const p of DEFAULT_PRESETS) {
      assert.equal(p.isDefault, true);
      assert.ok(Object.isFrozen(p));
    }
  });

  it('normalizePresetParams fills defaults, sanitizes targetAhLaps, and backfills legacy officialResultId', () => {
    const fromNull = normalizePresetParams(null, 'x');
    assert.equal(fromNull.presetId, 'x');
    assert.deepEqual(fromNull.targetAhLaps, DEFAULT_PARAMS.targetAhLaps);
    assert.equal(fromNull.vehicleMassKg, DEFAULT_PARAMS.vehicleMassKg);

    // Malformed targetAhLaps lengths or values
    assert.deepEqual(normalizePresetParams({ targetAhLaps: [0.5] }).targetAhLaps, DEFAULT_PARAMS.targetAhLaps);
    assert.deepEqual(normalizePresetParams({ targetAhLaps: 'bad' }).targetAhLaps, DEFAULT_PARAMS.targetAhLaps);
    assert.deepEqual(normalizePresetParams({ targetAhLaps: ['0.7', NaN, 0] }).targetAhLaps, [0.7, 0.66, 0.66]);

    // Legacy saved params lacking officialResultId key inherit officialResultId from matching presetId
    const legacy = normalizePresetParams({ presetId: 'ev_2025', vehicleMassKg: 17 });
    assert.equal(legacy.officialResultId, 'ev_2025');

    // Explicit empty string ("比較なし") is preserved
    const explicitNone = normalizePresetParams({ presetId: 'ev_2025', officialResultId: '' });
    assert.equal(explicitNone.officialResultId, '');

    // Explicitly undefined officialResultId normalizes to ''
    const explicitUndef = normalizePresetParams({ officialResultId: undefined });
    assert.equal(explicitUndef.officialResultId, '');
  });

  it('getPresetById returns isolated clones so caller mutation cannot corrupt defaults', () => {
    const a = getPresetById('ev_2026');
    a.params.vehicleMassKg = 999;
    a.params.targetAhLaps[0] = 9.99;

    const b = getPresetById('ev_2026');
    assert.equal(b.params.vehicleMassKg, 14.0);
    assert.equal(b.params.targetAhLaps[0], 0.66);
    assert.equal(getPresetById('nonexistent'), null);
  });
});

describe('presets: custom preset CRUD, caching & storage boundaries', () => {
  it('supports create, list, get, update, delete lifecycle', () => {
    withMockWindowStorage(() => {
      assert.deepEqual(loadCustomPresets(), []);

      const created = createCustomPreset('   ', { ...DEFAULT_PARAMS, vehicleMassKg: 11.5 }, ' メモ ');
      assert.equal(created.ok, true);
      assert.equal(created.preset.name, 'カスタムプリセット #1');
      assert.equal(created.preset.note, 'メモ');
      assert.equal(created.preset.isDefault, false);

      const listed = listPresets();
      assert.equal(listed.defaults.length, 4);
      assert.equal(listed.custom.length, 1);

      const fetched = getPresetById(created.preset.id);
      assert.equal(fetched.params.vehicleMassKg, 11.5);
      fetched.params.vehicleMassKg = 50;
      assert.equal(getPresetById(created.preset.id).params.vehicleMassKg, 11.5);

      const updated = updateCustomPreset(created.preset.id, { ...DEFAULT_PARAMS, vehicleMassKg: 12.0 }, '軽量案', '更新メモ');
      assert.equal(updated.ok, true);
      assert.equal(updated.preset.name, '軽量案');
      assert.equal(updated.preset.note, '更新メモ');
      assert.equal(getPresetById(created.preset.id).params.vehicleMassKg, 12.0);

      // Cannot update default or missing preset
      assert.equal(updateCustomPreset('ev_2026', DEFAULT_PARAMS).ok, false);
      assert.equal(updateCustomPreset('missing', DEFAULT_PARAMS).ok, false);

      // Delete
      assert.equal(deleteCustomPreset('missing').ok, false);
      assert.equal(deleteCustomPreset(created.preset.id).ok, true);
      assert.equal(loadCustomPresets().length, 0);
      assert.equal(getPresetById(created.preset.id), null);
    });
  });

  it('detects external localStorage mutations despite memory cache', () => {
    withMockWindowStorage(storage => {
      assert.deepEqual(loadCustomPresets(), []);
      storage.setItem(
        'kv_moto_sim_presets_v1',
        JSON.stringify([{ id: 'ext_1', name: '外部追加', params: { vehicleMassKg: 12.5 } }])
      );
      const loaded = loadCustomPresets();
      assert.equal(loaded.length, 1);
      assert.equal(loaded[0].params.vehicleMassKg, 12.5);
    });
  });

  it('caps stored custom presets at 30 entries', () => {
    withMockWindowStorage(() => {
      for (let i = 0; i < 35; i++) {
        createCustomPreset(`Preset ${i}`, DEFAULT_PARAMS);
      }
      const list = loadCustomPresets();
      assert.equal(list.length, 30);
      assert.equal(list[0].name, 'Preset 34');
    });
  });

  it('handles corrupted localStorage JSON and quota errors gracefully', () => {
    withMockWindowStorage(storage => {
      storage.setItem('kv_moto_sim_presets_v1', '{not valid json');
      assert.deepEqual(loadCustomPresets(), []);

      storage.setItem('kv_moto_sim_presets_v1', JSON.stringify({ not: 'an array' }));
      assert.deepEqual(loadCustomPresets(), []);

      storage.setItem('kv_moto_sim_presets_v1', JSON.stringify([null, { id: 123 }, { id: 'ok', name: 'Valid' }]));
      const loaded = loadCustomPresets();
      assert.equal(loaded.length, 1);
      assert.equal(loaded[0].id, 'ok');

      storage.setQuotaFail(true);
      const res = createCustomPreset('Fail', DEFAULT_PARAMS);
      assert.equal(res.ok, false);
    });
  });
});
