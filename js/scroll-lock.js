// Single-axis scroll and touch-scrub locking utilities.
// Prevents horizontal UIs from drifting vertically and vertical scrolling from drifting horizontally.

export const DEFAULT_AXIS_THRESHOLD_PX = 6;

/**
 * Determine gesture axis ('x' | 'y') once displacement exceeds threshold.
 * Returns null while displacement is still within tap tolerance.
 */
export function resolveGestureAxis(dx, dy, threshold = DEFAULT_AXIS_THRESHOLD_PX) {
  const ax = Math.abs(dx);
  const ay = Math.abs(dy);
  if (ax < threshold && ay < threshold) return null;
  return ax > ay ? 'x' : 'y';
}

/**
 * Determine dominant wheel axis ('x' | 'y' | null) for 2D trackpad / wheel inputs.
 */
export function resolveWheelAxis(deltaX, deltaY) {
  const ax = Math.abs(deltaX);
  const ay = Math.abs(deltaY);
  if (ax === 0 && ay === 0) return null;
  return ax > ay ? 'x' : 'y';
}

/**
 * Normalize wheel delta into approximate CSS pixels.
 */
export function normalizeWheelDelta(delta, deltaMode, pageSize = 320) {
  if (deltaMode === 1) return delta * 16;
  if (deltaMode === 2) return delta * pageSize;
  return delta;
}

/**
 * Check whether an element currently has horizontal overflow to scroll.
 */
export function canScrollHorizontally(el) {
  return Boolean(el) && (el.scrollWidth - el.clientWidth) > 1;
}

/**
 * Lock a horizontally scrollable container (e.g. .table-wrap, .tabs-bar) to a single axis per gesture:
 * - Touch horizontal swipe scrolls only horizontally (blocks vertical page drift, with gentle momentum).
 * - Touch vertical swipe scrolls only vertically (freezes horizontal scrollLeft).
 * - 2D trackpad wheel suppresses the minor axis so horizontal swipes don't nudge vertically and vice versa.
 */
export function bindHorizontalScrollLock(el, { lockTouch = true, lockWheel = true } = {}) {
  if (!el) return () => {};
  const cleanups = [];

  if (lockTouch) {
    let startX = 0;
    let startY = 0;
    let startScrollLeft = 0;
    let lastX = 0;
    let lastTime = 0;
    let velocityPxPerMs = 0;
    let lockedAxis = null;
    let momentumRaf = null;

    const stopMomentum = () => {
      if (momentumRaf !== null && typeof cancelAnimationFrame === 'function') {
        cancelAnimationFrame(momentumRaf);
        momentumRaf = null;
      }
    };

    const onTouchStart = e => {
      stopMomentum();
      if (!e.touches || e.touches.length !== 1) {
        lockedAxis = null;
        return;
      }
      const t = e.touches[0];
      startX = t.clientX;
      startY = t.clientY;
      lastX = t.clientX;
      lastTime = performance.now();
      velocityPxPerMs = 0;
      startScrollLeft = el.scrollLeft;
      lockedAxis = canScrollHorizontally(el) ? null : 'y';
    };

    const onTouchMove = e => {
      if (!e.touches || e.touches.length !== 1) {
        lockedAxis = null;
        return;
      }
      const t = e.touches[0];
      const dx = t.clientX - startX;
      const dy = t.clientY - startY;

      if (lockedAxis === null) {
        lockedAxis = resolveGestureAxis(dx, dy);
        if (lockedAxis === null) return;
      }

      if (lockedAxis === 'x') {
        if (e.cancelable) e.preventDefault();
        el.scrollLeft = startScrollLeft - dx;
        const now = performance.now();
        const dt = now - lastTime;
        if (dt > 0) {
          const instV = (lastX - t.clientX) / dt;
          velocityPxPerMs = velocityPxPerMs * 0.4 + instV * 0.6;
          lastX = t.clientX;
          lastTime = now;
        }
      } else if (lockedAxis === 'y') {
        // Keep horizontal position stable while native vertical page scroll runs
        if (el.scrollLeft !== startScrollLeft) {
          el.scrollLeft = startScrollLeft;
        }
      }
    };

    const onTouchEnd = () => {
      const shouldCoast = lockedAxis === 'x' && Math.abs(velocityPxPerMs) > 0.12;
      lockedAxis = null;
      if (!shouldCoast || typeof requestAnimationFrame !== 'function') return;

      let v = Math.max(-2.5, Math.min(2.5, velocityPxPerMs));
      let prevTime = performance.now();
      const step = now => {
        const dt = Math.min(32, Math.max(1, now - prevTime));
        prevTime = now;
        const prevLeft = el.scrollLeft;
        el.scrollLeft += v * dt;
        v *= Math.pow(0.92, dt / 16);
        if (Math.abs(v) < 0.03 || Math.abs(el.scrollLeft - prevLeft) < 0.1) {
          momentumRaf = null;
          return;
        }
        momentumRaf = requestAnimationFrame(step);
      };
      momentumRaf = requestAnimationFrame(step);
    };

    const onScrollTouchGuard = () => {
      if (lockedAxis === 'y' && el.scrollLeft !== startScrollLeft) {
        el.scrollLeft = startScrollLeft;
      }
    };

    el.addEventListener('touchstart', onTouchStart, { passive: true });
    el.addEventListener('touchmove', onTouchMove, { passive: false });
    el.addEventListener('touchend', onTouchEnd, { passive: true });
    el.addEventListener('touchcancel', onTouchEnd, { passive: true });
    el.addEventListener('scroll', onScrollTouchGuard, { passive: true });

    cleanups.push(() => {
      stopMomentum();
      el.removeEventListener('touchstart', onTouchStart);
      el.removeEventListener('touchmove', onTouchMove);
      el.removeEventListener('touchend', onTouchEnd);
      el.removeEventListener('touchcancel', onTouchEnd);
      el.removeEventListener('scroll', onScrollTouchGuard);
    });
  }

  if (lockWheel) {
    let suppressHorizontalUntil = 0;
    let frozenScrollLeft = 0;

    const onWheel = e => {
      if (e.ctrlKey || !canScrollHorizontally(el)) return;
      const dx = normalizeWheelDelta(e.deltaX, e.deltaMode, el.clientWidth);
      const dy = normalizeWheelDelta(e.deltaY, e.deltaMode, el.clientHeight || 320);
      const axis = resolveWheelAxis(dx, dy);

      if (axis === 'x') {
        // Horizontal swipe on a scrollable row should never nudge the page vertically
        if (e.cancelable) e.preventDefault();
        el.scrollLeft += dx;
      } else if (axis === 'y' && dx !== 0) {
        // Vertical wheel with slight diagonal X drift should not shift the table horizontally
        frozenScrollLeft = el.scrollLeft;
        suppressHorizontalUntil = performance.now() + 90;
      }
    };

    const onScroll = () => {
      if (performance.now() < suppressHorizontalUntil && el.scrollLeft !== frozenScrollLeft) {
        el.scrollLeft = frozenScrollLeft;
      }
    };

    el.addEventListener('wheel', onWheel, { passive: false });
    el.addEventListener('scroll', onScroll, { passive: true });

    cleanups.push(() => {
      el.removeEventListener('wheel', onWheel);
      el.removeEventListener('scroll', onScroll);
    });
  }

  return () => cleanups.forEach(fn => fn());
}

