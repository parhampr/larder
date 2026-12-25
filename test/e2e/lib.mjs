// Helpers for the end-to-end run: launch the installed Chrome / Firefox with the built extension
// in a throwaway profile, open the Larder page for a tab, and drive it.
import puppeteer from 'puppeteer-core';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
export const PORT = 8931;
export const SITE = `http://localhost:${PORT}`;
const CHROME = process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const FIREFOX = process.env.FIREFOX_PATH || '/Applications/Firefox.app/Contents/MacOS/firefox';
const FIREFOX_UUID = '0b6f4c1e-5a7d-4c1b-9e2f-6d3a8b7c9e10';
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export function startSite() {
  const child = spawn(process.execPath, [path.join(ROOT, 'test/site/server.mjs'), String(PORT)], { stdio: ['ignore', 'pipe', 'inherit'] });
  return new Promise((resolve, reject) => {
    child.stdout.on('data', (d) => { if (String(d).includes('test site on')) resolve(child); });
    child.on('exit', (code) => reject(new Error(`test site exited with ${code} (is port ${PORT} in use?)`)));
  });
}

/** Launch a browser with the extension. → {browser, base, name, downloads, close()} */
export async function launch(name, { headed = false, realDownloads = false } = {}) {
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), `larder-e2e-${name}-`));
  const downloads = fs.mkdtempSync(path.join(os.tmpdir(), `larder-dl-${name}-`));
  const ext = path.join(ROOT, 'dist', name);
  if (!fs.existsSync(path.join(ext, 'manifest.json'))) throw new Error(`dist/${name} is missing. Run "npm run build" first.`);
  let browser;
  let base;
  if (name === 'chrome') {
    if (realDownloads) {
      // let Chrome's own download code run (no DevTools override), saving into the temp folder
      fs.mkdirSync(path.join(profile, 'Default'), { recursive: true });
      fs.writeFileSync(path.join(profile, 'Default', 'Preferences'), JSON.stringify({ download: { default_directory: downloads, prompt_for_download: false, directory_upgrade: true }, profile: { default_content_setting_values: { automatic_downloads: 1 } } }));
    }
    browser = await puppeteer.launch({ executablePath: CHROME, headless: !headed, pipe: true, enableExtensions: true, userDataDir: profile, defaultViewport: null, args: ['--window-size=1320,900', '--no-first-run', '--no-default-browser-check'] });
    const installed = await browser.installExtension(ext);
    const id = typeof installed === 'string' ? installed : installed.id;
    launch.lastExtension = installed;
    base = `chrome-extension://${id}/`;
    if (!realDownloads) {
      const cdp = await browser.target().createCDPSession();
      await cdp.send('Browser.setDownloadBehavior', { behavior: 'allow', downloadPath: downloads, eventsEnabled: false });
    }
  } else {
    browser = await puppeteer.launch({
      browser: 'firefox', executablePath: FIREFOX, headless: !headed, userDataDir: profile, defaultViewport: null,
      env: { ...process.env, MOZ_REMOTE_ALLOW_SYSTEM_ACCESS: '1' },
      extraPrefsFirefox: {
        'extensions.webextensions.uuids': JSON.stringify({ 'larder@larder.local': FIREFOX_UUID }),
        'browser.download.dir': downloads, 'browser.download.folderList': 2, 'browser.download.useDownloadDir': true,
        'browser.download.manager.showWhenStarting': false, 'browser.download.alwaysOpenPanel': false,
        'browser.helperApps.neverAsk.saveToDisk': 'application/json,application/gzip,application/octet-stream,text/plain',
        'dom.serviceWorkers.testing.enabled': true,
      },
    });
    await browser.installExtension(ext);
    base = `moz-extension://${FIREFOX_UUID}/`;
  }
  const version = await browser.version();
  return {
    browser, base, name, downloads, version, extension: name === 'chrome' ? launch.lastExtension : null,
    async close() {
      try { await browser.close(); } catch { /* already gone */ }
      for (const dir of [profile, downloads]) { try { fs.rmSync(dir, { recursive: true, force: true }); } catch { /* temp dir cleanup is best effort */ } }
    },
  };
}

/** Open (or navigate) a site tab and wait for it to settle. */
export async function openSite(b, pathname = '/', page) {
  const p = page || await b.browser.newPage();
  await p.goto(SITE + pathname, { waitUntil: 'load' });
  return p;
}

async function gotoExt(page, url) {
  // Firefox swaps processes for extension pages, which Puppeteer reports as a navigation timeout.
  await page.goto(url, { timeout: 7000, waitUntil: 'domcontentloaded' }).catch(() => {});
  await page.waitForFunction(() => globalThis.__larder && globalThis.__larder.get().boot === 'ready', { timeout: 20000 });
}

