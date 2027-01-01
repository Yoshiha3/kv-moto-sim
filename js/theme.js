// Theme preference management: supports 'auto' (OS prefers-color-scheme), 'light', and 'dark'.

export const THEME_STORAGE_KEY = 'kv_moto_sim_theme_v1';
export const THEME_MODES = Object.freeze(['auto', 'light', 'dark']);
const LIGHT_MEDIA_QUERY = '(prefers-color-scheme: light)';

export function normalizeThemeMode(value) {
  return THEME_MODES.includes(value) ? value : 'auto';
}

export function getNextThemeMode(currentMode) {
  const normalized = normalizeThemeMode(currentMode);
  const idx = THEME_MODES.indexOf(normalized);
  return THEME_MODES[(idx + 1) % THEME_MODES.length];
}

export function getSystemTheme() {
  if (typeof window !== 'undefined' && typeof window.matchMedia === 'function') {
    return window.matchMedia(LIGHT_MEDIA_QUERY).matches ? 'light' : 'dark';
  }
  return 'dark';
}

export function resolveTheme(mode, systemTheme = getSystemTheme()) {
  const normalized = normalizeThemeMode(mode);
  if (normalized === 'light' || normalized === 'dark') {
    return normalized;
  }
  return systemTheme === 'light' ? 'light' : 'dark';
}

export function loadThemeMode() {
  if (typeof window === 'undefined' || !window.localStorage) return 'auto';
  try {
    return normalizeThemeMode(window.localStorage.getItem(THEME_STORAGE_KEY));
  } catch {
    return 'auto';
  }
}

export function saveThemeMode(mode) {
  const normalized = normalizeThemeMode(mode);
  if (typeof window === 'undefined' || !window.localStorage) return false;
  try {
    window.localStorage.setItem(THEME_STORAGE_KEY, normalized);
    return true;
  } catch {
    return false;
  }
}

export function getResolvedTheme() {
  if (typeof document !== 'undefined' && document.documentElement) {
    const attr = document.documentElement.dataset?.theme;
    if (attr === 'light' || attr === 'dark') return attr;
  }
  return resolveTheme(loadThemeMode());
}

export function applyTheme(mode, systemTheme = getSystemTheme()) {
  const normalized = normalizeThemeMode(mode);
  const resolved = resolveTheme(normalized, systemTheme);
  if (typeof document !== 'undefined' && document.documentElement) {
    const root = document.documentElement;
    if (root.dataset) {
      root.dataset.theme = resolved;
      root.dataset.themeMode = normalized;
    }
    if (root.style) {
      root.style.colorScheme = resolved;
    }
  }
  return { mode: normalized, resolved };
}

export function initTheme({ onChange } = {}) {
  let currentMode = loadThemeMode();
  let currentResolved = applyTheme(currentMode).resolved;

  const mediaQuery =
    typeof window !== 'undefined' && typeof window.matchMedia === 'function'
      ? window.matchMedia(LIGHT_MEDIA_QUERY)
      : null;

  const handleSystemChange = e => {
    if (currentMode !== 'auto') return;
    const nextSystem = e.matches ? 'light' : 'dark';
    const applied = applyTheme('auto', nextSystem);
    if (applied.resolved !== currentResolved) {
      currentResolved = applied.resolved;
      onChange?.(applied);
    }
  };

  if (mediaQuery) {
    if (typeof mediaQuery.addEventListener === 'function') {
      mediaQuery.addEventListener('change', handleSystemChange);
    } else if (typeof mediaQuery.addListener === 'function') {
      mediaQuery.addListener(handleSystemChange);
    }
  }

  function setMode(nextMode) {
    const normalized = normalizeThemeMode(nextMode);
    saveThemeMode(normalized);
    const applied = applyTheme(normalized);
    const changed = applied.mode !== currentMode || applied.resolved !== currentResolved;
    currentMode = applied.mode;
    currentResolved = applied.resolved;
    if (changed) {
      onChange?.(applied);
    }
    return applied;
  }

  function dispose() {
    if (!mediaQuery) return;
    if (typeof mediaQuery.removeEventListener === 'function') {
      mediaQuery.removeEventListener('change', handleSystemChange);
    } else if (typeof mediaQuery.removeListener === 'function') {
      mediaQuery.removeListener(handleSystemChange);
    }
  }

  function cycleMode() {
    return setMode(getNextThemeMode(currentMode));
  }

  return {
    getMode: () => currentMode,
    getResolved: () => currentResolved,
    setMode,
    cycleMode,
    dispose,
  };
}
