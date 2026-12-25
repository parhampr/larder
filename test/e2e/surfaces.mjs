// Checks that need a real browser surface rather than the page in a tab:
//   Chrome:  the toolbar button opens the side panel and it follows the active tab; popup mode;
//            the downloads API saves the export under the name Larder asked for.
//   Firefox: cookies in a container tab are kept apart from the default container.
//   node test/e2e/surfaces.mjs chrome|firefox|all [--headed]
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { click, clickText, L, launch, openApp, openSite, reporter, ROOT, settle, shot, SITE, sleep, startSite, state, waitDownload, waitToast } from './lib.mjs';

const args = process.argv.slice(2);
const which = args.find((a) => !a.startsWith('--')) || 'all';
const headed = args.includes('--headed');
const SHOTS = path.join(ROOT, 'docs', 'screenshots');
const larderReady = () => globalThis.__larder && globalThis.__larder.get().boot === 'ready';

async function findExtPage(b, re, timeout = 15000) {
  const end = Date.now() + timeout;
  while (Date.now() < end) {
    for (const t of b.browser.targets()) {
      if (re.test(t.url())) { const pg = await t.asPage().catch(() => null); if (pg) return pg; }
    }
    await sleep(200);
  }
  return null;
}

async function chrome() {
  const t = reporter('chrome surfaces');
  const b = await launch('chrome', { headed, realDownloads: true });
  try {
    let tab;
    let panel;
    await t.step('toolbar button opens the side panel, bound to the active tab', async () => {
      tab = await openSite(b, '/seed');
      await tab.waitForFunction(() => document.title === 'seeded', { timeout: 40000 });
      await tab.bringToFront();
      await sleep(600); // let the background worker apply the panel behaviour
      await b.extension.triggerAction(tab);
      panel = await findExtPage(b, /app\.html\?surface=panel/);
      assert.ok(panel, 'a side panel page opened');
      await panel.waitForFunction(larderReady, { timeout: 20000 });
      await settle(panel);
      assert.equal(await state(panel, 's.surface'), 'panel');
      assert.equal(await state(panel, 's.site.origin'), SITE);
      assert.equal(await state(panel, 's.layout'), 'compact');
      assert.ok((await state(panel, 's.cookies.items.length')) > 0);
      const width = await panel.evaluate(() => document.documentElement.clientWidth);
      t.note('side panel width', `${width} px`);
      await shot(panel, path.join(SHOTS, 'chrome-real-side-panel.png'));
    });
    await t.step('the side panel follows the active tab', async () => {
      const other = await b.browser.newPage();
      await other.goto('http://127.0.0.1:8931/');
      await other.bringToFront();
      await panel.waitForFunction(() => globalThis.__larder.get().site.host === '127.0.0.1', { timeout: 15000 });
      await tab.bringToFront();
      await panel.waitForFunction(() => globalThis.__larder.get().site.host === 'localhost', { timeout: 15000 });
      await other.close();
    });
    await t.step('a dialog opened for one site closes when the panel moves to another; a settings dialog stays', async () => {
      await clickText(panel, '.top .toprow.b .btn', 'Clear…');
      await panel.waitForSelector('.dialog');
      assert.match(await panel.$eval('.dialog', (el) => el.textContent), /Removes what localhost has stored/);
      const other = await b.browser.newPage();
      await other.goto('http://127.0.0.1:8931/');
      await other.bringToFront();
      await panel.waitForFunction(() => globalThis.__larder.get().site.host === '127.0.0.1', { timeout: 15000 });
      assert.equal(await state(panel, 's.dialog'), null, 'the Clear dialog must not now be about 127.0.0.1');
      await L(panel, () => globalThis.__larder.actions.openDialog('settings'));
      await tab.bringToFront();
      await panel.waitForFunction(() => globalThis.__larder.get().site.host === 'localhost', { timeout: 15000 });
      assert.equal(await state(panel, 's.dialog.type'), 'settings');
      await L(panel, () => globalThis.__larder.actions.closeDialog());
      await other.close();
    });
    await t.step('an operation keeps the tab it started on when the user switches tabs half-way, and a second one is refused', async () => {
      // tab A takes 1.5 s to reload, so the clear is still waiting for it when tab B comes to the front
      const a = await b.browser.newPage();
      await a.goto(`${SITE}/slow`, { waitUntil: 'load' });
      await a.evaluate(() => { localStorage.setItem('slow_key', 'x'); window.__mark = 'a'; });
      const other = await b.browser.newPage();
      await other.goto('http://127.0.0.1:8931/', { waitUntil: 'load' });
      await other.evaluate(() => { localStorage.setItem('b_key', 'keep me'); window.__mark = 'b'; });
      await a.bringToFront();
      await panel.waitForFunction(() => /\/slow$/.test(globalThis.__larder.get().site.url), { timeout: 15000 });
      await settle(panel);
      await L(panel, () => { globalThis.__clearing = globalThis.__larder.actions.clearNow({ types: ['local'], keepPins: false, reload: true }); });
      await panel.waitForFunction(() => !!globalThis.__larder.get().busy, { timeout: 10000 });
      await other.bringToFront();
      await sleep(400);
      assert.deepEqual(await state(panel, '[!!s.busy, /\\/slow$/.test(s.site.url)]'), [true, true], 'still busy, and still on the tab it is working on');
      assert.equal(await L(panel, () => globalThis.__larder.actions.exportNow({ types: ['cookies'], gzip: false })), null, 'a second operation is refused');
      assert.match((await panel.$$eval('.toast .tx', (els) => els.map((e) => e.textContent))).join(' | '), /Wait for the current operation to finish/);
      await L(panel, () => globalThis.__clearing);
      await panel.waitForFunction(() => { const s = globalThis.__larder.get(); return !s.busy && s.site.host === '127.0.0.1'; }, { timeout: 20000 });
      assert.deepEqual(await other.evaluate(() => [window.__mark, localStorage.getItem('b_key')]), ['b', 'keep me'], 'tab B was neither reloaded nor cleared');
      assert.deepEqual(await a.evaluate(() => [window.__mark === undefined, localStorage.getItem('slow_key')]), [true, null], 'tab A was cleared and reloaded');
      await other.close();
      await a.close();
      await tab.bringToFront();
      await panel.waitForFunction(() => { const s = globalThis.__larder.get(); return s.site.host === 'localhost' && !/slow/.test(s.site.url); }, { timeout: 15000 });
      await settle(panel);
    });
    await t.step('export from the side panel is saved under the name Larder chose', async () => {
      await clickText(panel, '.top .toprow.b .btn', 'Export');
      await click(panel, '.dialog footer .btn.primary');
      await waitToast(panel, /Exported larder-localhost/, 60000);
      const name = await state(panel, 's.lastExport.name');
      const file = await waitDownload(b.downloads, /^larder-localhost-\d{8}-\d{6}\.json$/);
      assert.equal(path.basename(file), name);
      assert.equal(JSON.parse(fs.readFileSync(file, 'utf8')).format, 'larder.site-data');
    });
    await t.step('popup mode: the toolbar button opens the popup instead', async () => {
      await L(panel, () => globalThis.__larder.actions.changeSettings({ toolbarOpens: 'popup' }));
      await sleep(800);
      await tab.bringToFront();
      await b.extension.triggerAction(tab);
      const popup = await findExtPage(b, /app\.html\?surface=popup/);
      assert.ok(popup, 'a popup page opened');
      await popup.waitForFunction(larderReady, { timeout: 20000 });
      await settle(popup);
      assert.equal(await state(popup, 's.site.origin'), SITE);
      const size = await popup.evaluate(() => [document.body.clientWidth, document.body.clientHeight]);
      assert.deepEqual(size, [780, 580]);
      await shot(popup, path.join(SHOTS, 'chrome-real-popup.png'));
      await L(popup, () => globalThis.__larder.actions.changeSettings({ toolbarOpens: 'panel' }));
    });
    await t.step('the workbench tab opens from the panel for the same tab', async () => {
      const before = new Set(b.browser.targets().map((x) => x.url()));
      await L(panel, () => globalThis.__larder.actions.openInTab());
      const wb = await findExtPage(b, /app\.html\?surface=tab&tab=\d+/);
      assert.ok(wb && !before.has(wb.url()), 'workbench tab opened');
      await wb.waitForFunction(larderReady, { timeout: 20000 });
      assert.equal(await state(wb, 's.site.origin'), SITE);
    });
  } finally { await b.close(); }
  return t.summary();
}

