// Capture and restore. Export, import, clear, snapshots and undo are all built from these two.
//
// An *image* is a JSON description of what part of the site's data should look like:
//   {kind: 'cookies', present: [cookie…], absent: [cookieRef…]}
//   {kind: 'kv', area, mode: 'all' | 'keys', present: [[k, v]…], absent: [k…]}
//   {kind: 'idb.records', db, store, keyPath, present: [{key, value}…], absent: [key…]}
//   {kind: 'idb.store', db, store, exists, schema, records}
//   {kind: 'idb.db', name, exists, dump}
//   {kind: 'idb.all' | 'idb.merge', dbs: [dump…]}
//   {kind: 'cache.entries', name, present: [entry…], absent: [{url, method}…]}
//   {kind: 'cache.cache', name, exists, entries}
//   {kind: 'cache.all' | 'cache.merge', caches: [{name, entries}…]}
//   {kind: 'files', mode: 'all' | 'paths', present: [entry…], absent: [path…]}
//   {kind: 'workers.clear'}
// restoreImage() makes the site match an image; scopeOf() + captureScope() produce the image
// of the same scope as it is right now (that is the undo copy).
import { api } from '../shared/api.js';
import { belongsToSite, cookieId, normalizeCookie } from '../shared/cookies.js';
import { typedText } from '../shared/typed.js';
import { plural, sleep } from '../shared/util.js';
import { findCookie, listCookies, removeCookie, setCookie } from './cookiejar.js';
import { AgentError, call, run } from './rpc.js';

export class TooLarge extends Error {
  constructor() { super('Too large to keep a copy'); this.name = 'TooLarge'; }
}
export const UNDO_BUDGET = 150e6;
const BATCH_BYTES = 4e6;
const BATCH_COUNT = 400;
const PRELUDE_KEY = '__larder_pending_idb__';
const PRELUDE_ID = 'larder-prelude';

const rpc = (ctx, op, args) => call(ctx.site, op, args, ctx.budget ? (n) => { ctx.budget.left -= n; if (ctx.budget.left < 0) throw new TooLarge(); } : undefined);
const tick = (ctx, label, done, total) => ctx.onProgress && ctx.onProgress(label, done, total);
const newReport = () => ({ ok: 0, failed: [], skipped: [], notes: [], blocked: [], pendingDeletes: [] });
export function mergeReport(a, b) {
  a.ok += b.ok;
  a.failed.push(...b.failed);
  a.skipped.push(...b.skipped);
  a.notes.push(...b.notes);
  a.blocked.push(...b.blocked);
  a.pendingDeletes.push(...b.pendingDeletes);
  return a;
}
const schemaOnly = (s) => ({ name: s.name, keyPath: s.keyPath ?? null, autoIncrement: !!s.autoIncrement, indexes: s.indexes || [] });

// ---------- capture: whole types (this is the export) ----------

async function captureDb(ctx, meta) {
  const dump = { name: meta.name, version: meta.version, stores: [] };
  for (const s of meta.stores) {
    const records = [];
    let after;
    for (;;) {
      const r = await rpc(ctx, 'idb.read', { db: meta.name, store: s.name, after, limit: 500, maxBytes: 16e6 });
      for (const rec of r.records) records.push(rec);
      tick(ctx, `Reading ${meta.name} / ${s.name}`, records.length, r.total);
      if (r.done || !r.records.length) break;
      after = r.lastKey;
    }
    dump.stores.push({ ...schemaOnly(s), records });
  }
  return dump;
}
async function captureIdbAll(ctx) {
  const list = await rpc(ctx, 'idb.list', { counts: false });
  const out = [];
  for (const meta of list) {
    // Already emptied by Larder and only waiting for the page to let go before it disappears: as good as gone.
    if (meta.error && meta.pending === 'delete') continue;
    if (meta.error) throw new AgentError('Busy', `${meta.name}: ${meta.error}`);
    out.push(await captureDb(ctx, meta));
  }
  return out;
}
async function captureCache(ctx, name) {
  const entries = [];
  let next = 0;
  while (next != null) {
    const r = await rpc(ctx, 'cache.export', { name, start: next, maxBytes: 16e6 });
    for (const e of r.entries) entries.push(e);
    tick(ctx, `Reading cache ${name}`, entries.length);
    next = r.next;
  }
  return { name, entries };
}
async function captureCacheAll(ctx) {
  const { caches: list } = await rpc(ctx, 'cache.list');
  const out = [];
  for (const c of list) out.push(await captureCache(ctx, c.name));
  return out;
}
async function captureFilesAll(ctx) {
  const probe = await rpc(ctx, 'fs.list');
  if (!probe.supported) return [];
  const entries = [];
  let next = 0;
  while (next != null) {
    const r = await rpc(ctx, 'fs.export', { start: next, maxBytes: 16e6 });
    for (const e of r.entries) entries.push(e);
    tick(ctx, 'Reading files', entries.length, probe.entries.length);
    next = r.next;
  }
  return entries;
}

