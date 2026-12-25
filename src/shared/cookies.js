// Cookie shape used in Larder files, and conversion to and from the browser API. Pure functions.
import { byteLen } from './util.js';

export const SAME_SITE = ['unspecified', 'lax', 'strict', 'none'];
export const SAME_SITE_LABEL = { unspecified: 'Unset', lax: 'Lax', strict: 'Strict', none: 'None' };
const API_TO_FILE = { no_restriction: 'none', lax: 'lax', strict: 'strict', unspecified: 'unspecified' };
const FILE_TO_API = { none: 'no_restriction', lax: 'lax', strict: 'strict', unspecified: 'unspecified' };

export const cookieHost = (c) => String(c.domain || '').replace(/^\./, '');
const withDot = (host, hostOnly) => (hostOnly ? host : `.${host}`);

/** browser cookie → file cookie */
export function fromApi(c) {
  const hostOnly = !!c.hostOnly;
  const out = {
    name: c.name,
    value: c.value,
    domain: withDot(String(c.domain).replace(/^\./, ''), hostOnly),
    hostOnly,
    path: c.path,
    secure: !!c.secure,
    httpOnly: !!c.httpOnly,
    sameSite: API_TO_FILE[c.sameSite] ?? 'unspecified',
    expires: c.session || c.expirationDate == null ? null : c.expirationDate,
  };
  if (c.partitionKey && c.partitionKey.topLevelSite) {
    out.partitionKey = { topLevelSite: c.partitionKey.topLevelSite };
    if (typeof c.partitionKey.hasCrossSiteAncestor === 'boolean') out.partitionKey.hasCrossSiteAncestor = c.partitionKey.hasCrossSiteAncestor;
  }
  if (c.firstPartyDomain) out.firstPartyDomain = c.firstPartyDomain;
  return out;
}

/** Stable identity of a cookie inside one cookie store. */
export const cookieId = (c) => [c.name, c.domain, c.path, c.partitionKey?.topLevelSite || '', c.firstPartyDomain || ''].join('\u0001');

/**
 * URLs the cookie applies to, best first. The cookie API derives its checks from the URL, and the
 * browsers disagree on localhost: Chrome wants a first-party partitioned cookie's URL to have the
 * top-level site's scheme, Firefox wants https for anything Secure. Callers try them in order.
 */
export function cookieUrls(c) {
  const path = c.path && c.path.startsWith('/') ? c.path : '/';
  const order = c.secure ? ['https', 'http'] : ['http', 'https'];
  const pk = c.partitionKey;
  if (pk && pk.hasCrossSiteAncestor === false) {
    const m = /^([a-z][a-z0-9+.-]*):\/\//i.exec(pk.topLevelSite || '');
    const scheme = m && m[1].toLowerCase();
    if (scheme && order.includes(scheme)) order.sort((a, b) => (a === scheme ? -1 : b === scheme ? 1 : 0));
  }
  return order.map((s) => `${s}://${cookieHost(c)}${path}`);
}
export const cookieUrl = (c) => cookieUrls(c)[0];

function partitionOf(c) {
  if (!c.partitionKey?.topLevelSite) return undefined;
  const pk = { topLevelSite: c.partitionKey.topLevelSite };
  if (typeof c.partitionKey.hasCrossSiteAncestor === 'boolean') pk.hasCrossSiteAncestor = c.partitionKey.hasCrossSiteAncestor;
  return pk;
}

/** file cookie → details for cookies.set() */
export function toApiSet(c, { storeId, firefox, url } = {}) {
  const d = { url: url || cookieUrl(c), name: c.name, value: c.value, path: c.path || '/', secure: !!c.secure, httpOnly: !!c.httpOnly, sameSite: FILE_TO_API[c.sameSite] ?? 'unspecified' };
  if (!c.hostOnly) d.domain = withDot(cookieHost(c), false);
  if (c.expires != null) d.expirationDate = c.expires;
  if (storeId != null) d.storeId = storeId;
  const pk = partitionOf(c);
  if (pk) d.partitionKey = pk;
  if (firefox && c.firstPartyDomain != null) d.firstPartyDomain = c.firstPartyDomain;
  return d;
}

/** file cookie → details for cookies.remove() / cookies.get() */
export function toApiRef(c, { storeId, firefox, url } = {}) {
  const d = { url: url || cookieUrl(c), name: c.name };
  if (storeId != null) d.storeId = storeId;
  const pk = partitionOf(c);
  if (pk) d.partitionKey = pk;
  if (firefox) d.firstPartyDomain = c.firstPartyDomain || '';
  return d;
}

