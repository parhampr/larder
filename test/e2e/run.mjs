// End-to-end run against the installed Chrome and Firefox, driving the real UI.
//   node test/e2e/run.mjs chrome|firefox|all [--headed] [--no-shots]
// Each browser run writes test/out/<browser>/{export.json, expected-dump.json, cookies.json, results.json}
// and, when the other browser's export exists, imports it too (the cross-browser check).
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { validateBundle } from '../../src/shared/bundle.js';
import { blurInputs, clearToasts, click, clickText, cookieSigs, exists, fill, front, key, L, launch, mark, waitFresh, liveCookies, openApp, openSite, PORT, reporter, ROOT, row, section, settle, shot, SITE, sleep, startSite, state, text, upload, waitDownload, waitText, waitToast } from './lib.mjs';
import { screenshots } from './shots.mjs';

const args = process.argv.slice(2);
const which = args.find((a) => !a.startsWith('--')) || 'all';
const headed = args.includes('--headed');
const wantShots = !args.includes('--no-shots');
const OUT = path.join(ROOT, 'test', 'out');

const dumpSite = (tab) => tab.evaluate(() => window.dump());
/** Deep-compare two JSON values and fail with the first differing path, not a wall of text. */
function firstDiff(a, b, at = '$') {
  if (a === b) return null;
  if (typeof a !== typeof b || a === null || b === null || typeof a !== 'object' || Array.isArray(a) !== Array.isArray(b)) {
    const cut = (v) => { const t = JSON.stringify(v); return t === undefined ? 'undefined' : t.length > 300 ? `${t.slice(0, 300)}… (${t.length} chars)` : t; };
    return `${at}\n      actual:   ${cut(a)}\n      expected: ${cut(b)}`;
  }
  if (Array.isArray(a)) {
    for (let i = 0; i < Math.max(a.length, b.length); i++) { const d = firstDiff(a[i], b[i], `${at}[${i}]`); if (d) return a.length !== b.length ? `${d}\n      (lengths ${a.length} vs ${b.length})` : d; }
    return null;
  }
  for (const k of new Set([...Object.keys(a), ...Object.keys(b)])) { const d = firstDiff(a[k], b[k], `${at}.${k}`); if (d) return d; }
  return null;
}
const jsonEq = (a, b, msg = 'values') => { const d = firstDiff(JSON.parse(JSON.stringify(a)), JSON.parse(JSON.stringify(b))); if (d) assert.fail(`${msg} differ at ${d}`); };
const undoKey = async (p, re = /Undid/) => { await blurInputs(p); await clearToasts(p); await key(p, 'Mod+z'); await waitToast(p, re); await settle(p); };
const redoKey = async (p) => { await blurInputs(p); await clearToasts(p); await key(p, 'Mod+Shift+z'); await waitToast(p, /Redid/); await settle(p); };
const saveDetail = async (p, re) => { await clearToasts(p); await click(p, '.detail footer .btn.primary'); await waitToast(p, re); await settle(p); };
const closeDetail = async (p) => { if (await exists(p, '.detail')) { await click(p, '.detail header .btn[title^="Close"]'); await sleep(80); } };
const topBtn = (p, label) => clickText(p, '.top .toprow.b .btn', label);
const menuItem = (p, label) => clickText(p, '.menu .mi', label);
const dialogTitle = (p) => text(p, '.dialog > header h2');

/** What the site should hold after export → clear → import: everything, minus what browsers refuse to hand over. */
function expectedAfterImport(dump) {
  const d = JSON.parse(JSON.stringify(dump));
  d.sw = []; // service workers are listed for reference only
  for (const db of d.idb) for (const s of db.stores) s.records = s.records.filter(([k]) => !(db.name === 'keys-db' && k === 'str("locked")')); // non-extractable CryptoKey
  for (const c of d.caches) c.entries = c.entries.filter((e) => e.body !== 'opaque'); // opaque responses
  return d;
}
const EMPTY = { localStorage: [], sessionStorage: [], idb: [], caches: [], sw: [], opfs: [], cookie: [] };

async function importFile(p, file, { mode = 'Replace', expectTitle = /Import finished|Imported with problems/ } = {}) {
  await topBtn(p, 'Import');
  await p.waitForSelector('.dialog .dropzone');
  await upload(p, 'input[data-testid="import-file"]', file);
  await waitText(p, '.dialog', /is a valid/);
  await p.waitForFunction(() => !/comparing…/.test(document.querySelector('.dialog').textContent), { timeout: 60000 });
  if (mode) await clickText(p, '.dialog .seg button', mode, { exact: true });
  await click(p, '.dialog footer .btn:last-child');
  await waitText(p, '.dialog > header h2', expectTitle, 120000);
  await settle(p);
}

