import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { simulateRace } from '../js/physics.js';
import { DEFAULT_PRESETS, createCustomPreset, loadCustomPresets } from '../js/presets.js';
import { createEmptyMeasuredRun, saveMeasuredRun, loadMeasuredRuns } from '../js/measured-data.js';
import { saveRun, loadSavedRuns } from '../js/features/saved.js';
import {
  BACKUP_APP_ID,
  BACKUP_SCHEMA_VERSION,
  buildFullBackupPayload,
  buildMeasuredSinglePayload,
  parseBackupPayload,
  applyBackupImport,
} from '../js/backup.js';
import { withMockWindowStorage } from './test-helpers.mjs';

const ev2026Sim = simulateRace(DEFAULT_PRESETS[0].params, { recordTelemetry: false });

describe('backup: full & single JSON export/import boundaries', () => {
  it('exports all stores into a single portable JSON payload and round-trips cleanly', () => {
    withMockWindowStorage(() => {
      const m = createEmptyMeasuredRun('2026本番実測');
      m.attacks[0].lapAh = 0.64;
      saveMeasuredRun(m);
      createCustomPreset('カスタム19T', { ...DEFAULT_PRESETS[2].params, motorTeeth: 19 }, '試験案');
      saveRun('軽量化案', ev2026Sim);

      const payload = buildFullBackupPayload();
      assert.equal(payload.app, BACKUP_APP_ID);
      assert.equal(payload.schemaVersion, BACKUP_SCHEMA_VERSION);
      assert.equal(payload.data.measuredRuns.length, 1);
      assert.equal(payload.data.customPresets.length, 1);
      assert.equal(payload.data.savedRuns.length, 1);

      const parsed = parseBackupPayload(JSON.stringify(payload));
      assert.equal(parsed.ok, true);
      assert.equal(parsed.counts.measuredRuns, 1);
      assert.equal(parsed.counts.customPresets, 1);
      assert.equal(parsed.counts.savedRuns, 1);
      assert.equal(parsed.counts.total, 3);
    });
  });

  it('merges imported data by ID without clobbering unrelated local items, and supports replace mode', () => {
    withMockWindowStorage(() => {
      // Seed local data
      const localM = createEmptyMeasuredRun('ローカル実測');
      const savedLocalM = saveMeasuredRun(localM).run;
      createCustomPreset('ローカルプリセット', DEFAULT_PRESETS[0].params);
      saveRun('ローカル保存結果', ev2026Sim);

      // Incoming single measured run JSON (contains updated localM + new remoteM)
      const remoteM = createEmptyMeasuredRun('共有実測B');
      remoteM.attacks[0].timeSec = 680;
      const updatedLocalM = { ...savedLocalM, note: 'マージ更新' };
      const incoming = parseBackupPayload({
        app: BACKUP_APP_ID,
        schemaVersion: 1,
        data: {
          measuredRuns: [updatedLocalM, remoteM],
        },
      });
      assert.equal(incoming.ok, true);
      assert.equal(incoming.buckets.customPresets.present, false);

      // Merge mode: adds remoteM, updates localM, leaves customPresets & savedRuns untouched
      const merged = applyBackupImport(incoming, { mode: 'merge' });
      assert.equal(merged.ok, true);
      assert.equal(merged.summary.measuredRuns.added, 1);
      assert.equal(merged.summary.measuredRuns.updated, 1);
      assert.equal(loadMeasuredRuns().length, 2);
      assert.equal(loadMeasuredRuns().find(r => r.id === savedLocalM.id).note, 'マージ更新');
      assert.equal(loadCustomPresets().length, 1);
      assert.equal(loadSavedRuns().length, 1);

      // Replace mode on measured-only payload replaces measuredRuns only, preserving presets/savedRuns
      const single = parseBackupPayload(buildMeasuredSinglePayload(remoteM));
      const replaced = applyBackupImport(single, { mode: 'replace' });
      assert.equal(replaced.ok, true);
      assert.equal(loadMeasuredRuns().length, 1);
      assert.equal(loadMeasuredRuns()[0].name, '共有実測B');
      assert.equal(loadCustomPresets().length, 1);
      assert.equal(loadSavedRuns().length, 1);
    });
  });

  it('accepts legacy saved-runs array JSON and rejects malformed payloads gracefully', () => {
    withMockWindowStorage(() => {
      const legacyEntry = saveRun('旧形式データ', ev2026Sim).entry;
      const parsedLegacy = parseBackupPayload(JSON.stringify([legacyEntry]));
      assert.equal(parsedLegacy.ok, true);
      assert.equal(parsedLegacy.buckets.savedRuns.present, true);
      assert.equal(parsedLegacy.counts.savedRuns, 1);

      assert.equal(parseBackupPayload('{invalid json').ok, false);
      assert.equal(parseBackupPayload({}).ok, false);
      assert.equal(parseBackupPayload(null).ok, false);
      assert.equal(applyBackupImport({ ok: false, error: 'bad' }).ok, false);
    });
  });
});
