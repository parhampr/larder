// Recognise what a stored string holds (JSON, JWT, URL-encoded, Base64, timestamp) and decode it.
import { fmtDateTime, fmtDuration } from './util.js';

const JWT_RE = /^[A-Za-z0-9_-]{2,}\.[A-Za-z0-9_-]{2,}\.[A-Za-z0-9_-]*$/;
const B64_RE = /^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/;
const B64URL_RE = /^[A-Za-z0-9_-]+={0,2}$/;

function b64UrlToText(s) {
  const b = s.replace(/-/g, '+').replace(/_/g, '/');
  const bin = atob(b + '='.repeat((4 - (b.length % 4)) % 4));
  const u8 = Uint8Array.from(bin, (c) => c.charCodeAt(0));
  return new TextDecoder('utf-8', { fatal: true }).decode(u8);
}

export function tryJson(s) {
  if (typeof s !== 'string') return undefined;
  const t = s.trim();
  if (!t || !/^[[{"]/.test(t)) return undefined;
  try {
    const v = JSON.parse(t);
    return v !== null && typeof v === 'object' ? v : undefined;
  } catch { return undefined; }
}

/** Decode a JWT without verifying it. Returns null when the string is not a JWT. */
export function decodeJwt(s, now = Date.now()) {
  if (typeof s !== 'string' || !JWT_RE.test(s.trim())) return null;
  const [h, p, sig] = s.trim().split('.');
  let header;
  let payload;
  try { header = JSON.parse(b64UrlToText(h)); payload = JSON.parse(b64UrlToText(p)); } catch { return null; }
  if (!header || typeof header !== 'object' || !payload || typeof payload !== 'object') return null;
  const times = {};
  for (const k of ['exp', 'iat', 'nbf', 'auth_time']) if (typeof payload[k] === 'number') times[k] = payload[k] * 1000;
  let status = { kind: 'info', text: 'No expiry claim.' };
  if (times.nbf && times.nbf > now) status = { kind: 'warn', text: `Not valid for another ${fmtDuration(times.nbf - now)}.` };
  else if (times.exp) status = times.exp > now ? { kind: 'ok', text: `Token valid for ${fmtDuration(times.exp - now)}.` } : { kind: 'bad', text: `Token expired ${fmtDuration(now - times.exp)} ago.` };
  return { header, payload, signature: sig, times, status };
}

function tryUrl(s) {
  if (!/%[0-9A-Fa-f]{2}/.test(s)) return undefined;
  try {
    const d = decodeURIComponent(s.replace(/\+/g, ' '));
    return d !== s ? d : undefined;
  } catch { return undefined; }
}

function tryB64(s) {
  const t = s.trim();
  if (t.length < 16 || t.length % 4 === 1) return undefined;
  if (!(B64_RE.test(t) || B64URL_RE.test(t)) || /^\d+$/.test(t) || /^[0-9a-f]+$/i.test(t)) return undefined;
  try {
    const text = b64UrlToText(t.replace(/=+$/, ''));
    // printable text only
    if (!text || /[\u0000-\u0008\u000b\u000c\u000e-\u001f]/.test(text)) return undefined;
    return text;
  } catch { return undefined; }
}

/** Unix seconds or milliseconds between 2001 and 2100 → ms, else undefined. */
export function asTime(s) {
  if (typeof s === 'number') s = String(s);
  if (typeof s !== 'string' || !/^\d{10}(\d{3})?$/.test(s.trim())) return undefined;
  const n = Number(s.trim());
  const ms = s.trim().length === 13 ? n : n * 1000;
  return ms >= 978307200000 && ms <= 4102444800000 ? ms : undefined;
}

/**
 * Classify a string. `tag` is the short label shown in lists (or null).
 * kinds: jwt, json, url, b64, time, num, bool
 */
export function detect(value, now = Date.now()) {
  if (typeof value !== 'string' || !value) return { kind: null, tag: null };
  const v = value.length > 200000 ? value.slice(0, 200000) : value;
  const jwt = decodeJwt(v, now);
  if (jwt) return { kind: 'jwt', tag: 'JWT', jwt };
  const json = value.length <= 200000 ? tryJson(value) : undefined;
  if (json !== undefined) return { kind: 'json', tag: 'JSON', json };
  const time = asTime(v);
  if (time !== undefined) return { kind: 'time', tag: 'Time', time, text: fmtDateTime(time, true) };
  const url = tryUrl(v);
  if (url !== undefined) {
    const inner = tryJson(url);
    return { kind: 'url', tag: 'URL', text: url, json: inner };
  }
  const b64 = tryB64(v);
  if (b64 !== undefined) {
    const inner = tryJson(b64);
    return { kind: 'b64', tag: 'B64', text: b64, json: inner };
  }
  if (/^-?\d+(\.\d+)?$/.test(v) && v.length < 20) return { kind: 'num', tag: null };
  if (v === 'true' || v === 'false') return { kind: 'bool', tag: null };
  return { kind: null, tag: null };
}

/** Cheap version for long lists: tag only. */
export function detectTag(value) {
  if (typeof value !== 'string' || value.length < 2) return null;
  const c = value.charCodeAt(0);
  if ((c === 123 || c === 91) && value.length <= 100000) return tryJson(value) !== undefined ? 'JSON' : null; // { or [
  if (value.startsWith('eyJ') && JWT_RE.test(value)) return decodeJwt(value) ? 'JWT' : null;
  if (asTime(value) !== undefined) return 'Time';
  if (value.length <= 4000 && /%[0-9A-Fa-f]{2}/.test(value)) return 'URL';
  return null;
}
