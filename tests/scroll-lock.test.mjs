import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import {
  DEFAULT_AXIS_THRESHOLD_PX,
  resolveGestureAxis,
  resolveWheelAxis,
  normalizeWheelDelta,
  canScrollHorizontally,
  bindHorizontalScrollLock,
  bindChartPointerInteraction,
} from '../js/scroll-lock.js';

function createMockEventTarget(extra = {}) {
  const listeners = new Map();
  return {
    ...extra,
    addEventListener(type, fn) {
      if (!listeners.has(type)) listeners.set(type, new Set());
      listeners.get(type).add(fn);
    },
    removeEventListener(type, fn) {
      listeners.get(type)?.delete(fn);
    },
    dispatch(type, event = {}) {
      for (const fn of listeners.get(type) || []) {
        fn(event);
      }
    },
  };
}

function makeTouchEvent(touches, { cancelable = true } = {}) {
  let prevented = false;
  return {
    touches,
    cancelable,
    preventDefault() {
      prevented = true;
    },
    get defaultPrevented() {
      return prevented;
    },
  };
}

function makeWheelEvent(deltaX, deltaY, { deltaMode = 0, ctrlKey = false, cancelable = true } = {}) {
  let prevented = false;
  return {
    deltaX,
    deltaY,
    deltaMode,
    ctrlKey,
    cancelable,
    preventDefault() {
      prevented = true;
    },
    get defaultPrevented() {
      return prevented;
    },
  };
}

describe('scroll-lock: pure axis detection helpers', () => {
  it('resolveGestureAxis waits until threshold and picks dominant axis', () => {
    assert.equal(resolveGestureAxis(0, 0), null);
    assert.equal(resolveGestureAxis(DEFAULT_AXIS_THRESHOLD_PX - 1, DEFAULT_AXIS_THRESHOLD_PX - 1), null);
    assert.equal(resolveGestureAxis(12, 4), 'x');
    assert.equal(resolveGestureAxis(-15, 5), 'x');
    assert.equal(resolveGestureAxis(4, 12), 'y');
    assert.equal(resolveGestureAxis(8, -8), 'y');
    assert.equal(resolveGestureAxis(4, 1, 3), 'x');
  });

  it('resolveWheelAxis classifies horizontal, vertical, and zero deltas cleanly', () => {
    assert.equal(resolveWheelAxis(0, 0), null);
    assert.equal(resolveWheelAxis(24, 5), 'x');
    assert.equal(resolveWheelAxis(-10, -2), 'x');
    assert.equal(resolveWheelAxis(5, 24), 'y');
    assert.equal(resolveWheelAxis(10, 10), 'y');
  });

  it('normalizeWheelDelta converts line and page wheel modes into pixels', () => {
    assert.equal(normalizeWheelDelta(30, 0), 30);
    assert.equal(normalizeWheelDelta(3, 1), 48);
    assert.equal(normalizeWheelDelta(1, 2, 400), 400);
  });

  it('canScrollHorizontally requires > 1px horizontal overflow', () => {
    assert.equal(canScrollHorizontally(null), false);
    assert.equal(canScrollHorizontally({ scrollWidth: 320, clientWidth: 320 }), false);
    assert.equal(canScrollHorizontally({ scrollWidth: 321, clientWidth: 320 }), false);
    assert.equal(canScrollHorizontally({ scrollWidth: 640, clientWidth: 320 }), true);
  });
});

