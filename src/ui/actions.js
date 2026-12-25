// Everything the UI can do. Views call these; these call the core and update the store.
import { api, IS_FIREFOX, MOD } from '../shared/api.js';
import { diffData, IMPORTABLE, makeBundle, bundleToBlob, bundleFileName, notExportableText, rewriteCookieDomains, TYPE, TYPES } from '../shared/bundle.js';
import { cookieId, validateCookie } from '../shared/cookies.js';
import { formatCookies } from '../shared/formats.js';
import { typedText } from '../shared/typed.js';
import { byteLen, debounce, errMsg, fmtBytes, plural, sleep } from '../shared/util.js';
import { listCookies, onCookiesChanged } from '../core/cookiejar.js';
import { captureData, fileCookieScope, importImages, reloadAndWait, TooLarge } from '../core/engine.js';
import { call } from '../core/rpc.js';
import { loadPins, loadSettings, savePins, saveSettings } from '../core/settings.js';
import { activeTab, describeTab, requestAccess } from '../core/site.js';
import { captureSnapshotImage, getSnapshot, listSnapshots, putSnapshot, removeSnapshot, renameSnapshot, restoreSnapshotImage } from '../core/snapshots.js';
import { buildBundle, exportToFile, finishBlocked, generator, runClear, saveBlob } from '../core/transfer.js';
import { listLog, mutate, redo, undo } from '../core/undo.js';
import { get, set, setUi, siteData, update } from './store.js';

const KEY_OF = Object.fromEntries(TYPES.map((t) => [t.id, t.key]));
const ready = (site) => !!site && site.status === 'ready';
const tabId = () => get().site.tabId;
const here = () => get().site;
/** Is `site` still what the panel shows? Answers that arrive after a tab switch must be dropped. */
const current = (site) => { const s = get().site; return !!s && !!site && s.key === site.key && s.tabId === site.tabId; };
class Stale extends Error {}
/** Read from the current site. Throws Stale when the panel has moved to another tab or site meanwhile. */
async function read(op, args) {
  const site = get().site;
  try {
    const data = await call(site, op, args);
    if (!current(site)) throw new Stale();
    return data;
  } catch (e) {
    if (e instanceof Stale || !current(site)) throw new Stale();
    throw e;
  }
}

// ---------- context for the core ----------
export function ctx(extra = {}) {
  const s = get();
  return {
    site: s.site,
    scope: s.scope,
    embedded: s.embedded,
    captureExtra: async (scope) => {
      if (scope.kind === 'snapshot') return captureSnapshotImage(scope);
      if (scope.kind === 'pins') return { kind: 'pins', scope, value: await loadPins(scope.origin) };
      return null;
    },
    confirmLoss: (loss, label) => askUser({
      title: 'Part of this cannot be undone',
      body: `“${label}” replaces or removes data that Larder cannot copy first:`,
      items: loss.map((l) => `${l.what} ${l.why}`),
      confirm: 'Continue anyway',
    }),
    restoreExtra: async (img) => {
      if (img.kind === 'snapshot') { const r = await restoreSnapshotImage(img); await refreshSnapshots(); return r; }
      if (img.kind === 'pins') { await savePins(img.scope.origin, img.value); if (get().site && get().site.origin === img.scope.origin) set({ pins: img.value }); return { ok: 1, failed: [], skipped: [], notes: [], blocked: [], pendingDeletes: [] }; }
      return null;
    },
    ...extra,
  };
}

// ---------- toasts, dialogs, menus ----------
let toastSeq = 0;
export function toast(text, opts = {}) {
  const id = ++toastSeq;
  const t = { id, text, kind: opts.kind || 'ok', action: opts.action || null };
  set((s) => ({ toasts: [...s.toasts.slice(-2), t] }));
  setTimeout(() => dismissToast(id), opts.ms || (t.kind === 'bad' ? 9000 : 5500));
  return id;
}
export const toastError = (e) => toast(typeof e === 'string' ? e : errMsg(e), { kind: 'bad' });
export const dismissToast = (id) => set((s) => ({ toasts: s.toasts.filter((t) => t.id !== id) }));
/** Ask a yes/no question on top of whatever is open. → Promise<boolean> */
export const askUser = (opts) => new Promise((resolve) => set({ ask: { ...opts, resolve } }));
export function answerAsk(ok) {
  const ask = get().ask;
  if (!ask) return;
  set({ ask: null });
  ask.resolve(!!ok);
}
/** " Undo cannot bring back …" for a toast, from what mutate() reported. */
const lossNote = (loss) => (loss && loss.length ? ` Undo cannot bring back ${loss.map((l) => l.what).join(' or ')}.` : '');
export const openDialog = (type, props = {}) => set({ dialog: { type, props }, menu: null, palette: null });
export const closeDialog = () => set({ dialog: null });
export function openMenu(target, items, opts = {}) {
  const r = target.getBoundingClientRect();
  set({ menu: { rect: { left: r.left, top: r.top, right: r.right, bottom: r.bottom }, items: items.filter(Boolean), ...opts } });
}
export const closeMenu = () => set({ menu: null });
export const openPalette = (query = '') => set({ palette: { query }, menu: null });
export const closePalette = () => set({ palette: null });
let resyncWanted = false; // the tab changed while an operation was holding the site
export function setBusy(label, done, total) {
  set({ busy: label ? { label, done, total } : null });
  if (!label && resyncWanted) { resyncWanted = false; resync(); }
}
/** One long operation at a time. → false (with a message) when another one is running. */
function begin(label) {
  if (get().busy) { toast('Wait for the current operation to finish.', { kind: 'warn' }); return false; }
  setBusy(label);
  return true;
}
/** Small changes run one after another, never interleaved. */
let queue = Promise.resolve();
const serial = (fn) => { const run = queue.then(fn, fn); queue = run.then(() => {}, () => {}); return run; };

export async function copyText(text, what = 'Copied') {
  try { await navigator.clipboard.writeText(text); } catch {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.style.cssText = 'position:fixed;opacity:0';
    document.body.appendChild(ta);
    ta.select();
    try { document.execCommand('copy'); } finally { ta.remove(); }
  }
  toast(what);
}

