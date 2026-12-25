// Named snapshots of a site's state, stored as Larder bundles in the extension's IndexedDB.
import { countData, serializeBundle } from '../shared/bundle.js';
import { uid } from '../shared/util.js';
import { dbAll, dbDelete, dbGet, dbPut } from './db.js';

const meta = ({ blob, ...m }) => m;
const KEY_TO_ID = { cookies: 'cookies', localStorage: 'local', sessionStorage: 'session', indexedDB: 'idb', cacheStorage: 'cache', serviceWorkers: 'workers', files: 'files' };

/** Snapshots for one origin (newest first), or all of them when origin is null. */
export async function listSnapshots(origin) {
  const all = origin ? await dbAll('snapshots', 'origin', origin) : await dbAll('snapshots');
  return all.map(meta).sort((a, b) => b.updatedAt - a.updatedAt);
}

export async function getSnapshot(id) {
  const rec = await dbGet('snapshots', id);
  if (!rec) throw new Error('That snapshot no longer exists.');
  return { meta: meta(rec), bundle: JSON.parse(await rec.blob.text()) };
}

export async function putSnapshot({ id, name, bundle, createdAt }) {
  const blob = new Blob(serializeBundle(bundle), { type: 'application/json' });
  const rec = {
    id: id || uid(),
    origin: bundle.source.origin,
    host: bundle.source.host,
    name,
    createdAt: createdAt || Date.now(),
    updatedAt: Date.now(),
    counts: countData(bundle.data),
    types: Object.keys(bundle.data).map((k) => KEY_TO_ID[k]).filter(Boolean),
    bytes: blob.size,
    blob,
  };
  await dbPut('snapshots', rec);
  return meta(rec);
}

export async function renameSnapshot(id, name) {
  const rec = await dbGet('snapshots', id);
  if (!rec) throw new Error('That snapshot no longer exists.');
  rec.name = name;
  await dbPut('snapshots', rec);
  return meta(rec);
}

export const removeSnapshot = (id) => dbDelete('snapshots', id);

// undo support: a snapshot record as a JSON-able image
export async function captureSnapshotImage(scope) {
  const rec = await dbGet('snapshots', scope.id);
  if (!rec) return { kind: 'snapshot', scope, record: null };
  const { blob, ...m } = rec;
  return { kind: 'snapshot', scope, record: { ...m, text: await blob.text() } };
}
export async function restoreSnapshotImage(img) {
  if (!img.record) await dbDelete('snapshots', img.scope.id);
  else {
    const { text, ...m } = img.record;
    await dbPut('snapshots', { ...m, blob: new Blob([text], { type: 'application/json' }) });
  }
  return { ok: 1, failed: [], skipped: [], notes: [], blocked: [], pendingDeletes: [] };
}
