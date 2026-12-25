// The Larder file format ("bundle"): build, serialise, parse, validate, count, diff. Pure functions.
import { cookieHost, cookieId, normalizeCookie, SAME_SITE } from './cookies.js';
import { normalizeForeignCookie, parseCookieText } from './formats.js';
import { isIp, registrableDomain } from './psl.js';
import { findUnsupported, typedText, validateTyped } from './typed.js';
import { b64Size, byteLen } from './util.js';

export const FORMAT = 'larder.site-data';
export const FORMAT_VERSION = 1;

export const TYPES = [
  { id: 'cookies', key: 'cookies', label: 'Cookies', short: 'Cookies', color: 'var(--t-cookies)' },
  { id: 'local', key: 'localStorage', label: 'Local storage', short: 'Local', color: 'var(--t-local)' },
  { id: 'session', key: 'sessionStorage', label: 'Session storage', short: 'Session', color: 'var(--t-session)' },
  { id: 'idb', key: 'indexedDB', label: 'IndexedDB', short: 'IndexedDB', color: 'var(--t-idb)' },
  { id: 'cache', key: 'cacheStorage', label: 'Cache storage', short: 'Cache', color: 'var(--t-cache)' },
  { id: 'workers', key: 'serviceWorkers', label: 'Service workers', short: 'Workers', color: 'var(--t-workers)', referenceOnly: true },
  { id: 'files', key: 'files', label: 'Files', short: 'Files', color: 'var(--t-files)' },
];
export const TYPE = Object.fromEntries(TYPES.map((t) => [t.id, t]));
export const IMPORTABLE = TYPES.filter((t) => !t.referenceOnly).map((t) => t.id);

/**
 * `covers` says which cookies the capture looked at: {cookieScope: 'host' | 'site', embedded: boolean}.
 * A Replace import or a snapshot switch removes live cookies that are missing from the file, and it
 * may only do that inside the part of the site the file actually covers.
 */
export function makeBundle({ site, data, generator, exportedAt = new Date(), covers }) {
  const source = { url: site?.url || '', origin: site?.origin || '', host: site?.host || '', title: site?.title || '' };
  if (covers && (data || {}).cookies !== undefined) { source.cookieScope = covers.cookieScope === 'site' ? 'site' : 'host'; source.embedded = !!covers.embedded; }
  return {
    format: FORMAT,
    version: FORMAT_VERSION,
    exportedAt: exportedAt.toISOString(),
    generator: generator || { name: 'Larder' },
    source,
    data: data || {},
  };
}

// ---------- serialise ----------

const J = JSON.stringify;
const lines = (arr, pad) => (arr.length ? `[\n${arr.map((x) => pad + '  ' + J(x)).join(',\n')}\n${pad}]` : '[]');

/** Readable JSON: one cookie, key, record or cache entry per line. Returns an array of string parts. */
export function serializeBundle(b) {
  const parts = [];
  const head = { format: b.format, version: b.version, exportedAt: b.exportedAt, generator: b.generator, source: b.source };
  parts.push(J(head, null, 2).replace(/\n}$/, ',\n  "data": {\n'));
  const d = b.data || {};
  const keys = TYPES.map((t) => t.key).filter((k) => d[k] !== undefined);
  keys.forEach((key, i) => {
    const pad = '    ';
    let body;
    if (key === 'indexedDB') {
      body = d[key].length ? `[\n${d[key].map((db) => {
        const stores = db.stores.length ? `[\n${db.stores.map((s) => {
          const meta = { name: s.name, keyPath: s.keyPath ?? null, autoIncrement: !!s.autoIncrement, indexes: s.indexes || [] };
          return `${pad}      ${J(meta).slice(0, -1)},"records":${lines(s.records || [], pad + '      ')}}`;
        }).join(',\n')}\n${pad}    ]` : '[]';
        return `${pad}  {"name":${J(db.name)},"version":${J(db.version)},"stores":${stores}}`;
      }).join(',\n')}\n${pad}]` : '[]';
    } else if (key === 'cacheStorage') {
      body = d[key].length ? `[\n${d[key].map((c) => `${pad}  {"name":${J(c.name)},"entries":${lines(c.entries || [], pad + '  ')}}`).join(',\n')}\n${pad}]` : '[]';
    } else {
      body = lines(d[key], pad);
    }
    parts.push(`${pad}${J(key)}: ${body}${i < keys.length - 1 ? ',' : ''}\n`);
  });
  parts.push('  }\n}\n');
  return parts;
}