// ---------- theme and settings ----------
const dark = typeof matchMedia !== 'undefined' ? matchMedia('(prefers-color-scheme: dark)') : null;
export function applyTheme() {
  const pref = (get().settings && get().settings.theme) || 'system';
  const theme = pref === 'system' ? (dark && dark.matches ? 'dark' : 'light') : pref;
  document.documentElement.dataset.theme = theme;
  try { localStorage.setItem('larder.theme', theme); } catch { /* ignore */ }
  set({ theme });
}
export async function changeSettings(patch) {
  const settings = await saveSettings(patch);
  set({ settings });
  if ('theme' in patch) applyTheme();
  if ('cookieScope' in patch) { set({ scope: settings.cookieScope }); await refreshCookies(); }
}
export const toggleTheme = () => changeSettings({ theme: get().theme === 'dark' ? 'light' : 'dark' });

// ---------- boot and tab tracking ----------
let windowId = null;
let attachSeq = 0;

export async function boot() {
  const params = new URLSearchParams(location.search);
  const surface = params.get('surface') || 'tab';
  if (surface === 'popup') document.body.classList.add('popup');
  const settings = await loadSettings();
  set({ surface, settings, scope: settings.cookieScope });
  applyTheme();
  if (dark) dark.addEventListener('change', applyTheme);

  const measure = () => set({ layout: document.documentElement.clientWidth >= 900 ? 'wide' : 'compact' });
  measure();
  new ResizeObserver(measure).observe(document.documentElement);

  try { windowId = (await api.windows.getCurrent()).id; } catch { windowId = null; }
  const fixed = params.get('tab');
  let tab = null;
  try { tab = fixed ? await api.tabs.get(Number(fixed)) : await activeTab(windowId); } catch { tab = null; }
  if (tab) await attach(tab); else set({ site: { status: fixed ? 'closed' : 'restricted', restriction: { title: 'Nothing to show yet', body: 'Open a website and Larder will show its cookies and storage.' }, key: 'none', url: '' } });
  set({ boot: 'ready' });

  api.tabs.onActivated.addListener(async (info) => {
    if (get().surface === 'tab' || info.windowId !== windowId) return;
    // An operation in flight keeps the tab it started on; the panel follows once it is done.
    if (get().busy) { resyncWanted = true; return; }
    try { await attach(await api.tabs.get(info.tabId)); } catch { /* tab vanished */ }
  });
  api.tabs.onUpdated.addListener((id, change, t) => {
    const site = get().site;
    if (!site || id !== site.tabId) return;
    // Reloads made by an import or clear are expected, but the page may also have redirected to another site: look again afterwards.
    if (get().busy) { if (change.url || change.status === 'complete') resyncWanted = true; return; }
    if (change.url || change.status === 'complete' || change.title || change.favIconUrl) attach(t, { soft: !change.url && change.status !== 'complete' });
  });
  api.tabs.onRemoved.addListener((id) => {
    const site = get().site;
    if (site && id === site.tabId && get().surface === 'tab') set({ site: { ...site, status: 'closed' } });
  });
  onCookiesChanged(() => get().site, debounce(() => { if (!get().busy) refreshCookies({ flash: true }); }, 180));
  api.storage.onChanged.addListener((changes, area) => {
    if (area === 'local' && changes.settings && changes.settings.newValue) { set({ settings: { ...get().settings, ...changes.settings.newValue } }); applyTheme(); }
  });
  setInterval(() => { if (document.visibilityState === 'visible' && ready(get().site) && !get().busy && !get().dialog) pollSummary(); }, 2500);
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible' && ready(get().site) && !get().busy) refreshAll(); });

  const action = params.get('action');
  if (action === 'import' && ready(get().site)) openDialog('import');
  if (action === 'export' && ready(get().site)) openDialog('export');
}

/** Follow the tab again after an operation: the workbench's own tab, else the window's active tab. */
async function resync() {
  try {
    const site = get().site;
    const t = get().surface === 'tab' ? (site && site.tabId != null ? await api.tabs.get(site.tabId) : null) : await activeTab(windowId);
    if (t) await attach(t);
  } catch { /* the tab is gone; onRemoved covers the workbench */ }
}

const SITELESS_DIALOGS = new Set(['settings', 'shortcuts']);
/** Point Larder at a tab. Same site → keep selection and refresh; new site → start clean. */
export async function attach(tab, { soft = false } = {}) {
  const seq = ++attachSeq;
  const site = await describeTab(tab);
  if (seq !== attachSeq) return;
  const prev = get().site;
  const same = prev && prev.key === site.key && prev.status === site.status;
  if (soft && same) { set({ site: { ...prev, title: site.title, favIconUrl: site.favIconUrl, url: site.url } }); return; }
  if (!same) answerAsk(false);
  // A dialog, menu or palette opened for the previous site must not act on this one.
  const dialog = get().dialog && SITELESS_DIALOGS.has(get().dialog.type) ? get().dialog : null;
  set(same ? { site } : { site, ...siteData(), dialog, menu: null, palette: null, section: ['snapshots', 'activity', 'find'].includes(get().section) ? 'cookies' : get().section });
  if (!ready(site)) return;
  if (!same) {
    const [pins, snapshots, log, stored] = await Promise.all([loadPins(site.origin), listSnapshots(site.origin), listLog(site.key), api.storage.local.get('active')]);
    if (seq !== attachSeq) return;
    set({ pins, snapshots, log, active: (stored.active && stored.active[site.key]) || null });
  }
  await refreshAll();
}

export async function pickTab(id) {
  try { await attach(await api.tabs.get(id)); } catch (e) { toastError(e); }
}
export async function grantAccess() {
  try {
    if (await requestAccess(get().site)) { const t = await api.tabs.get(tabId()); await attach(t); }
  } catch (e) { toastError(e); }
}
export async function openInTab(extra = '') {
  const site = get().site;
  const url = api.runtime.getURL(`app.html?surface=tab${site && site.tabId != null ? `&tab=${site.tabId}` : ''}${extra}`);
  await api.tabs.create({ url });
  if (get().surface === 'popup') window.close();
}
export async function reloadTab() {
  try { await api.tabs.reload(tabId()); } catch (e) { toastError(e); }
}

// ---------- reading ----------
function changedIds(prefix, before, after, idOf, sigOf) {
  const old = new Map(before.map((x) => [idOf(x), sigOf(x)]));
  const out = new Set();
  for (const x of after) { const id = idOf(x); if (old.get(id) !== sigOf(x)) out.add(`${prefix}:${id}`); }
  return out;
}
const flashNow = (ids) => { if (ids && ids.size) set({ flash: { ids, at: Date.now() } }); };
const cookieSig = (c) => `${c.value}|${c.expires}|${c.secure}|${c.httpOnly}|${c.sameSite}`;