/** Everything of one type, in file-format shape. */
export async function captureType(ctx, id) {
  switch (id) {
    case 'cookies': return (await listCookies(ctx.site, { scope: ctx.scope, embedded: ctx.embedded })).cookies;
    case 'local': case 'session': return (await rpc(ctx, 'kv.list', { area: id })).entries;
    case 'idb': return captureIdbAll(ctx);
    case 'cache': return captureCacheAll(ctx);
    case 'workers': return (await rpc(ctx, 'sw.list')).workers.map((w) => ({ scope: w.scope, scriptURL: w.scriptURL, state: w.state, updateViaCache: w.updateViaCache }));
    case 'files': return captureFilesAll(ctx);
    default: throw new Error(`Unknown type ${id}`);
  }
}

const KEY_OF = { cookies: 'cookies', local: 'localStorage', session: 'sessionStorage', idb: 'indexedDB', cache: 'cacheStorage', workers: 'serviceWorkers', files: 'files' };

/** Capture several types. → {data, errors: {typeId: message}} — one failing type does not stop the others. */
export async function captureData(ctx, typeIds) {
  const data = {};
  const errors = {};
  for (const id of typeIds) {
    try { data[KEY_OF[id]] = await captureType(ctx, id); } catch (e) {
      if (e instanceof TooLarge) throw e;
      errors[id] = e.message || String(e);
    }
  }
  return { data, errors };
}

// ---------- restore ----------

async function restoreCookies(ctx, img) {
  const rep = newReport();
  const label = (c) => `${c.name || '(no name)'} on ${c.domain}`;
  const now = Date.now() / 1000;
  let i = 0;
  let setFailed = false;
  if (img.foreign) rep.skipped.push({ item: plural(img.foreign, 'cookie'), reason: `for other sites; Larder only writes cookies for ${ctx.site.registrable || ctx.site.host}` });
  // write first, remove second: a renamed cookie must exist under its new name before the old one goes
  for (const c of img.present) {
    tick(ctx, 'Writing cookies', ++i, img.present.length);
    if (c.expires != null && c.expires <= now) {
      // In the cookie editor an expiry in the past means "delete it". In a file or an undo copy it only
      // means the cookie is stale: writing it is pointless, and removing the live one would log people out.
      rep.skipped.push({ item: label(c), reason: 'already expired' });
      if (img.atomic) { try { await removeCookie(ctx.site, c); } catch { /* nothing to remove */ } }
      continue;
    }
    try { await setCookie(ctx.site, c); rep.ok++; } catch (e) { setFailed = true; rep.failed.push({ item: label(c), reason: e.message }); }
  }
  if (img.atomic && setFailed) return rep;
  for (const ref of img.absent) {
    try { if (await removeCookie(ctx.site, ref)) rep.ok++; } catch (e) { rep.failed.push({ item: label(ref), reason: e.message }); }
  }
  return rep;
}

async function restoreKv(ctx, img) {
  const rep = newReport();
  const r = await rpc(ctx, 'kv.apply', img.mode === 'all' ? { area: img.area, clear: true, set: img.present } : { area: img.area, remove: img.absent, set: img.present });
  rep.ok = r.ok;
  for (const e of r.errors) rep.failed.push({ item: e.key, reason: e.error });
  return rep;
}

async function fillStore(ctx, db, store, records, { clear, keyPath, rep }) {
  let batch = [];
  let bytes = 0;
  let first = true;
  let done = 0;
  const flush = async () => {
    if (!batch.length && !(first && clear)) return;
    const r = await rpc(ctx, 'idb.write', { db, store, clear: first && clear, puts: batch.map((x) => (keyPath != null ? { value: x.value } : { key: x.key, value: x.value })) });
    rep.ok += r.put;
    for (const e of r.errors) (e.name === 'UnsupportedValue' ? rep.skipped : rep.failed).push({ item: `${db} / ${store} / ${e.i != null && batch[e.i] ? typedText(batch[e.i].key, 60) : 'record'}`, reason: e.error });
    done += batch.length;
    tick(ctx, `Writing ${db} / ${store}`, done, records.length);
    first = false;
    batch = [];
    bytes = 0;
  };
  for (const rec of records) {
    batch.push(rec);
    bytes += JSON.stringify(rec).length;
    if (batch.length >= BATCH_COUNT || bytes >= BATCH_BYTES) await flush();
  }
  await flush();
}

