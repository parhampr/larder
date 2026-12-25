// Small pure helpers shared by the UI, the core and the tests.

const encoder = new TextEncoder();
const decoder = new TextDecoder();

export const byteLen = (s) => {
  if (s == null) return 0;
  s = String(s);
  // fast path: pure ASCII needs no encoding pass
  for (let i = 0; i < s.length; i++) if (s.charCodeAt(i) > 127) return encoder.encode(s).length;
  return s.length;
};

export function fmtBytes(n) {
  if (n == null || Number.isNaN(n)) return '–';
  if (n < 1000) return `${n} B`;
  const units = ['kB', 'MB', 'GB', 'TB'];
  let v = n;
  let u = -1;
  do { v /= 1000; u++; } while (v >= 999.5 && u < units.length - 1);
  return `${v >= 100 ? Math.round(v) : v >= 10 ? v.toFixed(1).replace(/\.0$/, '') : v.toFixed(1).replace(/\.0$/, '')} ${units[u]}`;
}

export const fmtCount = (n) => (n == null ? '–' : Number(n).toLocaleString('en-US'));
export const plural = (n, one, many = one + 's') => `${fmtCount(n)} ${n === 1 ? one : many}`;

const STEPS = [[60, 'second'], [60, 'minute'], [24, 'hour'], [30.44, 'day'], [12, 'month'], [Infinity, 'year']];
/** "6 days", "12 hours" — magnitude of a duration in ms, largest sensible unit. */
export function fmtDuration(ms) {
  let v = Math.abs(ms) / 1000;
  for (const [size, name] of STEPS) {
    if (v < size) {
      const n = Math.max(1, Math.floor(v));
      return `${n} ${name}${n === 1 ? '' : 's'}`;
    }
    v /= size;
  }
  return '';
}
/** "in 6 days" / "2 minutes ago" / "just now". */
export function relTime(ms, now = Date.now()) {
  const d = ms - now;
  if (Math.abs(d) < 5000) return 'just now';
  return d > 0 ? `in ${fmtDuration(d)}` : `${fmtDuration(d)} ago`;
}

const DT = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false });
const DTS = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false });
export const fmtDateTime = (ms, seconds = false) => (Number.isFinite(ms) ? (seconds ? DTS : DT).format(new Date(ms)) : 'Invalid date');

const pad = (n, w = 2) => String(n).padStart(w, '0');
/** value for <input type="datetime-local" step="1"> in local time */
export function toLocalInput(ms) {
  const d = new Date(ms);
  if (Number.isNaN(d.getTime())) return '';
  return `${pad(d.getFullYear(), 4)}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
}
export function fromLocalInput(str) {
  if (!str) return null;
  const ms = new Date(str).getTime();
  return Number.isNaN(ms) ? null : ms;
}
/** 20261225-093000 */
export function fileStamp(d = new Date()) {
  return `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}-${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}`;
}

export function debounce(fn, ms) {
  let t;
  const run = (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); };
  run.cancel = () => clearTimeout(t);
  return run;
}
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
export const uid = () => (globalThis.crypto?.randomUUID ? crypto.randomUUID() : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`);
export const cx = (...a) => a.flat().filter(Boolean).join(' ');
export const errMsg = (e) => (e && (e.message || e.name)) || String(e);
export const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

export function bytesToB64(u8) {
  let s = '';
  for (let i = 0; i < u8.length; i += 0x8000) s += String.fromCharCode.apply(null, u8.subarray(i, i + 0x8000));
  return btoa(s);
}
export function b64ToBytes(b64) {
  const s = atob(b64);
  const u8 = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) u8[i] = s.charCodeAt(i);
  return u8;
}
export const textToBytes = (t) => encoder.encode(t);
export const bytesToText = (u8) => decoder.decode(u8);
export const textToB64 = (t) => bytesToB64(encoder.encode(t));
/** decoded size of a Base64 string without decoding it */
export function b64Size(b64) {
  if (!b64) return 0;
  const pad = b64.endsWith('==') ? 2 : b64.endsWith('=') ? 1 : 0;
  return Math.floor((b64.length * 3) / 4) - pad;
}

export function isTextMime(type = '') {
  const t = type.toLowerCase();
  return t.startsWith('text/') || /(json|xml|javascript|ecmascript|x-www-form-urlencoded|svg|yaml|csv|graphql|x-sh|html)/.test(t);
}
/** true when the bytes decode as UTF-8 text without control characters */
export function looksLikeText(u8) {
  const n = Math.min(u8.length, 4096);
  for (let i = 0; i < n; i++) {
    const c = u8[i];
    if (c === 0 || (c < 32 && c !== 9 && c !== 10 && c !== 13)) return false;
  }
  try { new TextDecoder('utf-8', { fatal: true }).decode(u8.subarray(0, n > 4 ? n - 4 : n)); return true; } catch { return false; }
}
export function hexdump(u8, max = 512) {
  const out = [];
  const n = Math.min(u8.length, max);
  for (let o = 0; o < n; o += 16) {
    const row = u8.subarray(o, Math.min(o + 16, n));
    const hex = Array.from(row, (b) => b.toString(16).padStart(2, '0')).join(' ');
    const asc = Array.from(row, (b) => (b >= 32 && b < 127 ? String.fromCharCode(b) : '.')).join('');
    out.push(`${o.toString(16).padStart(6, '0')}  ${hex.padEnd(47)}  ${asc}`);
  }
  if (u8.length > n) out.push(`… ${fmtBytes(u8.length - n)} more`);
  return out.join('\n');
}

/** Subsequence match for the command palette. Returns null or {score, idx[]} (higher is better). */
export function fuzzy(query, text) {
  const q = query.toLowerCase().trim();
  if (!q) return { score: 0, idx: [] };
  const t = text.toLowerCase();
  const at = t.indexOf(q);
  if (at >= 0) return { score: 1000 - at - (t.length - q.length) * 0.1 + (at === 0 || /\W/.test(t[at - 1]) ? 50 : 0), idx: Array.from(q, (_, i) => at + i) };
  const idx = [];
  let ti = 0;
  let score = 0;
  let prev = -2;
  for (const ch of q) {
    if (ch === ' ') continue;
    const f = t.indexOf(ch, ti);
    if (f < 0) return null;
    score += f === prev + 1 ? 8 : f === 0 || /\W/.test(t[f - 1]) ? 6 : 1;
    idx.push(f);
    prev = f;
    ti = f + 1;
  }
  return { score: score - t.length * 0.05, idx };
}

/** Single-line preview of arbitrary text: control characters made visible, length capped. */
export function oneLine(s, max = 400) {
  s = String(s ?? '');
  if (s.length > max) s = s.slice(0, max) + '…';
  return s.replace(/[\n\r\t\u0000-\u001f]/g, (c) => (c === '\n' ? '↵' : c === '\t' ? '→' : c === '\r' ? '' : '·'));
}

export const shellQuote = (s) => `'${String(s).replace(/'/g, `'\\''`)}'`;
export const sortBy = (arr, key, dir = 1) => [...arr].sort((a, b) => {
  const x = key(a);
  const y = key(b);
  if (x == null && y == null) return 0;
  if (x == null) return 1;
  if (y == null) return -1;
  return (typeof x === 'number' && typeof y === 'number' ? x - y : String(x).localeCompare(String(y), undefined, { numeric: true, sensitivity: 'base' })) * dir;
});