export async function refreshCookies({ flash = false } = {}) {
  const s = get();
  if (!ready(s.site)) return;
  const key = s.site.key;
  try {
    const { cookies, embeddedCount, elsewhere } = await listCookies(s.site, { scope: s.scope, embedded: s.embedded });
    if (!get().site || get().site.key !== key) return;
    const prev = get().cookies;
    const ids = flash && prev.status === 'ready' ? changedIds('cookies', prev.items, cookies, cookieId, cookieSig) : null;
    set((st) => ({ cookies: { status: 'ready', items: cookies, error: null, elsewhere }, embeddedCount, counts: { ...st.counts, cookies: cookies.length } }));
    flashNow(ids);
  } catch (e) {
    update('cookies', { status: 'error', error: errMsg(e) });
  }
}

async function refreshKv(area, { flash = false } = {}) {
  try {
    const { entries } = await read('kv.list', { area });
    const prev = get()[area];
    const ids = flash && prev.status === 'ready' ? changedIds(area, prev.items, entries, (e) => e[0], (e) => e[1]) : null;
    set((st) => ({ [area]: { status: 'ready', items: entries, error: null }, counts: { ...st.counts, [area]: entries.length } }));
    flashNow(ids);
  } catch (e) { if (!(e instanceof Stale)) update(area, { status: 'error', error: errMsg(e) }); }
}

export async function loadRecords({ reset = true, atLeast = 0 } = {}) {
  const i = get().idb;
  if (!i.db || !i.store) { update('idb', { records: { status: 'ready', items: [], total: 0, done: true, lastKey: undefined, nextOffset: 0, error: null } }); return; }
  let items = reset ? [] : i.records.items;
  let lastKey = reset ? undefined : i.records.lastKey;
  let nextOffset = reset ? 0 : i.records.nextOffset;
  let done = false;
  let total = 0;
  try {
    do {
      const args = { db: i.db, store: i.store, limit: 100 };
      if (i.index) { args.index = i.index; args.offset = nextOffset; } else if (lastKey !== undefined) args.after = lastKey;
      const r = await read('idb.read', args);
      items = [...items, ...r.records];
      total = r.total;
      done = r.done || !r.records.length;
      if (r.lastKey !== undefined) lastKey = r.lastKey;
      nextOffset = r.nextOffset;
    } while (!done && items.length < Math.min(atLeast, 2000));
    update('idb', { records: { status: 'ready', items, total, done, lastKey, nextOffset, error: null } });
  } catch (e) { if (!(e instanceof Stale)) update('idb', { records: { status: 'error', items: [], total: 0, done: true, lastKey: undefined, nextOffset: 0, error: errMsg(e) } }); }
}

export async function refreshIdb({ keep = true } = {}) {
  try {
    const dbs = await read('idb.list', { counts: true });
    const cur = get().idb;
    let db = dbs.find((d) => d.name === cur.db) || dbs[0] || null;
    let store = db ? db.stores.find((s) => s.name === cur.store) || db.stores[0] || null : null;
    const index = store && cur.index && store.indexes.some((x) => x.name === cur.index) ? cur.index : null;
    const same = db && store && db.name === cur.db && store.name === cur.store && index === cur.index;
    set((st) => ({ idb: { ...st.idb, status: 'ready', dbs, error: null, db: db ? db.name : null, store: store ? store.name : null, index }, counts: { ...st.counts, idb: dbs.length } }));
    await loadRecords({ reset: true, atLeast: keep && same ? cur.records.items.length : 0 });
  } catch (e) { if (!(e instanceof Stale)) update('idb', { status: 'error', error: errMsg(e) }); }
}
export async function selectStore(db, store, index = null) {
  update('idb', (i) => ({ db, store, index, records: { ...i.records, status: 'loading', items: [] } }));
  setUi('idb', { sel: new Set(), cur: null, open: false, draft: null, q: '' });
  await loadRecords({ reset: true });
}

export async function loadCacheEntries() {
  const c = get().cache;
  if (!c.name) { update('cache', { entries: { status: 'ready', items: [], error: null } }); return; }
  try {
    const { entries } = await read('cache.entries', { name: c.name });
    update('cache', { entries: { status: 'ready', items: entries, error: null } });
  } catch (e) { if (!(e instanceof Stale)) update('cache', { entries: { status: 'error', items: [], error: errMsg(e) } }); }
}
export async function refreshCache() {
  try {
    const r = await read('cache.list');
    const cur = get().cache;
    const name = r.caches.some((c) => c.name === cur.name) ? cur.name : r.caches[0] ? r.caches[0].name : null;
    set((st) => ({ cache: { ...st.cache, status: 'ready', supported: r.supported, caches: r.caches, error: null, name }, counts: { ...st.counts, cache: r.caches.length } }));
    await loadCacheEntries();
  } catch (e) { if (!(e instanceof Stale)) update('cache', { status: 'error', error: errMsg(e) }); }
}
export async function selectCache(name) {
  update('cache', (c) => ({ name, entry: null, entries: { ...c.entries, status: 'loading', items: [] } }));
  setUi('cache', { sel: new Set(), cur: null, open: false, draft: null, q: '' });
  await loadCacheEntries();
}
export async function openCacheEntry(item) {
  update('cache', { entry: { status: 'loading', item } });
  try {
    const entry = await read('cache.entry', { name: get().cache.name, item, maxBytes: 8e6 });
    update('cache', { entry: { status: 'ready', item, entry } });
  } catch (e) { if (!(e instanceof Stale)) update('cache', { entry: { status: 'error', item, error: errMsg(e) } }); }
}

async function refreshWorkers() {
  try {
    const r = await read('sw.list');
    set((st) => ({ workers: { status: 'ready', supported: r.supported, items: r.workers, error: null }, counts: { ...st.counts, workers: r.workers.length } }));
  } catch (e) { if (!(e instanceof Stale)) update('workers', { status: 'error', error: errMsg(e) }); }
}
async function refreshFiles() {
  try {
    const r = await read('fs.list');
    set((st) => ({ files: { ...st.files, status: 'ready', supported: r.supported, reason: r.reason, entries: r.entries, error: null }, counts: { ...st.counts, files: r.entries.filter((e) => e.kind === 'file').length } }));
  } catch (e) { if (!(e instanceof Stale)) update('files', { status: 'error', error: errMsg(e) }); }
}
export async function openFile(path) {
  update('files', { file: { status: 'loading', path } });
  try {
    const f = await read('fs.read', { path, maxBytes: 8e6 });
    update('files', { file: { status: 'ready', path, ...f } });
  } catch (e) { if (!(e instanceof Stale)) update('files', { file: { status: 'error', path, error: errMsg(e) } }); }
}

