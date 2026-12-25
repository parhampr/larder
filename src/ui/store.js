// One small observable store for the whole app.
import { useLayoutEffect, useRef, useState } from 'preact/hooks';

function shallowEqual(a, b) {
  if (Object.is(a, b)) return true;
  if (!a || !b || typeof a !== 'object' || typeof b !== 'object') return false;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  const ka = Object.keys(a);
  const kb = Object.keys(b);
  if (ka.length !== kb.length) return false;
  for (const k of ka) if (!Object.is(a[k], b[k])) return false;
  return true;
}

const SECTIONS = ['cookies', 'local', 'session', 'idb', 'cache', 'workers', 'files'];
const blankUi = () => ({ q: '', sort: null, sel: new Set(), cur: null, open: false, draft: null });

export function siteData() {
  return {
    counts: { cookies: null, local: null, session: null, idb: null, cache: null, workers: null, files: null },
    sigs: {},
    usage: null,
    agentError: null,
    embeddedCount: 0,
    cookies: { status: 'idle', items: [], error: null, elsewhere: 0 },
    local: { status: 'idle', items: [], error: null },
    session: { status: 'idle', items: [], error: null },
    idb: { status: 'idle', dbs: [], error: null, db: null, store: null, index: null, records: { status: 'idle', items: [], total: 0, done: true, lastKey: undefined, nextOffset: 0, error: null } },
    cache: { status: 'idle', supported: true, caches: [], error: null, name: null, entries: { status: 'idle', items: [], error: null }, entry: null },
    workers: { status: 'idle', supported: true, items: [], error: null },
    files: { status: 'idle', supported: true, entries: [], error: null, file: null },
    pins: { cookies: [], local: [], session: [] },
    snapshots: [],
    active: null,
    log: [],
    flash: { ids: new Set(), at: 0 },
    find: { q: '', status: 'idle', hits: [], notes: [], truncated: false },
    compare: { a: null, b: 'current', status: 'idle', diff: null, error: null, all: false },
    ui: Object.fromEntries([...SECTIONS, 'snapshots', 'activity', 'find'].map((s) => [s, blankUi()])),
  };
}

const initial = {
  boot: 'loading',
  surface: 'tab',
  layout: 'wide',
  theme: 'light',
  settings: null,
  site: null,
  section: 'cookies',
  scope: 'host',
  embedded: false,
  dialog: null,
  ask: null, // a yes/no question from a running operation: {title, body, items, confirm, resolve}
  menu: null,
  palette: null,
  toasts: [],
  busy: null,
  ...siteData(),
};

let state = initial;
const subs = new Set();

export const get = () => state;
export function set(patch) {
  const next = typeof patch === 'function' ? patch(state) : patch;
  if (!next) return;
  state = { ...state, ...next };
  for (const f of [...subs]) f();
}
/** Patch one nested slice: update('idb', {status: 'ready'}) */
export function update(key, patch) {
  set((s) => ({ [key]: { ...s[key], ...(typeof patch === 'function' ? patch(s[key]) : patch) } }));
}
/** Patch per-section UI state (search, selection, cursor…). */
export function setUi(section, patch) {
  set((s) => ({ ui: { ...s.ui, [section]: { ...s.ui[section], ...(typeof patch === 'function' ? patch(s.ui[section]) : patch) } } }));
}
export const subscribe = (f) => { subs.add(f); return () => subs.delete(f); };

/** Re-render when the selected value changes (shallow comparison). */
export function useStore(selector) {
  const sel = useRef(selector);
  sel.current = selector;
  const value = selector(state);
  const last = useRef(value);
  last.current = value;
  const [, force] = useState(0);
  // Layout effect, not effect: Preact runs effects after the next paint, and a tab in the
  // background never paints, so a view opened there would sit unsubscribed and show stale data.
  useLayoutEffect(() => {
    const check = () => {
      const next = sel.current(state);
      if (!shallowEqual(next, last.current)) force((n) => n + 1);
    };
    check(); // the store may have changed between this render and the subscription
    return subscribe(check);
  }, []);
  return value;
}

export { SECTIONS };