export async function gzipBlob(blob) {
  return new Response(blob.stream().pipeThrough(new CompressionStream('gzip'))).blob();
}
export async function bundleToBlob(bundle, { gzip = false } = {}) {
  const blob = new Blob(serializeBundle(bundle), { type: 'application/json' });
  return gzip ? new Blob([await gzipBlob(blob)], { type: 'application/gzip' }) : blob;
}
export function bundleFileName(host, date = new Date(), gzip = false, suffix = '') {
  const p = (n) => String(n).padStart(2, '0');
  const stamp = `${date.getFullYear()}${p(date.getMonth() + 1)}${p(date.getDate())}-${p(date.getHours())}${p(date.getMinutes())}${p(date.getSeconds())}`;
  const safe = String(host || 'site').replace(/[^a-z0-9.-]+/gi, '_');
  return `larder-${safe}${suffix ? '-' + suffix : ''}-${stamp}.json${gzip ? '.gz' : ''}`;
}

/** File / Blob / ArrayBuffer → text, transparently gunzipping. */
export async function readAsText(input) {
  const buf = input instanceof ArrayBuffer ? input : await input.arrayBuffer();
  const u8 = new Uint8Array(buf);
  if (u8.length > 2 && u8[0] === 0x1f && u8[1] === 0x8b) {
    try {
      return await new Response(new Blob([u8]).stream().pipeThrough(new DecompressionStream('gzip'))).text();
    } catch {
      throw new Error('The file looks gzip-compressed but could not be decompressed. It may be truncated.');
    }
  }
  return new TextDecoder('utf-8').decode(u8);
}

// ---------- validate ----------

const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const isPair = (e) => Array.isArray(e) && e.length === 2 && typeof e[0] === 'string' && typeof e[1] === 'string';

function validateCookieShape(c, p, err) {
  if (!isObj(c)) return err(`${p}: expected an object`);
  if (typeof c.name !== 'string') err(`${p}.name: expected a string`);
  if (typeof c.value !== 'string') err(`${p}.value: expected a string`);
  if (typeof c.domain !== 'string' || !c.domain) err(`${p}.domain: expected a host name`);
  if (typeof c.path !== 'string' || !c.path.startsWith('/')) err(`${p}.path: expected a path starting with "/"`);
  if (typeof c.hostOnly !== 'boolean') err(`${p}.hostOnly: expected true or false`);
  if (typeof c.secure !== 'boolean') err(`${p}.secure: expected true or false`);
  if (typeof c.httpOnly !== 'boolean') err(`${p}.httpOnly: expected true or false`);
  if (!SAME_SITE.includes(c.sameSite)) err(`${p}.sameSite: expected one of ${SAME_SITE.join(', ')}`);
  if (!(c.expires === null || (typeof c.expires === 'number' && Number.isFinite(c.expires)))) err(`${p}.expires: expected unix seconds or null`);
  if (c.partitionKey !== undefined && !(isObj(c.partitionKey) && typeof c.partitionKey.topLevelSite === 'string')) err(`${p}.partitionKey: expected {topLevelSite}`);
}

function validateKeyPath(kp) {
  return kp === null || kp === undefined || typeof kp === 'string' || (Array.isArray(kp) && kp.every((x) => typeof x === 'string'));
}