export async function refreshSnapshots() {
  const site = get().site;
  if (ready(site)) set({ snapshots: await listSnapshots(site.origin) });
}
export async function refreshLog() {
  const site = get().site;
  if (ready(site)) set({ log: await listLog(site.key) });
}

export async function refreshSection(id = get().section, opts = {}) {
  if (!ready(get().site)) return;
  switch (id) {
    case 'cookies': return refreshCookies(opts);
    case 'local': case 'session': return refreshKv(id, opts);
    case 'idb': return refreshIdb();
    case 'cache': return refreshCache();
    case 'workers': return refreshWorkers();
    case 'files': return refreshFiles();
    case 'snapshots': return refreshSnapshots();
    case 'activity': return refreshLog();
    default: return undefined;
  }
}

/** Cheap fingerprint of the page's storage; refreshes the open section when it changed. */
export async function pollSummary({ force = false } = {}) {
  const site = get().site;
  if (!ready(site)) return;
  let s;
  try { s = await call(site, 'summary'); } catch (e) {
    if (get().site && get().site.key === site.key) set({ agentError: errMsg(e) });
    return;
  }
  if (!get().site || get().site.key !== site.key) return;
  const prev = get().sigs;
  const sigs = {};
  const counts = { ...get().counts };
  for (const id of ['local', 'session', 'idb', 'cache', 'workers', 'files']) {
    const x = s[id] || {};
    sigs[id] = x.error ? `err:${x.error}` : x.sig;
    counts[id] = x.error ? null : x.count;
  }
  const cookieBytes = get().cookies.items.reduce((n, c) => n + byteLen(c.name) + byteLen(c.value), 0);
  const usage = { usage: s.estimate ? s.estimate.usage : null, quota: s.estimate ? s.estimate.quota : null, details: s.estimate ? s.estimate.details : null, parts: { cookies: cookieBytes, local: s.local && s.local.bytes, session: s.session && s.session.bytes, files: s.files && s.files.bytes } };
  set({ sigs, counts, usage, agentError: null });
  const cur = get().section;
  if (force) return;
  if (cur in sigs && prev[cur] !== undefined && prev[cur] !== sigs[cur]) await refreshSection(cur, { flash: true });
}

export async function refreshAll() {
  if (!ready(get().site)) return;
  await Promise.all([refreshCookies(), pollSummary({ force: true })]);
  const cur = get().section;
  if (cur !== 'cookies') await refreshSection(cur);
}

export async function setSection(id) {
  set({ section: id });
  const st = get()[id];
  if (!ready(get().site)) return;
  if (id === 'snapshots' || id === 'activity') return refreshSection(id);
  if (id === 'find') return undefined;
  if (st && st.status === 'idle') update(id, { status: 'loading' });
  return refreshSection(id);
}
export async function setScope(scope) {
  set({ scope });
  setUi('cookies', { sel: new Set() });
  await saveSettings({ cookieScope: scope }).then((settings) => set({ settings }));
  await refreshCookies();
}
export async function setEmbedded(on) {
  set({ embedded: on });
  await refreshCookies();
}

// ---------- changes (all undoable unless stated) ----------
async function after(sections) {
  for (const id of sections || []) await refreshSection(id);
  await pollSummary({ force: true });
  await refreshLog();
}

/**
 * Run a change with an undo copy, refresh, and report.
 * → {ok, report}. `done` is the success message.
 */
export function change(opts) {
  if (get().busy) { toast('Wait for the current operation to finish.', { kind: 'warn' }); return Promise.resolve({ ok: false, busy: true }); }
  return serial(() => changeNow(opts));
}
async function changeNow({ label, images, scopes, run, done, sections = [get().section], undoable = true, extra, quiet = false }) {
  try {
    const { report, entry, loss, cancelled } = await mutate(ctx(), { label, images, scopes, run, undoable, extra });
    if (cancelled) return { ok: false, cancelled: true };
    await after(sections);
    const total = report && report.total;
    if (total && total.failed.length) {
      toast(`${total.failed[0].item}: ${total.failed[0].reason}`, { kind: 'bad', action: total.failed.length > 1 ? { label: 'Details', run: () => openDialog('report', { title: label, report }) } : null });
      return { ok: false, report };
    }
    if (total && total.pendingDeletes.length) toast(total.notes[0] || 'Reload the tab to finish.', { kind: 'warn', action: { label: 'Reload tab', run: reloadTab }, ms: 9000 });
    else if (!quiet) toast(`${done || label}${lossNote(loss) && '.'}${lossNote(loss)}`, { action: entry ? { label: 'Undo', key: `${MOD}Z`, run: doUndo } : null, ms: lossNote(loss) ? 9000 : undefined }); // no undo copy, no Undo button
    return { ok: true, report, entry };
  } catch (e) {
    toastError(e);
    return { ok: false, error: e };
  }
}

export async function doUndo() {
  if (!ready(get().site) || get().busy) return;
  try {
    setBusy('Undoing');
    await queue;
    const r = await undo(ctx({ onProgress: progress }));
    // wait for the reload: acting on a page that is still navigating would half-apply the next change
    if (r && r.reload && !r.reloaded) { setBusy('Reloading the tab'); await reloadAndWait(tabId(), 15000); }
    setBusy(null);
    if (!r) { toast('Nothing to undo'); return; }
    await refreshAll();
    await after([get().section]);
    const details = { label: 'Details', run: () => openDialog('report', { title: `Undo: ${r.label}`, report: r.report }) };
    if (r.kept) toast(`Undo did not go through: ${r.report.total.failed[0] ? r.report.total.failed[0].reason : 'the page is holding a database open'} The undo copy is kept, so you can try again.`, { kind: 'bad', action: details, ms: 12000 });
    else if (r.report.total.failed.length) toast(`Undo was incomplete: ${r.report.total.failed[0].reason}`, { kind: 'bad', action: details });
    else toast(`Undid: ${r.label}${skippedNote(r.report)}`, { action: { label: 'Redo', run: doRedo } });
  } catch (e) { setBusy(null); toastError(e); }
}
export async function doRedo() {
  if (!ready(get().site) || get().busy) return;
  try {
    setBusy('Redoing');
    await queue;
    const r = await redo(ctx({ onProgress: progress }));
    if (r && r.reload && !r.reloaded) { setBusy('Reloading the tab'); await reloadAndWait(tabId(), 15000); }
    setBusy(null);
    if (!r) { toast('Nothing to redo'); return; }
    await refreshAll();
    await after([get().section]);
    const details = { label: 'Details', run: () => openDialog('report', { title: `Redo: ${r.label}`, report: r.report }) };
    if (r.kept) toast(`Redo did not go through: ${r.report.total.failed[0] ? r.report.total.failed[0].reason : 'the page is holding a database open'} It is kept, so you can try again.`, { kind: 'bad', action: details, ms: 12000 });
    else if (r.report.total.failed.length) toast(`Redo was incomplete: ${r.report.total.failed[0].reason}`, { kind: 'bad', action: details });
    else toast(`Redid: ${r.label}${skippedNote(r.report)}`, { action: { label: 'Undo', run: doUndo } });
  } catch (e) { setBusy(null); toastError(e); }
}