async function restoreDb(ctx, dump, mode, rep) {
  let prep;
  try { prep = await rpc(ctx, 'idb.prepare', { db: { name: dump.name, version: dump.version, stores: dump.stores.map(schemaOnly) }, mode }); } catch (e) {
    // "Busy": an earlier delete or structure change of ours is still waiting for the page to let go.
    // Nothing can be written until the tab reloads, so this joins the blocked list instead of failing for good.
    if (e.name !== 'Busy' && e.name !== 'Blocked') throw e;
    prep = { blocked: true, notes: [] };
  }
  for (const n of prep.notes) rep.notes.push(`${dump.name}: ${n}`);
  if (prep.blocked) {
    rep.blocked.push({ dump, mode, liveVersion: prep.version });
    rep.failed.push({ item: dump.name, reason: 'The page is holding this database open, so its structure cannot be changed until the tab reloads.', retry: true });
    return;
  }
  const missing = new Set(prep.missing || []);
  for (const s of dump.stores) {
    if (missing.has(s.name)) {
      // Merge into a database that has no such store, and that cannot gain one without a version the page does not expect
      if ((s.records || []).length) rep.skipped.push({ item: `${dump.name} / ${s.name}`, reason: `this object store is not on the site, so its ${plural(s.records.length, 'record')} ${s.records.length === 1 ? 'was' : 'were'} left out. Replace recreates the database with it.` });
      continue;
    }
    await fillStore(ctx, dump.name, s.name, s.records || [], { clear: mode === 'replace' && prep.path === 'soft', keyPath: s.keyPath ?? null, rep });
  }
}

async function deleteDbReport(ctx, name, rep) {
  const r = await rpc(ctx, 'idb.deleteDb', { name });
  if (r.deleted) rep.ok++;
  else if (r.pending) {
    rep.pendingDeletes.push(name);
    rep.notes.push(`${name}: emptied now. The page is holding it open, so it disappears when the tab reloads.`);
    rep.ok++;
  }
}

async function restoreIdb(ctx, img) {
  const rep = newReport();
  switch (img.kind) {
    case 'idb.records': {
      const r = await rpc(ctx, 'idb.write', { db: img.db, store: img.store, deletes: img.absent, puts: img.present.map((x) => (img.keyPath != null ? { value: x.value } : { key: x.key, value: x.value })) });
      rep.ok = r.put + r.deleted;
      for (const e of r.errors) (e.name === 'UnsupportedValue' ? rep.skipped : rep.failed).push({ item: `${img.db} / ${img.store} / ${e.i != null && img.present[e.i] ? typedText(img.present[e.i].key, 60) : 'record'}`, reason: e.error });
      return rep;
    }
    case 'idb.store': {
      const live = (await rpc(ctx, 'idb.list', { counts: false })).find((d) => d.name === img.db);
      const has = !!live && live.stores.some((s) => s.name === img.store);
      if (!img.exists) { if (has) { await rpc(ctx, 'idb.schema', { action: 'deleteStore', db: img.db, store: img.store }); rep.ok++; } return rep; }
      if (!has) await rpc(ctx, 'idb.schema', { action: 'createStore', db: img.db, store: img.schema });
      await fillStore(ctx, img.db, img.store, img.records, { clear: true, keyPath: img.schema.keyPath ?? null, rep });
      return rep;
    }
    case 'idb.db':
      if (!img.exists) await deleteDbReport(ctx, img.name, rep);
      else await restoreDb(ctx, img.dump, 'replace', rep);
      return rep;
    case 'idb.all': {
      const live = await rpc(ctx, 'idb.list', { counts: false });
      const keep = new Set(img.dbs.map((d) => d.name));
      for (const d of live) if (!keep.has(d.name)) await deleteDbReport(ctx, d.name, rep);
      for (const dump of img.dbs) {
        try { await restoreDb(ctx, dump, 'replace', rep); } catch (e) { rep.failed.push({ item: dump.name, reason: e.message }); }
      }
      return rep;
    }
    case 'idb.merge':
      for (const dump of img.dbs) {
        try { await restoreDb(ctx, dump, 'merge', rep); } catch (e) { rep.failed.push({ item: dump.name, reason: e.message }); }
      }
      return rep;
    default: throw new Error(`Unknown image ${img.kind}`);
  }
}

