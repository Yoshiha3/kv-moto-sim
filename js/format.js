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

export function formatTimeInput(sec) {
  if (sec === null || sec === undefined || !Number.isFinite(sec) || sec < 0) return '';
  return formatTime(sec);
}

// Parse time strings like "11'06.396", "11:06.4", "3'15", "195.2" into seconds (>= 0) or null.
export function parseTimeInput(raw) {
  if (raw === null || raw === undefined) return null;
  if (typeof raw === 'number') {
    return Number.isFinite(raw) && raw >= 0 ? +raw.toFixed(3) : null;
  }
  const s = String(raw).trim()
    .replace(/[’′`]/g, "'")
    .replace(/[：]/g, ':')
    .replace(/[．。]/g, '.')
    .replace(/\s+/g, '');
  if (!s) return null;

  // mm'ss(.ms) or mm:ss(.ms)
  const mmss = s.match(/^(\d+)[':](\d{1,2}(?:\.\d+)?)$/);
  if (mmss) {
    const mins = Number(mmss[1]);
    const secs = Number(mmss[2]);
    if (!Number.isFinite(mins) || !Number.isFinite(secs) || secs >= 60) return null;
    return +(mins * 60 + secs).toFixed(3);
  }

  // Plain seconds (e.g. "125.4" or "666")
  if (/^\d+(?:\.\d+)?$/.test(s)) {
    const val = Number(s);
    return Number.isFinite(val) && val >= 0 ? +val.toFixed(3) : null;
  }
  return null;
}

export function formatSectorTime(sec) {
  if (sec === null || sec === undefined || !Number.isFinite(sec)) return '---';
  if (sec < 60) return `${sec.toFixed(2)}s`;
  return formatTime(sec);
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
