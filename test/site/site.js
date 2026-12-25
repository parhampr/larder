// Test site logic: seed every kind of storage, and dump it back in a canonical form.
// The dump is written independently of Larder's own codec so the two cannot share a bug.
const hex = (u8) => Array.from(u8, (b) => b.toString(16).padStart(2, '0')).join('');
const JWT = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiJ1XzQyMTciLCJyb2xlIjoiYWRtaW4iLCJleHAiOjE3OTg3NjE2MDB9.q3Zt8hB1xLw9';
const PNG = Uint8Array.from(atob('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=='), (c) => c.charCodeAt(0));

async function describe(v, seen = new Map()) {
  if (v === null) return 'null';
  const t = typeof v;
  if (t === 'undefined') return 'undefined';
  if (t === 'number') return Object.is(v, -0) ? 'num(-0)' : `num(${String(v)})`;
  if (t === 'string') return `str(${JSON.stringify(v)})`;
  if (t === 'boolean') return `bool(${v})`;
  if (t === 'bigint') return `big(${v})`;
  if (seen.has(v)) return `ref#${seen.get(v)}`;
  seen.set(v, seen.size);
  if (v instanceof Date) return `Date(${v.getTime()})`;
  if (v instanceof RegExp) return `RegExp(${v})`;
  if (v instanceof Map) { const out = []; for (const [k, x] of v) out.push(`${await describe(k, seen)}=>${await describe(x, seen)}`); return `Map{${out.join(',')}}`; }
  if (v instanceof Set) { const out = []; for (const x of v) out.push(await describe(x, seen)); return `Set{${out.join(',')}}`; }
  if (v instanceof ArrayBuffer) return `ArrayBuffer[${hex(new Uint8Array(v))}]`;
  if (ArrayBuffer.isView(v)) return `${v.constructor.name}[${hex(new Uint8Array(v.buffer, v.byteOffset, v.byteLength))}]`;
  if (v instanceof File) return `File(${v.name},${v.type},${v.lastModified},${hex(new Uint8Array(await v.arrayBuffer()))})`;
  if (v instanceof Blob) return `Blob(${v.type},${hex(new Uint8Array(await v.arrayBuffer()))})`;
  if (typeof CryptoKey !== 'undefined' && v instanceof CryptoKey) return `CryptoKey(${v.type},${v.algorithm.name},${v.extractable},${[...v.usages].sort()},${v.extractable ? hex(new Uint8Array(await crypto.subtle.exportKey('raw', v))) : 'locked'})`;
  if (v instanceof Error) return `${v.name}(${v.message})`;
  if (Array.isArray(v)) { const out = []; for (let i = 0; i < v.length; i++) out.push(i in v ? await describe(v[i], seen) : 'hole'); return `[${out.join(',')}]`; }
  const out = [];
  for (const k of Object.keys(v)) out.push(`${JSON.stringify(k)}:${await describe(v[k], seen)}`);
  return `{${out.join(',')}}`;
}