/**
 * Bind mouse/pen hover + axis-locked touch scrub on distance-based chart containers:
 * - Mouse/pen moves update hover immediately; leave clears it.
 * - Touch horizontal drag locks out vertical page scrolling while scrubbing smoothly.
 * - Touch vertical drag yields cleanly to native page scrolling without hijacking tooltip.
 * - Touch tap (without drag) inspects and pins the tapped distance; tapping outside clears it.
 */
export function bindChartPointerInteraction(container, { resolveTarget, onScrub, onClear }) {
  if (!container) return () => {};

  const onPointerMove = e => {
    if (e.pointerType === 'touch') return;
    const target = resolveTarget(e.target);
    if (target) onScrub(e.clientX, target);
  };

  const onPointerLeave = e => {
    if (e.pointerType !== 'touch') onClear();
  };

  let touchTarget = null;
  let startX = 0;
  let startY = 0;
  let lockedAxis = null;

  const onTouchStart = e => {
    if (!e.touches || e.touches.length !== 1) {
      touchTarget = null;
      lockedAxis = null;
      return;
    }
    const target = resolveTarget(e.target);
    if (!target) {
      touchTarget = null;
      lockedAxis = null;
      return;
    }
    touchTarget = target;
    startX = e.touches[0].clientX;
    startY = e.touches[0].clientY;
    lockedAxis = null;
  };

  const onTouchMove = e => {
    if (!touchTarget || !e.touches || e.touches.length !== 1) return;
    const t = e.touches[0];
    const dx = t.clientX - startX;
    const dy = t.clientY - startY;

    if (lockedAxis === null) {
      lockedAxis = resolveGestureAxis(dx, dy);
      if (lockedAxis === null) return;
    }

    if (lockedAxis === 'x') {
      if (e.cancelable) e.preventDefault();
      onScrub(t.clientX, touchTarget);
    }
  };

  const onTouchEnd = () => {
    if (touchTarget && lockedAxis === null) {
      onScrub(startX, touchTarget);
    }
    touchTarget = null;
    lockedAxis = null;
  };

  const onTouchCancel = () => {
    touchTarget = null;
    lockedAxis = null;
  };

  const onDocPointerDown = e => {
    if (!resolveTarget(e.target)) {
      onClear();
    }
  };

  container.addEventListener('pointermove', onPointerMove);
  container.addEventListener('pointerleave', onPointerLeave);
  container.addEventListener('touchstart', onTouchStart, { passive: true });
  container.addEventListener('touchmove', onTouchMove, { passive: false });
  container.addEventListener('touchend', onTouchEnd, { passive: true });
  container.addEventListener('touchcancel', onTouchCancel, { passive: true });
  document.addEventListener('pointerdown', onDocPointerDown);

  return () => {
    container.removeEventListener('pointermove', onPointerMove);
    container.removeEventListener('pointerleave', onPointerLeave);
    container.removeEventListener('touchstart', onTouchStart);
    container.removeEventListener('touchmove', onTouchMove);
    container.removeEventListener('touchend', onTouchEnd);
    container.removeEventListener('touchcancel', onTouchCancel);
    document.removeEventListener('pointerdown', onDocPointerDown);
  };
}