describe('scroll-lock: bindHorizontalScrollLock', () => {
  it('locks horizontal touch drag to X axis and prevents vertical scroll', () => {
    const el = createMockEventTarget({ scrollWidth: 800, clientWidth: 320, scrollLeft: 100 });
    const cleanup = bindHorizontalScrollLock(el, { lockTouch: true, lockWheel: true });

    el.dispatch('touchstart', makeTouchEvent([{ clientX: 200, clientY: 200 }]));
    const moveEvt = makeTouchEvent([{ clientX: 160, clientY: 208 }]);
    el.dispatch('touchmove', moveEvt);

    assert.equal(moveEvt.defaultPrevented, true);
    assert.equal(el.scrollLeft, 140);

    el.dispatch('touchend', makeTouchEvent([]));
    cleanup();
  });

  it('locks vertical touch drag to Y axis without preventing scroll and freezes scrollLeft', () => {
    const el = createMockEventTarget({ scrollWidth: 800, clientWidth: 320, scrollLeft: 80 });
    const cleanup = bindHorizontalScrollLock(el, { lockTouch: true, lockWheel: true });

    el.dispatch('touchstart', makeTouchEvent([{ clientX: 200, clientY: 200 }]));
    // Simulate slight browser diagonal drift during vertical drag
    el.scrollLeft = 92;
    const moveEvt = makeTouchEvent([{ clientX: 196, clientY: 160 }]);
    el.dispatch('touchmove', moveEvt);

    assert.equal(moveEvt.defaultPrevented, false);
    assert.equal(el.scrollLeft, 80);

    // Subsequent scroll event during vertical lock also snaps horizontal drift back
    el.scrollLeft = 95;
    el.dispatch('scroll', {});
    assert.equal(el.scrollLeft, 80);

    el.dispatch('touchend', makeTouchEvent([]));
    cleanup();
  });

  it('does not block touch gestures when element has no horizontal overflow', () => {
    const el = createMockEventTarget({ scrollWidth: 320, clientWidth: 320, scrollLeft: 0 });
    const cleanup = bindHorizontalScrollLock(el, { lockTouch: true, lockWheel: true });

    el.dispatch('touchstart', makeTouchEvent([{ clientX: 200, clientY: 200 }]));
    const moveEvt = makeTouchEvent([{ clientX: 140, clientY: 202 }]);
    el.dispatch('touchmove', moveEvt);

    assert.equal(moveEvt.defaultPrevented, false);
    assert.equal(el.scrollLeft, 0);
    cleanup();
  });

  it('locks horizontal wheel input and freezes horizontal drift during vertical wheel input', () => {
    const el = createMockEventTarget({ scrollWidth: 800, clientWidth: 320, scrollLeft: 50 });
    const cleanup = bindHorizontalScrollLock(el, { lockTouch: false, lockWheel: true });

    const horizWheel = makeWheelEvent(30, 8);
    el.dispatch('wheel', horizWheel);
    assert.equal(horizWheel.defaultPrevented, true);
    assert.equal(el.scrollLeft, 80);

    const vertWheel = makeWheelEvent(6, 40);
    el.dispatch('wheel', vertWheel);
    assert.equal(vertWheel.defaultPrevented, false);
    el.scrollLeft = 86;
    el.dispatch('scroll', {});
    assert.equal(el.scrollLeft, 80);

    const zoomWheel = makeWheelEvent(40, 0, { ctrlKey: true });
    el.dispatch('wheel', zoomWheel);
    assert.equal(zoomWheel.defaultPrevented, false);
    assert.equal(el.scrollLeft, 80);

    cleanup();
  });
});

describe('scroll-lock: bindChartPointerInteraction', () => {
  it('separates horizontal touch scrub, vertical scroll, tap inspection, and outside clear', () => {
    const prevDoc = globalThis.document;
    const mockDoc = createMockEventTarget();
    globalThis.document = mockDoc;

    try {
      const canvas = createMockEventTarget();
      const scrubs = [];
      let clears = 0;

      const cleanup = bindChartPointerInteraction(canvas, {
        resolveTarget: t => (t === canvas ? canvas : null),
        onScrub: (x, target) => scrubs.push({ x, target }),
        onClear: () => { clears += 1; },
      });

      // Mouse move & leave
      canvas.dispatch('pointermove', { pointerType: 'mouse', target: canvas, clientX: 120 });
      assert.equal(scrubs.length, 1);
      assert.equal(scrubs[0].x, 120);
      canvas.dispatch('pointerleave', { pointerType: 'mouse' });
      assert.equal(clears, 1);

      // Touch horizontal drag: prevents vertical scroll and scrubs
      canvas.dispatch('touchstart', { target: canvas, touches: [{ clientX: 100, clientY: 100 }] });
      const hMove = makeTouchEvent([{ clientX: 130, clientY: 104 }]);
      canvas.dispatch('touchmove', hMove);
      assert.equal(hMove.defaultPrevented, true);
      assert.equal(scrubs.length, 2);
      assert.equal(scrubs[1].x, 130);
      canvas.dispatch('touchend', makeTouchEvent([]));

      // Touch vertical drag: yields to vertical scroll and does not scrub
      canvas.dispatch('touchstart', { target: canvas, touches: [{ clientX: 100, clientY: 100 }] });
      const vMove = makeTouchEvent([{ clientX: 104, clientY: 135 }]);
      canvas.dispatch('touchmove', vMove);
      assert.equal(vMove.defaultPrevented, false);
      assert.equal(scrubs.length, 2);
      canvas.dispatch('touchend', makeTouchEvent([]));

      // Touch tap (below threshold): inspects tapped X on touchend
      canvas.dispatch('touchstart', { target: canvas, touches: [{ clientX: 185, clientY: 110 }] });
      canvas.dispatch('touchmove', makeTouchEvent([{ clientX: 187, clientY: 111 }]));
      canvas.dispatch('touchend', makeTouchEvent([]));
      assert.equal(scrubs.length, 3);
      assert.equal(scrubs[2].x, 185);

      // Outside pointerdown clears hover
      mockDoc.dispatch('pointerdown', { target: {} });
      assert.equal(clears, 2);

      cleanup();
    } finally {
      if (prevDoc === undefined) delete globalThis.document;
      else globalThis.document = prevDoc;
    }
  });
});