export const cookieSize = (c) => byteLen(c.name) + byteLen(c.value);

/** Does the cookie apply to `host`, on some path? Host-only cookies match that host alone; domain cookies match it and its sub-domains. */
export function domainMatches(c, host) {
  const d = cookieHost(c);
  return c.hostOnly ? host === d : host === d || host.endsWith(`.${d}`);
}

/** The stored form of a cookie's domain: lower case, with a leading dot exactly when it is not host-only. */
export function normalizeCookie(c) {
  const host = cookieHost(c).toLowerCase();
  const hostOnly = !!c.hostOnly;
  return { ...c, hostOnly, domain: hostOnly ? host : `.${host}` };
}

/**
 * Is this cookie part of `site`'s own data? True for cookies on the site's registrable domain
 * and for third-party cookies partitioned under it. Anything else belongs to another site.
 */
export function belongsToSite(c, site) {
  const host = cookieHost(c).toLowerCase();
  const reg = String(site.registrable || site.host || '').toLowerCase();
  if (reg && (host === reg || host.endsWith(`.${reg}`))) return true;
  return !!(c.partitionKey && c.partitionKey.topLevelSite && site.topLevelSite && c.partitionKey.topLevelSite === site.topLevelSite);
}

const BAD_NAME = /[\u0000-\u001f\u007f;=\s]/;
const BAD_VALUE = /[\u0000-\u001f\u007f;]/;
const DAY = 86400;

/** Problems the browser would reject (errors, keyed by field) and things worth knowing (warnings). */
export function validateCookie(c, nowSec = Date.now() / 1000) {
  const errors = {};
  const warnings = [];
  if (BAD_NAME.test(c.name ?? '')) errors.name = 'Names cannot contain spaces, “=”, “;” or control characters.';
  if (!c.name && !c.value) errors.name = 'A cookie needs a name or a value.';
  if (BAD_VALUE.test(c.value ?? '')) errors.value = 'Values cannot contain “;” or control characters. URL-encode them first.';
  const host = cookieHost(c);
  if (!host) errors.domain = 'Enter the host this cookie belongs to.';
  else if (/[\s/:@]/.test(host) && !host.startsWith('[')) errors.domain = 'Use a bare host name, such as app.example.com.';
  if (!c.path || !c.path.startsWith('/')) errors.path = 'Paths start with “/”.';
  if (c.sameSite === 'none' && !c.secure) errors.sameSite = 'SameSite=None only works on Secure cookies. Turn on Secure.';
  if ((c.name || '').startsWith('__Host-')) {
    if (!c.secure) errors.secure = '__Host- cookies must be Secure.';
    if (c.path !== '/') errors.path = '__Host- cookies must use path “/”.';
    if (!c.hostOnly) errors.domain = '__Host- cookies must be host-only.';
  } else if ((c.name || '').startsWith('__Secure-') && !c.secure) {
    errors.secure = '__Secure- cookies must be Secure.';
  }
  if (c.partitionKey) {
    if (!c.secure) errors.secure = 'Partitioned cookies must be Secure.';
    if (!/^[a-z][a-z0-9+.-]*:\/\/[^/\s]+$/i.test(c.partitionKey.topLevelSite || '')) errors.partitionKey = 'Enter the top-level site, such as https://example.com.';
  }
  if (c.expires != null) {
    if (!Number.isFinite(c.expires)) errors.expires = 'Pick a date and time.';
    else if (c.expires <= nowSec) warnings.push('This expiry is in the past, so saving removes the cookie.');
    else if (c.expires - nowSec > 400 * DAY) warnings.push('Browsers cap cookie lifetime at about 400 days; the expiry will be shortened.');
  }
  const size = cookieSize(c);
  if (size > 4096) warnings.push(`Name and value are ${size} bytes. Most browsers drop cookies over 4096 bytes.`);
  return { errors, warnings, ok: Object.keys(errors).length === 0 };
}

/** Expiry classification for the list. */
export function expiryInfo(c, nowSec = Date.now() / 1000) {
  if (c.expires == null) return { kind: 'session' };
  const left = c.expires - nowSec;
  if (left <= 0) return { kind: 'expired', left };
  return { kind: left < DAY ? 'soon' : 'ok', left };
}

export function blankCookie(site) {
  return { name: '', value: '', domain: site?.host || '', hostOnly: true, path: '/', secure: site ? site.scheme === 'https' : true, httpOnly: false, sameSite: 'lax', expires: null };
}