/** " (2 items skipped)" when a restore left out things the browser cannot take back. */
const skippedNote = (report) => (report && report.total.skipped.length ? ` (${plural(report.total.skipped.length, 'item')} skipped)` : '');

// cookies
export async function saveCookie(draft, original) {
  const v = validateCookie(draft);
  if (!v.ok) return { ok: false, errors: v.errors };
  const moved = original && cookieId(original) !== cookieId(draft);
  const r = await change({ label: original ? `Edit cookie ${draft.name}` : `Add cookie ${draft.name}`, done: original ? `Saved ${draft.name}` : `Added ${draft.name}`, images: [{ kind: 'cookies', present: [draft], absent: moved ? [original] : [], atomic: true }], sections: ['cookies'] });
  if (r.ok) setUi('cookies', { cur: cookieId(draft), draft: null });
  return r;
}
export function deleteCookies(list) {
  if (!list.length) return null;
  const ids = new Set(list.map(cookieId));
  setUi('cookies', (u) => ({ sel: new Set([...u.sel].filter((x) => !ids.has(x))), cur: ids.has(u.cur) ? null : u.cur, open: ids.has(u.cur) ? false : u.open }));
  return change({ label: list.length === 1 ? `Delete cookie ${list[0].name}` : `Delete ${list.length} cookies`, done: list.length === 1 ? `Deleted ${list[0].name}` : `Deleted ${list.length} cookies`, images: [{ kind: 'cookies', present: [], absent: list }], sections: ['cookies'] });
}
export function copyCookiesAs(format, list) {
  const s = get();
  const text = formatCookies(format, list, { url: s.site.url, origins: [{ origin: s.site.origin, localStorage: s.local.status === 'ready' ? s.local.items : [] }] });
  return copyText(text, `Copied ${plural(list.length, 'cookie')}`);
}

// pins
export async function togglePin(kind, ids, on) {
  const site = get().site;
  const cur = get().pins;
  const setIds = new Set(cur[kind]);
  const turnOn = on ?? !ids.every((i) => setIds.has(i));
  for (const i of ids) { if (turnOn) setIds.add(i); else setIds.delete(i); }
  const next = { ...cur, [kind]: [...setIds] };
  set({ pins: next });
  await savePins(site.origin, next);
  toast(turnOn ? `Pinned ${plural(ids.length, 'item')}. Pinned items survive Clear.` : `Unpinned ${plural(ids.length, 'item')}`);
}

// local / session storage
export async function saveKv(area, key, value, oldKey) {
  if (!key && key !== '') return { ok: false };
  const r = await change({ label: `${oldKey == null ? 'Add' : 'Edit'} ${TYPE[area].label.toLowerCase()} key ${key}`, done: `Saved ${key}`, images: [{ kind: 'kv', area, mode: 'keys', present: [[key, value]], absent: oldKey != null && oldKey !== key ? [oldKey] : [] }], sections: [area] });
  if (r.ok) setUi(area, { cur: key, draft: null });
  return r;
}
export function deleteKv(area, keys) {
  if (!keys.length) return null;
  const ks = new Set(keys);
  setUi(area, (u) => ({ sel: new Set([...u.sel].filter((x) => !ks.has(x))), cur: ks.has(u.cur) ? null : u.cur, open: ks.has(u.cur) ? false : u.open }));
  return change({ label: keys.length === 1 ? `Delete ${keys[0]}` : `Delete ${keys.length} keys`, done: keys.length === 1 ? `Deleted ${keys[0]}` : `Deleted ${keys.length} keys`, images: [{ kind: 'kv', area, mode: 'keys', present: [], absent: keys }], sections: [area] });
}