async function putCache(ctx, name, entries, rep) {
  let batch = [];
  let bytes = 0;
  let done = 0;
  const flush = async () => {
    if (!batch.length) return;
    const r = await rpc(ctx, 'cache.put', { name, entries: batch });
    rep.ok += r.ok;
    for (const e of r.errors) (/opaque/i.test(e.error) ? rep.skipped : rep.failed).push({ item: `${name} / ${e.url}`, reason: e.error });
    done += batch.length;
    tick(ctx, `Writing cache ${name}`, done, entries.length);
    batch = [];
    bytes = 0;
  };
  for (const e of entries) {
    batch.push(e);
    bytes += (e.response && e.response.body && e.response.body.data ? e.response.body.data.length : 0) + 400;
    if (bytes >= 12e6 || batch.length >= 200) await flush();
  }
  await flush();
}

async function restoreCache(ctx, img) {
  const rep = newReport();
  switch (img.kind) {
    case 'cache.entries':
      if (img.absent.length) { try { await rpc(ctx, 'cache.delete', { name: img.name, items: img.absent }); } catch (e) { if (e.name !== 'NotFound') throw e; } }
      if (img.present.length) await putCache(ctx, img.name, img.present, rep);
      return rep;
    case 'cache.cache':
      await rpc(ctx, 'cache.deleteCache', { name: img.name });
      if (img.exists) { await rpc(ctx, 'cache.create', { name: img.name }); await putCache(ctx, img.name, img.entries, rep); }
      return rep;
    case 'cache.all': {
      const { caches: live } = await rpc(ctx, 'cache.list');
      for (const c of live) await rpc(ctx, 'cache.deleteCache', { name: c.name });
      for (const c of img.caches) { await rpc(ctx, 'cache.create', { name: c.name }); await putCache(ctx, c.name, c.entries, rep); }
      return rep;
    }
    case 'cache.merge':
      for (const c of img.caches) { await rpc(ctx, 'cache.create', { name: c.name }); await putCache(ctx, c.name, c.entries, rep); }
      return rep;
    default: throw new Error(`Unknown image ${img.kind}`);
  }
}

async function restoreFiles(ctx, img) {
  const rep = newReport();
  if (img.mode === 'all') await rpc(ctx, 'fs.clear');
  else if (img.absent.length) {
    const r = await rpc(ctx, 'fs.delete', { paths: img.absent });
    for (const e of r.errors) rep.failed.push({ item: e.path, reason: e.error });
  }
  const sorted = [...img.present].sort((a, b) => (a.path < b.path ? -1 : 1)); // parents before children
  let batch = [];
  let bytes = 0;
  let done = 0;
  const flush = async () => {
    if (!batch.length) return;
    const r = await rpc(ctx, 'fs.write', { entries: batch });
    rep.ok += r.ok;
    for (const e of r.errors) rep.failed.push({ item: e.path, reason: e.error });
    done += batch.length;
    tick(ctx, 'Writing files', done, sorted.length);
    batch = [];
    bytes = 0;
  };
  for (const e of sorted) {
    batch.push(e);
    bytes += (e.data ? e.data.length : 0) + 200;
    if (bytes >= 12e6 || batch.length >= 200) await flush();
  }
  await flush();
  return rep;
}

async function clearWorkers(ctx) {
  const rep = newReport();
  const { workers } = await rpc(ctx, 'sw.list');
  for (const w of workers) {
    try { await rpc(ctx, 'sw.unregister', { scope: w.scope }); rep.ok++; } catch (e) { rep.failed.push({ item: w.scope, reason: e.message }); }
  }
  return rep;
}

export const typeOfImage = (img) => (img.kind === 'kv' ? img.area : img.kind.split('.')[0] === 'idb' ? 'idb' : img.kind.split('.')[0] === 'cache' ? 'cache' : img.kind.split('.')[0] === 'workers' ? 'workers' : img.kind);

