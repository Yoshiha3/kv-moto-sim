// Minimal in-memory mocks for browser globals (localStorage, Canvas2D) used by unit tests.

export function createMockLocalStorage({ quotaFail = false } = {}) {
  const store = new Map();
  let failOnSet = quotaFail;

  return {
    get length() {
      return store.size;
    },
    getItem(key) {
      return store.has(key) ? store.get(key) : null;
    },
    setItem(key, value) {
      if (failOnSet) {
        throw new Error('QuotaExceededError');
      }
      store.set(String(key), String(value));
    },
    removeItem(key) {
      store.delete(String(key));
    },
    clear() {
      store.clear();
    },
    setQuotaFail(flag) {
      failOnSet = Boolean(flag);
    },
    _dump() {
      return new Map(store);
    },
  };
}

export function withMockWindowStorage(fn, opts = {}) {
  const prevWindow = globalThis.window;
  const mockStorage = createMockLocalStorage(opts);
  globalThis.window = { localStorage: mockStorage };
  try {
    return fn(mockStorage);
  } finally {
    if (prevWindow === undefined) {
      delete globalThis.window;
    } else {
      globalThis.window = prevWindow;
    }
  }
}

export function createMockCanvas(width = 800, height = 260) {
  const calls = [];
  const ctx = {
    fillStyle: '',
    strokeStyle: '',
    lineWidth: 1,
    lineCap: 'butt',
    lineJoin: 'miter',
    font: '',
    textAlign: 'left',
    setTransform(...args) { calls.push(['setTransform', ...args]); },
    clearRect(...args) { calls.push(['clearRect', ...args]); },
    save() { calls.push(['save']); },
    restore() { calls.push(['restore']); },
    beginPath() { calls.push(['beginPath']); },
    closePath() { calls.push(['closePath']); },
    moveTo(...args) { calls.push(['moveTo', ...args]); },
    lineTo(...args) { calls.push(['lineTo', ...args]); },
    arc(...args) { calls.push(['arc', ...args]); },
    roundRect(...args) { calls.push(['roundRect', ...args]); },
    stroke() { calls.push(['stroke']); },
    fill() { calls.push(['fill']); },
    fillRect(...args) { calls.push(['fillRect', ...args]); },
    strokeRect(...args) { calls.push(['strokeRect', ...args]); },
    fillText(...args) { calls.push(['fillText', ...args]); },
    setLineDash(...args) { calls.push(['setLineDash', ...args]); },
    measureText(text) { return { width: String(text).length * 6 }; },
    createLinearGradient() {
      return { addColorStop() {} };
    },
  };

  return {
    width: 0,
    height: 0,
    clientWidth: width,
    clientHeight: height,
    getBoundingClientRect() {
      return { left: 100, top: 50, width, height, right: 100 + width, bottom: 50 + height };
    },
    getContext() {
      return ctx;
    },
    _calls: calls,
  };
}