/** Open the Larder page bound to the tab whose URL starts with `urlPrefix`. */
export async function openApp(b, urlPrefix, { width = 1280, height = 800, surface = 'tab', page, extra = '' } = {}) {
  const p = page || await b.browser.newPage();
  await p.setViewport({ width, height, deviceScaleFactor: 2 });
  p.__browser = b.name;
  if (!page) {
    p.__errors = [];
    p.on('pageerror', (e) => p.__errors.push(`pageerror: ${e.message}`));
    p.on('console', (m) => { if (m.type() === 'error') p.__errors.push(`console.error: ${m.text()}`); });
  }
  await gotoExt(p, `${b.base}app.html?surface=tab`);
  const tabId = await p.evaluate(async (prefix) => {
    const tabs = await globalThis.__larder.api.tabs.query({});
    const t = tabs.find((x) => (x.url || '').startsWith(prefix));
    return t ? t.id : null;
  }, urlPrefix);
  if (tabId == null) throw new Error(`no tab with a URL starting ${urlPrefix}`);
  await gotoExt(p, `${b.base}app.html?surface=${surface}&tab=${tabId}${extra}`);
  await settle(p);
  return p;
}

/** Wait until Larder is not busy and its first data has arrived. */
export async function settle(p, ms = 150) {
  await p.waitForFunction(() => { const s = globalThis.__larder.get(); return !s.busy && (s.site.status !== 'ready' || s.cookies.status !== 'idle'); }, { timeout: 60000 });
  await sleep(ms);
}

export const L = (p, fn, ...args) => p.evaluate(fn, ...args);
/**
 * For steps that make Larder reload a site tab. mark() tags the current document; waitFresh() waits
 * for a NEW document with the given title. It polls from here instead of using waitForFunction,
 * which either answers from the old document or loses its waiter when the page navigates under it.
 */
export async function mark(pg) { await pg.evaluate(() => { window.__stale = true; }); }
export async function waitFresh(pg, title, timeout = 20000) {
  const end = Date.now() + timeout;
  while (Date.now() < end) {
    const ok = await pg.evaluate((t) => !window.__stale && document.readyState === 'complete' && document.title === t, title).catch(() => false);
    if (ok) return;
    await sleep(100);
  }
  throw new Error(`the page did not reload to “${title}” within ${timeout} ms (now: ${await pg.title().catch(() => '?')})`);
}
/** Make a Larder page the active tab (through the tabs API: automation may not activate extension pages in Firefox). */
export async function front(p) {
  await p.evaluate(async () => { const api = globalThis.__larder.api; const t = await api.tabs.getCurrent(); if (t) await api.tabs.update(t.id, { active: true }); });
  await sleep(150);
}
export const state = (p, pick) => p.evaluate((code) => new Function('s', `return (${code})`)(globalThis.__larder.get()), pick);