// IndexedDB
const storeMeta = () => { const i = get().idb; const db = i.dbs.find((d) => d.name === i.db); return { db, store: db && db.stores.find((s) => s.name === i.store) }; };
/** Key a record will get from an in-line key path, when it can be read from typed JSON. */
export function keyFromValue(value, keyPath) {
  const one = (p) => p.split('.').reduce((v, k) => (v !== null && typeof v === 'object' && !('$t' in v) && k in v ? v[k] : undefined), value);
  if (Array.isArray(keyPath)) { const parts = keyPath.map(one); return parts.some((x) => x === undefined) ? undefined : parts; }
  return keyPath === '' ? value : one(keyPath);
}
export async function saveRecord({ key, value, oldKey }) {
  const { db, store } = storeMeta();
  const kp = store.keyPath ?? null;
  const realKey = kp != null ? keyFromValue(value, kp) : key;
  const label = `${oldKey === undefined ? 'Add' : 'Edit'} record in ${store.name}`;
  let r;
  if (realKey === undefined) {
    // the browser will generate the key, so the undo copy is the whole store
    r = await change({ label, done: 'Saved record', scopes: [{ kind: 'idb.store', db: db.name, store: store.name }], sections: ['idb'], run: async () => {
      const w = await call(here(), 'idb.write', { db: db.name, store: store.name, puts: [{ value }] });
      const failed = w.errors.map((e) => ({ item: 'record', reason: e.error }));
      return { total: { ok: w.put, failed, skipped: [], notes: [], blocked: [], pendingDeletes: [] }, byType: {} };
    } });
  } else {
    const moved = oldKey !== undefined && JSON.stringify(oldKey) !== JSON.stringify(realKey);
    r = await change({ label, done: 'Saved record', images: [{ kind: 'idb.records', db: db.name, store: store.name, keyPath: kp, present: [{ key: realKey, value }], absent: moved ? [oldKey] : [] }], sections: ['idb'] });
    if (r.ok) setUi('idb', { cur: JSON.stringify(realKey), draft: null });
  }
  if (r.ok) setUi('idb', { draft: null });
  return r;
}
export function deleteRecords(keys) {
  const { db, store } = storeMeta();
  const ids = new Set(keys.map((k) => JSON.stringify(k)));
  setUi('idb', (u) => ({ sel: new Set([...u.sel].filter((x) => !ids.has(x))), cur: ids.has(u.cur) ? null : u.cur, open: ids.has(u.cur) ? false : u.open }));
  return change({ label: `Delete ${plural(keys.length, 'record')} from ${store.name}`, done: `Deleted ${plural(keys.length, 'record')}`, images: [{ kind: 'idb.records', db: db.name, store: store.name, keyPath: store.keyPath ?? null, present: [], absent: keys }], sections: ['idb'] });
}
export function clearStore(dbName, storeName) {
  const db = get().idb.dbs.find((d) => d.name === dbName);
  const s = db.stores.find((x) => x.name === storeName);
  return change({ label: `Clear object store ${storeName}`, done: `Cleared ${storeName}`, images: [{ kind: 'idb.store', db: dbName, store: storeName, exists: true, schema: { name: s.name, keyPath: s.keyPath ?? null, autoIncrement: !!s.autoIncrement, indexes: s.indexes }, records: [] }], sections: ['idb'] });
}
export const deleteDatabase = (name) => change({ label: `Delete database ${name}`, done: `Deleted ${name}`, images: [{ kind: 'idb.db', name, exists: false }], sections: ['idb'] });
export function schemaChange(label, done, dbName, args) {
  const okReport = { total: { ok: 1, failed: [], skipped: [], notes: [], blocked: [], pendingDeletes: [] }, byType: {} };
  return change({ label, done, scopes: [{ kind: 'idb.db', name: dbName }], sections: ['idb'], run: async () => { await call(here(), 'idb.schema', args); return okReport; } });
}

// Cache Storage
export function deleteCacheEntries(items) {
  const name = get().cache.name;
  update('cache', { entry: null });
  setUi('cache', { sel: new Set(), cur: null, open: false });
  return change({ label: `Delete ${plural(items.length, 'response')} from ${name}`, done: `Deleted ${plural(items.length, 'response')}`, images: [{ kind: 'cache.entries', name, present: [], absent: items.map((i) => ({ url: i.url, method: i.method })) }], sections: ['cache'] });
}
export async function saveCacheEntry(entry, oldRef) {
  const name = get().cache.name;
  const moved = oldRef && (oldRef.url !== entry.request.url || (oldRef.method || 'GET') !== (entry.request.method || 'GET'));
  const r = await change({ label: `${oldRef ? 'Edit' : 'Add'} cached response`, done: 'Saved response', images: [{ kind: 'cache.entries', name, present: [entry], absent: moved ? [{ url: oldRef.url, method: oldRef.method || 'GET' }] : [] }], sections: ['cache'] });
  if (r.ok) { setUi('cache', { draft: null, cur: `${entry.request.method || 'GET'} ${entry.request.url}` }); update('cache', { entry: null }); }
  return r;
}
export const deleteCache = (name) => change({ label: `Delete cache ${name}`, done: `Deleted cache ${name}`, images: [{ kind: 'cache.cache', name, exists: false }], sections: ['cache'] });
export async function createCache(name) {
  const r = await change({ label: `Create cache ${name}`, done: `Created cache ${name}`, images: [{ kind: 'cache.cache', name, exists: true, entries: [] }], sections: ['cache'] });
  if (r.ok) await selectCache(name);
  return r;
}

// service workers (not undoable)
export async function unregisterWorker(scope) {
  try {
    await call(here(), 'sw.unregister', { scope });
    await after(['workers']);
    toast('Unregistered. The page keeps using it until it reloads.', { action: { label: 'Reload tab', run: reloadTab } });
  } catch (e) { toastError(e); }
}
export async function updateWorker(scope) {
  try { await call(here(), 'sw.update', { scope }); await after(['workers']); toast('Checked for an update'); } catch (e) { toastError(e); }
}

// files
export function writeFiles(entries, done) {
  return change({ label: entries.length === 1 ? `Write ${entries[0].path}` : `Write ${entries.length} files`, done: done || `Saved ${plural(entries.length, 'item')}`, images: [{ kind: 'files', mode: 'paths', present: entries, absent: [] }], sections: ['files'] });
}
export function deleteFiles(paths) {
  update('files', { file: null });
  setUi('files', { sel: new Set(), cur: null, open: false });
  return change({ label: paths.length === 1 ? `Delete ${paths[0]}` : `Delete ${paths.length} files`, done: `Deleted ${plural(paths.length, 'item')}`, images: [{ kind: 'files', mode: 'paths', present: [], absent: paths }], sections: ['files'] });
}
export async function downloadFile(path) {
  try {
    const f = await call(here(), 'fs.read', { path, maxBytes: 0 });
    const bin = atob(f.data);
    const u8 = Uint8Array.from(bin, (c) => c.charCodeAt(0));
    await saveBlob(new Blob([u8], { type: f.type || 'application/octet-stream' }), path.split('/').pop());
    toast(`Downloaded ${path.split('/').pop()}`);
  } catch (e) { toastError(e); }
}

// ---------- export / import / clear ----------
const progress = (label, done, total) => setBusy(label, done, total);

export async function exportNow({ types, gzip }) {
  if (!begin('Exporting')) return null;
  try {
    await queue;
    const r = await exportToFile(ctx({ onProgress: progress }), { types, gzip });
    setBusy(null);
    set({ lastExport: { name: r.name, blob: r.blob } });
    const errs = Object.entries(r.errors);
    const gaps = notExportableText(r.bundle.data);
    if (errs.length) toast(`Exported ${r.name}, without ${errs.map(([id]) => TYPE[id].label.toLowerCase()).join(', ')}: ${errs[0][1]}`, { kind: 'warn', ms: 9000 });
    else toast(`Exported ${r.name} (${fmtBytes(r.blob.size)}).${gaps && ' '}${gaps}`, gaps ? { kind: 'warn', ms: 10000 } : {});
    return r;
  } catch (e) { setBusy(null); toastError(e); return null; }
}