async function firefox() {
  const t = reporter('firefox surfaces');
  const b = await launch('firefox', { headed });
  try {
    await t.step('container tabs keep their own cookies, and Larder works on the tab\'s container', async () => {
      const ctx = await b.browser.createBrowserContext();
      const inC = await ctx.newPage();
      await inC.goto(`${SITE}/`);
      await inC.evaluate(() => { document.cookie = 'container_only=1; path=/; max-age=3600'; });
      const plain = await openSite(b, '/');
      await plain.evaluate(() => { document.cookie = 'default_only=1; path=/; max-age=3600'; });
      const p = await openApp(b, SITE, { width: 400, height: 800 }); // Firefox cannot resize an extension page later
      const sites = await L(p, async () => {
        const l = globalThis.__larder;
        const tabs = (await l.api.tabs.query({})).filter((x) => (x.url || '').startsWith('http://localhost:8931'));
        const out = [];
        for (const tb of tabs) {
          const all = await l.api.cookies.getAll({ url: tb.url, storeId: tb.cookieStoreId });
          out.push({ id: tb.id, store: tb.cookieStoreId, names: all.map((c) => c.name).sort() });
        }
        return out;
      });
      const container = sites.find((s) => /^firefox-container-/.test(s.store));
      const def = sites.find((s) => s.store === 'firefox-default');
      assert.ok(container, `a container tab exists: ${JSON.stringify(sites)}`);
      assert.ok(container.names.includes('container_only') && !container.names.includes('default_only'));
      assert.ok(def.names.includes('default_only') && !def.names.includes('container_only'));
      // attach Larder to the container tab and edit through the UI layer
      await L(p, (id) => globalThis.__larder.actions.pickTab(id), container.id);
      await settle(p);
      assert.equal(await state(p, 's.site.storeId'), container.store);
      assert.ok(await state(p, 's.site.container && s.site.container.name'), 'the container name is shown');
      t.note('container', JSON.stringify(await L(p, async () => { const l = globalThis.__larder; let listed; try { listed = (await l.api.contextualIdentities.query({})).map((c) => `${c.cookieStoreId}=${c.name}`); } catch (e) { listed = String(e); } return { chip: l.get().site.container, listed }; })));
      assert.deepEqual(await state(p, 's.cookies.items.map((c) => c.name)'), ['container_only']);
      await L(p, async () => { const l = globalThis.__larder; await l.actions.saveCookie({ name: 'made_in_container', value: 'x', domain: 'localhost', hostOnly: true, path: '/', secure: false, httpOnly: false, sameSite: 'lax', expires: null }, null); });
      assert.match(await inC.evaluate(() => document.cookie), /made_in_container=x/);
      assert.ok(!(await plain.evaluate(() => document.cookie)).includes('made_in_container'));
      await shot(p, path.join(SHOTS, 'firefox-container-narrow-light.png'));
    });
  } finally { await b.close(); }
  return t.summary();
}

const site = await startSite();
let failed = 0;
try {
  if (which === 'chrome' || which === 'all') failed += await chrome();
  if (which === 'firefox' || which === 'all') failed += await firefox();
} finally { site.kill(); }
console.log(failed ? `\nFAILED: ${failed} step(s)` : '\nALL PASSED');
process.exit(failed ? 1 : 0);
