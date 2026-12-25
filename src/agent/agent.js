// The page agent. Injected into the tab with scripting.executeScript({func: agent, args: [op, args]}).
//
// RULES FOR THIS FILE
//  - The function must be completely self-contained: no imports, no references to anything
//    outside its own body. Its source text is what gets injected.
//  - Arguments arrive as a JSON string (see core/rpc.js), followed by the origin the caller expects;
//    it always resolves to a JSON string: {"ok":true,"data":…} or {"ok":false,"error":{name,message}}.
//    (Chrome serialises results as JSON, Firefox structured-clones them; a string behaves the same in both.)
//  - Chrome runs it in the isolated world, Firefox in the main world (see docs/01-research.md).

export async function agent(op, args, expect) {
  if (typeof args === 'string') args = JSON.parse(args);
  const tagOf = (v) => Object.prototype.toString.call(v).slice(8, -1);
  const setOwn = (o, k, v) => {
    if (k === '__proto__') Object.defineProperty(o, k, { value: v, enumerable: true, writable: true, configurable: true });
    else o[k] = v;
  };
  const fail = (name, message, extra) => Object.assign(new Error(message), { name }, extra);
  const msgOf = (e) => (e && (e.message || e.name)) || String(e);
  const RAW = (json) => ({ __raw: json });

  // ---------- Base64 ----------
  const b64enc = (u8) => {
    let s = '';
    for (let i = 0; i < u8.length; i += 0x8000) s += String.fromCharCode.apply(null, u8.subarray(i, i + 0x8000));
    return btoa(s);
  };
  const b64dec = (b64) => {
    const s = atob(b64 || '');
    const u8 = new Uint8Array(s.length);
    for (let i = 0; i < s.length; i++) u8[i] = s.charCodeAt(i);
    return u8;
  };

  // ---------- typed JSON codec (specification §4.3) ----------
  const TYPED = { Int8Array, Uint8Array, Uint8ClampedArray, Int16Array, Uint16Array, Int32Array, Uint32Array, Float32Array, Float64Array, BigInt64Array, BigUint64Array, DataView };
  if (typeof Float16Array !== 'undefined') TYPED.Float16Array = Float16Array;
  const ERRORS = { Error, EvalError, RangeError, ReferenceError, SyntaxError, TypeError, URIError };

  async function encode(root) {
    // pass 1: find objects reachable more than once (shared references and cycles)
    const seen = new Map();
    const stack = [root];
    while (stack.length) {
      const v = stack.pop();
      if (v === null || typeof v !== 'object') continue;
      const n = seen.get(v) || 0;
      seen.set(v, n + 1);
      if (n) continue;
      const t = tagOf(v);
      if (t === 'Array' || t === 'Object') for (const k of Object.keys(v)) stack.push(v[k]);
      else if (t === 'Map') for (const [k, x] of v) stack.push(k, x);
      else if (t === 'Set') for (const x of v) stack.push(x);
    }
    const ids = new Map();
    let nextId = 1;
    const jobs = [];
    const bytesOf = (v) => new Uint8Array(v.buffer, v.byteOffset, v.byteLength);

    const encObj = (v, depth) => {
      const t = tagOf(v);
      switch (t) {
        case 'Array': {
          const keys = Object.keys(v);
          if (keys.length !== v.length) {
            const items = {};
            for (const k of keys) if (/^(0|[1-9]\d*)$/.test(k)) items[k] = enc(v[k], depth + 1);
            return { $t: 'array', length: v.length, items };
          }
          const out = new Array(v.length);
          for (let i = 0; i < v.length; i++) out[i] = enc(v[i], depth + 1);
          return out;
        }
        case 'Object': {
          const keys = Object.keys(v);
          if (keys.includes('$t')) return { $t: 'object', entries: keys.map((k) => [k, enc(v[k], depth + 1)]) };
          const out = {};
          for (const k of keys) setOwn(out, k, enc(v[k], depth + 1));
          return out;
        }
        case 'Date': { const ms = v.getTime(); return { $t: 'date', v: Number.isNaN(ms) ? null : ms }; }
        case 'RegExp': return { $t: 'regexp', source: v.source, flags: v.flags };
        case 'Map': return { $t: 'map', entries: Array.from(v, ([k, x]) => [enc(k, depth + 1), enc(x, depth + 1)]) };
        case 'Set': return { $t: 'set', values: Array.from(v, (x) => enc(x, depth + 1)) };
        case 'ArrayBuffer': return { $t: 'arraybuffer', b64: b64enc(new Uint8Array(v)) };
        case 'Blob': {
          const node = { $t: 'blob', type: v.type, b64: '' };
          jobs.push(v.arrayBuffer().then((b) => { node.b64 = b64enc(new Uint8Array(b)); }));
          return node;
        }
        case 'File': {
          const node = { $t: 'file', name: v.name, type: v.type, lastModified: v.lastModified, b64: '' };
          jobs.push(v.arrayBuffer().then((b) => { node.b64 = b64enc(new Uint8Array(b)); }));
          return node;
        }
        case 'Error': {
          const node = { $t: 'error', name: String(v.name), message: String(v.message) };
          if (typeof v.stack === 'string') node.stack = v.stack;
          return node;
        }
        case 'DOMException': return { $t: 'error', name: String(v.name), message: String(v.message), dom: true };
        case 'ImageData': {
          const node = { $t: 'imagedata', width: v.width, height: v.height, b64: b64enc(bytesOf(v.data)) };
          if (v.colorSpace) node.colorSpace = v.colorSpace;
          return node;
        }
        case 'CryptoKey': {
          if (!v.extractable) return { $t: 'unsupported', kind: 'CryptoKey', reason: 'is not extractable, so the browser will not export it' };
          const node = { $t: 'cryptokey', algorithm: enc(v.algorithm, depth + 1), extractable: true, usages: Array.from(v.usages), keyType: v.type, jwk: null };
          jobs.push(crypto.subtle.exportKey('jwk', v).then((jwk) => { node.jwk = jwk; }, (e) => {
            for (const k of Object.keys(node)) delete node[k];
            Object.assign(node, { $t: 'unsupported', kind: 'CryptoKey', reason: `could not be exported (${msgOf(e)})` });
          }));
          return node;
        }
        case 'Boolean': case 'String': return { $t: 'boxed', kind: t, v: v.valueOf() };
        case 'Number': return { $t: 'boxed', kind: t, v: enc(v.valueOf(), depth + 1) };
        case 'BigInt': return { $t: 'bigint', v: v.valueOf().toString() };
        default:
          if (TYPED[t]) return { $t: 'typedarray', kind: t, b64: b64enc(bytesOf(v)) };
          return { $t: 'unsupported', kind: t, reason: 'cannot be read by a script' };
      }
    };
    const enc = (v, depth = 0) => {
      if (v === null) return null;
      switch (typeof v) {
        case 'string': case 'boolean': return v;
        case 'number':
          if (Number.isNaN(v)) return { $t: 'number', v: 'NaN' };
          if (v === Infinity) return { $t: 'number', v: 'Infinity' };
          if (v === -Infinity) return { $t: 'number', v: '-Infinity' };
          if (Object.is(v, -0)) return { $t: 'number', v: '-0' };
          return v;
        case 'undefined': return { $t: 'undefined' };
        case 'bigint': return { $t: 'bigint', v: v.toString() };
        case 'symbol': case 'function': return { $t: 'unsupported', kind: typeof v, reason: 'cannot be stored' };
      }
      if (depth > 1500) throw fail('TooDeep', 'The value is nested more than 1500 levels deep.');
      if (seen.get(v) > 1) {
        if (ids.has(v)) return { $t: 'ref', id: ids.get(v) };
        const id = nextId++;
        ids.set(v, id);
        return { $t: 'def', id, v: encObj(v, depth) };
      }
      return encObj(v, depth);
    };
    const out = enc(root);
    if (jobs.length) await Promise.all(jobs);
    return out;
  }

  async function decode(root) {
    // CryptoKeys are the only values that need async work; import them first.
    const keys = new Map();
    const found = [];
    const stack = [root];
    while (stack.length) {
      const v = stack.pop();
      if (v === null || typeof v !== 'object') continue;
      if (Array.isArray(v)) { for (const x of v) stack.push(x); continue; }
      if (v.$t === 'cryptokey') { found.push(v); continue; }
      for (const k of Object.keys(v)) if (k !== 'b64') stack.push(v[k]);
    }
    const defs = new Map();
    const isContainer = (v) => Array.isArray(v) || (v !== null && typeof v === 'object' && (!('$t' in v) || v.$t === 'map' || v.$t === 'set' || v.$t === 'array' || v.$t === 'object'));
    const shellOf = (v) => (Array.isArray(v) ? new Array(v.length) : !('$t' in v) ? {} : v.$t === 'map' ? new Map() : v.$t === 'set' ? new Set() : v.$t === 'array' ? new Array(v.length) : {});
    const fill = (shell, v) => {
      if (Array.isArray(v)) for (let i = 0; i < v.length; i++) shell[i] = dec(v[i]);
      else if (!('$t' in v)) for (const k of Object.keys(v)) setOwn(shell, k, dec(v[k]));
      else if (v.$t === 'map') for (const [k, x] of v.entries) shell.set(dec(k), dec(x));
      else if (v.$t === 'set') for (const x of v.values) shell.add(dec(x));
      else if (v.$t === 'array') for (const k of Object.keys(v.items)) shell[k] = dec(v.items[k]);
      else for (const [k, x] of v.entries) setOwn(shell, k, dec(x));
      return shell;
    };
    const dec = (v) => {
      if (v === null || typeof v !== 'object') return v;
      if (isContainer(v)) return fill(shellOf(v), v);
      switch (v.$t) {
        case 'undefined': return undefined;
        case 'number': return v.v === 'NaN' ? NaN : v.v === 'Infinity' ? Infinity : v.v === '-Infinity' ? -Infinity : -0;
        case 'bigint': return BigInt(v.v);
        case 'date': return new Date(v.v === null ? NaN : v.v);
        case 'regexp': return new RegExp(v.source, v.flags || '');
        case 'arraybuffer': return b64dec(v.b64).buffer;
        case 'typedarray': {
          const C = TYPED[v.kind];
          if (!C) throw fail('UnsupportedValue', `${v.kind} is not available in this browser`);
          const buf = b64dec(v.b64).buffer;
          return v.kind === 'DataView' ? new DataView(buf) : new C(buf);
        }
        case 'blob': return new Blob([b64dec(v.b64)], { type: v.type || '' });
        case 'file': return new File([b64dec(v.b64)], v.name || '', { type: v.type || '', lastModified: v.lastModified });
        case 'error': {
          if (v.dom) return new DOMException(v.message || '', v.name || 'Error');
          const C = ERRORS[v.name] || Error;
          const e = new C(v.message || '');
          if (!ERRORS[v.name] && v.name) Object.defineProperty(e, 'name', { value: v.name, configurable: true, writable: true });
          if (typeof v.stack === 'string') Object.defineProperty(e, 'stack', { value: v.stack, configurable: true, writable: true });
          return e;
        }
        case 'imagedata': {
          const data = new Uint8ClampedArray(b64dec(v.b64).buffer);
          return v.colorSpace ? new ImageData(data, v.width, v.height, { colorSpace: v.colorSpace }) : new ImageData(data, v.width, v.height);
        }
        case 'cryptokey': return keys.get(v);
        case 'boxed': return Object(v.kind === 'Number' ? dec(v.v) : v.v);
        case 'def': {
          if (isContainer(v.v)) { const shell = shellOf(v.v); defs.set(v.id, shell); return fill(shell, v.v); }
          const val = dec(v.v);
          defs.set(v.id, val);
          return val;
        }
        case 'ref':
          if (!defs.has(v.id)) throw fail('BadValue', `"ref" ${v.id} appears before its "def"`);
          return defs.get(v.id);
        case 'unsupported': throw fail('UnsupportedValue', `${v.kind || 'A value'} ${v.reason || 'cannot be imported'}`);
        default: throw fail('BadValue', `Unknown type tag "${v.$t}"`);
      }
    };
    for (const n of found) keys.set(n, await crypto.subtle.importKey('jwk', n.jwk, dec(n.algorithm), n.extractable !== false, n.usages || []));
    return dec(root);
  }

  if (op === '__internals') return { encode, decode, b64enc, b64dec };

  // ---------- key–value storage ----------
  const kvStore = (area) => (area === 'session' ? sessionStorage : localStorage);
  const fnv = (h, s) => {
    for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
    return h >>> 0;
  };

  // ---------- IndexedDB ----------
  // Databases with a request of ours still waiting for the page to let go, in this document: name → 'delete' | 'change'.
  const BUSY = globalThis.__larderBusy instanceof Map ? globalThis.__larderBusy : (globalThis.__larderBusy = new Map());
  const busyError = (name) => fail('Busy', BUSY.get(name) === 'delete' ? `“${name}” is waiting to be deleted. Reload the tab.` : `The page is holding “${name}” open while a structure change waits. Reload the tab.`);
  const req = (r) => new Promise((res, rej) => { r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
  const txDone = (tx) => new Promise((res, rej) => {
    tx.oncomplete = () => res();
    tx.onerror = () => rej(tx.error);
    tx.onabort = () => rej(tx.error || fail('AbortError', 'The transaction was aborted.'));
  });
  const idbNames = async () => (await indexedDB.databases()).filter((d) => d.name != null);

  /** Open a database. With `upgrade`, runs a version change; rejects with name "Blocked" if the page holds it open. */
  function openDb(name, version, upgrade, waitMs = 4000) {
    return new Promise((resolve, reject) => {
      if (BUSY.has(name)) return reject(busyError(name));
      let settled = false;
      const r = version ? indexedDB.open(name, version) : indexedDB.open(name);
      const timer = setTimeout(() => {
        if (settled) return;
        settled = true;
        if (upgrade) BUSY.set(name, 'change');
        reject(fail(upgrade ? 'Blocked' : 'Busy', upgrade ? `The page is holding “${name}” open, so its structure cannot be changed.` : `“${name}” did not open in time. A delete or upgrade may be pending; reload the tab.`));
      }, waitMs);
      r.onupgradeneeded = (e) => {
        if (settled) { BUSY.delete(name); r.transaction.abort(); return; } // unblocked too late: undo the version change
        if (!upgrade) { r.transaction.abort(); return; } // the database did not exist; do not create it
        try { upgrade(r.result, r.transaction, e); } catch (err) { settled = true; clearTimeout(timer); try { r.transaction.abort(); } catch { /* already aborted */ } reject(err); }
      };
      r.onerror = (e) => { e.preventDefault?.(); if (settled) return; settled = true; clearTimeout(timer); reject(r.error || fail('OpenFailed', `Could not open “${name}”.`)); };
      r.onsuccess = () => {
        const db = r.result;
        db.onversionchange = () => db.close(); // never be the one who blocks the page
        if (settled) { db.close(); return; }
        settled = true;
        clearTimeout(timer);
        resolve(db);
      };
    });
  }
  async function openExisting(name) {
    const known = await idbNames();
    if (!known.some((d) => d.name === name)) throw fail('NotFound', `There is no database called “${name}”.`);
    return openDb(name);
  }
  const storeSchema = (db, name) => {
    const s = db.transaction(name).objectStore(name);
    return {
      name,
      keyPath: s.keyPath == null ? null : Array.isArray(s.keyPath) ? Array.from(s.keyPath) : s.keyPath,
      autoIncrement: s.autoIncrement,
      indexes: Array.from(s.indexNames).map((n) => { const ix = s.index(n); return { name: ix.name, keyPath: Array.isArray(ix.keyPath) ? Array.from(ix.keyPath) : ix.keyPath, unique: ix.unique, multiEntry: ix.multiEntry }; }),
    };
  };
  const schemaOf = (db) => Array.from(db.objectStoreNames).map((n) => storeSchema(db, n));
  const schemaSig = (stores) => JSON.stringify(stores.map((s) => [s.name, s.keyPath ?? null, !!s.autoIncrement, (s.indexes || []).map((i) => [i.name, i.keyPath, !!i.unique, !!i.multiEntry]).sort((a, b) => (a[0] < b[0] ? -1 : 1))]).sort((a, b) => (a[0] < b[0] ? -1 : 1)));
  const createStore = (db, s) => {
    const opts = {};
    if (s.keyPath != null) opts.keyPath = s.keyPath;
    if (s.autoIncrement) opts.autoIncrement = true;
    const os = db.createObjectStore(s.name, opts);
    for (const ix of s.indexes || []) os.createIndex(ix.name, ix.keyPath, { unique: !!ix.unique, multiEntry: !!ix.multiEntry });
    return os;
  };
  /** deleteDatabase that reports instead of hanging. → 'deleted' | 'pending' */
  const deleteDb = (name, waitMs = 1500) => new Promise((resolve, reject) => {
    let settled = false;
    const r = indexedDB.deleteDatabase(name);
    const timer = setTimeout(() => { if (!settled) { settled = true; BUSY.set(name, 'delete'); resolve('pending'); } }, waitMs);
    r.onsuccess = () => { BUSY.delete(name); if (!settled) { settled = true; clearTimeout(timer); resolve('deleted'); } };
    r.onerror = () => { if (!settled) { settled = true; clearTimeout(timer); reject(r.error); } };
  });
  /**
   * Could a version change run on this database right now? Changes nothing: the upgrade is aborted,
   * also when it only gets its turn later. → true, or false when the page holds the database open.
   * Asked before a delete, because a deleteDatabase that has to wait cannot be taken back: it runs
   * as soon as the page lets go, with nothing left to refill the database.
   */
  const canChange = (name, liveVersion, waitMs = 1500) => new Promise((resolve) => {
    if (BUSY.has(name)) return resolve(false);
    let settled = false;
    const r = indexedDB.open(name, liveVersion + 1);
    const timer = setTimeout(() => { if (!settled) { settled = true; BUSY.set(name, 'change'); resolve(false); } }, waitMs);
    r.onupgradeneeded = () => {
      try { r.transaction.abort(); } catch { /* already aborted */ }
      if (settled) { BUSY.delete(name); return; }
      settled = true;
      clearTimeout(timer);
      resolve(true);
    };
    r.onerror = (e) => { e.preventDefault?.(); if (!settled) { settled = true; clearTimeout(timer); resolve(false); } };
    r.onsuccess = () => { try { r.result.close(); } catch { /* nothing to close */ } if (!settled) { settled = true; clearTimeout(timer); resolve(true); } };
  });
  async function emptyDb(name) {
    const db = await openExisting(name);
    try {
      const names = Array.from(db.objectStoreNames);
      if (names.length) {
        const tx = db.transaction(names, 'readwrite');
        for (const n of names) tx.objectStore(n).clear();
        await txDone(tx);
      }
    } finally { db.close(); }
  }

  // ---------- Cache Storage ----------
  const haveCaches = typeof caches !== 'undefined';
  const openCache = async (name, create) => {
    if (!haveCaches) throw fail('Unsupported', 'Cache Storage is only available on secure pages (https or localhost).');
    if (!create && !(await caches.has(name))) throw fail('NotFound', `There is no cache called “${name}”.`);
    return caches.open(name);
  };
  const headerPairs = (h) => Array.from(h.entries());
  const findRequest = async (cache, item) => {
    const keys = await cache.keys();
    const method = item.method || 'GET';
    if (Number.isInteger(item.i) && keys[item.i] && keys[item.i].url === item.url && keys[item.i].method === method) return keys[item.i];
    return keys.find((k) => k.url === item.url && k.method === method) || null;
  };
  async function cacheEntry(cache, request, withBody, maxBytes) {
    const res = await cache.match(request);
    if (!res) return null;
    const entry = {
      request: { url: request.url, method: request.method, headers: headerPairs(request.headers) },
      response: { status: res.status, statusText: res.statusText, type: res.type, headers: headerPairs(res.headers) },
    };
    if (res.url && res.url !== request.url) entry.response.url = res.url;
    if (res.redirected) entry.response.redirected = true;
    if (res.type === 'opaque' || res.type === 'opaqueredirect') { entry.response.body = { opaque: true }; return entry; }
    if (!withBody) return entry;
    const buf = new Uint8Array(await res.arrayBuffer());
    entry.size = buf.length;
    if (!buf.length) entry.response.body = null;
    else if (maxBytes && buf.length > maxBytes) entry.response.body = { tooLarge: true, size: buf.length };
    else entry.response.body = { encoding: 'base64', data: b64enc(buf) };
    return entry;
  }

  // ---------- origin private file system ----------
  const fsRoot = async () => {
    if (!navigator.storage?.getDirectory) throw fail('Unsupported', 'This browser has no origin private file system on this page.');
    return navigator.storage.getDirectory();
  };
  async function fsWalk(dir, prefix, out, cap) {
    for await (const [name, h] of dir.entries()) {
      if (out.length >= cap) return;
      const path = prefix + name;
      if (h.kind === 'directory') {
        out.push({ path, kind: 'directory' });
        await fsWalk(h, `${path}/`, out, cap);
      } else {
        const f = await h.getFile();
        out.push({ path, kind: 'file', size: f.size, type: f.type, lastModified: f.lastModified });
      }
    }
  }
  const splitPath = (p) => {
    const segs = String(p).split('/').filter(Boolean);
    if (!segs.length || segs.some((s) => s === '.' || s === '..')) throw fail('BadPath', `“${p}” is not a valid path.`);
    return segs;
  };
  async function fsDir(segs, create) {
    let dir = await fsRoot();
    for (const s of segs) dir = await dir.getDirectoryHandle(s, { create });
    return dir;
  }

  // ---------- operations ----------
  const OPS = {
    ping: async () => ({ href: location.href, origin: location.origin }),

    summary: async () => {
      const out = { href: location.href, origin: location.origin };
      for (const area of ['local', 'session']) {
        try {
          const s = kvStore(area);
          let bytes = 0;
          let h = 2166136261;
          for (let i = 0; i < s.length; i++) {
            const k = s.key(i);
            const v = s.getItem(k) ?? '';
            bytes += k.length + v.length;
            h = fnv(fnv(h, k), v);
          }
          out[area] = { count: s.length, bytes, sig: `${s.length}:${h}` };
        } catch (e) { out[area] = { error: msgOf(e) }; }
      }
      try {
        const dbs = await idbNames();
        out.idb = { count: dbs.length, sig: dbs.map((d) => `${d.name}@${d.version}`).sort().join('|') };
      } catch (e) { out.idb = { error: msgOf(e) }; }
      try {
        if (!haveCaches) out.cache = { count: 0, unsupported: true, sig: '' };
        else { const names = await caches.keys(); out.cache = { count: names.length, sig: names.join('|') }; }
      } catch (e) { out.cache = { error: msgOf(e) }; }
      try {
        if (!navigator.serviceWorker) out.workers = { count: 0, unsupported: true, sig: '' };
        else {
          const regs = await navigator.serviceWorker.getRegistrations();
          out.workers = { count: regs.length, sig: regs.map((r) => `${r.scope}${r.active ? 'a' : ''}${r.waiting ? 'w' : ''}${r.installing ? 'i' : ''}`).join('|') };
        }
      } catch (e) { out.workers = { error: msgOf(e) }; }
      try {
        const list = [];
        await fsWalk(await fsRoot(), '', list, 5000);
        const files = list.filter((e) => e.kind === 'file');
        out.files = { count: files.length, bytes: files.reduce((n, f) => n + f.size, 0), sig: list.map((e) => `${e.path}:${e.size ?? ''}:${e.lastModified ?? ''}`).join('|') };
      } catch (e) { out.files = e && e.name === 'Unsupported' ? { count: 0, unsupported: true, sig: '' } : { count: 0, error: msgOf(e), sig: '' }; }
      try {
        const e = await navigator.storage.estimate();
        out.estimate = { usage: e.usage ?? null, quota: e.quota ?? null, details: e.usageDetails || null };
      } catch { out.estimate = null; }
      return out;
    },

    'kv.list': async ({ area }) => {
      const s = kvStore(area);
      const entries = [];
      for (let i = 0; i < s.length; i++) { const k = s.key(i); entries.push([k, s.getItem(k) ?? '']); }
      return { entries };
    },
    'kv.apply': async ({ area, clear, remove = [], set = [] }) => {
      const s = kvStore(area);
      const errors = [];
      let ok = 0;
      if (clear) s.clear();
      for (const k of remove) { try { s.removeItem(k); ok++; } catch (e) { errors.push({ key: k, error: msgOf(e) }); } }
      for (const [k, v] of set) {
        try { s.setItem(k, v); ok++; } catch (e) { errors.push({ key: k, error: e && e.name === 'QuotaExceededError' ? 'The storage quota for this site is full.' : msgOf(e) }); }
      }
      return { ok, errors };
    },

    'idb.list': async ({ counts = true } = {}) => {
      const out = [];
      for (const { name, version } of await idbNames()) {
        try {
          const db = await openDb(name);
          try {
            const stores = schemaOf(db);
            if (counts) for (const s of stores) s.count = await req(db.transaction(s.name).objectStore(s.name).count());
            out.push({ name, version: db.version, stores });
          } finally { db.close(); }
        } catch (e) { out.push({ name, version, stores: [], error: msgOf(e), pending: BUSY.get(name) || null }); }
      }
      out.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
      return out;
    },

    /** Page through a store. Primary-key order uses `after`; index order uses `offset`. */
    'idb.read': async ({ db: dbName, store, index, after, offset = 0, limit = 100, maxBytes = 8e6 }) => {
      const db = await openExisting(dbName);
      try {
        const os = db.transaction(store).objectStore(store);
        const total = await req(os.count());
        const parts = [];
        let bytes = 0;
        let lastKey;
        let n = 0;
        let done = false;
        const take = async (key, value, ikey) => {
          const rec = { key: await encode(key), value: await encode(value) };
          if (index) rec.ikey = await encode(ikey);
          const json = JSON.stringify(rec);
          parts.push(json);
          bytes += json.length;
          lastKey = rec.key;
          n++;
        };
        // Values are read a few at a time, and the batch only grows while they stay small. A store of
        // megabyte-sized records must not be loaded hundreds at a time to return the dozen that fit.
        const batchSize = () => Math.max(1, Math.min(limit - n, 500, n ? Math.floor((maxBytes - bytes) / Math.max(bytes / n, 1)) + 1 : 2));
        if (!index) {
          let lower = after !== undefined ? await decode(after) : undefined;
          let exclusive = after !== undefined;
          while (n < limit && bytes <= maxBytes) {
            const want = batchSize();
            const range = lower !== undefined ? IDBKeyRange.lowerBound(lower, exclusive) : undefined;
            const os2 = db.transaction(store).objectStore(store);
            const [keys, values] = await Promise.all([req(os2.getAllKeys(range, want)), req(os2.getAll(range, want))]);
            let i = 0;
            while (i < keys.length) { await take(keys[i], values[i]); i++; if (bytes > maxBytes) break; }
            if (i === keys.length && keys.length < want) { done = true; break; } // the store has no more
            if (i < keys.length) break; // over the byte budget inside this batch
            lower = keys[keys.length - 1];
            exclusive = true;
          }
        } else {
          // Index order: walk the keys only, then fetch the values in the same growing batches.
          const refs = [];
          await new Promise((res, rej) => {
            const c = db.transaction(store).objectStore(store).index(index).openKeyCursor();
            let skipped = !offset;
            c.onerror = () => rej(c.error);
            c.onsuccess = () => {
              const cur = c.result;
              if (!cur) return res();
              if (!skipped) { skipped = true; cur.advance(offset); return; }
              refs.push({ pk: cur.primaryKey, ikey: cur.key });
              if (refs.length >= limit) return res();
              cur.continue();
            };
          });
          let at = 0;
          while (at < refs.length && bytes <= maxBytes) {
            const batch = refs.slice(at, at + batchSize());
            const os2 = db.transaction(store).objectStore(store);
            const values = await Promise.all(batch.map((r) => req(os2.get(r.pk))));
            let i = 0;
            while (i < batch.length) { await take(batch[i].pk, values[i], batch[i].ikey); i++; if (bytes > maxBytes) break; }
            at += i;
          }
          done = at === refs.length && refs.length < limit;
        }
        return RAW(`{"records":[${parts.join(',')}],"total":${total},"done":${done},"nextOffset":${offset + n}${lastKey !== undefined ? `,"lastKey":${JSON.stringify(lastKey)}` : ''}}`);
      } finally { db.close(); }
    },

    /** Specific records by primary key. → {records: [{key, value} | null]} in the order asked. */
    'idb.get': async ({ db: dbName, store, keys }) => {
      const real = [];
      for (const k of keys) real.push(await decode(k));
      const db = await openExisting(dbName);
      try {
        if (!db.objectStoreNames.contains(store)) throw fail('NotFound', `There is no object store called “${store}”.`);
        const os = db.transaction(store).objectStore(store);
        const values = await Promise.all(real.map((k) => req(os.get(k)).then((v) => (v === undefined ? req(os.count(k)).then((n) => (n ? { v } : null)) : { v }))));
        const records = [];
        for (let i = 0; i < keys.length; i++) records.push(values[i] ? { key: keys[i], value: await encode(values[i].v) } : null);
        return { records };
      } finally { db.close(); }
    },

    'idb.write': async ({ db: dbName, store, clear, puts = [], deletes = [] }) => {
      const errors = [];
      const items = [];
      for (let i = 0; i < puts.length; i++) {
        try { items.push({ i, value: await decode(puts[i].value), key: puts[i].key !== undefined ? await decode(puts[i].key) : undefined, hasKey: puts[i].key !== undefined }); }
        catch (e) { errors.push({ i, error: msgOf(e), name: (e && e.name) || 'Error' }); }
      }
      const delKeys = [];
      for (let i = 0; i < deletes.length; i++) { try { delKeys.push(await decode(deletes[i])); } catch (e) { errors.push({ d: i, error: msgOf(e) }); } }
      const db = await openExisting(dbName);
      let put = 0;
      let deleted = 0;
      try {
        const tx = db.transaction(store, 'readwrite');
        const os = tx.objectStore(store);
        const done = txDone(tx);
        if (clear) os.clear();
        for (const k of delKeys) { try { os.delete(k).onsuccess = () => { deleted++; }; } catch (e) { errors.push({ error: msgOf(e) }); } }
        for (const it of items) {
          try {
            const r = os.keyPath != null || !it.hasKey ? os.put(it.value) : os.put(it.value, it.key);
            r.onsuccess = () => { put++; };
            r.onerror = (ev) => { errors.push({ i: it.i, error: msgOf(r.error) }); ev.preventDefault(); ev.stopPropagation(); };
          } catch (e) { errors.push({ i: it.i, error: msgOf(e) }); }
        }
        await done;
      } finally { db.close(); }
      return { put, deleted, errors };
    },

    /** Make sure a database can take the file's records. → {path, version, blocked?, notes[]} */
    'idb.prepare': async ({ db: want, mode }) => {
      const exists = (await idbNames()).some((d) => d.name === want.name);
      const create = async () => {
        const db = await openDb(want.name, want.version || 1, (d) => { for (const s of want.stores) createStore(d, s); });
        const v = db.version;
        db.close();
        return v;
      };
      if (!exists) return { path: 'created', version: await create(), notes: [] };
      let db = await openDb(want.name);
      const live = schemaOf(db);
      const liveVersion = db.version;
      db.close();
      if (mode === 'replace') {
        if (schemaSig(live) === schemaSig(want.stores)) return { path: 'soft', version: liveVersion, notes: liveVersion !== want.version ? [`kept version ${liveVersion} (file has ${want.version})`] : [] };
        // The structure differs, so the database has to be deleted and made again. Only start that when it can finish now.
        if (!(await canChange(want.name, liveVersion))) return { path: 'blocked', blocked: true, version: liveVersion, notes: [] };
        if ((await deleteDb(want.name)) === 'pending') return { path: 'blocked', blocked: true, pendingDelete: true, version: liveVersion, notes: [] };
        return { path: 'recreated', version: await create(), notes: [] };
      }
      // merge: add what is missing, never remove
      const liveBy = new Map(live.map((s) => [s.name, s]));
      const addStores = want.stores.filter((s) => !liveBy.has(s.name));
      const addIndexes = [];
      const conflicts = [];
      for (const s of want.stores) {
        const l = liveBy.get(s.name);
        if (!l) continue;
        if (JSON.stringify([l.keyPath ?? null, !!l.autoIncrement]) !== JSON.stringify([s.keyPath ?? null, !!s.autoIncrement])) conflicts.push(s.name);
        for (const ix of s.indexes || []) if (!l.indexes.some((x) => x.name === ix.name)) addIndexes.push({ store: s.name, ix });
      }
      const notes = conflicts.map((n) => `object store “${n}” has a different key path on the site; records may be rejected`);
      if (!addStores.length && !addIndexes.length) return { path: 'soft', version: liveVersion, notes };
      // A new store or index needs a new version. Only go there when the file is ahead of the site: a page
      // that opens its database with a fixed version can no longer open one that has moved past it.
      if (!((want.version || 0) > liveVersion)) {
        if (addIndexes.length) notes.push(`${addIndexes.length} index${addIndexes.length === 1 ? '' : 'es'} from the file ${addIndexes.length === 1 ? 'was' : 'were'} not added, because that would change the database version the page expects`);
        return { path: 'soft', version: liveVersion, notes, missing: addStores.map((s) => s.name) };
      }
      try {
        db = await openDb(want.name, want.version, (d, tx) => {
          for (const s of addStores) createStore(d, s);
          for (const { store, ix } of addIndexes) tx.objectStore(store).createIndex(ix.name, ix.keyPath, { unique: !!ix.unique, multiEntry: !!ix.multiEntry });
        }, 1500);
      } catch (e) {
        if (e.name === 'Blocked') return { path: 'blocked', blocked: true, version: liveVersion, notes };
        throw e;
      }
      const v = db.version;
      db.close();
      notes.push(`added ${addStores.length ? `${addStores.length} object store${addStores.length === 1 ? '' : 's'}` : ''}${addStores.length && addIndexes.length ? ' and ' : ''}${addIndexes.length ? `${addIndexes.length} index${addIndexes.length === 1 ? '' : 'es'}` : ''}; database version is now ${v}`);
      return { path: 'upgraded', version: v, notes };
    },

    /** Empty a database, then try to delete it. → {deleted, emptied, pending} */
    'idb.deleteDb': async ({ name }) => {
      if (!(await idbNames()).some((d) => d.name === name)) return { deleted: true, emptied: false, pending: false };
      let emptied = false;
      try { await emptyDb(name); emptied = true; } catch { /* still try to delete */ }
      const r = await deleteDb(name);
      return { deleted: r === 'deleted', emptied, pending: r === 'pending' };
    },

    /** Schema edits from the IndexedDB view. Each bumps the version. */
    'idb.schema': async (a) => {
      if (a.action === 'createDb') {
        if ((await idbNames()).some((d) => d.name === a.name)) throw fail('Exists', `A database called “${a.name}” already exists.`);
        const db = await openDb(a.name, a.version || 1, (d) => { for (const s of a.stores || []) createStore(d, s); });
        const v = db.version;
        db.close();
        return { version: v };
      }
      const cur = await openExisting(a.db);
      const version = cur.version;
      const has = (n) => cur.objectStoreNames.contains(n);
      if (a.action === 'createStore' && has(a.store.name)) { cur.close(); throw fail('Exists', `An object store called “${a.store.name}” already exists.`); }
      if ((a.action === 'deleteStore' || a.action === 'createIndex' || a.action === 'deleteIndex') && !has(a.store)) { cur.close(); throw fail('NotFound', `There is no object store called “${a.store}”.`); }
      cur.close();
      const db = await openDb(a.db, version + 1, (d, tx) => {
        if (a.action === 'createStore') createStore(d, a.store);
        else if (a.action === 'deleteStore') d.deleteObjectStore(a.store);
        else if (a.action === 'createIndex') tx.objectStore(a.store).createIndex(a.index.name, a.index.keyPath, { unique: !!a.index.unique, multiEntry: !!a.index.multiEntry });
        else if (a.action === 'deleteIndex') tx.objectStore(a.store).deleteIndex(a.index);
        else throw fail('BadRequest', `Unknown schema action ${a.action}`);
      }, 2000);
      const v = db.version;
      db.close();
      return { version: v };
    },

    'cache.list': async () => {
      if (!haveCaches) return { supported: false, caches: [] };
      const out = [];
      for (const name of await caches.keys()) out.push({ name, count: (await (await caches.open(name)).keys()).length });
      return { supported: true, caches: out };
    },
    'cache.entries': async ({ name }) => {
      const cache = await openCache(name);
      const keys = await cache.keys();
      const out = [];
      for (let i = 0; i < keys.length; i++) {
        const res = await cache.match(keys[i]);
        if (!res) continue;
        const len = res.headers.get('content-length');
        out.push({ i, url: keys[i].url, method: keys[i].method, status: res.status, statusText: res.statusText, type: res.type, contentType: res.headers.get('content-type') || '', length: len != null && /^\d+$/.test(len) ? Number(len) : null, vary: res.headers.get('vary') || '' });
      }
      return { entries: out };
    },
    'cache.entry': async ({ name, item, maxBytes = 32e6 }) => {
      const cache = await openCache(name);
      const request = await findRequest(cache, item);
      if (!request) throw fail('NotFound', 'That response is no longer in the cache.');
      return cacheEntry(cache, request, true, maxBytes);
    },
    /** Entries with bodies, from index `start`, until the byte budget is used. → {entries, next} */
    'cache.export': async ({ name, start = 0, maxBytes = 16e6 }) => {
      const cache = await openCache(name);
      const keys = await cache.keys();
      const parts = [];
      let bytes = 0;
      let i = start;
      for (; i < keys.length; i++) {
        const e = await cacheEntry(cache, keys[i], true, 0);
        if (!e) continue;
        delete e.size;
        const s = JSON.stringify(e);
        parts.push(s);
        bytes += s.length;
        if (bytes > maxBytes) { i++; break; }
      }
      return RAW(`{"entries":[${parts.join(',')}],"next":${i < keys.length ? i : 'null'}}`);
    },
    'cache.put': async ({ name, entries }) => {
      const cache = await openCache(name, true);
      const errors = [];
      let ok = 0;
      for (let i = 0; i < entries.length; i++) {
        const e = entries[i];
        try {
          const r = e.response;
          if (r.body && r.body.opaque) throw fail('Opaque', 'opaque responses cannot be read or restored by scripts');
          if (r.status === 206) throw fail('Partial', 'partial (206) responses cannot be stored in a cache');
          if (r.status < 200 || r.status > 599) throw fail('BadStatus', `status ${r.status} cannot be stored in a cache`);
          const noBody = r.status === 204 || r.status === 205 || r.status === 304;
          const body = noBody || !r.body || !r.body.data ? null : b64dec(r.body.data);
          await cache.put(new Request(e.request.url, { method: e.request.method || 'GET', headers: e.request.headers || [] }), new Response(body, { status: r.status, statusText: r.statusText || '', headers: r.headers || [] }));
          ok++;
        } catch (err) { errors.push({ i, url: e.request && e.request.url, error: msgOf(err) }); }
      }
      return { ok, errors };
    },
    'cache.delete': async ({ name, items }) => {
      const cache = await openCache(name);
      let ok = 0;
      // resolve every request first: indices shift as entries are deleted
      const reqs = [];
      for (const item of items) reqs.push(await findRequest(cache, item));
      for (const r of reqs) if (r && (await cache.delete(r))) ok++;
      return { ok };
    },
    'cache.deleteCache': async ({ name }) => ({ deleted: haveCaches ? await caches.delete(name) : false }),
    'cache.create': async ({ name }) => { await openCache(name, true); return { created: true }; },

    'sw.list': async () => {
      if (!navigator.serviceWorker) return { supported: false, workers: [] };
      const regs = await navigator.serviceWorker.getRegistrations();
      return {
        supported: true,
        workers: regs.map((r) => {
          const w = r.active || r.waiting || r.installing;
          return { scope: r.scope, scriptURL: w ? w.scriptURL : '', state: w ? w.state : 'none', updateViaCache: r.updateViaCache, active: !!r.active, waiting: !!r.waiting, installing: !!r.installing };
        }),
      };
    },
    'sw.unregister': async ({ scope }) => {
      const regs = await navigator.serviceWorker.getRegistrations();
      const r = regs.find((x) => x.scope === scope);
      if (!r) throw fail('NotFound', 'That service worker is no longer registered.');
      return { unregistered: await r.unregister() };
    },
    'sw.update': async ({ scope }) => {
      const regs = await navigator.serviceWorker.getRegistrations();
      const r = regs.find((x) => x.scope === scope);
      if (!r) throw fail('NotFound', 'That service worker is no longer registered.');
      await r.update();
      return { updated: true };
    },

    'fs.list': async () => {
      let root;
      try { root = await fsRoot(); } catch (e) { return { supported: false, reason: msgOf(e), entries: [] }; }
      const entries = [];
      await fsWalk(root, '', entries, 20000);
      entries.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
      return { supported: true, entries };
    },
    'fs.read': async ({ path, maxBytes = 32e6 }) => {
      const segs = splitPath(path);
      const dir = await fsDir(segs.slice(0, -1), false);
      const f = await (await dir.getFileHandle(segs[segs.length - 1])).getFile();
      const out = { path, kind: 'file', type: f.type, size: f.size, lastModified: f.lastModified };
      if (maxBytes && f.size > maxBytes) out.tooLarge = true;
      else out.data = b64enc(new Uint8Array(await f.arrayBuffer()));
      return out;
    },
    'fs.export': async ({ start = 0, maxBytes = 16e6 }) => {
      const list = [];
      await fsWalk(await fsRoot(), '', list, 100000);
      list.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
      const parts = [];
      let bytes = 0;
      let i = start;
      for (; i < list.length; i++) {
        const e = list[i];
        let rec;
        if (e.kind === 'directory') rec = { path: e.path, kind: 'directory' };
        else {
          const segs = splitPath(e.path);
          const f = await (await (await fsDir(segs.slice(0, -1), false)).getFileHandle(segs[segs.length - 1])).getFile();
          rec = { path: e.path, kind: 'file', type: f.type, lastModified: f.lastModified, data: b64enc(new Uint8Array(await f.arrayBuffer())) };
        }
        const s = JSON.stringify(rec);
        parts.push(s);
        bytes += s.length;
        if (bytes > maxBytes) { i++; break; }
      }
      return RAW(`{"entries":[${parts.join(',')}],"next":${i < list.length ? i : 'null'}}`);
    },
    'fs.write': async ({ entries }) => {
      const errors = [];
      let ok = 0;
      for (const e of entries) {
        try {
          const segs = splitPath(e.path);
          if (e.kind === 'directory') await fsDir(segs, true);
          else {
            const dir = await fsDir(segs.slice(0, -1), true);
            const h = await dir.getFileHandle(segs[segs.length - 1], { create: true });
            const w = await h.createWritable();
            await w.write(new Blob([b64dec(e.data || '')], { type: e.type || '' }));
            await w.close();
          }
          ok++;
        } catch (err) { errors.push({ path: e.path, error: msgOf(err) }); }
      }
      return { ok, errors };
    },
    'fs.delete': async ({ paths }) => {
      const errors = [];
      let ok = 0;
      for (const p of paths) {
        try {
          const segs = splitPath(p);
          const dir = await fsDir(segs.slice(0, -1), false);
          await dir.removeEntry(segs[segs.length - 1], { recursive: true });
          ok++;
        } catch (err) { if (err && err.name === 'NotFoundError') ok++; else errors.push({ path: p, error: msgOf(err) }); }
      }
      return { ok, errors };
    },
    'fs.clear': async () => {
      // No private file system on this page (plain http, or a private window): there is nothing to clear, which is not a failure.
      let root;
      try { root = await fsRoot(); } catch { return { ok: 0, supported: false }; }
      const names = [];
      for await (const name of root.keys()) names.push(name);
      for (const n of names) await root.removeEntry(n, { recursive: true });
      return { ok: names.length };
    },

    /** Find a string in everything except cookies (which the extension searches itself). */
    search: async ({ q, max = 300, scan = 5000 }) => {
      const needle = String(q).toLowerCase();
      const hits = [];
      const notes = [];
      const snip = (text) => {
        const i = text.toLowerCase().indexOf(needle);
        const from = Math.max(0, i - 30);
        return (from ? '…' : '') + text.slice(from, i + needle.length + 90) + (text.length > i + needle.length + 90 ? '…' : '');
      };
      for (const area of ['local', 'session']) {
        try {
          const s = kvStore(area);
          for (let i = 0; i < s.length && hits.length < max; i++) {
            const k = s.key(i);
            const v = s.getItem(k) ?? '';
            if (k.toLowerCase().includes(needle)) hits.push({ type: area, key: k, snippet: v.slice(0, 120), where: 'key' });
            else if (v.toLowerCase().includes(needle)) hits.push({ type: area, key: k, snippet: snip(v), where: 'value' });
          }
        } catch { /* storage unavailable */ }
      }
      // searchable text of a stored value: strings, numbers, keys, dates — no binary
      const textOf = (v, budget = { n: 20000 }, depth = 0) => {
        if (budget.n <= 0 || depth > 40) return '';
        if (v === null || v === undefined) return '';
        const t = typeof v;
        if (t === 'string') { budget.n -= v.length; return v; }
        if (t === 'number' || t === 'boolean' || t === 'bigint') { budget.n -= 8; return String(v); }
        if (t !== 'object') return '';
        const tag = tagOf(v);
        if (tag === 'Date') return Number.isNaN(v.getTime()) ? '' : v.toISOString();
        if (tag === 'Array') return v.map((x) => textOf(x, budget, depth + 1)).join(' ');
        if (tag === 'Map') return Array.from(v, ([k, x]) => `${textOf(k, budget, depth + 1)} ${textOf(x, budget, depth + 1)}`).join(' ');
        if (tag === 'Set') return Array.from(v, (x) => textOf(x, budget, depth + 1)).join(' ');
        if (tag === 'Object') return Object.keys(v).map((k) => `${k} ${textOf(v[k], budget, depth + 1)}`).join(' ');
        if (tag === 'File') return v.name;
        return '';
      };
      try {
        for (const { name } of await idbNames()) {
          if (hits.length >= max) break;
          let db;
          try { db = await openDb(name); } catch { continue; }
          try {
            for (const store of Array.from(db.objectStoreNames)) {
              if (hits.length >= max) break;
              const found = [];
              let scanned = 0;
              let more = false;
              await new Promise((res, rej) => {
                const c = db.transaction(store).objectStore(store).openCursor();
                c.onerror = () => rej(c.error);
                c.onsuccess = () => {
                  const cur = c.result;
                  if (!cur) return res();
                  if (scanned >= scan) { more = true; return res(); }
                  scanned++;
                  const text = `${textOf(cur.key)} ${textOf(cur.value)}`;
                  if (text.toLowerCase().includes(needle)) found.push({ key: cur.primaryKey, snippet: snip(text) });
                  if (found.length + hits.length >= max) return res();
                  cur.continue();
                };
              });
              if (more) notes.push(`${name} / ${store}: searched the first ${scan} records`);
              for (const f of found) hits.push({ type: 'idb', db: name, store, key: await encode(f.key), snippet: f.snippet });
            }
          } finally { db.close(); }
        }
      } catch { /* IndexedDB unavailable */ }
      try {
        if (haveCaches) {
          for (const name of await caches.keys()) {
            const keys = await (await caches.open(name)).keys();
            keys.forEach((k, i) => { if (hits.length < max && k.url.toLowerCase().includes(needle)) hits.push({ type: 'cache', cache: name, url: k.url, method: k.method, i, snippet: k.url }); });
          }
        }
      } catch { /* Cache Storage unavailable */ }
      try {
        const list = [];
        await fsWalk(await fsRoot(), '', list, 20000);
        for (const e of list) if (hits.length < max && e.path.toLowerCase().includes(needle)) hits.push({ type: 'files', path: e.path, kind: e.kind, snippet: e.path });
      } catch { /* no OPFS */ }
      return { hits, truncated: hits.length >= max, notes };
    },
  };

  try {
    // The caller says which site it thinks this is. A tab can navigate or redirect between two calls;
    // reading is then misleading and writing would put one site's data into another.
    if (expect && location.origin !== expect) throw fail('Moved', `This tab is now on ${location.origin}, not ${expect}.`);
    const fn = OPS[op];
    if (!fn) throw fail('BadRequest', `Unknown operation ${op}`);
    const data = await fn(args || {});
    if (data && typeof data === 'object' && typeof data.__raw === 'string') return `{"ok":true,"data":${data.__raw}}`;
    return JSON.stringify({ ok: true, data: data === undefined ? null : data });
  } catch (e) {
    return JSON.stringify({ ok: false, error: { name: (e && e.name) || 'Error', message: msgOf(e) } });
  }
}