/** Structural validation. Returns {errors: string[], warnings: string[]}. */
export function validateBundle(b) {
  const errors = [];
  const warnings = [];
  const err = (m) => { if (errors.length < 40) errors.push(m); };
  if (!isObj(b)) return { errors: ['The file does not contain a JSON object.'], warnings };
  if (b.format !== FORMAT) return { errors: [`format: expected "${FORMAT}", found ${J(b.format)}`], warnings };
  if (!Number.isInteger(b.version)) err('version: expected a whole number');
  else if (b.version > FORMAT_VERSION) return { errors: [`This file uses format version ${b.version}. This copy of Larder reads version ${FORMAT_VERSION}. Update Larder to import it.`], warnings };
  if (!isObj(b.data)) return { errors: [...errors, 'data: expected an object with the exported types'], warnings };
  const d = b.data;
  for (const k of Object.keys(d)) if (!TYPES.some((t) => t.key === k)) warnings.push(`data.${k}: unknown type, ignored`);

  if (d.cookies !== undefined) {
    if (!Array.isArray(d.cookies)) err('data.cookies: expected an array');
    else d.cookies.forEach((c, i) => validateCookieShape(c, `data.cookies[${i}]`, err));
  }
  for (const k of ['localStorage', 'sessionStorage']) {
    if (d[k] === undefined) continue;
    if (!Array.isArray(d[k])) err(`data.${k}: expected an array of [key, value] pairs`);
    else d[k].forEach((e, i) => { if (!isPair(e)) err(`data.${k}[${i}]: expected [key, value] as two strings`); });
  }
  if (d.indexedDB !== undefined) {
    if (!Array.isArray(d.indexedDB)) err('data.indexedDB: expected an array of databases');
    else d.indexedDB.forEach((db, i) => {
      const p = `data.indexedDB[${i}]`;
      if (!isObj(db)) return err(`${p}: expected an object`);
      if (typeof db.name !== 'string') err(`${p}.name: expected a string`);
      if (!Number.isInteger(db.version) || db.version < 1) err(`${p}.version: expected a whole number of 1 or more`);
      if (!Array.isArray(db.stores)) return err(`${p}.stores: expected an array`);
      db.stores.forEach((s, j) => {
        const q = `${p}.stores[${j}]`;
        if (!isObj(s)) return err(`${q}: expected an object`);
        if (typeof s.name !== 'string') err(`${q}.name: expected a string`);
        if (!validateKeyPath(s.keyPath)) err(`${q}.keyPath: expected null, a string or an array of strings`);
        if (s.indexes !== undefined) {
          if (!Array.isArray(s.indexes)) err(`${q}.indexes: expected an array`);
          else s.indexes.forEach((ix, k) => {
            if (!isObj(ix) || typeof ix.name !== 'string' || ix.keyPath == null || !validateKeyPath(ix.keyPath)) err(`${q}.indexes[${k}]: expected {name, keyPath}`);
          });
        }
        if (!Array.isArray(s.records)) return err(`${q}.records: expected an array`);
        s.records.forEach((r, k) => {
          if (errors.length >= 40) return;
          const rp = `${q}.records[${k}]`;
          if (!isObj(r) || !('value' in r)) return err(`${rp}: expected {key, value}`);
          if ('key' in r) for (const e of validateTyped(r.key, `${rp}.key`)) err(e);
          for (const e of validateTyped(r.value, `${rp}.value`)) err(e);
        });
      });
    });
  }
  if (d.cacheStorage !== undefined) {
    if (!Array.isArray(d.cacheStorage)) err('data.cacheStorage: expected an array of caches');
    else d.cacheStorage.forEach((c, i) => {
      const p = `data.cacheStorage[${i}]`;
      if (!isObj(c) || typeof c.name !== 'string') return err(`${p}: expected {name, entries}`);
      if (!Array.isArray(c.entries)) return err(`${p}.entries: expected an array`);
      c.entries.forEach((e, j) => {
        const q = `${p}.entries[${j}]`;
        if (!isObj(e) || !isObj(e.request) || !isObj(e.response)) return err(`${q}: expected {request, response}`);
        if (typeof e.request.url !== 'string') err(`${q}.request.url: expected a string`);
        if (!Number.isInteger(e.response.status)) err(`${q}.response.status: expected a number`);
        const body = e.response.body;
        if (!(body === null || body === undefined || (isObj(body) && (body.opaque === true || (body.encoding === 'base64' && typeof body.data === 'string'))))) err(`${q}.response.body: expected null, {"opaque": true} or {"encoding": "base64", "data"}`);
      });
    });
  }
  if (d.serviceWorkers !== undefined && !Array.isArray(d.serviceWorkers)) err('data.serviceWorkers: expected an array');
  if (d.files !== undefined) {
    if (!Array.isArray(d.files)) err('data.files: expected an array');
    else d.files.forEach((f, i) => {
      const p = `data.files[${i}]`;
      if (!isObj(f) || typeof f.path !== 'string' || !f.path) return err(`${p}: expected {path, kind}`);
      if (f.kind !== 'file' && f.kind !== 'directory') err(`${p}.kind: expected "file" or "directory"`);
      if (f.kind === 'file' && typeof f.data !== 'string') err(`${p}.data: expected Base64 text`);
      if (f.path.split('/').some((seg) => seg === '..' || seg === '.' || seg === '')) err(`${p}.path: not a valid relative path`);
    });
  }
  return { errors, warnings };
}

