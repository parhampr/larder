// Runs at document_start, and only while Larder has registered it for a "reload and retry".
// It reads a one-shot plan from sessionStorage and queues IndexedDB deletes and schema creation
// before any page script can open a connection. Requests on one database run in order, so the
// page's own open() calls wait behind these.
(() => {
  const KEY = '__larder_pending_idb__';
  let raw;
  try { raw = sessionStorage.getItem(KEY); } catch { return; }
  if (!raw) return;
  try { sessionStorage.removeItem(KEY); } catch { /* ignore */ }
  let plan;
  try { plan = JSON.parse(raw); } catch { return; }
  if (!plan || plan.origin !== location.origin || !Array.isArray(plan.ops)) return;
  for (const op of plan.ops) {
    try {
      if (op.delete) indexedDB.deleteDatabase(op.name);
      if (op.create) {
        const r = indexedDB.open(op.name, op.create.version || 1);
        r.onupgradeneeded = () => {
          const db = r.result;
          for (const s of op.create.stores || []) {
            if (db.objectStoreNames.contains(s.name)) {
              // kept from before (a Merge): only add the indexes the file needs
              const have = r.transaction.objectStore(s.name);
              for (const ix of s.indexes || []) if (!have.indexNames.contains(ix.name)) have.createIndex(ix.name, ix.keyPath, { unique: !!ix.unique, multiEntry: !!ix.multiEntry });
              continue;
            }
            const opts = {};
            if (s.keyPath != null) opts.keyPath = s.keyPath;
            if (s.autoIncrement) opts.autoIncrement = true;
            const os = db.createObjectStore(s.name, opts);
            for (const ix of s.indexes || []) os.createIndex(ix.name, ix.keyPath, { unique: !!ix.unique, multiEntry: !!ix.multiEntry });
          }
        };
        r.onsuccess = () => r.result.close();
      }
    } catch { /* one bad entry must not stop the rest */ }
  }
})();