async function suite(name) {
  const t = reporter(name);
  const out = path.join(OUT, name);
  fs.mkdirSync(out, { recursive: true });
  const b = await launch(name, { headed });
  console.log(`\n=== ${name} (${b.version}) ===`);
  let tab;
  let p;
  let dump0;
  let cookies0;
  let exportFile;
  const other = name === 'chrome' ? 'firefox' : 'chrome';
  try {
    await t.step('extension loads and attaches to the test site', async () => {
      tab = await openSite(b, '/seed');
      await tab.waitForFunction(() => document.title === 'seeded' || document.title === 'seed failed', { timeout: 40000 });
      assert.equal(await tab.title(), 'seeded', await tab.evaluate(() => document.getElementById('status').textContent));
      await openSite(b, '/', tab);
      p = await openApp(b, SITE);
      assert.equal(await state(p, 's.site.status'), 'ready');
      assert.equal(await state(p, 's.agentError'), null);
      // Hard cookie cases, added through the cookie API so both browsers hold them.
      const made = await L(p, async () => {
        const { setCookie } = globalThis.__larder.core.cookiejar;
        const site = globalThis.__larder.get().site;
        const now = Math.round(Date.now() / 1000);
        const res = {};
        const add = async (k, c) => { try { await setCookie(site, c); res[k] = 'ok'; } catch (e) { res[k] = String(e.message); } };
        await add('secureHttpOnly', { name: '__Secure-refresh', value: 'rt_9Xk2mB7qLp40ZsWv81TnYc', domain: 'localhost', hostOnly: true, path: '/', secure: true, httpOnly: true, sameSite: 'none', expires: now + 29 * 86400 });
        await add('hostPrefix', { name: '__Host-token', value: 'h0st', domain: 'localhost', hostOnly: true, path: '/', secure: true, httpOnly: true, sameSite: 'strict', expires: null });
        await add('partitioned', { name: 'embedded_pref', value: 'collapsed', domain: 'localhost', hostOnly: true, path: '/', secure: true, httpOnly: false, sameSite: 'none', expires: now + 6 * 86400, partitionKey: { topLevelSite: site.topLevelSite } });
        return res;
      });
      t.note('extra cookies', JSON.stringify(made));
      assert.equal(made.secureHttpOnly, 'ok');
      await L(p, () => globalThis.__larder.actions.setScope('site'));
      await L(p, () => globalThis.__larder.actions.changeSettings({ theme: 'light' }));
      await settle(p);
      dump0 = await dumpSite(tab);
      cookies0 = cookieSigs(await liveCookies(p));
      assert.ok(cookies0.some((c) => c.startsWith('session_id |') && c.includes('| true | lax')), 'HttpOnly cookie is listed');
      assert.ok(cookies0.some((c) => c.startsWith('cart |') && c.includes('/checkout')), 'site scope lists cookies on other paths');
      assert.deepEqual(p.__errors, []);
    });

    await t.step('shelf shows a count for every data type', async () => {
      const counts = await p.$$eval('.shelf .ticket', (els) => Object.fromEntries(els.map((e) => [e.dataset.section, e.querySelector('.ct').textContent])));
      assert.equal(counts.cookies, String(cookies0.length));
      assert.deepEqual([counts.local, counts.session, counts.idb, counts.cache, counts.workers, counts.files], ['8', '2', '3', '3', '1', '4']);
      assert.match(await text(p, '.shelf .usage'), /used/);
    });

    await t.step('host scope lists cookies on every path, not only the ones sent to this URL', async () => {
      await clickText(p, '.toolbar .seg button', 'Host', { exact: true });
      await settle(p);
      assert.equal(await state(p, 's.scope'), 'host');
      const host = await liveCookies(p);
      assert.ok(host.some((c) => c.name === 'cart' && c.path === '/checkout'), 'a cookie on /checkout is listed for the page at /');
      assert.ok(!/cart=/.test((await tab.evaluate(() => fetch('/cookies').then((r) => r.json()))).cookie), 'and the browser does not send it to this path');
      assert.deepEqual(cookieSigs(host), cookies0, 'localhost has no sub-domain cookies, so host and site list the same');
      assert.equal(await text(p, '.shelf .ticket[data-section="cookies"] .ct'), String(host.length));
      assert.ok((await p.$$eval('.row .c-main', (els) => els.map((e) => e.textContent.trim()))).includes('cart'), 'and it is on screen');
      await clickText(p, '.toolbar .seg button', 'Site', { exact: true });
      await settle(p);
      assert.equal(await state(p, 's.scope'), 'site');
      assert.deepEqual(cookieSigs(await liveCookies(p)), cookies0);
    });

    await t.step('cookies: edit a value, then undo with the keyboard', async () => {
      await row(p, 'theme');
      await fill(p, '#ck-value', 'light');
      await saveDetail(p, /Saved theme/);
      assert.equal((await liveCookies(p)).find((c) => c.name === 'theme').value, 'light');
      await undoKey(p);
      assert.equal((await liveCookies(p)).find((c) => c.name === 'theme').value, 'dark');
      await redoKey(p);
      assert.equal((await liveCookies(p)).find((c) => c.name === 'theme').value, 'light');
      await undoKey(p);
      jsonEq(cookieSigs(await liveCookies(p)), cookies0);
    });

    await t.step('cookies: edit an HttpOnly cookie and see the server receive it', async () => {
      await row(p, 'session_id');
      await fill(p, '#ck-value', 'changed-by-larder');
      await saveDetail(p, /Saved session_id/);
      const seen = await tab.evaluate(() => fetch('/cookies').then((r) => r.json()));
      assert.match(seen.cookie, /session_id=changed-by-larder/);
      assert.ok(!(await tab.evaluate(() => document.cookie)).includes('session_id'), 'still HttpOnly');
      await undoKey(p);
      jsonEq(cookieSigs(await liveCookies(p)), cookies0);
    });

    await t.step('cookies: every attribute can be edited (expiry, flags, SameSite, path)', async () => {
      await row(p, 'plain');
      await clickText(p, '.detail .presets .chip', '+7 d');
      await clickText(p, '.detail .switch', 'Secure');
      await clickText(p, '.detail .switch', 'HttpOnly');
      await clickText(p, '.detail .seg button', 'Strict', { exact: true });
      await fill(p, '#ck-path', '/account');
      await saveDetail(p, /Saved plain/);
      const c = (await liveCookies(p)).find((x) => x.name === 'plain' && x.path === '/account');
      assert.ok(c, 'cookie moved to the new path');
      assert.deepEqual([c.secure, c.httpOnly, c.sameSite], [true, true, 'strict']);
      assert.ok(Math.abs(c.expires - (Date.now() / 1000 + 7 * 86400)) < 120);
      assert.ok(!(await liveCookies(p)).some((x) => x.name === 'plain' && x.path === '/'), 'old cookie was replaced, not duplicated');
      await undoKey(p);
      jsonEq(cookieSigs(await liveCookies(p)), cookies0);
    });

    await t.step('cookies: validation explains what the browser would reject', async () => {
      await row(p, 'theme');
      await clickText(p, '.detail .seg button', 'None', { exact: true });
      await click(p, '.detail footer .btn.primary');
      await waitText(p, '.detail', /SameSite=None only works on Secure cookies/);
      jsonEq(cookieSigs(await liveCookies(p)), cookies0);
      await closeDetail(p);
    });

    await t.step('cookies: add, rename, delete, undo', async () => {
      await click(p, '[data-view="cookies"] .toolbar .btn.primary');
      await fill(p, '#ck-name', 'e2e_new');
      await fill(p, '#ck-value', '{"made":"by larder"}');
      await saveDetail(p, /Added e2e_new/);
      assert.ok((await liveCookies(p)).some((c) => c.name === 'e2e_new'));
      await waitText(p, '.detail .inspect', /made/); // JSON value is decoded
      await fill(p, '#ck-name', 'e2e_renamed');
      await saveDetail(p, /Saved e2e_renamed/);
      const names = (await liveCookies(p)).map((c) => c.name);
      assert.ok(names.includes('e2e_renamed') && !names.includes('e2e_new'));
      await clearToasts(p);
      await click(p, '.detail footer .btn.danger');
      await waitToast(p, /Deleted e2e_renamed/);
      await settle(p);
      assert.ok(!(await liveCookies(p)).some((c) => c.name === 'e2e_renamed'));
      await undoKey(p);
      assert.ok((await liveCookies(p)).some((c) => c.name === 'e2e_renamed'));
      await redoKey(p);
      jsonEq(cookieSigs(await liveCookies(p)), cookies0);
    });

    await t.step('cookies: select several, bulk delete, undo; copy as', async () => {
      for (const n of ['theme', 'plain', 'js_pref']) {
        const h = await p.waitForFunction((t) => { const r = Array.from(document.querySelectorAll('.row')).find((x) => x.querySelector('.c-main').textContent.trim() === t); return r ? r.querySelector('.c-check') : null; }, {}, n);
        await h.asElement().click();
      }
      await waitText(p, '.selbar', /3 of \d+ selected/);
      await clearToasts(p);
      await click(p, '.selbar [data-action="delete"]');
      await waitToast(p, /Deleted 3 cookies/);
      await settle(p);
      assert.equal((await liveCookies(p)).length, cookies0.length - 3);
      await undoKey(p);
      jsonEq(cookieSigs(await liveCookies(p)), cookies0);
      await clearToasts(p);
      await clickText(p, '[data-view="cookies"] .toolbar .btn', 'Copy as');
      await click(p, '.dialog [data-format="netscape"]');
      await waitToast(p, new RegExp(`Copied ${cookies0.length} cookies`));
    });

    await t.step('select all: selection bar, list menu, keyboard; a search narrows what "all" means', async () => {
      const tick = async (n) => {
        const h = await p.waitForFunction((x) => { const r = Array.from(document.querySelectorAll('.row')).find((y) => y.querySelector('.c-main').textContent.trim() === x); return r ? r.querySelector('.c-check') : null; }, {}, n);
        await h.asElement().click();
      };
      const selSize = () => state(p, 's.ui.cookies.sel.size');
      const firstRowTop = () => p.$eval('.row', (el) => Math.round(el.getBoundingClientRect().top));
      const total = cookies0.length;
      const topBefore = await firstRowTop();
      await tick('theme');
      await waitText(p, '.selbar', /1 of \d+ selected/);
      assert.equal(await firstRowTop(), topBefore, 'ticking a row does not move the list');
      const geo = await p.evaluate(() => { const bar = document.querySelector('.selbar'); const tb = bar.parentElement; return { oneLine: bar.scrollWidth <= bar.clientWidth && bar.getBoundingClientRect().height <= tb.getBoundingClientRect().height, hidden: getComputedStyle(tb.querySelector('.search')).visibility }; });
      assert.deepEqual(geo, { oneLine: true, hidden: 'hidden' }, 'the bar is one line and replaces the toolbar in place');
      await click(p, '.selbar [data-action="select-all"]');
      await waitText(p, '.selbar', new RegExp(`All ${total} selected`));
      assert.equal(await selSize(), total);
      assert.ok(!(await exists(p, '.selbar [data-action="select-all"]')), 'no "Select all" once everything is selected');
      await click(p, '.selbar .selx');
      await p.waitForFunction(() => !document.querySelector('.selbar'));
      assert.equal(await selSize(), 0);
      assert.equal(await p.$eval('[data-view="cookies"] .toolbar .search', (el) => getComputedStyle(el).visibility), 'visible');
      await click(p, '[data-view="cookies"] .toolbar .btn[title="Filter and copy"]'); // reachable with nothing ticked
      await menuItem(p, `Select all ${total}`);
      await waitText(p, '.selbar', new RegExp(`All ${total} selected`));
      await click(p, '.selbar .selx');
      await fill(p, '[data-view="cookies"] .search input', 'pref');
      await p.waitForFunction((n) => document.querySelectorAll('.row').length > 0 && document.querySelectorAll('.row').length < n, {}, total);
      const shown = (await p.$$('.row')).length;
      await (await p.$('.row .c-check')).click();
      if (shown > 1) await click(p, '.selbar [data-action="select-all"]');
      assert.equal(await selSize(), shown, 'only the rows the search shows');
      await click(p, '.selbar .selx');
      await fill(p, '[data-view="cookies"] .search input', '');
      await p.waitForFunction((n) => document.querySelectorAll('.row').length === n, {}, total);
      await p.focus('[data-view="cookies"] .gbody');
      await key(p, 'Mod+a');
      await waitText(p, '.selbar', new RegExp(`All ${total} selected`));
      await p.keyboard.press('Escape');
      await p.waitForFunction(() => !document.querySelector('.selbar'));
      jsonEq(cookieSigs(await liveCookies(p)), cookies0);
    });

    await t.step('cookies: export a selection, pin and filter, switch theme', async () => {
      for (const n of ['theme', 'plain']) {
        const h = await p.waitForFunction((x) => { const r = Array.from(document.querySelectorAll('.row')).find((y) => y.querySelector('.c-main').textContent.trim() === x); return r ? r.querySelector('.c-check') : null; }, {}, n);
        await h.asElement().click();
      }
      await clearToasts(p);
      const before = new Set(fs.readdirSync(b.downloads));
      await click(p, '.selbar [data-action="export"]');
      await waitToast(p, /Exported 2 items/);
      assert.match(await state(p, 's.lastExport.name'), /^larder-localhost-cookies-selection-/);
      const file = await waitDownload(b.downloads, { test: (f) => !before.has(f) && /\.json$/.test(f) });
      const sel = JSON.parse(fs.readFileSync(file, 'utf8'));
      assert.deepEqual(validateBundle(sel).errors, []);
      assert.deepEqual(sel.data.cookies.map((c) => c.name).sort(), ['plain', 'theme']);
      fs.rmSync(file);
      await clearToasts(p);
      await click(p, '.selbar [data-action="pin"]');
      await waitToast(p, /Pinned 2 items/);
      await click(p, '.selbar .selx');
      await click(p, '[data-view="cookies"] .toolbar .btn[title="Filter and copy"]');
      await menuItem(p, 'Pinned (2)');
      await p.waitForFunction(() => document.querySelectorAll('.row').length === 2);
      await click(p, '[data-view="cookies"] .toolbar .btn[title="Filter and copy"]');
      await menuItem(p, 'Pinned (2)');
      await L(p, () => { const l = globalThis.__larder; return l.actions.togglePin('cookies', l.get().pins.cookies, false); });
      assert.deepEqual(await state(p, 's.pins.cookies'), []);
      await click(p, '.top .toprow.b .btn[title="More"]');
      await menuItem(p, 'Dark theme');
      await p.waitForFunction(() => document.documentElement.dataset.theme === 'dark');
      await click(p, '.top .toprow.b .btn[title="More"]');
      await menuItem(p, 'Light theme');
      await p.waitForFunction(() => document.documentElement.dataset.theme === 'light');
      await clearToasts(p);
    });

    await t.step('jwt and expiry are decoded in the editor', async () => {
      const jwtRow = (await liveCookies(p)).some((c) => c.name === 'auth_token') ? 'auth_token' : null;
      if (jwtRow) {
        await row(p, jwtRow);
        await waitText(p, '.detail', /payload/);
        await waitText(p, '.detail', /"admin"/);
        await waitText(p, '.detail .note', /Token (valid|expired)/);
        await closeDetail(p);
      } else {
        await section(p, 'local');
        await row(p, 'token');
        await waitText(p, '.detail', /"admin"/);
        await waitText(p, '.detail .note', /Token (valid|expired)/);
        await closeDetail(p);
        await section(p, 'cookies');
      }
    });

    await t.step('local storage: edit, add, delete, undo; live update from the page', async () => {
      await section(p, 'local');
      assert.equal((await p.$$('.row')).length, 8);
      await row(p, 'theme');
      await fill(p, '#kv-value', 'light');
      await saveDetail(p, /Saved theme/);
      assert.equal(await tab.evaluate(() => localStorage.getItem('theme')), 'light');
      await undoKey(p);
      assert.equal(await tab.evaluate(() => localStorage.getItem('theme')), 'dark');
      await click(p, '[data-view="local"] .toolbar .btn.primary');
      await fill(p, '#kv-key', 'e2e_key');
      await fill(p, '#kv-value', '{"a":[1,2,3]}');
      await saveDetail(p, /Saved e2e_key/);
      assert.equal(await tab.evaluate(() => localStorage.getItem('e2e_key')), '{"a":[1,2,3]}');
      await clearToasts(p);
      await click(p, '.detail footer .btn.danger');
      await waitToast(p, /Deleted e2e_key/);
      await settle(p);
      assert.equal(await tab.evaluate(() => localStorage.getItem('e2e_key')), null);
      // the page writes; Larder shows it without being asked
      await tab.evaluate(() => localStorage.setItem('live_key', 'written by the page'));
      await p.waitForFunction(() => Array.from(document.querySelectorAll('.row .c-main')).some((e) => e.textContent.trim() === 'live_key'), { timeout: 12000 });
      await tab.evaluate(() => localStorage.removeItem('live_key'));
      await p.waitForFunction(() => !Array.from(document.querySelectorAll('.row .c-main')).some((e) => e.textContent.trim() === 'live_key'), { timeout: 12000 });
      jsonEq(await dumpSite(tab), dump0);
    });

    await t.step('session storage: edit and undo', async () => {
      await section(p, 'session');
      await row(p, 'wizard_step');
      await fill(p, '#kv-value', '4');
      await saveDetail(p, /Saved wizard_step/);
      assert.equal(await tab.evaluate(() => sessionStorage.getItem('wizard_step')), '4');
      await undoKey(p);
      jsonEq(await dumpSite(tab), dump0);
    });

    await t.step('IndexedDB: browse stores and indexes; complex values are shown as what they are', async () => {
      await section(p, 'idb');
      await clickText(p, '.subnav .tn.l2', 'orders');
      await settle(p);
      assert.equal((await p.$$('.row')).length, 4);
      const preview = await text(p, '.gbody');
      for (const word of ['Date', 'Map(2)', 'Set(2)', 'BigInt', 'RegExp', 'Uint8Array', 'Float64Array', 'ArrayBuffer', 'DataView', 'RangeError']) assert.ok(preview.includes(word), `preview mentions ${word}`);
      await clickText(p, '.subnav .tn.l3', 'by_owner');
      await settle(p);
      assert.equal((await p.$$('.row')).length, 4);
      await clickText(p, '.subnav .tn.l2', 'attachments');
      await settle(p);
      assert.match(await text(p, '.gbody'), /Blob image\/png/);
      assert.match(await text(p, '.gbody'), /File note\.txt/);
    });

    await t.step('IndexedDB: edit a record without losing its types, then undo', async () => {
      await clickText(p, '.subnav .tn.l2', 'orders');
      await settle(p);
      await row(p, '"ord_9f31"');
      const typed = JSON.parse(await p.$eval('#rec-value', (el) => el.value));
      assert.equal(typed.due.$t, 'date');
      assert.equal(typed.items.$t, 'map');
      typed.total = 999;
      typed.due = { $t: 'date', v: 1800000000000 };
      await fill(p, '#rec-value', JSON.stringify(typed, null, 2));
      await saveDetail(p, /Saved record/);
      const seen = await tab.evaluate(() => new Promise((res) => { const r = indexedDB.open('northwind-app'); r.onsuccess = () => { const q = r.result.transaction('orders').objectStore('orders').get('ord_9f31'); q.onsuccess = () => { const v = q.result; r.result.close(); res([v.total, v.due instanceof Date, v.due.getTime(), v.items instanceof Map, v.items.get('NW-1042'), v.flags instanceof Set, typeof v.big, v.pattern instanceof RegExp, Number.isNaN(v.ratio), 'note' in v && v.note === undefined, Object.is(v.neg, -0)]); }; }; }));
      assert.deepEqual(seen, [999, true, 1800000000000, true, 2, true, 'bigint', true, true, true, true]);
      await undoKey(p);
      jsonEq(await dumpSite(tab), dump0);
    });

    await t.step('IndexedDB: add, delete and clear, each undone', async () => {
      await clickText(p, '.subnav .tn.l2', 'drafts');
      await settle(p);
      await click(p, '[data-view="idb"] .toolbar .btn.primary');
      await fill(p, '#rec-value', '{"title":"from larder","at":{"$t":"date","v":1700000000000},"tags":{"$t":"set","values":["a","b"]}}');
      await saveDetail(p, /Saved record/);
      const last = await tab.evaluate(() => new Promise((res) => { const r = indexedDB.open('northwind-app'); r.onsuccess = () => { const q = r.result.transaction('drafts').objectStore('drafts').getAll(); q.onsuccess = () => { const v = q.result[q.result.length - 1]; r.result.close(); res([q.result.length, v.title, v.at instanceof Date, v.tags instanceof Set && v.tags.has('b')]); }; }; }));
      assert.deepEqual(last, [4, 'from larder', true, true]);
      await undoKey(p);
      jsonEq(await dumpSite(tab), dump0);
      await clickText(p, '.subnav .tn.l2', 'orders');
      await settle(p);
      await row(p, '"ord_err"');
      await clearToasts(p);
      await click(p, '.detail footer .btn.danger');
      await waitToast(p, /Deleted 1 record/);
      await settle(p);
      assert.equal((await p.$$('.row')).length, 3);
      await undoKey(p);
      jsonEq(await dumpSite(tab), dump0);
      await clearToasts(p);
      await clickText(p, '[data-view="idb"] .toolbar .btn', 'Schema');
      await menuItem(p, 'Clear orders');
      await waitToast(p, /Cleared orders/);
      await settle(p);
      assert.equal((await p.$$('.row')).length, 0);
      await undoKey(p);
      jsonEq(await dumpSite(tab), dump0);
    });

    await t.step('IndexedDB: create a store and an index, delete a database, undo all', async () => {
      await clearToasts(p);
      await clickText(p, '[data-view="idb"] .toolbar .btn', 'Schema');
      await menuItem(p, 'New object store in northwind-app');
      await fill(p, '#os-name', 'e2e_store');
      await click(p, '.dialog footer .btn.primary');
      await waitToast(p, /Created object store e2e_store/);
      await settle(p);
      let d = await dumpSite(tab);
      const nw = d.idb.find((x) => x.name === 'northwind-app');
      assert.equal(nw.version, 4);
      assert.ok(nw.stores.some((s) => s.name === 'e2e_store' && s.keyPath === '"id"'));
      await clickText(p, '.subnav .tn.l2', 'e2e_store');
      await settle(p);
      await clearToasts(p);
      await clickText(p, '[data-view="idb"] .toolbar .btn', 'Schema');
      await menuItem(p, 'New index on e2e_store');
      await fill(p, '#ix-name', 'by_kind');
      await fill(p, '#ix-kp', 'kind');
      await click(p, '.dialog footer .btn.primary');
      await waitToast(p, /Created index by_kind/);
      await settle(p);
      d = await dumpSite(tab);
      assert.ok(d.idb.find((x) => x.name === 'northwind-app').stores.find((s) => s.name === 'e2e_store').indexes.some((i) => i.startsWith('by_kind|')));
      await undoKey(p);
      await undoKey(p);
      jsonEq(await dumpSite(tab), dump0);
      await clearToasts(p);
      await clickText(p, '.subnav .tn.l2', 'keyval');
      await settle(p);
      assert.equal((await p.$$('.row')).length, 7);
      await clickText(p, '[data-view="idb"] .toolbar .btn', 'Schema');
      await menuItem(p, 'Delete database keyval-store');
      await waitToast(p, /Deleted keyval-store/);
      await settle(p);
      assert.ok(!(await dumpSite(tab)).idb.some((x) => x.name === 'keyval-store'));
      await undoKey(p);
      jsonEq(await dumpSite(tab), dump0);
    });

    await t.step('Cache Storage: read bodies, delete, edit, add, undo', async () => {
      await section(p, 'cache');
      await clickText(p, '.subnav .tn', 'api-cache');
      await settle(p);
      assert.equal((await p.$$('.row')).length, 3);
      await row(p, '/api/user');
      await waitText(p, '.detail', /Ines Oyelaran/);
      await waitText(p, '.detail', /x-request-id/);
      await clearToasts(p);
      await click(p, '.detail footer .btn.danger');
      await waitToast(p, /Deleted 1 response/);
      await settle(p);
      assert.equal((await p.$$('.row')).length, 2);
      await undoKey(p);
      jsonEq((await dumpSite(tab)).caches.find((c) => c.name === 'api-cache').entries.map((e) => [e.url, e.status, e.body, e.headers, e.reqHeaders]).sort(), dump0.caches.find((c) => c.name === 'api-cache').entries.map((e) => [e.url, e.status, e.body, e.headers, e.reqHeaders]).sort());
      await row(p, '/api/missing');
      await waitText(p, '.detail', /not found/);
      await clickText(p, '.detail footer .btn', 'Edit');
      await fill(p, '#ce-body', '{"error":"edited in larder"}');
      await fill(p, '#ce-status', '410');
      await saveDetail(p, /Saved response/);
      const seen = await tab.evaluate(async () => { const r = await (await caches.open('api-cache')).match('/api/missing'); return [r.status, await r.text(), r.headers.get('content-type')]; });
      assert.deepEqual(seen, [410, '{"error":"edited in larder"}', 'application/json']);
      await undoKey(p);
      await clickText(p, '.subnav .tn', 'static-v1');
      await settle(p);
      await row(p, '/logo.png');
      await p.waitForSelector('.detail img.preview-img');
      await closeDetail(p);
      await click(p, '[data-view="cache"] .toolbar .btn.primary');
      await fill(p, '#ce-url', `${SITE}/api/added`);
      await fill(p, '#ce-body', '{"added":true}');
      await saveDetail(p, /Saved response/);
      assert.equal(await tab.evaluate(async () => (await (await caches.open('static-v1')).match('/api/added')).text()), '{"added":true}');
      await undoKey(p);
      const norm = (d) => d.caches.map((c) => [c.name, c.entries.map((e) => [e.url, e.status, e.statusText, e.body, e.headers, e.reqHeaders]).sort()]).sort();
      jsonEq(norm(await dumpSite(tab)), norm(dump0));
      dump0 = await dumpSite(tab); // entry order inside a cache may differ after a put; contents are the same
    });

    await t.step('Cache Storage: create and delete a cache, undo', async () => {
      await clearToasts(p);
      await click(p, '.subnav .hd .btn[title="New cache"]');
      await fill(p, '#prompt-input', 'e2e-cache');
      await click(p, '.dialog footer .btn.primary');
      await waitToast(p, /Created cache e2e-cache/);
      await settle(p);
      assert.ok((await tab.evaluate(() => caches.keys())).includes('e2e-cache'));
      await clearToasts(p);
      await click(p, '[data-view="cache"] .toolbar .btn[title="Caches"]');
      await menuItem(p, 'Delete cache e2e-cache');
      await waitToast(p, /Deleted cache e2e-cache/);
      await settle(p);
      assert.ok(!(await tab.evaluate(() => caches.keys())).includes('e2e-cache'));
      await clickText(p, '.subnav .tn', 'static-v1');
      await settle(p);
      await clearToasts(p);
      await click(p, '[data-view="cache"] .toolbar .btn[title="Caches"]');
      await menuItem(p, 'Delete cache static-v1');
      await waitToast(p, /Deleted cache static-v1/);
      await settle(p);
      assert.ok(!(await tab.evaluate(() => caches.keys())).includes('static-v1'));
      await undoKey(p);
      const norm = (d) => d.caches.map((c) => [c.name, c.entries.map((e) => [e.url, e.status, e.statusText, e.body, e.headers, e.reqHeaders]).sort()]).sort();
      jsonEq(norm(await dumpSite(tab)), norm(dump0));
      dump0 = await dumpSite(tab); // a recreated cache moves to the end of the list; contents are the same
    });

    await t.step('service workers are listed', async () => {
      await section(p, 'workers');
      await waitText(p, '.card', new RegExp(`${SITE}/sw\\.js`));
      assert.match(await text(p, '.card .pill'), /activ/);
      await clearToasts(p);
      await clickText(p, '.card .btn', 'Check for update');
      await waitToast(p, /Checked for an update/);
    });

    await t.step('files (OPFS): preview, edit, upload, delete, undo', async () => {
      await section(p, 'files');
      assert.equal((await p.$$('.row')).length, 7);
      await clickText(p, '.row .c-main', 'readme.txt');
      await p.waitForSelector('#fs-text');
      assert.equal(await p.$eval('#fs-text', (el) => el.value), 'Larder test file\nsecond line');
      await fill(p, '#fs-text', 'edited in larder');
      await saveDetail(p, /Saved readme\.txt/);
      const readOpfs = (pth) => tab.evaluate(async (x) => { let d = await navigator.storage.getDirectory(); const segs = x.split('/'); for (const s of segs.slice(0, -1)) d = await d.getDirectoryHandle(s); return (await (await d.getFileHandle(segs.pop())).getFile()).text(); }, pth);
      assert.equal(await readOpfs('notes/readme.txt'), 'edited in larder');
      await undoKey(p);
      assert.equal(await readOpfs('notes/readme.txt'), 'Larder test file\nsecond line');
      await closeDetail(p);
      const up = path.join(out, 'upload.txt');
      fs.writeFileSync(up, 'uploaded through larder');
      await clearToasts(p);
      await upload(p, 'input[data-testid="opfs-upload"]', up);
      await waitToast(p, /Uploaded 1 file/);
      await settle(p);
      assert.equal(await tab.evaluate(async () => { const d = await navigator.storage.getDirectory(); for await (const [n, h] of d.entries()) if (n === 'upload.txt') return (await h.getFile()).text(); const nd = await d.getDirectoryHandle('notes'); return (await (await nd.getFileHandle('upload.txt')).getFile()).text(); }), 'uploaded through larder');
      await undoKey(p);
      jsonEq((await dumpSite(tab)).opfs, dump0.opfs);
      await clearToasts(p);
      await clickText(p, '[data-view="files"] .toolbar .btn', 'New folder');
      await fill(p, '#prompt-input', 'e2e/made-here');
      await click(p, '.dialog footer .btn.primary');
      await waitToast(p, /Created folder e2e\/made-here/);
      await settle(p);
      assert.ok((await dumpSite(tab)).opfs.some((e) => e[0] === 'e2e/made-here' && e[1] === 'directory'));
      await undoKey(p);
      jsonEq((await dumpSite(tab)).opfs, dump0.opfs);
    });

    await t.step('find everywhere and the command palette', async () => {
      await blurInputs(p);
      await key(p, 'Mod+Shift+f');
      await p.waitForSelector('[data-view="find"]');
      await fill(p, '[data-view="find"] .search input', 'Oyelaran');
      await clickText(p, '[data-view="find"] .toolbar .btn', 'Find');
      await waitText(p, '[data-view="find"]', /Local storage/);
      await clickText(p, '[data-view="find"] .drow .dk', 'user');
      await p.waitForSelector('[data-view="local"]');
      await waitText(p, '.detail', /Ines Oyelaran/);
      await closeDetail(p);
      await blurInputs(p);
      await key(p, 'Mod+k');
      await p.waitForSelector('.palette input');
      await p.keyboard.type('expo');
      await waitText(p, '.palette .pi.cur', /Export site data/);
      await p.keyboard.press('Enter');
      await waitText(p, '.dialog > header h2', /Export localhost/);
      await p.keyboard.press('Escape');
      await blurInputs(p);
      await key(p, '3');
      await p.waitForSelector('[data-view="session"]');
      await key(p, '1');
      await p.waitForSelector('[data-view="cookies"]');
      await key(p, '?');
      await waitText(p, '.dialog > header h2', /Keyboard shortcuts/);
      await p.keyboard.press('Escape');
    });

    await t.step('pins keep items through a clear', async () => {
      await section(p, 'local');
      await row(p, 'theme');
      await clearToasts(p);
      await click(p, '.detail footer .btn[title^="Pin"]');
      await waitToast(p, /Pinned 1 item/);
      await closeDetail(p);
      assert.deepEqual(await state(p, 's.pins.local'), ['theme']);
    });

    await t.step('export everything to one file', async () => {
      await clearToasts(p);
      await topBtn(p, 'Export');
      await waitText(p, '.dialog > header h2', /Export localhost/);
      const checked = await p.$$eval('.dialog .typerow', (els) => els.map((e) => [e.dataset.type, e.getAttribute('aria-checked')]));
      assert.deepEqual(checked.map((c) => c[1]), Array(7).fill('true'), JSON.stringify(checked));
      await click(p, '.dialog footer .btn.primary');
      await waitToast(p, /Exported larder-localhost/, 60000);
      // The name Larder asks for; headless Chrome's download override names files by id instead.
      assert.match(await state(p, 's.lastExport.name'), /^larder-localhost-\d{8}-\d{6}\.json$/);
      exportFile = await waitDownload(b.downloads, /\.json$/);
      const bundle = JSON.parse(fs.readFileSync(exportFile, 'utf8'));
      const { errors } = validateBundle(bundle);
      assert.deepEqual(errors, []);
      assert.equal(bundle.format, 'larder.site-data');
      assert.equal(bundle.generator.browser, name);
      assert.equal(bundle.source.origin, SITE);
      assert.equal(bundle.data.cookies.length, cookies0.length);
      assert.equal(bundle.data.localStorage.length, 8);
      assert.equal(bundle.data.sessionStorage.length, 2);
      assert.deepEqual(bundle.data.indexedDB.map((d) => d.name).sort(), ['keys-db', 'keyval-store', 'northwind-app']);
      assert.deepEqual(bundle.data.cacheStorage.map((c) => [c.name, c.entries.length]).sort(), [['api-cache', 3], ['empty-cache', 0], ['static-v1', 4]]);
      assert.equal(bundle.data.serviceWorkers.length, 1);
      assert.equal(bundle.data.files.length, 7);
      assert.ok(bundle.data.cacheStorage.find((c) => c.name === 'api-cache').entries.some((e) => e.response.body && e.response.body.opaque), 'opaque response is recorded as opaque');
      assert.ok(JSON.stringify(bundle.data.indexedDB).includes('"$t":"unsupported"'), 'non-extractable key is recorded as unsupported');
      fs.copyFileSync(exportFile, path.join(out, 'export.json'));
      exportFile = path.join(out, 'export.json');
      fs.writeFileSync(path.join(out, 'expected-dump.json'), JSON.stringify(expectedAfterImport(dump0), null, 1));
      fs.writeFileSync(path.join(out, 'cookies.json'), JSON.stringify(cookies0, null, 1));
      t.note('export file', `${path.basename(exportFile)}, ${(fs.statSync(exportFile).size / 1024).toFixed(0)} kB`);
    });

    await t.step('export compressed (.json.gz) holds the same data', async () => {
      await topBtn(p, 'Export');
      await clickText(p, '.dialog .switch', 'Compress');
      await click(p, '.dialog footer .btn.primary');
      await p.waitForFunction(() => /\.json\.gz$/.test(globalThis.__larder.get().lastExport.name), { timeout: 60000 });
      const gz = await waitDownload(b.downloads, /\.gz$/);
      const a = JSON.parse(zlib.gunzipSync(fs.readFileSync(gz)).toString('utf8'));
      const plain = JSON.parse(fs.readFileSync(exportFile, 'utf8'));
      jsonEq(a.data.localStorage, plain.data.localStorage);
      jsonEq(a.data.indexedDB, plain.data.indexedDB);
      jsonEq(a.data.files, plain.data.files);
      await L(p, () => globalThis.__larder.actions.changeSettings({ gzip: false }));
      fs.copyFileSync(gz, path.join(out, 'export.json.gz'));
    });

    await t.step('clear all site data keeps the pinned key, then clears it too', async () => {
      await clearToasts(p);
      await topBtn(p, 'Clear…');
      await waitText(p, '.dialog > header h2', /Clear site data/);
      await waitText(p, '.dialog', /Keep 1 pinned item/);
      await click(p, '.dialog footer .btn.danger.solid');
      await waitToast(p, /Cleared 7 types/, 60000);
      await settle(p);
      let d = await dumpSite(tab);
      jsonEq(d.localStorage, [['theme', 'dark']], 'only the pinned key survives');
      jsonEq({ ...d, localStorage: [] }, EMPTY);
      assert.equal((await liveCookies(p)).length, 0);
      await L(p, () => globalThis.__larder.actions.togglePin('local', ['theme'], false));
      await clearToasts(p);
      await topBtn(p, 'Clear…');
      await click(p, '.dialog footer .btn.danger.solid');
      await waitToast(p, /Cleared 7 types/, 60000);
      await settle(p);
      d = await dumpSite(tab);
      jsonEq(d, EMPTY);
      const counts = await p.$$eval('.shelf .ticket .ct', (els) => els.map((e) => e.textContent));
      assert.deepEqual(counts, ['0', '0', '0', '0', '0', '0', '0']);
      // unregistering workers keeps no undo copy, so its message must not offer Undo (which would revert the clear above instead)
      await clearToasts(p);
      await L(p, () => globalThis.__larder.actions.clearNow({ types: ['workers'], keepPins: false, reload: false }));
      await waitToast(p, /Cleared 1 type of site data/);
      assert.deepEqual(await p.$$eval('.toast', (els) => els.map((e) => Array.from(e.querySelectorAll('.btn')).map((x) => x.textContent.trim()).filter(Boolean))), [[]], 'no Undo button');
      await clearToasts(p);
    });

    await t.step('import the file: validate, preview, replace, report', async () => {
      await topBtn(p, 'Import');
      await p.waitForSelector('.dialog .dropzone');
      await upload(p, 'input[data-testid="import-file"]', exportFile);
      await waitText(p, '.dialog', /is a valid Larder file, exported from/);
      await p.waitForFunction(() => !/comparing…/.test(document.querySelector('.dialog').textContent), { timeout: 60000 });
      const preview = await p.$$eval('.dialog .typerow', (els) => Object.fromEntries(els.map((e) => [e.dataset.type, e.textContent.replace(/\s+/g, ' ')])));
      assert.match(preview.cookies, new RegExp(`\\+${cookies0.length} new`));
      assert.match(preview.local, /\+8 new/);
      assert.match(preview.idb, /3 databases/);
      assert.match(preview.cache, /3 caches, 7 responses/);
      assert.match(preview.workers, /Not imported/);
      await clickText(p, '.dialog .seg button', 'Replace', { exact: true });
      await click(p, '.dialog footer .btn:last-child');
      // what the browser will not hand out is left out and listed, which is not a failed import
      await waitText(p, '.dialog > header h2', /Import finished/, 120000);
      await settle(p);
      assert.match(await text(p, '.dialog .note.ok'), /items applied.*2 items could not be written and are listed below/);
      const report = await text(p, '.dialog .report');
      assert.match(report, /not extractable/, 'the report names the key that could not be exported');
      assert.match(report, /opaque/, 'the report names the opaque response');
      const states = await p.$$eval('.dialog .rline', (els) => Object.fromEntries(els.map((e) => [e.dataset.type, e.dataset.state])));
      assert.deepEqual(states, { cookies: 'ok', local: 'ok', session: 'ok', idb: 'warn', cache: 'warn', files: 'ok' });
      await clickText(p, '.dialog footer .btn', 'Done');
    });

    await t.step('after import every data type is back exactly as exported', async () => {
      const d = await dumpSite(tab);
      const want = expectedAfterImport(dump0);
      for (const k of ['localStorage', 'sessionStorage', 'idb', 'caches', 'sw', 'opfs', 'cookie']) jsonEq(d[k], want[k], k);
      jsonEq(cookieSigs(await liveCookies(p)), cookies0, 'cookies, including HttpOnly, Secure, partitioned and expiry');
      // the auto-increment key generator continues where it left off
      const next = await tab.evaluate(() => new Promise((res) => { const r = indexedDB.open('northwind-app'); r.onsuccess = () => { const tx = r.result.transaction('drafts', 'readwrite'); const q = tx.objectStore('drafts').add('probe'); q.onsuccess = () => { const k = q.result; tx.objectStore('drafts').delete(k); tx.oncomplete = () => { r.result.close(); res(k); }; }; }; }));
      assert.ok(next >= 5, `next generated key is ${next}`);
    });

    await t.step('one undo reverts the whole import; redo brings it back', async () => {
      await undoKey(p, /Undid: Import/);
      const d = await dumpSite(tab);
      jsonEq({ ...d, sw: [] }, EMPTY);
      assert.equal((await liveCookies(p)).length, 0);
      await redoKey(p);
      const want = expectedAfterImport(dump0);
      const d2 = await dumpSite(tab);
      for (const k of ['localStorage', 'sessionStorage', 'idb', 'caches', 'opfs']) jsonEq(d2[k], want[k], k);
      jsonEq(cookieSigs(await liveCookies(p)), cookies0);
    });

    await t.step('merge import adds and overwrites but removes nothing', async () => {
      await tab.evaluate(() => { localStorage.setItem('only_on_site', 'stays'); localStorage.setItem('theme', 'changed'); });
      await importFile(p, exportFile, { mode: 'Merge' });
      await clickText(p, '.dialog footer .btn', 'Done');
      assert.equal(await tab.evaluate(() => localStorage.getItem('only_on_site')), 'stays');
      assert.equal(await tab.evaluate(() => localStorage.getItem('theme')), 'dark');
      await tab.evaluate(() => localStorage.removeItem('only_on_site'));
    });

    await t.step('a compressed export (.json.gz) imports too', async () => {
      await tab.evaluate(() => localStorage.setItem('theme', 'before gzip import'));
      await importFile(p, path.join(out, 'export.json.gz'), { mode: 'Merge' });
      await clickText(p, '.dialog footer .btn', 'Done');
      assert.equal(await tab.evaluate(() => localStorage.getItem('theme')), 'dark');
    });

    await t.step('snapshots: save, change the site, compare, switch back', async () => {
      await section(p, 'snapshots');
      await clickText(p, '[data-view="snapshots"] .toolbar .btn', 'Save state');
      await fill(p, '#snap-name', 'Logged in');
      await clearToasts(p);
      await click(p, '.dialog footer .btn.primary');
      await waitToast(p, /Saved snapshot “Logged in”/, 60000);
      await p.waitForSelector('[data-snapshot="Logged in"]');
      assert.match(await text(p, '.statechip'), /Logged in/);
      await tab.evaluate(() => { localStorage.setItem('theme', 'light'); localStorage.removeItem('user'); localStorage.setItem('added_later', '1'); });
      await L(p, async () => { const { setCookie } = globalThis.__larder.core.cookiejar; const site = globalThis.__larder.get().site; await setCookie(site, { name: 'theme', value: 'light', domain: 'localhost', hostOnly: true, path: '/', secure: false, httpOnly: false, sameSite: 'unspecified', expires: Math.round(Date.now() / 1000) + 3600 }); });
      await clickText(p, '[data-snapshot="Logged in"] .btn', 'Compare');
      await waitText(p, '.diff', /Local storage/, 60000);
      const diff = await p.$$eval('.diff .drow', (els) => els.map((e) => `${e.querySelector('.sg').textContent} ${e.querySelector('.dk').textContent} ${e.querySelector('.dv').textContent}`));
      assert.ok(diff.some((l) => l.startsWith('~ theme') && l.includes('dark') && l.includes('light')), diff.join('\n'));
      assert.ok(diff.some((l) => l.startsWith('− user')), diff.join('\n'));
      assert.ok(diff.some((l) => l.startsWith('+ added_later')), diff.join('\n'));
      await clearToasts(p);
      await clickText(p, '[data-snapshot="Logged in"] .btn', 'Switch');
      await waitToast(p, /Switched to “Logged in”/, 120000);
      await settle(p);
      assert.deepEqual(await tab.evaluate(() => [localStorage.getItem('theme'), localStorage.getItem('user') !== null, localStorage.getItem('added_later')]), ['dark', true, null]);
      assert.equal((await liveCookies(p)).find((c) => c.name === 'theme').value, 'dark');
      await clickText(p, '[data-snapshot="Logged in"] .btn', 'Compare');
      await waitText(p, '[data-view="snapshots"]', /No differences/, 60000);
    });

    await t.step('snapshots: rename, duplicate, export, delete with undo, snapshot from a file', async () => {
      const more = (name2) => click(p, `[data-snapshot="${name2}"] .btn[title^="More actions"]`);
      await more('Logged in');
      await menuItem(p, 'Duplicate');
      await p.waitForSelector('[data-snapshot="Logged in copy"]');
      await more('Logged in copy');
      await menuItem(p, 'Rename');
      await fill(p, '#prompt-input', 'Admin');
      await click(p, '.dialog footer .btn.primary');
      await p.waitForSelector('[data-snapshot="Admin"]');
      const before = new Set(fs.readdirSync(b.downloads));
      await clearToasts(p);
      await more('Admin');
      await menuItem(p, 'Export to file');
      await waitToast(p, /Exported larder-localhost-Admin-/);
      const file = await waitDownload(b.downloads, { test: (f) => !before.has(f) && /\.json$/.test(f) });
      assert.deepEqual(validateBundle(JSON.parse(fs.readFileSync(file, 'utf8'))).errors, []);
      await clearToasts(p);
      await more('Admin');
      await menuItem(p, 'Delete');
      await waitToast(p, /Deleted snapshot “Admin”/);
      assert.ok(!(await exists(p, '[data-snapshot="Admin"]')));
      await undoKey(p);
      await p.waitForSelector('[data-snapshot="Admin"]');
      await clickText(p, '[data-view="snapshots"] .toolbar .btn', 'From file');
      await upload(p, 'input[data-testid="import-file"]', exportFile);
      await waitText(p, '.dialog', /is a valid Larder file/);
      await clearToasts(p);
      await clickText(p, '.dialog footer .btn', 'Save as snapshot');
      await waitToast(p, /Saved the file as snapshot/);
      assert.equal(await state(p, 's.snapshots.length'), 3);
    });

    await t.step('activity lists every change', async () => {
      await section(p, 'activity');
      const labels = await p.$$eval('.card h3', (els) => els.map((e) => e.textContent));
      assert.ok(labels.some((l) => /Switch to Logged in/.test(l)) && labels.some((l) => /Import export\.json/.test(l)) && labels.some((l) => /Clear site data/.test(l)), labels.join(' | '));
    });

    await t.step('invalid files are rejected with a clear reason', async () => {
      const bad = {
        'not-json.txt': ['just some words', /not a Larder file, cookie JSON, Netscape cookies\.txt or a Cookie header/],
        'broken.json': ['{"format": "larder.site-data", oops', /Not valid JSON/],
        'wrong-format.json': ['{"format":"something-else","data":{}}', /format: expected "larder\.site-data"/],
        'newer.json': ['{"format":"larder.site-data","version":99,"data":{}}', /format version 99/],
        'bad-structure.json': [JSON.stringify({ format: 'larder.site-data', version: 1, data: { cookies: [{ name: 5 }], indexedDB: [{ name: 'x', version: 1, stores: [{ name: 's', records: [{ key: 1, value: { $t: 'mystery' } }] }] }] } }), /data\.cookies\[0\]\.name: expected a string/],
        'truncated.json.gz': [fs.readFileSync(path.join(out, 'export.json.gz')).subarray(0, 200), /could not be decompressed/],
      };
      const before = JSON.stringify(await dumpSite(tab));
      await topBtn(p, 'Import');
      await p.waitForSelector('.dialog .dropzone');
      for (const [file, [content, re]] of Object.entries(bad)) {
        const f = path.join(out, file);
        fs.writeFileSync(f, content);
        await upload(p, 'input[data-testid="import-file"]', f);
        await waitText(p, '.dialog .note.bad', re);
        assert.match(await text(p, '.dialog .note.bad'), new RegExp(`${file.replace(/\./g, '\\.')} cannot be imported`));
        assert.ok(await exists(p, '.dialog .dropzone'), 'stays on the file step');
      }
      // the smallest valid file has no "source" or "generator" block; it must reach the preview, not break the dialog
      const bare = path.join(out, 'bare.json');
      fs.writeFileSync(bare, '{"format":"larder.site-data","version":1,"data":{"sessionStorage":[["bare_key","1"]]}}');
      await upload(p, 'input[data-testid="import-file"]', bare);
      await waitText(p, '.dialog', /bare\.json is a valid Larder file/);
      await p.waitForFunction(() => !/comparing…/.test(document.querySelector('.dialog').textContent), { timeout: 60000 });
      assert.match(await text(p, '.dialog .typerow[data-type="session"]'), /\+1 new/);
      await p.keyboard.press('Escape');
      assert.equal(JSON.stringify(await dumpSite(tab)), before, 'nothing was changed');
    });

    await t.step('cookies from other tools: Netscape file, pasted Cookie header', async () => {
      const f = path.join(out, 'cookies.txt');
      // a whole-browser cookies.txt: one line for this site, two for sites that are none of this import's business
      const exp = Math.round(Date.now() / 1000) + 3600;
      fs.writeFileSync(f, `# Netscape HTTP Cookie File\n#HttpOnly_localhost\tFALSE\t/\tFALSE\t${exp}\tfrom_netscape\tyes\n.bank.example\tTRUE\t/\tTRUE\t${exp}\tsession\tplanted\nshop.example\tFALSE\t/\tFALSE\t${exp}\tcart\t1\n`);
      await topBtn(p, 'Import');
      await upload(p, 'input[data-testid="import-file"]', f);
      await waitText(p, '.dialog', /is a valid Netscape cookies\.txt/);
      assert.match(await text(p, '.dialog [data-note="other-sites"]'), /2 cookies in this file belong to other sites \(bank\.example, shop\.example\) and will be left out\. Larder only writes cookies for localhost\./);
      await p.waitForFunction(() => !/comparing…/.test(document.querySelector('.dialog').textContent), { timeout: 60000 });
      assert.match(await text(p, '.dialog .typerow[data-type="cookies"]'), /\+1 new/, 'the preview counts only what will be written');
      await click(p, '.dialog footer .btn:last-child');
      await waitText(p, '.dialog > header h2', /Import finished/, 60000);
      await clickText(p, '.dialog footer .btn', 'Done');
      const c = (await liveCookies(p)).find((x) => x.name === 'from_netscape');
      assert.ok(c && c.httpOnly && c.value === 'yes');
      assert.deepEqual(await L(p, async () => { const a = globalThis.__larder.api; return [...(await a.cookies.getAll({ domain: 'bank.example' })), ...(await a.cookies.getAll({ domain: 'shop.example' }))].map((x) => x.name); }), [], 'nothing was written to the other sites');
      await undoKey(p, /Undid: Import cookies\.txt/);
      await topBtn(p, 'Import');
      await clickText(p, '.dialog .dropzone .btn', 'Paste text');
      await fill(p, '#imp-paste', 'Cookie: pasted_a=1; pasted_b=two');
      await clickText(p, '.dialog .btn', 'Read pasted text');
      await waitText(p, '.dialog', /is a valid Cookie header/);
      await click(p, '.dialog footer .btn:last-child');
      await waitText(p, '.dialog > header h2', /Import finished/, 60000);
      await clickText(p, '.dialog footer .btn', 'Done');
      assert.ok((await liveCookies(p)).some((x) => x.name === 'pasted_b' && x.value === 'two'));
      await undoKey(p, /Undid: Import pasted text/);
      assert.ok(!(await liveCookies(p)).some((x) => x.name === 'pasted_b'));
    });

    if (fs.existsSync(path.join(OUT, other, 'export.json'))) {
      await t.step(`cross-browser: a file exported from ${other} imports here`, async () => {
        const file = path.join(OUT, other, 'export.json');
        const want = JSON.parse(fs.readFileSync(path.join(OUT, other, 'expected-dump.json'), 'utf8'));
        const wantCookies = JSON.parse(fs.readFileSync(path.join(OUT, other, 'cookies.json'), 'utf8'));
        await clearToasts(p);
        await topBtn(p, 'Clear…');
        await click(p, '.dialog footer .btn.danger.solid');
        await waitToast(p, /Cleared 7 types/, 60000);
        await settle(p);
        jsonEq(await dumpSite(tab), EMPTY);
        await importFile(p, file, { mode: 'Replace', expectTitle: /Import finished/ });
        const report = await text(p, '.dialog .report');
        assert.match(report, /not extractable/);
        await clickText(p, '.dialog footer .btn', 'Done');
        const d = await dumpSite(tab);
        for (const k of ['localStorage', 'sessionStorage', 'idb', 'caches', 'sw', 'opfs']) jsonEq(d[k], want[k], `${k} from ${other}`);
        const got = cookieSigs(await liveCookies(p));
        jsonEq(got, wantCookies, `cookies from ${other}`);
      });
    } else t.note('cross-browser', `skipped: test/out/${other}/export.json does not exist yet`);

    if (wantShots) await t.step('screenshots of the finished UI', async () => { await screenshots(b, p, tab, name); });

    await t.step('restricted pages show a clear explanation', async () => {
      const blank = await b.browser.newPage();
      await blank.goto('about:blank');
      const p2 = await openApp(b, 'about:blank', { width: 420, height: 700 });
      assert.equal(await state(p2, 's.site.status'), 'restricted');
      assert.match(await text(p2, '.empty h3'), /keeps this page off limits/);
      assert.equal(await p2.$eval('.top .btn.danger', (el) => el.disabled), true);
      if (wantShots) await shot(p2, path.join(ROOT, 'docs', 'screenshots', `${name}-restricted-narrow-light.png`));
      await p2.close();
      await blank.close();
    });

    await t.step('a strict CSP page works like any other', async () => {
      const csp = await openSite(b, '/csp');
      await csp.evaluate(() => localStorage.setItem('csp_key', 'set by the page'));
      const p3 = await openApp(b, `${SITE}/csp`, { width: 420, height: 700 });
      assert.equal(await state(p3, 's.agentError'), null);
      await section(p3, 'local');
      await row(p3, 'csp_key');
      await fill(p3, '#kv-value', 'edited under CSP');
      await saveDetail(p3, /Saved csp_key/);
      assert.equal(await csp.evaluate(() => localStorage.getItem('csp_key')), 'edited under CSP');
      await p3.close();
      await csp.close();
    });

    await t.step('a sub-domain page: parent-domain cookies on Path=/api are listed, cleared and restored; other sub-domains are left alone', async () => {
      // The reported case: the app is on a sub-domain, its session cookies are on the parent domain with
      // Path=/api, HttpOnly, Secure, SameSite=Strict. The browser never sends them to the page itself.
      const HOST = `http://app.shop.localhost:${PORT}`;
      const strict = { domain: '.shop.localhost', hostOnly: false, path: '/api', secure: true, httpOnly: true, sameSite: 'strict' };
      const sessions = ['app_session', 'session', 'staging_session'];
      const sibling = { name: 'api_only', value: '1', domain: 'api.shop.localhost', hostOnly: true, path: '/', secure: false, httpOnly: false, sameSite: 'lax', expires: null };
      const tab2 = await b.browser.newPage();
      await tab2.goto(`${HOST}/`, { waitUntil: 'load' });
      const p2 = await openApp(b, HOST, { width: 590, height: 800 });
      const listed = () => state(p2, 's.cookies.items.map((c) => c.name).sort()');
      const ticket = () => text(p2, '.shelf .ticket[data-section="cookies"] .ct');
      const snap = async (screen) => { if (!wantShots) return; await sleep(1600); for (const theme of ['light', 'dark']) { await L(p2, (t) => globalThis.__larder.actions.changeSettings({ theme: t }), theme); await sleep(150); await shot(p2, path.join(ROOT, 'docs', 'screenshots', `${name}-${screen}-narrow-${theme}.png`)); } await L(p2, () => globalThis.__larder.actions.changeSettings({ theme: 'light' })); }; // after the changed-row highlight fades
      const put = (list) => L(p2, async (cs) => { const { setCookie } = globalThis.__larder.core.cookiejar; const site = globalThis.__larder.get().site; const now = Math.round(Date.now() / 1000); for (const c of cs) await setCookie(site, c.expires === null ? c : { ...c, expires: now + 86400 }); await globalThis.__larder.actions.refreshAll(); }, list);
      try {
        assert.deepEqual(await state(p2, '[s.site.host, s.site.registrable, s.site.status]'), ['app.shop.localhost', 'shop.localhost', 'ready']);
        // 1. nothing for this host, one cookie on another sub-domain: the empty state says so and leads there
        await put([sibling]);
        await clickText(p2, '.toolbar .seg button', 'Host', { exact: true });
        await settle(p2);
        assert.deepEqual([await listed(), await ticket(), await state(p2, 's.cookies.elsewhere')], [[], '0', 1]);
        assert.equal(await text(p2, '.empty h3'), 'No cookies for this host');
        assert.match(await text(p2, '.empty p'), /Nothing applies to app\.shop\.localhost, but 1 cookie is stored elsewhere on shop\.localhost\./);
        await snap('cookies-elsewhere');
        await click(p2, '.empty [data-action="show-site"]');
        await settle(p2);
        assert.deepEqual([await state(p2, 's.scope'), await listed(), await ticket()], ['site', ['api_only'], '1']);
        // 2. the session cookies appear under Host, which is what a fresh install shows
        await clickText(p2, '.toolbar .seg button', 'Host', { exact: true });
        await settle(p2);
        await put(sessions.map((n) => ({ ...strict, name: n, value: `v_${n}` })));
        await settle(p2);
        assert.deepEqual([await listed(), await ticket(), await state(p2, 's.cookies.elsewhere')], [sessions, '3', 1]);
        assert.deepEqual(await p2.$$eval('.row .c-main', (els) => els.map((e) => e.textContent.trim()).sort()), sessions, 'the three rows are on screen');
        const sent = await L(p2, async () => { const l = globalThis.__larder; const s = l.get().site; return (await l.api.cookies.getAll({ url: s.url, storeId: s.storeId })).map((c) => c.name); });
        assert.deepEqual(sent, [], 'none of them is sent to the page URL, which is why a URL-based list showed nothing');
        const one = (await state(p2, 's.cookies.items')).find((c) => c.name === 'session');
        assert.deepEqual([one.domain, one.path, one.secure, one.httpOnly, one.sameSite, one.hostOnly], ['.shop.localhost', '/api', true, true, 'strict', false]);
        // the narrow list has no Domain or Path column: each row says where its cookie applies
        assert.deepEqual(await p2.$$eval('.row .where', (els) => els.filter((e) => e.offsetParent && e.getBoundingClientRect().width > 20).map((e) => e.dataset.where)), ['.shop.localhost/api', '.shop.localhost/api', '.shop.localhost/api']);
        await snap('cookies-host');
        // the section strip: more than fits, so it says so, moves with a plain mouse wheel, and keeps the chosen section in sight
        const strip = () => p2.evaluate(() => { const sh = document.querySelector('.shelf'); const cur = sh.querySelector('[aria-current="true"]').getBoundingClientRect(); const box = sh.getBoundingClientRect(); return { left: Math.round(sh.scrollLeft), nav: Array.from(document.querySelectorAll('.shelfnav')).map((n) => n.classList[1]).join(), curInView: cur.left >= box.left - 1 && cur.right <= box.right + 1, overflows: sh.scrollWidth > sh.clientWidth }; });
        assert.deepEqual(await strip(), { left: 0, nav: 'r', curInView: true, overflows: true });
        await blurInputs(p2);
        await key(p2, '7'); // Files is scrolled out of sight at this width
        await p2.waitForSelector('[data-view="files"]');
        await sleep(150);
        let st = await strip();
        assert.deepEqual([st.curInView, st.nav, st.left > 0], [true, 'l,r', true], JSON.stringify(st));
        const at = await (await p2.$('.shelf')).boundingBox();
        await p2.mouse.move(at.x + 120, at.y + at.height / 2);
        await p2.mouse.wheel({ deltaY: -2000 });
        await sleep(150);
        st = await strip();
        assert.deepEqual([st.left, st.nav], [0, 'r'], 'a vertical wheel moves the strip sideways');
        await click(p2, '.shelfnav.r');
        await p2.waitForFunction(() => document.querySelector('.shelf').scrollLeft > 100, { timeout: 5000 });
        await key(p2, '1');
        await p2.waitForSelector('[data-view="cookies"]');
        await sleep(150);
        assert.equal((await strip()).curInView, true);
        // 3. clear removes them (they used to be left behind) and keeps the other sub-domain's cookie
        await clearToasts(p2);
        await topBtn(p2, 'Clear…');
        await waitText(p2, '.dialog', /Every cookie that applies to app\.shop\.localhost/);
        await waitText(p2, '.dialog', /3 cookies/);
        await click(p2, '.dialog footer .btn.danger.solid');
        await waitToast(p2, /Cleared/, 60000);
        await settle(p2);
        assert.deepEqual([await listed(), await state(p2, 's.cookies.elsewhere')], [[], 1]);
        // 4. undo puts all three back with their attributes
        await undoKey(p2);
        assert.deepEqual(await listed(), sessions);
        const back = (await state(p2, 's.cookies.items')).find((c) => c.name === 'session');
        assert.deepEqual([back.value, back.domain, back.path, back.secure, back.httpOnly, back.sameSite], ['v_session', '.shop.localhost', '/api', true, true, 'strict']);
        // 5. two cookies called sid: an older one on the parent domain and a Secure one on this host. The browser's
        //    remove() would take the parent first; deleting ours must leave the parent in place.
        await put([{ name: 'sid', value: 'parent', domain: '.shop.localhost', hostOnly: false, path: '/', secure: false, httpOnly: false, sameSite: 'lax' }]);
        await put([{ name: 'sid', value: 'mine', domain: 'app.shop.localhost', hostOnly: true, path: '/', secure: true, httpOnly: false, sameSite: 'lax' }]);
        await settle(p2);
        const sids = async () => (await state(p2, 's.cookies.items')).filter((c) => c.name === 'sid').map((c) => `${c.domain}=${c.value}`).sort();
        assert.deepEqual(await sids(), ['.shop.localhost=parent', 'app.shop.localhost=mine']);
        const mine = (await state(p2, 's.cookies.items')).find((c) => c.name === 'sid' && c.hostOnly);
        await clearToasts(p2);
        await L(p2, (c) => { globalThis.__larder.actions.deleteCookies([c]); }, mine);
        await waitToast(p2, /Deleted sid/);
        await settle(p2);
        assert.deepEqual(await sids(), ['.shop.localhost=parent'], 'only the one that was asked for is gone');
        await undoKey(p2);
        assert.deepEqual(await sids(), ['.shop.localhost=parent', 'app.shop.localhost=mine']);

        // 6. take this session to another host, as from staging to a local server: export here, import into localhost.
        //    localhost cannot hold a domain cookie, so ".shop.localhost" has to arrive as host-only "localhost".
        const exported = await L(p2, async () => { const l = globalThis.__larder; return JSON.stringify((await l.core.transfer.buildBundle(l.actions.ctx(), ['cookies'])).bundle); });
        assert.equal(JSON.parse(exported).source.cookieScope, 'host', 'the file records what it covers');
        const carry = path.join(out, 'from-subdomain.json');
        fs.writeFileSync(carry, exported);
        await front(p);
        // identity and attributes exactly; expiry to within two seconds (a cookie that is written again loses its sub-second part)
        const facts = (list) => list.map((c) => ({ id: [c.name, c.value, c.domain, c.path, c.secure, c.httpOnly, c.sameSite, c.hostOnly, c.partitionKey ? c.partitionKey.topLevelSite : ''].join(' | '), expires: c.expires })).sort((a, b) => (a.id < b.id ? -1 : 1));
        const cookiesWere = facts(await liveCookies(p));
        for (const round of [1, 2]) { // twice: the second Replace must recognise the cookies it wrote the first time
          await topBtn(p, 'Import');
          await upload(p, 'input[data-testid="import-file"]', carry);
          await waitText(p, '.dialog', /This file comes from app\.shop\.localhost\. Cookie domains will be rewritten to this site\./);
          await p.waitForFunction(() => !/comparing…/.test(document.querySelector('.dialog').textContent), { timeout: 60000 });
          await clickText(p, '.dialog .seg button', 'Replace', { exact: true });
          await click(p, '.dialog footer .btn:last-child');
          await waitText(p, '.dialog > header h2', /Import finished/, 60000);
          await clickText(p, '.dialog footer .btn', 'Done');
          await settle(p);
          // (the originals on .shop.localhost are still there and, being sub-domains of localhost, are listed under Site too)
          const got = (await liveCookies(p)).filter((c) => sessions.includes(c.name) && !c.domain.includes('shop')).map((c) => [c.name, c.domain, c.hostOnly, c.path, c.httpOnly, c.sameSite]);
          assert.deepEqual(got.sort(), sessions.map((n) => [n, 'localhost', true, '/api', true, 'strict']), `after import ${round}`);
        }
        await undoKey(p, /Undid: Import from-subdomain\.json/);
        await undoKey(p, /Undid: Import from-subdomain\.json/);
        const cookiesNow = facts(await liveCookies(p));
        assert.deepEqual(cookiesNow.map((c) => c.id), cookiesWere.map((c) => c.id), 'two undos put localhost back as it was');
        assert.ok(cookiesNow.every((c, i) => (c.expires == null) === (cookiesWere[i].expires == null) && (c.expires == null || Math.abs(c.expires - cookiesWere[i].expires) <= 2)), 'with the same expiry times');
      } finally {
        // *.localhost cookies are part of the "site" of the main test page: leave none behind
        await L(p2, async (cs) => { const l = globalThis.__larder; const site = l.get().site; for (const c of cs) { try { await l.core.cookiejar.removeCookie(site, c); } catch { /* already gone */ } } await l.actions.setScope('site'); }, [sibling, ...sessions.map((n) => ({ ...strict, name: n })), { name: 'sid', domain: '.shop.localhost', hostOnly: false, path: '/' }, { name: 'sid', domain: 'app.shop.localhost', hostOnly: true, path: '/' }]).catch(() => {});
        await p2.close();
        await tab2.close();
      }
      const left = await L(p, async () => (await globalThis.__larder.api.cookies.getAll({ domain: 'shop.localhost' })).map((c) => c.name));
      assert.deepEqual(left, [], 'cleanup removed every test cookie');
    });

    await t.step('a database the page holds open: delete finishes on reload; import retries with a reload', async () => {
      const held = await openSite(b, '/blocked');
      await held.waitForFunction(() => document.title === 'holding');
      const p4 = await openApp(b, `${SITE}/blocked`, { width: 1100, height: 760 });
      await section(p4, 'idb');
      await clickText(p4, '.subnav .tn.l2', 'things');
      await settle(p4);
      await click(p4, '[data-view="idb"] .toolbar .btn.primary');
      await fill(p4, '#rec-value', '{"id":2,"name":"added by larder"}');
      await saveDetail(p4, /Saved record/);
      assert.equal((await p4.$$('.row')).length, 2);
      await clearToasts(p4);
      await clickText(p4, '[data-view="idb"] .toolbar .btn', 'Schema');
      await menuItem(p4, 'Delete database held-db');
      await waitToast(p4, /disappears when the tab reloads/);
      const count = () => held.evaluate(() => new Promise((res) => { const q = window.__held.transaction('things').objectStore('things').count(); q.onsuccess = () => res(q.result); }));
      assert.equal(await count(), 0, 'emptied straight away');
      await mark(held);
      await clickText(p4, '.toast .btn', 'Reload tab');
      await waitFresh(held, 'holding');
      await settle(p4, 800);
      assert.equal(await count(), 1, 'the page starts from a fresh database after the reload');
      // import a different structure for the same database
      const f = path.join(out, 'held.json');
      fs.writeFileSync(f, JSON.stringify({ format: 'larder.site-data', version: 1, exportedAt: new Date().toISOString(), generator: { name: 'test' }, source: { url: `${SITE}/blocked`, origin: SITE, host: 'localhost', title: '' }, data: { indexedDB: [{ name: 'held-db', version: 1, stores: [{ name: 'things', keyPath: 'id', autoIncrement: false, indexes: [{ name: 'by_name', keyPath: 'name', unique: false, multiEntry: false }], records: [{ key: 7, value: { id: 7, name: 'from the file', when: { $t: 'date', v: 1 } } }] }, { name: 'extra', keyPath: null, autoIncrement: true, indexes: [], records: [{ key: 1, value: 'one' }] }] }] } }));
      await topBtn(p4, 'Import');
      await upload(p4, 'input[data-testid="import-file"]', f);
      await waitText(p4, '.dialog', /is a valid Larder file/);
      await p4.waitForFunction(() => !/comparing…/.test(document.querySelector('.dialog').textContent), { timeout: 30000 });
      await clickText(p4, '.dialog .seg button', 'Replace', { exact: true });
      await clickText(p4, '.dialog .switch', 'Reload the tab when done'); // turn the automatic reload off to see the report first
      await click(p4, '.dialog footer .btn:last-child');
      await waitText(p4, '.dialog > header h2', /Imported with problems/, 60000);
      await waitText(p4, '.dialog', /could not be replaced because the page holds it open/);
      await mark(held);
      await clickText(p4, '.dialog .note .btn', 'Reload tab and retry');
      await p4.waitForFunction(() => !document.querySelector('.dialog .note.warn'), { timeout: 60000 });
      await waitFresh(held, 'holding');
      const after = await held.evaluate(() => window.dump().then((d) => d.idb.find((x) => x.name === 'held-db')));
      assert.deepEqual(after.stores.map((s) => s.name), ['extra', 'things']);
      assert.deepEqual(after.stores.find((s) => s.name === 'things').indexes, ['by_name|"name"|false|false']);
      // the page writes its own record 1 on every load; the file's record 7 must be there with its Date intact
      assert.deepEqual(after.stores.find((s) => s.name === 'things').records.filter((r) => r[0] === 'num(7)'), [['num(7)', '{"id":num(7),"name":str("from the file"),"when":Date(1)}']]);
      assert.deepEqual(after.stores.find((s) => s.name === 'extra').records, [['num(1)', 'str("one")']]);
      await clickText(p4, '.dialog footer .btn', 'Done');
      await p4.close();
      await held.close();
    });

    await t.step('a database the page holds open: Merge keeps live records, an unfinished Replace deletes nothing, undo of a delete gets the records back', async () => {
      const putOwn = (pg) => pg.evaluate(() => new Promise((res, rej) => { const tx = window.__held.transaction('things', 'readwrite'); tx.objectStore('things').put({ id: 99, name: 'mine' }); tx.oncomplete = () => res(); tx.onerror = () => rej(tx.error); }));
      const look = (pg, dbName) => pg.evaluate((n) => window.dump().then((d) => { const db = d.idb.find((x) => x.name === n); return db ? { version: db.version, stores: db.stores.map((x) => x.name), ids: (db.stores.find((x) => x.name === 'things') || { records: [] }).records.map((r) => r[0]) } : null; }), dbName);
      const file = (fname, db) => { const f = path.join(out, fname); fs.writeFileSync(f, JSON.stringify({ format: 'larder.site-data', version: 1, exportedAt: new Date().toISOString(), source: { host: 'localhost', origin: SITE }, data: { indexedDB: [db] } })); return f; };
      const things = (records, indexes = []) => ({ name: 'things', keyPath: 'id', autoIncrement: false, indexes, records });
      const holding = (pg) => pg.waitForFunction(() => document.title === 'holding', { timeout: 20000 });

      // 1. Merge that needs a new store, from a file that is ahead of the site. The page never lets go, so the
      //    store is added through a reload. The record only this browser has (99) must survive that.
      const holds = await openSite(b, '/holds');
      await holding(holds);
      await putOwn(holds);
      const p5 = await openApp(b, `${SITE}/holds`, { width: 590, height: 800 });
      await L(p5, () => globalThis.__larder.actions.changeSettings({ reloadAfterImport: true }));
      await mark(holds);
      await importFile(p5, file('held-merge.json', { name: 'held2', version: 2, stores: [things([{ key: 7, value: { id: 7, name: 'from the file' } }]), { name: 'tags', keyPath: null, autoIncrement: true, indexes: [], records: [{ key: 1, value: 'new' }] }] }), { mode: 'Merge' });
      await clickText(p5, '.dialog footer .btn', 'Done');
      await waitFresh(holds, 'holding');
      let now = await look(holds, 'held2');
      assert.deepEqual([now.version, now.stores, now.ids], [2, ['tags', 'things'], ['num(1)', 'num(7)', 'num(99)']], 'the store was added and nothing was deleted');
      // 2. Merge from a file that is not ahead: the version stays where the page expects it, and the extra store is left out and named
      await importFile(p5, file('held-merge-same.json', { name: 'held2', version: 2, stores: [things([{ key: 8, value: { id: 8, name: 'second file' } }]), { name: 'labels', keyPath: null, autoIncrement: true, indexes: [], records: [{ key: 1, value: 'x' }, { key: 2, value: 'y' }] }] }), { mode: 'Merge' });
      assert.match(await text(p5, '.dialog .report'), /held2 \/ labels.*not on the site, so its 2 records were left out/);
      await clickText(p5, '.dialog footer .btn', 'Done');
      now = await look(holds, 'held2');
      assert.deepEqual([now.version, now.stores, now.ids], [2, ['tags', 'things'], ['num(1)', 'num(7)', 'num(8)', 'num(99)']]);
      await p5.close();
      await holds.close();

      // 3. Replace with another structure, blocked by the page, and the retry not taken: no delete may be left waiting
      const held = await openSite(b, '/blocked');
      await holding(held);
      await putOwn(held);
      const was = await look(held, 'held-db'); // an earlier step left it with two stores and record 7
      assert.ok(was.ids.includes('num(99)'));
      const p6 = await openApp(b, `${SITE}/blocked`, { width: 590, height: 800 });
      await L(p6, () => globalThis.__larder.actions.changeSettings({ reloadAfterImport: false }));
      await importFile(p6, file('held-replace.json', { name: 'held-db', version: 1, stores: [things([{ key: 7, value: { id: 7, name: 'from the file' } }], [{ name: 'by_name', keyPath: 'name', unique: false, multiEntry: false }])] }), { mode: 'Replace', expectTitle: /Imported with problems/ });
      await waitText(p6, '.dialog', /could not be replaced because the page holds it open/);
      await clickText(p6, '.dialog footer .btn', 'Done');
      await held.reload({ waitUntil: 'load' });
      await holding(held);
      now = await look(held, 'held-db');
      assert.deepEqual(now, was, 'after a reload the database is as it was');

      // 4. Delete the database while the page holds it, then undo: the records come back through a reload,
      //    and the undo step is only used up because it worked
      await settle(p6, 400);
      await section(p6, 'idb');
      await clearToasts(p6);
      const undoSteps = () => state(p6, 's.log.filter((e) => e.kind === "undo").length');
      const stepsBefore = await undoSteps();
      await L(p6, () => { globalThis.__larder.actions.deleteDatabase('held-db'); });
      await waitToast(p6, /emptied now/);
      await settle(p6);
      assert.equal(await undoSteps(), stepsBefore + 1);
      await clearToasts(p6);
      await mark(held);
      await L(p6, () => { globalThis.__larder.actions.doUndo(); });
      await waitToast(p6, /Undid: Delete database held-db/, 60000);
      await waitFresh(held, 'holding');
      now = await look(held, 'held-db');
      assert.deepEqual(now, was, 'undo rebuilt the database with its records');
      assert.deepEqual([await state(p6, 's.log.filter((e) => e.kind === "redo").length'), await undoSteps()], [1, stepsBefore], 'the step moved from undo to redo');
      await L(p6, () => globalThis.__larder.actions.changeSettings({ reloadAfterImport: true }));
      await p6.close();
      await held.close();
    });

    await t.step('a reload that lands on another site: Larder follows it instead of showing the old one', async () => {
      const flip = await openSite(b, '/flip');
      await flip.evaluate(() => sessionStorage.setItem('flip_key', '1'));
      const pf = await openApp(b, `${SITE}/flip`, { width: 590, height: 800 });
      assert.equal(await state(pf, 's.site.host'), 'localhost');
      // the reload after this clear is answered with a redirect to 127.0.0.1, a different origin
      await L(pf, () => globalThis.__larder.actions.clearNow({ types: ['session'], keepPins: false, reload: true }));
      await pf.waitForFunction(() => { const s = globalThis.__larder.get(); return !s.busy && s.site.host === '127.0.0.1'; }, { timeout: 20000 });
      await settle(pf, 400);
      assert.match(flip.url(), /^http:\/\/127\.0\.0\.1:/);
      assert.equal(await text(pf, '.sitechip .host'), `127.0.0.1:${PORT}`);
      assert.deepEqual(await state(pf, '[s.site.origin, s.agentError, s.local.status === "error" || s.session.status === "error"]'), [`http://127.0.0.1:${PORT}`, null, false]);
      await pf.close();
      await flip.close();
    });

    await t.step('before destroying data it cannot copy, Larder asks; Cancel changes nothing', async () => {
      await front(p);
      await L(tab, () => { localStorage.setItem('ask_probe', 'x'.repeat(4000)); });
      const before = await tab.evaluate(() => localStorage.length);
      // a tiny budget stands in for a site that is too large to keep an undo copy of
      const start = () => L(p, () => { const l = globalThis.__larder; globalThis.__asked = l.core.undo.mutate(l.actions.ctx({ undoBudget: 500 }), { label: 'Replace local storage', images: [{ kind: 'kv', area: 'local', mode: 'all', present: [['only', 'this']], absent: [] }] }).then((r) => ({ cancelled: !!r.cancelled, entry: !!r.entry })); });
      await start();
      await p.waitForSelector('.dialog [data-action="ask-confirm"]', { timeout: 15000 });
      assert.match(await text(p, '.dialog .asklist'), /is too large to keep an undo copy/);
      assert.equal(await p.evaluate(() => document.activeElement && document.activeElement.dataset.action), 'ask-cancel', 'the safe answer has the focus');
      await click(p, '.dialog [data-action="ask-cancel"]');
      assert.deepEqual(await L(p, () => globalThis.__asked), { cancelled: true, entry: false });
      assert.equal(await tab.evaluate(() => localStorage.length), before, 'nothing was touched');
      await start();
      await click(p, '.dialog [data-action="ask-confirm"]');
      assert.deepEqual(await L(p, () => globalThis.__asked), { cancelled: false, entry: true });
      assert.deepEqual(await tab.evaluate(() => Object.entries(localStorage)), [['only', 'this']]);
      await L(p, () => globalThis.__larder.actions.refreshAll());
      await settle(p);
    });

    await t.step('the page script refuses a tab that moved to another site; large records are read in small batches', async () => {
      const moved = await L(p, async () => { const l = globalThis.__larder; const s = l.get().site; try { await l.core.call({ tabId: s.tabId, origin: 'https://elsewhere.example' }, 'kv.apply', { area: 'local', clear: true }); return 'ran'; } catch (e) { return `${e.name}: ${e.message}`; } });
      assert.match(moved, /^Moved: This tab is now on http:\/\/localhost:\d+, not https:\/\/elsewhere\.example/);
      assert.deepEqual(await tab.evaluate(() => Object.entries(localStorage)), [['only', 'this']], 'and nothing was written');
      // 30 records of 300 kB: a page of 2 MB must come back in several calls, in order, without gaps or repeats
      await tab.evaluate(() => new Promise((res, rej) => { const r = indexedDB.open('big-records', 1); r.onupgradeneeded = () => { const os = r.result.createObjectStore('blobs', { keyPath: 'id' }); os.createIndex('by_rev', 'rev'); }; r.onsuccess = () => { const tx = r.result.transaction('blobs', 'readwrite'); for (let i = 0; i < 30; i++) tx.objectStore('blobs').put({ id: i, rev: 100 - i, body: String(i % 10).repeat(300000) }); tx.oncomplete = () => { r.result.close(); res(); }; tx.onerror = () => rej(tx.error); }; r.onerror = () => rej(r.error); }));
      const paged = await L(p, async () => { const l = globalThis.__larder; const s = l.get().site; const out = { ids: [], calls: 0, sizes: [], total: null }; let after; for (;;) { const r = await l.core.call(s, 'idb.read', { db: 'big-records', store: 'blobs', after, limit: 500, maxBytes: 2e6 }); out.calls++; out.total = r.total; out.sizes.push(r.records.length); for (const rec of r.records) out.ids.push(rec.value.id); if (r.done || !r.records.length) break; after = r.lastKey; } const byIndex = []; let offset = 0; for (;;) { const r = await l.core.call(s, 'idb.read', { db: 'big-records', store: 'blobs', index: 'by_rev', offset, limit: 500, maxBytes: 2e6 }); for (const rec of r.records) byIndex.push(rec.value.id); if (r.done || !r.records.length) break; offset = r.nextOffset; } return { ...out, byIndex }; });
      assert.deepEqual(paged.ids, Array.from({ length: 30 }, (_, i) => i));
      assert.deepEqual(paged.byIndex, Array.from({ length: 30 }, (_, i) => 29 - i), 'index order pages the same way');
      assert.equal(paged.total, 30);
      assert.ok(paged.calls >= 4 && Math.max(...paged.sizes) <= 8, `2 MB pages of 300 kB records: ${paged.sizes.join(',')}`);
      await L(p, () => globalThis.__larder.core.call(globalThis.__larder.get().site, 'idb.deleteDb', { name: 'big-records' }));
    });

    await t.step('no errors were logged by the extension pages', async () => {
      assert.deepEqual(p.__errors, []);
    });

  } catch (e) {
    console.error('suite aborted:', e);
    t.results.push({ name: 'suite aborted', ok: false, error: String(e && e.stack) });
  } finally {
    fs.writeFileSync(path.join(out, 'results.json'), JSON.stringify({ browser: b.version, at: new Date().toISOString(), results: t.results }, null, 1));
    await b.close();
  }
  return t.summary() + (t.results.some((r) => r.name === 'suite aborted') ? 1 : 0);
}

const site = await startSite();
let failed = 0;
try {
  const list = which === 'all' ? ['chrome', 'firefox', 'chrome'] : [which];
  for (const [i, name] of list.entries()) {
    if (which === 'all' && i === 2) console.log('\n(second Chrome run: imports the file Firefox just exported)');
    failed += await suite(name);
  }
} finally { site.kill(); }
console.log(failed ? `\nFAILED: ${failed} step(s)` : '\nALL PASSED');
process.exit(failed ? 1 : 0);