// ---------- parse anything a developer might paste or drop ----------

const SOURCE_LABEL = {
  larder: 'Larder file',
  'cookie-json': 'cookie list (JSON)',
  playwright: 'Playwright storageState',
  netscape: 'Netscape cookies.txt',
  header: 'Cookie header',
  setcookie: 'Set-Cookie lines',
  'kv-object': 'key–value object',
};
export const sourceLabel = (f) => SOURCE_LABEL[f] || f;

/**
 * text → {ok: true, bundle, sourceFormat, notes[], warnings[]} or {ok: false, errors[]}.
 * ctx: {host, origin, scheme, topLevelSite} of the site being imported into (used for bare cookie headers).
 */
export function parseInput(text, ctx = {}) {
  const t = (text || '').replace(/^\uFEFF/, '').trim();
  if (!t) return { ok: false, errors: ['The file is empty.'] };
  let json;
  let jsonError;
  if (/^[[{]/.test(t)) {
    try { json = JSON.parse(t); } catch (e) { jsonError = e.message; }
  }
  if (json === undefined) {
    const guess = parseCookieText(t, ctx);
    if (guess) return { ok: true, sourceFormat: guess.format, bundle: makeBundle({ site: ctx, data: { cookies: guess.cookies } }), notes: [], warnings: [] };
    return { ok: false, errors: [jsonError ? `Not valid JSON: ${jsonError}` : 'This is not a Larder file, cookie JSON, Netscape cookies.txt or a Cookie header.'] };
  }
  if (isObj(json) && typeof json.format === 'string') {
    const { errors, warnings } = validateBundle(json);
    if (errors.length) return { ok: false, errors };
    // Hand-written files may leave these out, and may spell a cookie's domain differently from the browser.
    const bundle = { ...json, source: isObj(json.source) ? json.source : {}, generator: isObj(json.generator) ? json.generator : {} };
    if (Array.isArray(json.data.cookies)) bundle.data = { ...json.data, cookies: json.data.cookies.map(normalizeCookie) };
    return { ok: true, sourceFormat: 'larder', bundle, notes: [], warnings };
  }
  const notes = [];
  if (Array.isArray(json)) {
    const cookies = json.map((o) => normalizeForeignCookie(o, ctx)).filter(Boolean);
    if (!cookies.length) return { ok: false, errors: ['The JSON array does not contain cookie objects (each needs at least name and domain).'] };
    if (cookies.length < json.length) notes.push(`${json.length - cookies.length} entries were not cookies and were skipped.`);
    return { ok: true, sourceFormat: 'cookie-json', bundle: makeBundle({ site: ctx, data: { cookies } }), notes, warnings: [] };
  }
  if (isObj(json) && Array.isArray(json.cookies) && (json.origins === undefined || Array.isArray(json.origins))) {
    const cookies = json.cookies.map((o) => normalizeForeignCookie(o, ctx)).filter(Boolean);
    const data = { cookies };
    const origins = json.origins || [];
    const mine = origins.find((o) => o && o.origin === ctx.origin) || (origins.length === 1 ? origins[0] : null);
    if (mine && Array.isArray(mine.localStorage)) {
      data.localStorage = mine.localStorage.filter((e) => e && typeof e.name === 'string').map((e) => [e.name, String(e.value ?? '')]);
      if (mine.origin !== ctx.origin) notes.push(`Local storage in the file belongs to ${mine.origin}.`);
    }
    if (origins.length > 1) notes.push(`${origins.length - (mine ? 1 : 0)} other origins in the file were skipped.`);
    return { ok: true, sourceFormat: 'playwright', bundle: makeBundle({ site: ctx, data }), notes, warnings: [] };
  }
  if (isObj(json) && Object.keys(json).length && Object.values(json).every((v) => v === null || ['string', 'number', 'boolean'].includes(typeof v))) {
    const entries = Object.entries(json).map(([k, v]) => [k, v === null ? 'null' : String(v)]);
    return { ok: true, sourceFormat: 'kv-object', bundle: makeBundle({ site: ctx, data: { localStorage: entries } }), notes: ['Read as local storage keys. Switch to session storage below if that is what you meant.'], warnings: [] };
  }
  return { ok: false, errors: ['The JSON was read, but it is not a Larder file, a cookie list, a Playwright storageState or a flat key–value object.'] };
}

/**
 * What the browser would not hand over when this data was captured. → {values, kinds, opaque}
 *  values: IndexedDB values with no exportable form (a non-extractable CryptoKey, for one)
 *  opaque: cached cross-origin responses, which are listed without their bodies
 */
export function notExportable(data = {}) {
  const kinds = [];
  for (const db of data.indexedDB || []) for (const st of db.stores || []) for (const rec of st.records || []) findUnsupported(rec.value, kinds, 0, 10000);
  let opaque = 0;
  for (const c of data.cacheStorage || []) for (const e of c.entries || []) if (e.response && e.response.body && e.response.body.opaque) opaque++;
  return { values: kinds.length, kinds: [...new Set(kinds)], opaque };
}
/** One sentence for a toast, or '' when everything was captured. */
export function notExportableText(data) {
  const { values, kinds, opaque } = notExportable(data);
  const parts = [];
  if (values) parts.push(`${values} IndexedDB value${values === 1 ? '' : 's'} the browser will not export (${kinds.join(', ')})`);
  if (opaque) parts.push(`the bodies of ${opaque} opaque cached response${opaque === 1 ? '' : 's'}`);
  return parts.length ? `Not in it: ${parts.join(', and ')}.` : '';
}

// ---------- counts ----------

/** Per type: {count, bytes, detail}. Only types present in `data` are returned. */
export function countData(data = {}) {
  const out = {};
  if (data.cookies) out.cookies = { count: data.cookies.length, bytes: data.cookies.reduce((n, c) => n + byteLen(c.name) + byteLen(c.value), 0) };
  for (const [id, key] of [['local', 'localStorage'], ['session', 'sessionStorage']]) {
    if (data[key]) out[id] = { count: data[key].length, bytes: data[key].reduce((n, [k, v]) => n + byteLen(k) + byteLen(v), 0) };
  }
  if (data.indexedDB) {
    let records = 0;
    let stores = 0;
    let bytes = 0;
    for (const db of data.indexedDB) for (const s of db.stores || []) { stores++; records += (s.records || []).length; for (const r of s.records || []) bytes += J(r).length; }
    out.idb = { count: records, dbs: data.indexedDB.length, stores, bytes };
  }
  if (data.cacheStorage) {
    let entries = 0;
    let bytes = 0;
    for (const c of data.cacheStorage) for (const e of c.entries || []) { entries++; bytes += e.response?.body?.data ? b64Size(e.response.body.data) : 0; }
    out.cache = { count: entries, caches: data.cacheStorage.length, bytes };
  }
  if (data.serviceWorkers) out.workers = { count: data.serviceWorkers.length, bytes: 0 };
  if (data.files) out.files = { count: data.files.filter((f) => f.kind === 'file').length, dirs: data.files.filter((f) => f.kind === 'directory').length, bytes: data.files.reduce((n, f) => n + (f.data ? b64Size(f.data) : 0), 0) };
  return out;
}

// ---------- diff ----------

const cookieSame = (a, b) => a.value === b.value && a.secure === b.secure && a.httpOnly === b.httpOnly && a.sameSite === b.sameSite && a.hostOnly === b.hostOnly && (a.expires == null) === (b.expires == null) && (a.expires == null || Math.abs(a.expires - b.expires) < 1.5);
function cookieChange(a, b) {
  // list only what differs, so an expiry change is not buried under attributes that stayed the same
  const A = [];
  const B = [];
  const both = (x, y) => { A.push(x); B.push(y); };
  const exp = (c) => (c.expires == null ? 'session cookie' : `expires ${new Date(Math.round(c.expires) * 1000).toISOString().slice(0, 19)}Z`);
  if (a.value !== b.value) both(a.value, b.value);
  if (a.hostOnly !== b.hostOnly) both(a.hostOnly ? 'host-only' : 'domain cookie', b.hostOnly ? 'host-only' : 'domain cookie');
  if (a.secure !== b.secure) both(a.secure ? 'Secure' : 'not Secure', b.secure ? 'Secure' : 'not Secure');
  if (a.httpOnly !== b.httpOnly) both(a.httpOnly ? 'HttpOnly' : 'not HttpOnly', b.httpOnly ? 'HttpOnly' : 'not HttpOnly');
  if (a.sameSite !== b.sameSite) both(`SameSite=${a.sameSite}`, `SameSite=${b.sameSite}`);
  if (exp(a) !== exp(b)) both(exp(a), exp(b));
  return [A.join(', '), B.join(', ')];
}

function diffMaps(A, B, same, show, change) {
  const res = { added: [], removed: [], changed: [], same: 0 };
  for (const [id, a] of A) {
    if (!B.has(id)) { res.removed.push({ id, ...show(a), before: show(a).text }); continue; }
    const b = B.get(id);
    if (same(a, b)) res.same++;
    else { const [x, y] = change(a, b); res.changed.push({ id, ...show(b), before: x, after: y }); }
  }
  for (const [id, b] of B) if (!A.has(id)) res.added.push({ id, ...show(b), after: show(b).text });
  return res;
}

const bodySig = (r) => (r?.body ? (r.body.opaque ? 'opaque' : r.body.data || '') : '');

/** Flatten bundle data into comparable maps, per type id. */
function flatten(data = {}) {
  const out = {};
  if (data.cookies) out.cookies = new Map(data.cookies.map((c) => [cookieId(c), c]));
  if (data.localStorage) out.local = new Map(data.localStorage);
  if (data.sessionStorage) out.session = new Map(data.sessionStorage);
  if (data.indexedDB) {
    const m = new Map();
    for (const db of data.indexedDB) {
      for (const s of db.stores || []) {
        m.set(`${J(db.name)}/${J(s.name)}#schema`, { schema: true, label: `${db.name} / ${s.name}`, sig: J({ keyPath: s.keyPath ?? null, autoIncrement: !!s.autoIncrement, indexes: (s.indexes || []).map((i) => [i.name, i.keyPath, !!i.unique, !!i.multiEntry]).sort() }) });
        for (const r of s.records || []) m.set(`${J(db.name)}/${J(s.name)}/${J(r.key)}`, { label: `${db.name} / ${s.name} / ${typedText(r.key, 60)}`, value: r.value, sig: null });
      }
    }
    out.idb = m;
  }
  if (data.cacheStorage) {
    const m = new Map();
    for (const c of data.cacheStorage) for (const e of c.entries || []) m.set(`${J(c.name)} ${e.request.method || 'GET'} ${e.request.url}`, { label: `${c.name} / ${e.request.method || 'GET'} ${e.request.url}`, e });
    out.cache = m;
  }
  if (data.serviceWorkers) out.workers = new Map(data.serviceWorkers.map((w) => [w.scope, w]));
  if (data.files) out.files = new Map(data.files.map((f) => [f.path, f]));
  return out;
}

/**
 * Compare two bundle `data` objects. Types missing from either side are compared as empty
 * only if `types` lists them; by default every type present on either side is compared.
 * Result: {typeId: {added[], removed[], changed[], same}} with items {id, key, sub?, text, before?, after?}.
 */
export function diffData(before = {}, after = {}, types) {
  const A = flatten(before);
  const B = flatten(after);
  const ids = types || TYPES.map((t) => t.id).filter((id) => A[id] || B[id]);
  const out = {};
  for (const id of ids) {
    const a = A[id] || new Map();
    const b = B[id] || new Map();
    if (id === 'cookies') out[id] = diffMaps(a, b, cookieSame, (c) => ({ key: c.name || '(no name)', sub: `${c.domain}${c.path}${c.partitionKey ? ` · partition ${c.partitionKey.topLevelSite}` : ''}`, text: c.value }), cookieChange);
    else if (id === 'local' || id === 'session') {
      const am = new Map([...a].map(([k, v]) => [k, { k, v }]));
      const bm = new Map([...b].map(([k, v]) => [k, { k, v }]));
      out[id] = diffMaps(am, bm, (x, y) => x.v === y.v, (x) => ({ key: x.k, text: x.v }), (x, y) => [x.v, y.v]);
    } else if (id === 'idb') {
      const sig = (x) => x.sig ?? (x.sig = J(x.value));
      out[id] = diffMaps(a, b, (x, y) => sig(x) === sig(y), (x) => ({ key: x.label, text: x.schema ? 'object store' : typedText(x.value, 400) }), (x, y) => (x.schema ? ['schema ' + x.sig, 'schema ' + y.sig] : [typedText(x.value, 400), typedText(y.value, 400)]));
    } else if (id === 'cache') {
      const desc = (x) => `${x.e.response.status} ${x.e.response.headers?.find?.(([k]) => k.toLowerCase() === 'content-type')?.[1] || ''} ${x.e.response.body?.data ? b64Size(x.e.response.body.data) + ' B' : x.e.response.body?.opaque ? 'opaque' : 'no body'}`.trim();
      out[id] = diffMaps(a, b, (x, y) => x.e.response.status === y.e.response.status && bodySig(x.e.response) === bodySig(y.e.response) && J(x.e.response.headers || []) === J(y.e.response.headers || []), (x) => ({ key: x.label, text: desc(x) }), (x, y) => [desc(x), desc(y)]);
    } else if (id === 'workers') out[id] = diffMaps(a, b, (x, y) => x.scriptURL === y.scriptURL, (w) => ({ key: w.scope, text: w.scriptURL || '' }), (x, y) => [x.scriptURL, y.scriptURL]);
    else if (id === 'files') out[id] = diffMaps(a, b, (x, y) => x.kind === y.kind && (x.data || '') === (y.data || ''), (f) => ({ key: f.path, text: f.kind === 'directory' ? 'folder' : `${f.type || 'file'}, ${b64Size(f.data || '')} B` }), (x, y) => [`${b64Size(x.data || '')} B`, `${b64Size(y.data || '')} B`]);
  }
  return out;
}

export const diffTotals = (d) => Object.values(d).reduce((t, x) => ({ added: t.added + x.added.length, removed: t.removed + x.removed.length, changed: t.changed + x.changed.length, same: t.same + x.same }), { added: 0, removed: 0, changed: 0, same: 0 });

/** Plain-text rendering of a diff, for "Copy diff". */
export function diffToText(d, { titleA = 'before', titleB = 'after' } = {}) {
  const out = [`--- ${titleA}`, `+++ ${titleB}`];
  for (const t of TYPES) {
    const x = d[t.id];
    if (!x) continue;
    out.push('', `@@ ${t.label}: +${x.added.length} ~${x.changed.length} -${x.removed.length}, ${x.same} unchanged`);
    for (const i of x.changed) out.push(`~ ${i.key}${i.sub ? ` (${i.sub})` : ''}`, `  - ${i.before}`, `  + ${i.after}`);
    for (const i of x.added) out.push(`+ ${i.key}${i.sub ? ` (${i.sub})` : ''}: ${i.after}`);
    for (const i of x.removed) out.push(`- ${i.key}${i.sub ? ` (${i.sub})` : ''}: ${i.before}`);
  }
  return out.join('\n');
}

// ---------- cross-site import ----------

/** Map cookie domains from the exporting host to the importing host (staging → localhost). */
export function rewriteCookieDomains(cookies, fromHost, toHost, toScheme = 'https') {
  const fromSite = registrableDomain(fromHost);
  const toSite = registrableDomain(toHost);
  let changed = 0;
  const out = cookies.map((c) => {
    const host = cookieHost(c);
    let next = host;
    if (host === fromHost) next = toHost;
    else if (host === fromSite) next = toSite;
    else if (host.endsWith(`.${fromSite}`) && !isIp(toSite)) next = host.slice(0, -fromSite.length) + toSite; // an IP address has no sub-domains
    const n = { ...c };
    if (next !== host) {
      // localhost and IP addresses cannot hold a domain cookie: the browser stores it host-only, or refuses it
      const hostOnly = c.hostOnly || isIp(next) || !next.includes('.');
      n.hostOnly = hostOnly;
      n.domain = hostOnly ? next : `.${next}`;
      changed++;
    }
    if (c.partitionKey?.topLevelSite) {
      try {
        const u = new URL(c.partitionKey.topLevelSite);
        if (u.hostname === fromSite) n.partitionKey = { ...c.partitionKey, topLevelSite: `${toScheme}://${toSite}` };
      } catch { /* leave as is */ }
    }
    return n;
  });
  return { cookies: out, changed };
}