const req = (r) => new Promise((res, rej) => { r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
const done = (tx) => new Promise((res, rej) => { tx.oncomplete = () => res(); tx.onerror = () => rej(tx.error); tx.onabort = () => rej(tx.error); });
const open = (name, version, upgrade) => new Promise((res, rej) => { const r = indexedDB.open(name, version); r.onupgradeneeded = () => upgrade && upgrade(r.result); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });

async function seedIdb() {
  const db = await open('northwind-app', 3, (d) => {
    const orders = d.createObjectStore('orders', { keyPath: 'id' });
    orders.createIndex('by_owner', 'owner');
    orders.createIndex('by_due', 'due');
    orders.createIndex('by_tags', 'tags', { multiEntry: true });
    orders.createIndex('by_ref', 'ref', { unique: true });
    d.createObjectStore('drafts', { autoIncrement: true });
    d.createObjectStore('attachments');
    d.createObjectStore('pairs', { keyPath: ['a', 'b'] });
  });
  const shared = { city: 'Lagos' };
  const cyclic = { id: 'ord_cycle', owner: 'u_0090', due: new Date(1799020800000), tags: ['loop'], ref: 'R-3', a: shared, b: shared };
  cyclic.self = cyclic;
  const sparse = [1, , 3]; // eslint-disable-line no-sparse-arrays
  sparse[6] = 'six';
  const tx = db.transaction(['orders', 'drafts', 'attachments', 'pairs'], 'readwrite');
  const orders = tx.objectStore('orders');
  orders.put({ id: 'ord_9f31', owner: 'u_4217', total: 184.5, due: new Date(1798966800000), tags: ['priority', 'gift'], ref: 'R-1', items: new Map([['NW-1042', 2], ['NW-0077', 1]]), flags: new Set(['paid', 'packed']), note: undefined, ratio: NaN, big: 9007199254740993n, pattern: /nw-\d+/gi, neg: -0, inf: -Infinity });
  orders.put({ id: 'ord_9f32', owner: 'u_0090', total: 12, due: new Date(1799398800000), tags: [], ref: 'R-2', thumb: new Uint8Array([0, 1, 2, 250, 255]), samples: new Float64Array([1.5, -2.25, Math.PI]), wide: new BigInt64Array([-(2n ** 60n), 7n]), raw: new Uint8Array([9, 8, 7]).buffer, view: new DataView(new Uint8Array([1, 2, 3, 4, 5, 6]).buffer, 1, 4), sparse, when: new Date(NaN), '$t': 'looks like a tag', nested: { deep: { deeper: [{ x: 1 }] } } });
  orders.put(cyclic);
  orders.put({ id: 'ord_err', owner: 'u_1777', due: new Date(0), tags: ['x', 'y'], ref: 'R-4', err: new RangeError('out of stock'), boxed: [Object(5), Object('s'), Object(true)], empty: {}, list: [] });
  const drafts = tx.objectStore('drafts');
  drafts.add({ title: 'Returns policy', saved: new Date(1798200000000) });
  drafts.add({ title: 'deleted later' });
  drafts.add('a plain string');
  drafts.add({ title: 'Untitled', body: 'x'.repeat(3000) });
  drafts.delete(2);
  const att = tx.objectStore('attachments');
  att.put(new Blob([PNG], { type: 'image/png' }), 'logo.png');
  att.put(new File(['hello, wörld'], 'note.txt', { type: 'text/plain', lastModified: 1798200000000 }), 'note');
  att.put(new Blob([]), 'empty');
  att.put({ pdf: new Blob(['%PDF-1.7 fake'], { type: 'application/pdf' }), pages: 3 }, ['compound', 7]);
  const pairs = tx.objectStore('pairs');
  pairs.put({ a: 1, b: 'x', v: true });
  pairs.put({ a: 1, b: 'y', v: false });
  await done(tx);
  db.close();

  const kv = await open('keyval-store', 1, (d) => d.createObjectStore('keyval'));
  const tx2 = kv.transaction('keyval', 'readwrite');
  const s = tx2.objectStore('keyval');
  s.put('number key', 42);
  s.put('negative', -1.5);
  s.put('string key', 'alpha');
  s.put('date key', new Date(1798200000000));
  s.put('array key', ['a', 1, new Date(5)]);
  s.put('binary key', new Uint8Array([1, 2, 3]).buffer);
  s.put({ token: JWT }, 'session');
  await done(tx2);
  kv.close();

  const keys = await open('keys-db', 1, (d) => d.createObjectStore('keys'));
  const extractable = await crypto.subtle.importKey('raw', new Uint8Array(32).fill(7), { name: 'AES-GCM' }, true, ['encrypt', 'decrypt']);
  const locked = await crypto.subtle.generateKey({ name: 'AES-GCM', length: 128 }, false, ['encrypt']);
  const tx3 = keys.transaction('keys', 'readwrite');
  tx3.objectStore('keys').put(extractable, 'extractable');
  tx3.objectStore('keys').put({ key: locked, label: 'device key' }, 'locked');
  await done(tx3);
  keys.close();
}

async function seedCaches() {
  const s = await caches.open('static-v1');
  await s.put('/app.js', new Response('console.log("northwind")', { headers: { 'content-type': 'text/javascript', 'cache-control': 'max-age=3600' } }));
  await s.put('/logo.png', new Response(PNG, { headers: { 'content-type': 'image/png' } }));
  await s.put('/empty', new Response(null, { status: 204, statusText: 'No Content' }));
  await s.put('/styles.css?v=3', new Response('body{margin:0}', { headers: { 'content-type': 'text/css' } }));
  const a = await caches.open('api-cache');
  await a.put(new Request('/api/user', { headers: { accept: 'application/json' } }), new Response(JSON.stringify({ id: 'u_4217', role: 'admin', name: 'Ines Oyelaran' }), { status: 200, statusText: 'OK', headers: { 'content-type': 'application/json', vary: 'Accept', 'x-request-id': 'abc-123' } }));
  await a.put('/api/missing', new Response('{"error":"not found"}', { status: 404, statusText: 'Not Found', headers: { 'content-type': 'application/json' } }));
  try {
    const opaque = await fetch(`http://localhost:${window.OPAQUE_PORT}/opaque.png`, { mode: 'no-cors' });
    await a.put(`http://localhost:${window.OPAQUE_PORT}/opaque.png`, opaque);
  } catch (e) { window.__opaqueError = String(e); }
  await caches.open('empty-cache');
}

async function seedOpfs() {
  const root = await navigator.storage.getDirectory();
  const write = async (dir, name, data, type) => { const h = await dir.getFileHandle(name, { create: true }); const w = await h.createWritable(); await w.write(new Blob([data], { type })); await w.close(); };
  const notes = await root.getDirectoryHandle('notes', { create: true });
  await write(notes, 'readme.txt', 'Larder test file\nsecond line', 'text/plain');
  const deep = await notes.getDirectoryHandle('archive', { create: true });
  await write(deep, 'settings.json', '{"theme":"dark","beta":true}', 'application/json');
  await write(root, 'data.bin', new Uint8Array([0, 1, 2, 3, 254, 255]), 'application/octet-stream');
  await write(root, 'logo.png', PNG, 'image/png');
  await root.getDirectoryHandle('empty-folder', { create: true });
}

async function seed() {
  localStorage.setItem('token', JWT);
  localStorage.setItem('user', JSON.stringify({ id: 'u_4217', role: 'admin', name: 'Ines Oyelaran' }));
  localStorage.setItem('theme', 'dark');
  localStorage.setItem('last_seen', '1798204500');
  localStorage.setItem('ünïcödé kéy 🍪', 'välue with\nnewline and 日本語');
  localStorage.setItem('empty', '');
  localStorage.setItem('encoded', 'checkout_v2%3D1%26express_pay%3D0');
  localStorage.setItem('big', 'x'.repeat(100000));
  sessionStorage.setItem('wizard_step', '3');
  sessionStorage.setItem('scroll', '{"y":1280}');
  document.cookie = 'js_pref=compact; path=/; max-age=86400';
  await seedIdb();
  await seedCaches();
  await seedOpfs();
  const reg = await navigator.serviceWorker.register('/sw.js');
  await navigator.serviceWorker.ready;
  return reg.scope;
}

async function dump() {
  const out = {};
  const kv = (s) => Array.from({ length: s.length }, (_, i) => [s.key(i), s.getItem(s.key(i))]).sort((a, b) => (a[0] < b[0] ? -1 : 1));
  out.localStorage = kv(localStorage);
  out.sessionStorage = kv(sessionStorage);
  out.idb = [];
  for (const { name } of (await indexedDB.databases()).sort((a, b) => (a.name < b.name ? -1 : 1))) {
    const db = await open(name);
    const stores = [];
    for (const sn of Array.from(db.objectStoreNames).sort()) {
      const os = db.transaction(sn).objectStore(sn);
      const indexes = Array.from(os.indexNames).sort().map((n) => { const ix = os.index(n); return `${n}|${JSON.stringify(ix.keyPath)}|${ix.unique}|${ix.multiEntry}`; });
      const keys = await req(os.getAllKeys());
      const values = await req(db.transaction(sn).objectStore(sn).getAll());
      const records = [];
      for (let i = 0; i < keys.length; i++) records.push([await describe(keys[i]), await describe(values[i])]);
      stores.push({ name: sn, keyPath: JSON.stringify(os.keyPath), autoIncrement: os.autoIncrement, indexes, records });
    }
    out.idb.push({ name, version: db.version, stores });
    db.close();
  }
  out.caches = [];
  for (const name of await caches.keys()) {
    const c = await caches.open(name);
    const entries = [];
    for (const r of await c.keys()) {
      const res = await c.match(r);
      const headers = Array.from(res.headers.entries()).sort();
      entries.push({ url: r.url, method: r.method, reqHeaders: Array.from(r.headers.entries()).sort(), status: res.status, statusText: res.statusText, headers, body: res.type === 'opaque' ? 'opaque' : hex(new Uint8Array(await res.arrayBuffer())) });
    }
    out.caches.push({ name, entries });
  }
  out.sw = (await navigator.serviceWorker.getRegistrations()).map((r) => `${r.scope} ${(r.active || r.waiting || r.installing || {}).scriptURL}`);
  out.opfs = [];
  const walk = async (dir, prefix) => {
    const names = [];
    for await (const [n, h] of dir.entries()) names.push([n, h]);
    names.sort((a, b) => (a[0] < b[0] ? -1 : 1));
    for (const [n, h] of names) {
      if (h.kind === 'directory') { out.opfs.push([prefix + n, 'directory']); await walk(h, `${prefix}${n}/`); } else { const f = await h.getFile(); out.opfs.push([prefix + n, 'file', f.type, hex(new Uint8Array(await f.arrayBuffer()))]); }
    }
  };
  await walk(await navigator.storage.getDirectory(), '');
  out.cookie = document.cookie.split('; ').filter(Boolean).sort();
  return out;
}

Object.assign(window, { seed, dump, describe, JWT });
