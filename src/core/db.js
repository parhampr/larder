// The extension's own IndexedDB: snapshots and the undo log. Never touches page data.
const NAME = 'larder';
const VERSION = 1;
let opening;

function open() {
  if (!opening) {
    opening = new Promise((resolve, reject) => {
      const r = indexedDB.open(NAME, VERSION);
      r.onupgradeneeded = () => {
        const db = r.result;
        if (!db.objectStoreNames.contains('snapshots')) db.createObjectStore('snapshots', { keyPath: 'id' }).createIndex('origin', 'origin');
        if (!db.objectStoreNames.contains('undo')) db.createObjectStore('undo', { keyPath: 'id' }).createIndex('site', 'site');
      };
      r.onsuccess = () => resolve(r.result);
      r.onerror = () => { opening = null; reject(r.error); };
    });
  }
  return opening;
}
const wrap = (r) => new Promise((res, rej) => { r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });

export async function dbGet(store, id) { return wrap((await open()).transaction(store).objectStore(store).get(id)); }
export async function dbAll(store, index, key) {
  const os = (await open()).transaction(store).objectStore(store);
  return wrap(index ? os.index(index).getAll(key) : os.getAll());
}
export async function dbPut(store, value) { return wrap((await open()).transaction(store, 'readwrite').objectStore(store).put(value)); }
export async function dbDelete(store, id) { return wrap((await open()).transaction(store, 'readwrite').objectStore(store).delete(id)); }

/** JSON-able value ⇄ Blob, so large images do not sit in memory as live objects. */
export const toBlob = (value) => new Blob([JSON.stringify(value)], { type: 'application/json' });
export const fromBlob = async (blob) => JSON.parse(await blob.text());