/** Make the site match one image. Never throws for a single bad item; a whole-type failure becomes one failed line. */
export async function restoreImage(ctx, img) {
  if (img.tooLarge) { const rep = newReport(); rep.failed.push({ item: img.label || img.kind, reason: img.reason ? `There is no undo copy of this, because it could not be read at the time (${img.reason}).` : 'This was too large to keep an undo copy, so it cannot be put back.' }); return rep; }
  try {
    if (img.kind === 'cookies') return await restoreCookies(ctx, img);
    if (img.kind === 'kv') return await restoreKv(ctx, img);
    if (img.kind.startsWith('idb.')) return await restoreIdb(ctx, img);
    if (img.kind.startsWith('cache.')) return await restoreCache(ctx, img);
    if (img.kind === 'files') return await restoreFiles(ctx, img);
    if (img.kind === 'workers.clear') return await clearWorkers(ctx);
    if (ctx.restoreExtra) { const r = await ctx.restoreExtra(img); if (r) return mergeReport(newReport(), r); }
    throw new Error(`Unknown image ${img.kind}`);
  } catch (e) {
    const rep = newReport();
    rep.failed.push({ item: 'Everything of this type', reason: e.message || String(e), whole: true });
    return rep;
  }
}

/** Restore several images. → {byType: {typeId: report}, total: report} */
export async function restoreImages(ctx, images) {
  const byType = {};
  const total = newReport();
  for (const img of images) {
    const rep = await restoreImage(ctx, img);
    const t = typeOfImage(img);
    byType[t] = byType[t] ? mergeReport(byType[t], rep) : rep;
    mergeReport(total, rep);
  }
  return { byType, total };
}

// ---------- scopes: the same part of the site, as it is now ----------

const cookieRef = (c) => { const r = { name: c.name, domain: c.domain, hostOnly: c.hostOnly, path: c.path, secure: c.secure }; if (c.partitionKey) r.partitionKey = c.partitionKey; if (c.firstPartyDomain) r.firstPartyDomain = c.firstPartyDomain; return r; };
const reqRef = (e) => ({ url: e.request.url, method: e.request.method || 'GET' });

export function scopeOf(img) {
  switch (img.kind) {
    case 'cookies': return { kind: 'cookies', refs: [...img.present, ...img.absent].map(cookieRef) };
    case 'kv': return img.mode === 'all' ? { kind: 'kv', area: img.area, mode: 'all' } : { kind: 'kv', area: img.area, mode: 'keys', keys: [...img.present.map((e) => e[0]), ...img.absent] };
    case 'idb.records': return { kind: 'idb.records', db: img.db, store: img.store, keyPath: img.keyPath ?? null, keys: [...img.present.map((r) => r.key), ...img.absent] };
    case 'idb.store': return { kind: 'idb.store', db: img.db, store: img.store };
    case 'idb.db': return { kind: 'idb.db', name: img.name };
    case 'idb.all': case 'idb.merge': return { kind: 'idb.all' };
    case 'cache.entries': return { kind: 'cache.entries', name: img.name, items: [...img.present.map(reqRef), ...img.absent] };
    case 'cache.cache': return { kind: 'cache.cache', name: img.name };
    case 'cache.all': case 'cache.merge': return { kind: 'cache.all' };
    case 'files': {
      if (img.mode === 'all') return { kind: 'files', mode: 'all' };
      // writing a/b/c.txt creates a and a/b when they are missing; undo has to know about them
      const parents = new Set();
      for (const e of img.present) { const segs = e.path.split('/'); for (let i = 1; i < segs.length; i++) parents.add(segs.slice(0, i).join('/')); }
      return { kind: 'files', mode: 'paths', paths: [...img.present.map((e) => e.path), ...img.absent], parents: [...parents] };
    }
    default: return img.scope || null; // extension-side images carry their own scope; workers.clear has none
  }
}

