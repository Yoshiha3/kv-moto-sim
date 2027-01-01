// Shared pure formatting utilities used across physics, exports, and UI features.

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

export function escapeHtml(str) {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export function shortenLabel(name, maxLen = 18) {
  const s = String(name || '');
  return s.length > maxLen ? `${s.slice(0, maxLen - 1)}…` : s;
}
