// Cookie "copy as" formats and parsers for cookies pasted from other tools. Pure functions.
import { cookieHost, cookieUrl } from './cookies.js';
import { shellQuote } from './util.js';

export const COPY_FORMATS = [
  { id: 'json', label: 'JSON', hint: 'Larder cookie objects' },
  { id: 'header', label: 'Cookie header', hint: 'Cookie: a=1; b=2' },
  { id: 'setcookie', label: 'Set-Cookie lines', hint: 'One response header per cookie' },
  { id: 'curl', label: 'cURL', hint: "curl 'https://…' -b '…'" },
  { id: 'netscape', label: 'Netscape cookies.txt', hint: 'For curl -b file, wget, yt-dlp' },
  { id: 'js', label: 'document.cookie', hint: 'Script to paste in a console' },
  { id: 'playwright', label: 'Playwright storageState', hint: 'For browser.newContext({ storageState })' },
];

const pair = (c) => (c.name ? `${c.name}=${c.value}` : c.value);
export const toHeaderValue = (cookies) => cookies.map(pair).join('; ');
export const toHeader = (cookies) => `Cookie: ${toHeaderValue(cookies)}`;
export const toJSON = (cookies) => JSON.stringify(cookies, null, 2);

const SS_ATTR = { lax: 'Lax', strict: 'Strict', none: 'None' };
export function toSetCookie(cookies) {
  return cookies.map((c) => {
    const parts = [pair(c)];
    if (!c.hostOnly) parts.push(`Domain=${cookieHost(c)}`);
    parts.push(`Path=${c.path || '/'}`);
    if (c.expires != null) parts.push(`Expires=${new Date(c.expires * 1000).toUTCString()}`);
    if (c.secure) parts.push('Secure');
    if (c.httpOnly) parts.push('HttpOnly');
    if (SS_ATTR[c.sameSite]) parts.push(`SameSite=${SS_ATTR[c.sameSite]}`);
    if (c.partitionKey) parts.push('Partitioned');
    return `Set-Cookie: ${parts.join('; ')}`;
  }).join('\n');
}

export const toCurl = (cookies, url) => `curl ${shellQuote(url || (cookies[0] ? cookieUrl(cookies[0]) : 'https://example.com/'))} \\\n  -b ${shellQuote(toHeaderValue(cookies))}`;

export function toNetscape(cookies) {
  const lines = ['# Netscape HTTP Cookie File', '# Exported by Larder. Edit with care: fields are tab-separated.', ''];
  for (const c of cookies) {
    const domain = c.hostOnly ? cookieHost(c) : `.${cookieHost(c)}`;
    lines.push([`${c.httpOnly ? '#HttpOnly_' : ''}${domain}`, c.hostOnly ? 'FALSE' : 'TRUE', c.path || '/', c.secure ? 'TRUE' : 'FALSE', c.expires == null ? 0 : Math.round(c.expires), c.name, c.value].join('\t'));
  }
  return lines.join('\n') + '\n';
}

export function toJs(cookies) {
  const out = [];
  for (const c of cookies) {
    if (c.httpOnly) { out.push(`// ${c.name}: HttpOnly cookies cannot be set from script`); continue; }
    const parts = [pair(c), `path=${c.path || '/'}`];
    if (!c.hostOnly) parts.push(`domain=${cookieHost(c)}`);
    if (c.expires != null) parts.push(`expires=${new Date(c.expires * 1000).toUTCString()}`);
    if (c.secure) parts.push('secure');
    if (SS_ATTR[c.sameSite]) parts.push(`samesite=${SS_ATTR[c.sameSite].toLowerCase()}`);
    if (c.partitionKey) parts.push('partitioned');
    out.push(`document.cookie = ${JSON.stringify(parts.join('; '))};`);
  }
  return out.join('\n');
}