export async function captureScope(ctx, scope) {
  switch (scope.kind) {
    case 'cookies': {
      const present = [];
      const absent = [];
      const seen = new Set();
      for (const ref of scope.refs) {
        const id = cookieId(ref);
        if (seen.has(id)) continue;
        seen.add(id);
        const live = await findCookie(ctx.site, ref);
        if (live) present.push(live); else absent.push(ref);
      }
      return { kind: 'cookies', present, absent };
    }
    case 'kv': {
      const { entries } = await rpc(ctx, 'kv.list', { area: scope.area });
      if (scope.mode === 'all') return { kind: 'kv', area: scope.area, mode: 'all', present: entries, absent: [] };
      const map = new Map(entries);
      const keys = [...new Set(scope.keys)];
      return { kind: 'kv', area: scope.area, mode: 'keys', present: keys.filter((k) => map.has(k)).map((k) => [k, map.get(k)]), absent: keys.filter((k) => !map.has(k)) };
    }
    case 'idb.records': {
      const uniq = [...new Map(scope.keys.map((k) => [JSON.stringify(k), k])).values()];
      const { records } = await rpc(ctx, 'idb.get', { db: scope.db, store: scope.store, keys: uniq });
      return { kind: 'idb.records', db: scope.db, store: scope.store, keyPath: scope.keyPath, present: records.filter(Boolean), absent: uniq.filter((_, i) => !records[i]) };
    }
    case 'idb.store': {
      const live = (await rpc(ctx, 'idb.list', { counts: false })).find((d) => d.name === scope.db);
      const meta = live && live.stores.find((s) => s.name === scope.store);
      if (!meta) return { kind: 'idb.store', db: scope.db, store: scope.store, exists: false };
      const dump = await captureDb(ctx, { name: scope.db, version: live.version, stores: [meta] });
      return { kind: 'idb.store', db: scope.db, store: scope.store, exists: true, schema: schemaOnly(meta), records: dump.stores[0].records };
    }
    case 'idb.db': {
      const live = (await rpc(ctx, 'idb.list', { counts: false })).find((d) => d.name === scope.name);
      if (!live) return { kind: 'idb.db', name: scope.name, exists: false };
      return { kind: 'idb.db', name: scope.name, exists: true, dump: await captureDb(ctx, live) };
    }
    case 'idb.all': return { kind: 'idb.all', dbs: await captureIdbAll(ctx) };
    case 'cache.entries': {
      const { caches: list } = await rpc(ctx, 'cache.list');
      if (!list.some((c) => c.name === scope.name)) return { kind: 'cache.cache', name: scope.name, exists: false };
      const present = [];
      const absent = [];
      const seen = new Set();
      for (const item of scope.items) {
        const k = `${item.method || 'GET'} ${item.url}`;
        if (seen.has(k)) continue;
        seen.add(k);
        try { const e = await rpc(ctx, 'cache.entry', { name: scope.name, item, maxBytes: 0 }); delete e.size; present.push(e); } catch (e) { if (e.name === 'NotFound') absent.push({ url: item.url, method: item.method || 'GET' }); else throw e; }
      }
      return { kind: 'cache.entries', name: scope.name, present, absent };
    }
    case 'cache.cache': {
      const { caches: list } = await rpc(ctx, 'cache.list');
      if (!list.some((c) => c.name === scope.name)) return { kind: 'cache.cache', name: scope.name, exists: false };
      return { kind: 'cache.cache', name: scope.name, exists: true, entries: (await captureCache(ctx, scope.name)).entries };
    }
    case 'cache.all': return { kind: 'cache.all', caches: await captureCacheAll(ctx) };
    case 'files': {
      if (scope.mode === 'all') return { kind: 'files', mode: 'all', present: await captureFilesAll(ctx), absent: [] };
      const { entries } = await rpc(ctx, 'fs.list');
      const present = [];
      const absent = [];
      for (const p of [...new Set(scope.paths)]) {
        const hit = entries.filter((e) => e.path === p || e.path.startsWith(`${p}/`));
        if (!hit.length) { absent.push(p); continue; }
        for (const e of hit) {
          if (e.kind === 'directory') present.push({ path: e.path, kind: 'directory' });
          else { const f = await rpc(ctx, 'fs.read', { path: e.path, maxBytes: 0 }); present.push({ path: f.path, kind: 'file', type: f.type, lastModified: f.lastModified, data: f.data }); }
        }
      }
      for (const d of scope.parents || []) if (!entries.some((e) => e.path === d) && !absent.includes(d)) absent.push(d);
      return { kind: 'files', mode: 'paths', present, absent };
    }
    default:
      if (ctx.captureExtra) { const img = await ctx.captureExtra(scope); if (img) return img; }
      throw new Error(`Unknown scope ${scope.kind}`);
  }
}

/** Before-images for undo. A scope that is too large yields a marker instead of failing the action. */
export async function captureScopes(ctx, scopes, budgetBytes = UNDO_BUDGET) {
  const c = { ...ctx, onProgress: undefined, budget: { left: budgetBytes } };
  const out = [];
  for (const s of scopes) {
    if (!s) continue;
    try { out.push(await captureScope(c, s)); } catch (e) {
      // No copy of this part: either it is over the budget, or it could not be read at all (`reason`).
      const label = s.kind.startsWith('idb') ? 'IndexedDB' : s.kind.startsWith('cache') ? 'Cache storage' : s.kind === 'files' ? 'Files' : s.kind === 'cookies' ? 'Cookies' : s.kind === 'kv' ? (s.area === 'session' ? 'Session storage' : 'Local storage') : s.kind;
      if (e instanceof TooLarge) { out.push({ kind: s.kind, tooLarge: true, label, scope: s }); c.budget.left = 0; } else out.push({ kind: s.kind, tooLarge: true, label, reason: e.message || String(e), scope: s });
    }
  }
  return out;
}