/** Export a hand-picked selection (cookies or storage keys) in the same file format. */
export async function exportSelection(typeId, items) {
  try {
    const bundle = makeBundle({ site: get().site, data: { [KEY_OF[typeId]]: items }, generator: generator() });
    const blob = await bundleToBlob(bundle);
    const name = bundleFileName(get().site.host, new Date(), false, `${typeId}-selection`);
    await saveBlob(blob, name);
    set({ lastExport: { name, blob } });
    toast(`Exported ${plural(items.length, 'item')} to ${name}`);
  } catch (e) { toastError(e); }
}

/** Live data for the types in a file, for the import preview. Large sites fall back to counts. */
export async function captureForPreview(types, source) {
  try {
    // compare against the same cookies a Replace would touch
    return await captureData(ctx({ budget: { left: 96e6 }, ...fileCookieScope(source, ctx()) }), types);
  } catch (e) {
    if (e instanceof TooLarge) return { data: null, errors: {}, tooLarge: true };
    throw e;
  }
}

export async function applyImport({ data, types, mode, label, reload, retry = true, source }) {
  if (get().busy) throw new Error('Wait for the current operation to finish.');
  setBusy('Importing');
  try {
    await queue;
    const { report, entry, loss, cancelled } = await mutate(ctx({ onProgress: progress }), { label, extra: { reload }, images: await importImages(ctx(), data, types, mode, source) });
    if (cancelled) { setBusy(null); return { cancelled: true }; }
    let reloaded = false;
    if (retry && reload && (report.total.blocked.length || report.total.pendingDeletes.length)) {
      setBusy('Reloading to finish IndexedDB');
      reloaded = await finishBlocked(ctx({ onProgress: progress }), report);
    }
    if (reload) { setBusy('Reloading the tab'); await reloadAndWait(tabId(), 15000); }
    setBusy(null);
    await refreshAll();
    await after([get().section]);
    return { report, reloaded, entry, loss };
  } catch (e) { setBusy(null); throw e; }
}

export async function retryBlockedImport(report) {
  if (get().busy) throw new Error('Wait for the current operation to finish.');
  setBusy('Reloading to finish IndexedDB');
  try {
    await finishBlocked(ctx({ onProgress: progress }), report);
    await reloadAndWait(tabId(), 15000);
  } finally { setBusy(null); }
  await refreshAll();
  return report;
}

export async function clearNow({ types, keepPins, reload }) {
  const s = get();
  if (!begin('Clearing')) return null;
  try {
    await queue;
    const pins = keepPins ? s.pins : null;
    const { report, entry, loss, cancelled } = await runClear(ctx({ onProgress: progress }), { types, pins, label: 'Clear site data' });
    if (cancelled) { setBusy(null); return null; }
    if (reload) {
      if (report.total.pendingDeletes.length) { setBusy('Reloading to finish IndexedDB'); await finishBlocked(ctx(), report); } else await reloadAndWait(tabId(), 15000);
    }
    setBusy(null);
    setUi('cookies', { sel: new Set(), cur: null, open: false });
    await refreshAll();
    await after([get().section]);
    const n = types.length;
    if (report.total.failed.length) toast(`Cleared, with problems: ${report.total.failed[0].item}: ${report.total.failed[0].reason}`, { kind: 'bad', action: { label: 'Details', run: () => openDialog('report', { title: 'Clear site data', report }) } });
    else if (report.total.pendingDeletes.length && !reload) toast('Cleared. Some databases are held open by the page and disappear when it reloads.', { kind: 'warn', action: { label: 'Reload tab', run: reloadTab }, ms: 9000 });
    else toast(`Cleared ${plural(n, 'type')} of site data${lossNote(loss) && '.'}${lossNote(loss)}`, { action: entry ? { label: 'Undo', key: `${MOD}Z`, run: doUndo } : null, ms: lossNote(loss) ? 10000 : undefined });
    return report;
  } catch (e) { setBusy(null); toastError(e); return null; }
}

// ---------- snapshots ----------
async function setActive(snap) {
  const site = get().site;
  const stored = (await api.storage.local.get('active')).active || {};
  if (snap) stored[site.key] = { id: snap.id, name: snap.name, at: Date.now() }; else delete stored[site.key];
  await api.storage.local.set({ active: stored });
  set({ active: snap ? stored[site.key] : null });
}

export async function saveSnapshot({ name, types, id }) {
  if (!begin('Saving snapshot')) return null;
  try {
    await queue;
    const { bundle, errors } = await buildBundle(ctx({ onProgress: progress }), types);
    const old = id ? get().snapshots.find((s) => s.id === id) : null;
    const meta = await putSnapshot({ id, name, bundle, createdAt: old && old.createdAt });
    setBusy(null);
    await refreshSnapshots();
    await setActive(meta);
    const errs = Object.keys(errors);
    const gaps = notExportableText(bundle.data);
    toast(errs.length ? `Saved “${name}”, without ${errs.map((e) => TYPE[e].label.toLowerCase()).join(', ')}` : `Saved snapshot “${name}”${gaps && '. '}${gaps}`, { kind: errs.length || gaps ? 'warn' : 'ok', ms: gaps ? 10000 : undefined });
    return meta;
  } catch (e) { setBusy(null); toastError(e); return null; }
}