/** Playwright storageState. `origins` is [{origin, localStorage: [[k, v]]}] */
export function toPlaywright(cookies, origins = []) {
  return JSON.stringify({
    cookies: cookies.map((c) => {
      const o = { name: c.name, value: c.value, domain: c.hostOnly ? cookieHost(c) : `.${cookieHost(c)}`, path: c.path || '/', expires: c.expires == null ? -1 : c.expires, httpOnly: !!c.httpOnly, secure: !!c.secure, sameSite: SS_ATTR[c.sameSite] || 'Lax' };
      if (c.partitionKey?.topLevelSite) o.partitionKey = c.partitionKey.topLevelSite;
      return o;
    }),
    origins: origins.map((o) => ({ origin: o.origin, localStorage: (o.localStorage || []).map(([name, value]) => ({ name, value })) })),
  }, null, 2);
}

export function formatCookies(format, cookies, ctx = {}) {
  switch (format) {
    case 'json': return toJSON(cookies);
    case 'header': return toHeader(cookies);
    case 'setcookie': return toSetCookie(cookies);
    case 'curl': return toCurl(cookies, ctx.url);
    case 'netscape': return toNetscape(cookies);
    case 'js': return toJs(cookies);
    case 'playwright': return toPlaywright(cookies, ctx.origins);
    default: throw new Error(`Unknown format ${format}`);
  }
}

// ---------- parsing ----------

function normSameSite(v) {
  if (v == null) return 'unspecified';
  const s = String(v).toLowerCase();
  if (s === 'no_restriction' || s === 'none') return 'none';
  if (s === 'lax' || s === 'strict') return s;
  return 'unspecified';
}

function normExpires(o) {
  if (o.session === true) return null;
  let e = o.expires ?? o.expirationDate ?? o.expiry ?? o.expiresDate ?? null;
  if (e == null || e === '' || e === 'Session') return null;
  if (typeof e === 'string') {
    if (/^-?\d+(\.\d+)?$/.test(e)) e = Number(e);
    else { const t = Date.parse(e); return Number.isNaN(t) ? null : t / 1000; }
  }
  if (typeof e !== 'number' || !Number.isFinite(e) || e <= 0) return null;
  return e > 1e11 ? e / 1000 : e; // milliseconds → seconds
}

/** A cookie-like object from any common tool → Larder cookie, or null. */
export function normalizeForeignCookie(o, ctx = {}) {
  if (!o || typeof o !== 'object' || typeof o.name !== 'string') return null;
  let domain = typeof o.domain === 'string' && o.domain ? o.domain : typeof o.host === 'string' ? o.host : ctx.host;
  if (!domain && typeof o.url === 'string') { try { domain = new URL(o.url).hostname; } catch { /* ignore */ } }
  if (!domain) return null;
  const hostOnly = typeof o.hostOnly === 'boolean' ? o.hostOnly : !domain.startsWith('.');
  const host = domain.replace(/^\./, '');
  const c = {
    name: o.name,
    value: o.value == null ? '' : String(o.value),
    domain: hostOnly ? host : `.${host}`,
    hostOnly,
    path: typeof o.path === 'string' && o.path.startsWith('/') ? o.path : '/',
    secure: !!o.secure,
    httpOnly: !!(o.httpOnly ?? o.httponly),
    sameSite: normSameSite(o.sameSite ?? o.samesite),
    expires: normExpires(o),
  };
  const pk = o.partitionKey;
  if (typeof pk === 'string' && pk) c.partitionKey = { topLevelSite: pk };
  else if (pk && typeof pk === 'object' && typeof pk.topLevelSite === 'string' && pk.topLevelSite) {
    c.partitionKey = { topLevelSite: pk.topLevelSite };
    if (typeof pk.hasCrossSiteAncestor === 'boolean') c.partitionKey.hasCrossSiteAncestor = pk.hasCrossSiteAncestor;
  }
  if (typeof o.firstPartyDomain === 'string' && o.firstPartyDomain) c.firstPartyDomain = o.firstPartyDomain;
  return c;
}