// ---------- building images for import and clear ----------

/**
 * The cookie scope a file can speak for. Replace removes live cookies that are not in the file, so it
 * must not look further than the file did: a snapshot taken under Host says nothing about other sub-domains.
 * Files without a recorded scope (other tools' formats, Larder files from before the host scope) are
 * taken to cover only what the browser sends to the page's URL.
 */
export function fileCookieScope(source, ctx) {
  const s = source && source.cookieScope;
  const scope = s === 'site' ? (ctx.scope === 'site' ? 'site' : 'host') : s === 'host' ? 'host' : 'url';
  return { scope, embedded: !!(source && source.embedded) && !!ctx.embedded };
}

/** bundle data → images. mode: 'merge' | 'replace'. `source` is the file's source block, when it has one. */
export async function importImages(ctx, data, types, mode, source) {
  const images = [];
  for (const id of types) {
    const v = data[KEY_OF[id]];
    if (v === undefined) continue;
    if (id === 'cookies') {
      // Only this site's cookies are written. A file can hold any domain, and Larder may write to all of them.
      const mine = v.map(normalizeCookie).filter((c) => belongsToSite(c, ctx.site));
      const foreign = v.length - mine.length;
      let absent = [];
      if (mode === 'replace') {
        const now = Date.now() / 1000;
        const ids = new Set(mine.filter((c) => !(c.expires != null && c.expires <= now)).map(cookieId)); // an expired cookie in the file is no cookie
        absent = (await listCookies(ctx.site, fileCookieScope(source, ctx))).cookies.filter((c) => !ids.has(cookieId(c)));
      }
      images.push({ kind: 'cookies', present: mine, absent, foreign });
    } else if (id === 'local' || id === 'session') images.push(mode === 'replace' ? { kind: 'kv', area: id, mode: 'all', present: v, absent: [] } : { kind: 'kv', area: id, mode: 'keys', present: v, absent: [] });
    else if (id === 'idb') images.push({ kind: mode === 'replace' ? 'idb.all' : 'idb.merge', dbs: v });
    else if (id === 'cache') images.push({ kind: mode === 'replace' ? 'cache.all' : 'cache.merge', caches: v });
    else if (id === 'files') images.push(mode === 'replace' ? { kind: 'files', mode: 'all', present: v, absent: [] } : { kind: 'files', mode: 'paths', present: v, absent: [] });
  }
  return images;
}

/** Images that empty the ticked types, leaving pinned cookies and keys alone. */
export async function clearImages(ctx, types, pins) {
  const images = [];
  for (const id of types) {
    if (id === 'cookies') {
      const keep = new Set(pins ? pins.cookies : []);
      const { cookies } = await listCookies(ctx.site, { scope: ctx.scope, embedded: ctx.embedded });
      images.push({ kind: 'cookies', present: [], absent: cookies.filter((c) => !keep.has(cookieId(c))) });
    } else if (id === 'local' || id === 'session') {
      const keep = new Set(pins ? pins[id] : []);
      if (!keep.size) images.push({ kind: 'kv', area: id, mode: 'all', present: [], absent: [] });
      else {
        const { entries } = await rpc(ctx, 'kv.list', { area: id });
        images.push({ kind: 'kv', area: id, mode: 'keys', present: [], absent: entries.map((e) => e[0]).filter((k) => !keep.has(k)) });
      }
    } else if (id === 'idb') images.push({ kind: 'idb.all', dbs: [] });
    else if (id === 'cache') images.push({ kind: 'cache.all', caches: [] });
    else if (id === 'files') images.push({ kind: 'files', mode: 'all', present: [], absent: [] });
    else if (id === 'workers') images.push({ kind: 'workers.clear' });
  }
  return images;
}

// ---------- reload helpers and the blocked-IndexedDB retry ----------

