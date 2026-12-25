// Screenshots of the finished extension, both themes, workbench (wide) and side-panel (narrow) widths.
// Called at the end of the e2e run; files go to docs/screenshots/<browser>-<screen>-<width>-<theme>.png
// Each width has its own Larder page: Firefox does not allow an extension page to be resized by automation.
import path from 'node:path';
import { blurInputs, clearToasts, clickText, front, key, L, openApp, ROOT, row, section, settle, shot, SITE, sleep, upload, waitText } from './lib.mjs';

const DIR = path.join(ROOT, 'docs', 'screenshots');

export async function screenshots(b, wide, tab, name) {
  const narrow = await openApp(b, SITE, { width: 400, height: 800 });
  const pages = { wide, narrow };
  const file = (screen, size, theme) => path.join(DIR, `${name}-${screen}-${size}-${theme}.png`);
  const setTheme = async (p, theme) => { await L(p, (t) => globalThis.__larder.actions.changeSettings({ theme: t }), theme); await sleep(150); };
  const closeAll = async (p) => { await L(p, () => { const l = globalThis.__larder; l.set({ dialog: null, menu: null, palette: null, toasts: [] }); for (const s of ['cookies', 'local', 'session', 'idb', 'cache', 'files']) l.setUi(s, { open: false, draft: null, sel: new Set(), q: '' }); }); await sleep(80); };
  const both = async (screen, sz, prepare) => {
    const p = pages[sz];
    await front(p); // a background tab is throttled by the browser
    await L(p, () => globalThis.__larder.actions.refreshAll());
    await closeAll(p);
    await prepare(p);
    if (screen !== 'empty-toast') await clearToasts(p);
    await settle(p, 250);
    for (const theme of ['light', 'dark']) { await setTheme(p, theme); await shot(p, file(screen, sz, theme)); }
    await setTheme(p, 'light');
  };
  const importFile = async (p, f) => {
    await clickText(p, '.top .toprow.b .btn', 'Import');
    await p.waitForSelector('.dialog .dropzone');
    await upload(p, 'input[data-testid="import-file"]', path.join(ROOT, 'test', 'out', name, f));
  };

  const jwtCookie = await L(wide, () => globalThis.__larder.get().cookies.items.some((c) => c.name === 'auth_token')) ? 'auth_token' : 'session_id';
  await both('cookies', 'wide', async (p) => { await section(p, 'cookies'); await row(p, jwtCookie); });
  await both('cookies', 'narrow', async (p) => { await section(p, 'local'); await section(p, 'cookies'); });
  await both('cookie-editor', 'narrow', async (p) => { await row(p, jwtCookie); });
  for (const sz of ['wide', 'narrow']) {
    await both('selection', sz, async (p) => { await section(p, 'cookies'); const boxes = await p.$$('.row .c-check'); await boxes[0].click(); await boxes[1].click(); await waitText(p, '.selbar', /2 of \d+ selected/); });
  }
  await both('local', 'wide', async (p) => { await section(p, 'local'); await row(p, 'user'); });
  await both('indexeddb', 'wide', async (p) => { await section(p, 'idb'); await clickText(p, '.subnav .tn.l2', 'orders'); await settle(p); await row(p, '"ord_9f31"'); });
  await both('indexeddb', 'narrow', async (p) => { await section(p, 'idb'); });
  await both('cache', 'wide', async (p) => { await section(p, 'cache'); await clickText(p, '.subnav .tn', 'api-cache'); await settle(p); await row(p, '/api/user'); await waitText(p, '.detail', /Ines/); });
  await both('workers', 'narrow', async (p) => { await section(p, 'workers'); });
  await both('files', 'wide', async (p) => { await section(p, 'files'); await clickText(p, '.row .c-main', 'settings.json'); await p.waitForSelector('#fs-text'); });
  await both('snapshots-compare', 'wide', async (p) => {
    await L(p, () => { const l = globalThis.__larder; const s = l.get().snapshots.find((x) => x.name === 'Logged in'); return l.actions.saveSnapshot({ id: s.id, name: s.name, types: s.types }); });
    await tab.evaluate(() => { localStorage.setItem('theme', 'light'); localStorage.removeItem('last_seen'); localStorage.setItem('ab_checkout', 'variant_b'); localStorage.setItem('user', JSON.stringify({ id: 'u_4217', role: 'user', name: 'Ines Oyelaran' })); sessionStorage.setItem('wizard_step', '4'); });
    await L(p, async () => { const l = globalThis.__larder; const site = l.get().site; const c = l.get().cookies.items.find((x) => x.name === 'session_id'); await l.core.cookiejar.setCookie(site, { ...c, value: 'c41b77e09a3d5f128e6b0d93' }); });
    await section(p, 'snapshots');
    await clickText(p, '[data-snapshot="Logged in"] .btn', 'Compare');
    await waitText(p, '.diff', /Local storage/, 60000);
  });
  await both('snapshots', 'narrow', async (p) => { await section(p, 'snapshots'); });
  await both('activity', 'narrow', async (p) => { await section(p, 'activity'); });
  await both('find', 'wide', async (p) => { await L(p, () => globalThis.__larder.actions.runFind('u_4217')); await waitText(p, '[data-view="find"]', /match/, 30000); });
  await both('palette', 'wide', async (p) => { await section(p, 'cookies'); await blurInputs(p); await key(p, 'Mod+k'); await p.waitForSelector('.palette input'); await p.keyboard.type('log'); await sleep(150); });
  await both('export', 'narrow', async (p) => { await section(p, 'cookies'); await clickText(p, '.top .toprow.b .btn', 'Export'); await p.waitForSelector('.dialog .typelist'); });
  await both('clear', 'narrow', async (p) => { await clickText(p, '.top .toprow.b .btn', 'Clear…'); await p.waitForSelector('.dialog .typelist'); });
  for (const sz of ['wide', 'narrow']) {
    await both('import-preview', sz, async (p) => {
      await importFile(p, 'export.json');
      await waitText(p, '.dialog', /is a valid/);
      await p.waitForFunction(() => !/comparing…/.test(document.querySelector('.dialog').textContent), { timeout: 60000 });
      await clickText(p, '.dialog .seg button', 'Replace', { exact: true });
    });
  }
  await both('import-error', 'narrow', async (p) => { await importFile(p, 'bad-structure.json'); await waitText(p, '.dialog .note.bad', /cannot be imported/); });
  await both('settings', 'narrow', async (p) => { await L(p, () => globalThis.__larder.actions.openDialog('settings')); await p.waitForSelector('.dialog'); });
  await both('usage', 'narrow', async (p) => { await L(p, () => globalThis.__larder.actions.openDialog('usage')); await p.waitForSelector('.dialog'); });
  await both('shortcuts', 'wide', async (p) => { await L(p, () => globalThis.__larder.actions.openDialog('shortcuts')); await p.waitForSelector('.dialog'); });
  // empty state with an undo toast: delete everything in session storage, then undo it
  await both('empty-toast', 'narrow', async (p) => {
    await section(p, 'session');
    await L(p, () => { const l = globalThis.__larder; return l.actions.deleteKv('session', l.get().session.items.map((e) => e[0])); });
    await waitText(p, '[data-view="session"]', /Session storage is empty/);
  });
  await closeAll(narrow);
  await blurInputs(narrow);
  await clearToasts(narrow);
  await L(narrow, () => globalThis.__larder.actions.doUndo());
  await settle(narrow, 300);
  await narrow.close();
  await front(wide);
  await closeAll(wide);
  await L(wide, () => globalThis.__larder.actions.refreshAll());
  await settle(wide);
}