export function parseNetscape(text) {
  const cookies = [];
  for (let line of text.split(/\r?\n/)) {
    let httpOnly = false;
    if (line.startsWith('#HttpOnly_')) { httpOnly = true; line = line.slice(10); }
    if (!line.trim() || line.startsWith('#')) continue;
    const f = line.split('\t');
    if (f.length < 7) continue;
    const [domain, sub, path, secure, exp, name, ...rest] = f;
    const hostOnly = !(sub.toUpperCase() === 'TRUE' || domain.startsWith('.'));
    const host = domain.replace(/^\./, '');
    const e = Number(exp);
    cookies.push({ name, value: rest.join('\t'), domain: hostOnly ? host : `.${host}`, hostOnly, path: path || '/', secure: secure.toUpperCase() === 'TRUE', httpOnly, sameSite: 'unspecified', expires: e > 0 ? e : null });
  }
  return cookies;
}

export function parseHeader(text, ctx = {}) {
  const body = text.replace(/^\s*cookie\s*:\s*/i, '');
  const cookies = [];
  for (const part of body.split(/;\s*/)) {
    if (!part.trim()) continue;
    const eq = part.indexOf('=');
    const name = eq < 0 ? '' : part.slice(0, eq).trim();
    const value = eq < 0 ? part.trim() : part.slice(eq + 1).trim();
    cookies.push({ name, value, domain: ctx.host || '', hostOnly: true, path: '/', secure: ctx.scheme ? ctx.scheme === 'https' : true, httpOnly: false, sameSite: 'unspecified', expires: null });
  }
  return cookies;
}

export function parseSetCookie(text, ctx = {}, nowSec = Date.now() / 1000) {
  const cookies = [];
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.replace(/^\s*set-cookie\s*:\s*/i, '').trim();
    if (!line) continue;
    const [first, ...attrs] = line.split(/;\s*/);
    const eq = first.indexOf('=');
    const c = { name: eq < 0 ? '' : first.slice(0, eq).trim(), value: eq < 0 ? first.trim() : first.slice(eq + 1).trim(), domain: ctx.host || '', hostOnly: true, path: '/', secure: false, httpOnly: false, sameSite: 'unspecified', expires: null };
    let maxAge = null;
    let partitioned = false;
    for (const a of attrs) {
      const i = a.indexOf('=');
      const k = (i < 0 ? a : a.slice(0, i)).trim().toLowerCase();
      const v = i < 0 ? '' : a.slice(i + 1).trim();
      if (k === 'domain' && v) { c.domain = `.${v.replace(/^\./, '')}`; c.hostOnly = false; }
      else if (k === 'path' && v.startsWith('/')) c.path = v;
      else if (k === 'expires') { const t = Date.parse(v); if (!Number.isNaN(t)) c.expires = t / 1000; }
      else if (k === 'max-age' && /^-?\d+$/.test(v)) maxAge = Number(v);
      else if (k === 'secure') c.secure = true;
      else if (k === 'httponly') c.httpOnly = true;
      else if (k === 'samesite') c.sameSite = normSameSite(v);
      else if (k === 'partitioned') partitioned = true;
    }
    if (maxAge != null) c.expires = nowSec + maxAge;
    if (partitioned && ctx.topLevelSite) c.partitionKey = { topLevelSite: ctx.topLevelSite };
    if (c.domain) cookies.push(c);
  }
  return cookies;
}

/**
 * Guess the format of pasted cookie text. Returns {format, cookies} or null.
 * JSON inputs are handled by bundle.parseInput; this covers the plain-text formats.
 */
export function parseCookieText(text, ctx = {}) {
  const t = text.trim();
  if (!t) return null;
  if (/^(#\s*(Netscape|HTTP Cookie File)|#HttpOnly_)/im.test(t) || /^[^\s#][^\t\n]*\t(TRUE|FALSE)\t\/[^\t\n]*\t(TRUE|FALSE)\t\d+\t/im.test(t)) {
    const cookies = parseNetscape(t);
    if (cookies.length) return { format: 'netscape', cookies };
  }
  if (/^\s*set-cookie\s*:/im.test(t)) {
    const cookies = parseSetCookie(t, ctx);
    if (cookies.length) return { format: 'setcookie', cookies };
  }
  if (/^\s*cookie\s*:/i.test(t) || (/^[^\s=;{}[\]"]+=[^\n]*$/.test(t) && !t.includes('\n'))) {
    const cookies = parseHeader(t, ctx);
    if (cookies.length && ctx.host) return { format: 'header', cookies };
  }
  return null;
}