export function reloadAndWait(tabId, timeoutMs = 25000) {
  return new Promise((resolve) => {
    let done = false;
    let sawLoading = false;
    let startUrl = null;
    const finish = () => { if (done) return; done = true; api.tabs.onUpdated.removeListener(onUpdated); clearTimeout(timer); clearInterval(poll); resolve(); };
    const onUpdated = (id, info) => {
      if (id !== tabId) return;
      if (info.status === 'loading') sawLoading = true;
      if (info.status === 'complete' && sawLoading) finish();
    };
    const timer = setTimeout(finish, timeoutMs);
    // Events are the fast path. When a reload is answered with a redirect to another site, Firefox does
    // not always report "loading" for the tab, so also look at the tab itself: done once it is complete
    // and either was seen loading or is on a different URL than before.
    const poll = setInterval(async () => {
      try {
        const t = await api.tabs.get(tabId);
        if (t.status === 'loading') sawLoading = true;
        else if (t.status === 'complete' && (sawLoading || (startUrl != null && t.url !== startUrl))) finish();
      } catch { finish(); } // the tab is gone
    }, 250);
    api.tabs.onUpdated.addListener(onUpdated);
    api.tabs.get(tabId).then((t) => { startUrl = t.url; }, () => {}).then(() => api.tabs.reload(tabId)).catch(finish);
  });
}

/**
 * Finish IndexedDB work the page blocked: reload the tab with a document_start script that
 * deletes / recreates the databases before page scripts run, then fill them.
 * blocked: [{dump, mode}] from a report; pendingDeletes: names that were only emptied.
 */
export async function retryBlocked(ctx, blocked, pendingDeletes = []) {
  const rep = newReport();
  const site = ctx.site;
  // Replace: delete and create again. Merge: keep everything and only add the stores and indexes the file needs.
  const ops = [
    ...pendingDeletes.map((name) => ({ name, delete: true })),
    ...blocked.map(({ dump, mode, liveVersion }) => (mode === 'merge'
      ? { name: dump.name, create: { version: Math.max(dump.version || 1, liveVersion || 1), stores: dump.stores.map(schemaOnly) } }
      : { name: dump.name, delete: true, create: { version: dump.version, stores: dump.stores.map(schemaOnly) } })),
  ];
  if (!ops.length) return rep;
  try { await api.scripting.unregisterContentScripts({ ids: [PRELUDE_ID] }); } catch { /* not registered */ }
  await api.scripting.registerContentScripts([{ id: PRELUDE_ID, js: ['prelude.js'], matches: [`*://${site.host}/*`], runAt: 'document_start', allFrames: false, persistAcrossSessions: false }]);
  try {
    await run(site.tabId, (k, v) => { sessionStorage.setItem(k, v); }, [PRELUDE_KEY, JSON.stringify({ origin: site.origin, ops })]);
    tick(ctx, 'Reloading the tab');
    await reloadAndWait(site.tabId);
    await sleep(150);
  } finally {
    try { await api.scripting.unregisterContentScripts({ ids: [PRELUDE_ID] }); } catch { /* ignore */ }
  }
  for (const { dump, mode } of blocked) {
    try { await restoreDb(ctx, dump, mode === 'merge' ? 'merge' : 'replace', rep); } catch (e) { rep.failed.push({ item: dump.name, reason: e.message }); }
  }
  if (rep.blocked.length || rep.failed.length) {
    // Still held after a reload of this tab: the usual reason is a second tab of the same site.
    try {
      const others = (await api.tabs.query({})).filter((t) => t.id !== site.tabId && (t.url || '').startsWith(`${site.origin}/`)).length;
      if (others) rep.notes.push(`${plural(others, 'other tab')} of ${site.host} ${others === 1 ? 'is' : 'are'} open and may be holding the database. Close or reload ${others === 1 ? 'it' : 'them'}, then try again.`);
    } catch { /* the hint is optional */ }
  }
  rep.ok += pendingDeletes.length;
  return rep;
}

/** Finish IndexedDB work that the page blocked by reloading with the prelude. Updates `report` in place. → true when the tab was reloaded. */
export async function finishBlocked(ctx, report) {
  const total = report.total;
  if (!total.blocked.length && !total.pendingDeletes.length) return false;
  const rep = await retryBlocked(ctx, total.blocked, total.pendingDeletes);
  const names = new Set(total.blocked.map((b) => b.dump.name));
  const stillFailed = new Set(rep.failed.map((f) => f.item));
  const drop = (list) => list.filter((f) => !(f.retry && names.has(f.item) && !stillFailed.has(f.item)));
  total.failed = drop(total.failed);
  if (report.byType.idb) {
    report.byType.idb.failed = drop(report.byType.idb.failed);
    report.byType.idb.blocked = [];
    report.byType.idb.pendingDeletes = [];
    report.byType.idb.notes = report.byType.idb.notes.filter((n) => !/disappears when the tab reloads/.test(n));
    mergeReport(report.byType.idb, rep);
  }
  total.notes = total.notes.filter((n) => !/disappears when the tab reloads/.test(n));
  total.blocked = [];
  total.pendingDeletes = [];
  mergeReport(total, rep);
  return true;
}