export async function click(p, selector) {
  const el = await p.waitForSelector(selector, { timeout: 10000 });
  await el.click();
  return el;
}
/** Click the first element matching `selector` whose text content contains `text`. */
export async function clickText(p, selector, text, { exact = false } = {}) {
  const handle = await p.waitForFunction((sel, t, ex) => {
    const els = Array.from(document.querySelectorAll(sel));
    return els.find((el) => { const s = el.textContent.trim().replace(/\s+/g, ' '); return (ex ? s === t : s.includes(t)) && el.offsetParent !== null; }) || null;
  }, { timeout: 10000 }, selector, text, exact);
  await handle.asElement().click();
}
/** Set an input's value the way typing would (fires input events Preact listens to). */
export async function fill(p, selector, value) {
  await p.waitForSelector(selector, { timeout: 10000 });
  await p.evaluate((sel, v) => {
    const el = document.querySelector(sel);
    const proto = el.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : el.tagName === 'SELECT' ? HTMLSelectElement.prototype : HTMLInputElement.prototype;
    Object.getOwnPropertyDescriptor(proto, 'value').set.call(el, v);
    el.dispatchEvent(new Event('input', { bubbles: true }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
  }, selector, value);
}
/**
 * Give a file to an <input type=file>. Chrome: the real file-chooser path. Firefox: WebDriver BiDi
 * refuses input.setFiles on extension pages, so a real File object is placed on the input and the
 * same change event is fired.
 */
export async function upload(p, selector, filePath) {
  await p.waitForSelector(selector, { timeout: 10000 });
  if (p.__browser === 'chrome') { await (await p.$(selector)).uploadFile(filePath); return; }
  const b64 = fs.readFileSync(filePath).toString('base64');
  const type = /\.json$/.test(filePath) ? 'application/json' : /\.gz$/.test(filePath) ? 'application/gzip' : 'text/plain';
  await p.evaluate((sel, name, data, mime) => {
    const bytes = Uint8Array.from(atob(data), (c) => c.charCodeAt(0));
    const dt = new DataTransfer();
    dt.items.add(new File([bytes], name, { type: mime, lastModified: Date.now() }));
    const input = document.querySelector(sel);
    input.files = dt.files;
    input.dispatchEvent(new Event('change', { bubbles: true }));
  }, selector, path.basename(filePath), b64, type);
}
export const text = (p, selector) => p.$eval(selector, (el) => el.textContent.trim().replace(/\s+/g, ' ')).catch(() => null);
export const exists = (p, selector) => p.$(selector).then((h) => !!h);
export async function waitText(p, selector, re, timeout = 15000) {
  await p.waitForFunction((sel, src, flags) => { const el = document.querySelector(sel); return !!el && new RegExp(src, flags).test(el.textContent); }, { timeout }, selector, re.source, re.flags);
}
export const toasts = (p) => p.$$eval('.toast .tx', (els) => els.map((e) => e.textContent));
export async function waitToast(p, re, timeout = 30000) {
  try {
    await p.waitForFunction((src, flags) => Array.from(document.querySelectorAll('.toast .tx')).some((e) => new RegExp(src, flags).test(e.textContent)), { timeout }, re.source, re.flags);
  } catch (e) {
    // say what was on screen instead, so a failure explains itself
    const seen = await p.evaluate(() => ({ toasts: Array.from(document.querySelectorAll('.toast .tx')).map((x) => x.textContent), busy: globalThis.__larder.get().busy, dialog: (document.querySelector('.dialog > header h2') || {}).textContent || null })).catch(() => null);
    throw new Error(`no toast matching ${re} after ${timeout} ms; on screen: ${JSON.stringify(seen)}`);
  }
}
export async function clearToasts(p) { await L(p, () => globalThis.__larder.set({ toasts: [] })); }

export async function section(p, id) {
  await click(p, `[data-section="${id}"]`);
  await p.waitForSelector(`[data-view="${id}"]`, { timeout: 10000 });
  await p.waitForFunction((s) => { const st = globalThis.__larder.get()[s]; return !st || st.status === undefined || st.status === 'ready' || st.status === 'error'; }, { timeout: 20000 }, id);
  await sleep(120);
}
/** Click a list row by the exact text of its main cell. */
export async function row(p, mainText) {
  const handle = await p.waitForFunction((t) => Array.from(document.querySelectorAll('.row')).find((r) => { const m = r.querySelector('.c-main'); return m && m.textContent.trim() === t; }) || null, { timeout: 10000 }, mainText);
  await handle.asElement().click();
  await sleep(80);
}
export async function key(p, combo) {
  const parts = combo.split('+');
  const k = parts.pop();
  const mods = parts.map((m) => (m === 'Mod' ? (process.platform === 'darwin' ? 'Meta' : 'Control') : m));
  for (const m of mods) await p.keyboard.down(m);
  await p.keyboard.press(k);
  for (const m of mods.reverse()) await p.keyboard.up(m);
}
export async function blurInputs(p) { await p.evaluate(() => { if (document.activeElement && document.activeElement.blur) document.activeElement.blur(); document.body.focus(); }); }

export async function waitDownload(dir, re, timeout = 30000) {
  const end = Date.now() + timeout;
  while (Date.now() < end) {
    const hit = fs.readdirSync(dir).find((f) => re.test(f) && !/\.(part|crdownload)$/.test(f));
    if (hit) {
      const full = path.join(dir, hit);
      const a = fs.statSync(full).size;
      await sleep(250);
      if (a > 0 && fs.statSync(full).size === a && !fs.existsSync(`${full}.part`)) return full;
    }
    await sleep(150);
  }
  throw new Error(`no download matching ${re} in ${dir}: ${fs.readdirSync(dir).join(', ') || '(empty)'}`);
}

export async function shot(p, file) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  await p.screenshot({ path: file });
}

/** Cookies as comparable strings (expiry rounded: browsers store it with different precision). */
export const cookieSigs = (cookies) => cookies.map((c) => [c.name, c.value, c.domain, c.path, c.secure, c.httpOnly, c.sameSite, c.hostOnly, c.partitionKey ? c.partitionKey.topLevelSite : '', c.expires == null ? 'session' : Math.round(c.expires / 10)].join(' | ')).sort();
export const liveCookies = (p) => L(p, async () => { const s = globalThis.__larder.get(); return (await globalThis.__larder.core.cookiejar.listCookies(s.site, { scope: s.scope, embedded: s.embedded })).cookies; });

// ---------- tiny test reporter ----------
export function reporter(label) {
  const results = [];
  let failed = 0;
  return {
    results,
    async step(name, fn) {
      const t = Date.now();
      try {
        await fn();
        results.push({ name, ok: true, ms: Date.now() - t });
        console.log(`  ✓ ${name} (${Date.now() - t} ms)`);
        return true;
      } catch (e) {
        failed++;
        results.push({ name, ok: false, ms: Date.now() - t, error: String((e && e.stack) || e).split('\n').slice(0, 6).join('\n') });
        const where = String((e && e.stack) || '').split('\n').find((l) => /run\.mjs|shots\.mjs/.test(l));
        console.log(`  ✗ ${name}\n      ${String((e && e.message) || e).split('\n').join('\n      ')}${where ? `\n      ${where.trim()}` : ''}`);
        return false;
      }
    },
    note(name, detail) { results.push({ name, ok: true, note: detail }); console.log(`  · ${name}: ${detail}`); },
    summary() { console.log(`\n${label}: ${results.filter((r) => r.ok).length} passed, ${failed} failed`); return failed; },
  };
}