export async function switchSnapshot(id) {
  try {
    const { meta, bundle } = await getSnapshot(id);
    const types = IMPORTABLE.filter((t) => bundle.data[KEY_OF[t]] !== undefined);
    const reload = get().settings.reloadAfterSwitch;
    const res = await applyImport({ data: bundle.data, types, mode: 'replace', label: `Switch to ${meta.name}`, reload, source: bundle.source });
    if (res.cancelled) return;
    const { report, entry, loss } = res;
    await setActive(meta);
    // a database the page holds open needs a reload to be rebuilt; with "reload" off that is offered, not done
    if (report.total.blocked.length) toast(`Switched to “${meta.name}”, except ${plural(report.total.blocked.length, 'database')} the page is holding open.`, { kind: 'warn', ms: 15000, action: { label: 'Reload tab and finish', run: async () => { try { await retryBlockedImport(report); toast(report.total.failed.length ? `Finished with ${plural(report.total.failed.length, 'problem')}` : `Finished switching to “${meta.name}”`, { kind: report.total.failed.length ? 'bad' : 'ok' }); } catch (e) { toastError(e); } } } });
    else if (report.total.failed.length) toast(`Switched to “${meta.name}” with ${plural(report.total.failed.length, 'problem')}`, { kind: 'bad', action: { label: 'Details', run: () => openDialog('report', { title: `Switch to ${meta.name}`, report }) } });
    else toast(`Switched to “${meta.name}”${skippedNote(report)}${lossNote(loss) && '.'}${lossNote(loss)}`, { action: entry ? { label: 'Undo', key: `${MOD}Z`, run: doUndo } : null, ms: lossNote(loss) ? 10000 : undefined });
  } catch (e) { toastError(e); }
}
export async function renameSnap(id, name) {
  await renameSnapshot(id, name);
  await refreshSnapshots();
  if (get().active && get().active.id === id) await setActive({ id, name });
}
export async function deleteSnap(id) {
  const snap = get().snapshots.find((s) => s.id === id);
  await change({ label: `Delete snapshot ${snap ? snap.name : ''}`, done: `Deleted snapshot “${snap ? snap.name : ''}”`, scopes: [{ kind: 'snapshot', id }], sections: ['snapshots'], run: async () => { await removeSnapshot(id); return null; } });
  if (get().active && get().active.id === id) await setActive(null);
  if (get().compare.a === id || get().compare.b === id) update('compare', { a: null, b: 'current', diff: null, status: 'idle' });
}
export async function duplicateSnap(id) {
  const { meta, bundle } = await getSnapshot(id);
  await putSnapshot({ name: `${meta.name} copy`, bundle });
  await refreshSnapshots();
  toast(`Duplicated “${meta.name}”`);
}
export async function exportSnap(id) {
  const { meta, bundle } = await getSnapshot(id);
  const blob = await bundleToBlob(bundle);
  const name = bundleFileName(meta.host, new Date(meta.updatedAt), false, meta.name.replace(/[^a-z0-9-]+/gi, '_').slice(0, 40));
  await saveBlob(blob, name);
  set({ lastExport: { name, blob } });
  toast(`Exported ${name}`);
}
export async function importAsSnapshot(bundle, name) {
  const site = get().site;
  const b = { ...bundle, source: { ...bundle.source, origin: site.origin, host: site.host } };
  const meta = await putSnapshot({ name, bundle: b });
  await refreshSnapshots();
  toast(`Saved the file as snapshot “${name}”`);
  return meta;
}

/** Diff two sides; each is a snapshot id or 'current'. */
export async function runCompare(a = get().compare.a, b = get().compare.b) {
  update('compare', { a, b, status: 'loading', error: null });
  try {
    const load = async (side, other) => {
      if (side !== 'current') return (await getSnapshot(side)).bundle.data;
      const snap = other && other !== 'current' ? await getSnapshot(other) : null;
      const types = snap ? get().snapshots.find((s) => s.id === other).types : IMPORTABLE;
      // look at the same cookies the snapshot looked at, or everything else shows up as "added"
      return (await captureData(ctx({ budget: { left: 96e6 }, ...(snap ? fileCookieScope(snap.bundle.source, ctx()) : {}) }), types)).data;
    };
    const [da, db] = [await load(a, b), await load(b, a)];
    const types = TYPES.map((t) => t.id).filter((id) => da[KEY_OF[id]] !== undefined && db[KEY_OF[id]] !== undefined);
    update('compare', { status: 'ready', diff: diffData(da, db, types) });
  } catch (e) { update('compare', { status: 'error', error: e instanceof TooLarge ? 'This site stores too much to compare in memory. Compare two snapshots with fewer types instead.' : errMsg(e), diff: null }); }
}

// ---------- find everywhere ----------
export async function runFind(q) {
  q = q.trim();
  set({ section: 'find' });
  update('find', { q, status: q ? 'loading' : 'idle', hits: [], notes: [], truncated: false });
  if (!q || !ready(get().site)) return;
  const needle = q.toLowerCase();
  const hits = [];
  try {
    const { cookies } = await listCookies(get().site, { scope: 'site', embedded: true });
    for (const c of cookies) {
      const where = c.name.toLowerCase().includes(needle) ? 'name' : c.value.toLowerCase().includes(needle) ? 'value' : c.domain.toLowerCase().includes(needle) ? 'domain' : null;
      if (where) hits.push({ type: 'cookies', id: cookieId(c), key: c.name, snippet: where === 'domain' ? c.domain : c.value, where });
    }
  } catch { /* cookie search is best effort */ }
  let res = { hits: [], notes: [], truncated: false };
  try { res = await call(here(), 'search', { q }); } catch (e) { res.notes = [errMsg(e)]; }
  if (get().find.q !== q) return;
  update('find', { status: 'ready', hits: [...hits, ...res.hits], notes: res.notes, truncated: res.truncated });
}

export async function jumpTo(hit) {
  if (hit.type === 'cookies') {
    if (!get().cookies.items.some((c) => cookieId(c) === hit.id)) { set({ scope: 'site', embedded: true }); await refreshCookies(); }
    set({ section: 'cookies' });
    setUi('cookies', { q: '', cur: hit.id, open: true, draft: null });
  } else if (hit.type === 'local' || hit.type === 'session') {
    await setSection(hit.type);
    setUi(hit.type, { q: '', cur: hit.key, open: true, draft: null });
  } else if (hit.type === 'idb') {
    set({ section: 'idb' });
    if (get().idb.status !== 'ready') await refreshIdb();
    await selectStore(hit.db, hit.store, null);
    const id = JSON.stringify(hit.key);
    if (!get().idb.records.items.some((r) => JSON.stringify(r.key) === id)) {
      try {
        const { records } = await call(here(), 'idb.get', { db: hit.db, store: hit.store, keys: [hit.key] });
        if (records[0]) update('idb', (i) => ({ records: { ...i.records, items: [records[0], ...i.records.items] } }));
      } catch { /* the record went away */ }
    }
    setUi('idb', { cur: id, open: true });
  } else if (hit.type === 'cache') {
    set({ section: 'cache' });
    if (get().cache.status !== 'ready') await refreshCache();
    await selectCache(hit.cache);
    setUi('cache', { cur: `${hit.method} ${hit.url}`, open: true });
    await openCacheEntry({ url: hit.url, method: hit.method, i: hit.i });
  } else if (hit.type === 'files') {
    await setSection('files');
    setUi('files', { cur: hit.path, open: hit.kind === 'file' });
    if (hit.kind === 'file') await openFile(hit.path);
  }
}

export { rewriteCookieDomains, typedText, sleep, IS_FIREFOX };
