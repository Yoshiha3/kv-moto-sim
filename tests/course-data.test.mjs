import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  COURSE_LENGTH_M,
  MAP_BOUNDS,
  COURSE_POINTS,
  CHECKPOINTS,
  OFFICIAL_RESULTS,
} from '../js/course-data.js';

describe('course-data invariants', () => {
  it('COURSE_POINTS spans 0 to COURSE_LENGTH_M monotonically with valid bounds', () => {
    assert.ok(COURSE_POINTS.length > 200);
    assert.equal(COURSE_POINTS[0][0], 0);
    assert.equal(COURSE_POINTS[COURSE_POINTS.length - 1][0], COURSE_LENGTH_M);

    // Closed loop alignment at Start/Finish (18番)
    assert.equal(COURSE_POINTS[0][1], COURSE_POINTS[COURSE_POINTS.length - 1][1]);
    assert.equal(COURSE_POINTS[0][2], COURSE_POINTS[COURSE_POINTS.length - 1][2]);
    assert.equal(COURSE_POINTS[0][3], COURSE_POINTS[COURSE_POINTS.length - 1][3]);

    for (let i = 0; i < COURSE_POINTS.length; i++) {
      const [d, elev, x, y] = COURSE_POINTS[i];
      assert.ok(Number.isFinite(d) && Number.isFinite(elev) && Number.isFinite(x) && Number.isFinite(y));
      assert.ok(elev >= 10 && elev <= 70, `elevation out of range at d=${d}: ${elev}`);
      assert.ok(x >= 0 && x <= MAP_BOUNDS.width, `x out of bounds at d=${d}: ${x}`);
      assert.ok(y >= 0 && y <= MAP_BOUNDS.height, `y out of bounds at d=${d}: ${y}`);
      if (i > 0) {
        assert.ok(d > COURSE_POINTS[i - 1][0], `distance not strictly increasing at index ${i}`);
      }
    }
  });

  it('CHECKPOINTS has 8 strictly ordered points ending at COURSE_LENGTH_M', () => {
    assert.equal(CHECKPOINTS.length, 8);
    assert.equal(CHECKPOINTS[CHECKPOINTS.length - 1].d, COURSE_LENGTH_M);
    assert.equal(CHECKPOINTS[CHECKPOINTS.length - 1].short, '18');

    for (let i = 0; i < CHECKPOINTS.length; i++) {
      const cp = CHECKPOINTS[i];
      assert.ok(cp.d > 0 && cp.d <= COURSE_LENGTH_M);
      assert.ok(cp.x >= 0 && cp.x <= MAP_BOUNDS.width);
      assert.ok(cp.y >= 0 && cp.y <= MAP_BOUNDS.height);
      if (i > 0) {
        assert.ok(cp.d > CHECKPOINTS[i - 1].d, `checkpoint ${cp.name} not strictly after previous`);
      }
    }
  });

  it('OFFICIAL_RESULTS entries are internally consistent', () => {
    const ids = Object.keys(OFFICIAL_RESULTS);
    assert.deepEqual(ids.sort(), ['ev_2025', 'ev_2026', 'mono_2025', 'mono_2026']);

    for (const [key, res] of Object.entries(OFFICIAL_RESULTS)) {
      assert.equal(res.id, key);
      assert.equal(res.attacks.length, 3);
      const allFin = res.attacks.every(a => a.finished);
      if (allFin) {
        const sum = res.attacks.reduce((acc, a) => acc + a.timeSec, 0);
        assert.ok(Math.abs(sum - res.totalSec) < 0.01, `${key} totalSec mismatch`);
      } else {
        assert.equal(res.totalSec, null);
      }
    }
  });
});
