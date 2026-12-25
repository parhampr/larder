// listCookies() against a stand-in for the browser's cookie store that filters the way Chrome and Firefox do.
import test from 'node:test';
import assert from 'node:assert/strict';
import { domainMatches } from '../../src/shared/cookies.js';

const bare = (d) => d.replace(/^\./, '');
const store = [];
/** cookies.getAll(): `url` keeps what the browser would send there (domain, path and Secure all checked); `domain` keeps that domain and its sub-domains. */
function getAll(details) {
  let out = store.slice();
  if (details.url) {
    const u = new URL(details.url);
    out = out.filter((c) => {
      const d = bare(c.domain);
      const host = c.hostOnly ? u.hostname === d : u.hostname === d || u.hostname.endsWith(`.${d}`);
      const path = u.pathname === c.path || (u.pathname.startsWith(c.path) && (c.path.endsWith('/') || u.pathname[c.path.length] === '/'));
      return host && path && (!c.secure || u.protocol === 'https:');
    });
  }
  if (details.domain) {
    const f = bare(details.domain);
    out = out.filter((c) => bare(c.domain) === f || bare(c.domain).endsWith(`.${f}`));
  }
  const pk = details.partitionKey;
  if (!pk) out = out.filter((c) => !c.partitionKey); // no key: unpartitioned only
  else if (pk.topLevelSite) out = out.filter((c) => c.partitionKey && c.partitionKey.topLevelSite === pk.topLevelSite);
  return Promise.resolve(out.map((c) => ({ ...c })));
}
let stamp = 0;
const sameCookie = (a, b) => a.name === b.name && a.domain === b.domain && a.path === b.path && ((a.partitionKey && a.partitionKey.topLevelSite) || '') === ((b.partitionKey && b.partitionKey.topLevelSite) || '');
/** cookies.set(): host-only unless a domain is given; replaces the cookie with the same name, domain, path and partition. */
function set(d) {
  const u = new URL(d.url);
  const c = { name: d.name || '', value: d.value || '', domain: d.domain ? `.${bare(d.domain)}` : u.hostname, hostOnly: !d.domain, path: d.path || '/', secure: !!d.secure, httpOnly: !!d.httpOnly, sameSite: d.sameSite || 'unspecified', session: d.expirationDate == null, storeId: '0', created: ++stamp };
  if (d.expirationDate != null) c.expirationDate = d.expirationDate;
  if (d.partitionKey && d.partitionKey.topLevelSite) c.partitionKey = d.partitionKey;
  const i = store.findIndex((x) => sameCookie(x, c));
  if (i >= 0) store.splice(i, 1);
  store.push(c);
  return Promise.resolve({ ...c });
}
/** cookies.remove(): takes only the FIRST cookie that matches the URL and name: longest path first, then oldest. Both browsers do this. */
async function remove(d) {
  const hits = (await getAll({ url: d.url, partitionKey: d.partitionKey || undefined })).filter((c) => c.name === d.name).sort((a, b) => b.path.length - a.path.length || a.created - b.created);
  if (!hits.length) return null;
  store.splice(store.findIndex((x) => sameCookie(x, hits[0])), 1);
  return { url: d.url, name: d.name };
}
globalThis.chrome = { cookies: { getAll, set, remove }, runtime: {} };
const { listCookies, removeCookie } = await import('../../src/core/cookiejar.js');
const { importImages, restoreImages, fileCookieScope } = await import('../../src/core/engine.js');

const mk = (name, domain, path = '/', extra = {}) => ({ name, value: `v_${name}`, domain, hostOnly: !domain.startsWith('.'), path, secure: false, httpOnly: false, sameSite: 'lax', session: true, storeId: '0', created: ++stamp, ...extra });
/** A cookie in Larder's file shape. */
const fileCookie = (name, domain, path = '/', extra = {}) => ({ name, value: `file_${name}`, domain, hostOnly: !domain.startsWith('.'), path, secure: false, httpOnly: false, sameSite: 'lax', expires: null, ...extra });
const live = () => store.map((c) => `${c.name}@${c.domain}${c.path}=${c.value}`).sort();
const site = (url, registrable) => { const u = new URL(url); return { url, host: u.hostname, origin: u.origin, registrable, topLevelSite: `${u.protocol}//${registrable}`, storeId: '0' }; };
const names = (r) => r.cookies.map((c) => c.name).sort();
const fill = (...cookies) => { store.length = 0; store.push(...cookies); };

test('host scope: a session cookie on the parent domain with Path=/api is listed for a page outside /api', async () => {
  // The case from the bug report: three HttpOnly, Secure, SameSite=Strict cookies on the parent domain, Path=/api.
  const strict = { secure: true, httpOnly: true, sameSite: 'strict', session: false, expirationDate: 1900000000 };
  fill(mk('app_session', '.shop.example', '/api', strict), mk('session', '.shop.example', '/api', strict), mk('staging_session', '.shop.example', '/api', strict));
  const s = site('https://app.shop.example/dashboard', 'shop.example');
  assert.deepEqual(await getAll({ url: s.url, partitionKey: {} }), [], 'the browser sends none of them to the page itself');
  const r = await listCookies(s, { scope: 'host' });
  assert.deepEqual(names(r), ['app_session', 'session', 'staging_session']);
  assert.equal(r.elsewhere, 0);
  assert.deepEqual(names(await listCookies(s)), ['app_session', 'session', 'staging_session'], 'host is the default scope');
  assert.deepEqual(names(await listCookies(s, { scope: 'page' })), ['app_session', 'session', 'staging_session'], 'the old name for the scope still works');
});

test('host scope: every path and Secure on an http page; other sub-domains only under site', async () => {
  fill(
    mk('root', 'app.shop.example'), mk('deep', 'app.shop.example', '/settings/billing'), mk('parent', '.shop.example', '/checkout'),
    mk('own_domain', '.app.shop.example', '/x'), mk('secure', 'app.shop.example', '/', { secure: true }),
    mk('sibling', 'api.shop.example'), mk('child', '.eu.app.shop.example'), mk('apex_only', 'shop.example'),
    mk('stranger', 'other.example'), mk('lookalike', '.op.example'),
  );
  const s = site('http://app.shop.example/', 'shop.example');
  const host = await listCookies(s, { scope: 'host' });
  assert.deepEqual(names(host), ['deep', 'own_domain', 'parent', 'root', 'secure']);
  assert.equal(host.elsewhere, 3, 'sibling, child and apex_only are on the site but do not apply to this host');
  const all = await listCookies(s, { scope: 'site' });
  assert.deepEqual(names(all), ['apex_only', 'child', 'deep', 'own_domain', 'parent', 'root', 'secure', 'sibling']);
  assert.equal(all.elsewhere, 0);
  // nothing for this host, some elsewhere: the empty state needs the count
  fill(mk('sibling', 'api.shop.example'), mk('child', '.eu.app.shop.example'));
  const none = await listCookies(s, { scope: 'host' });
  assert.deepEqual([names(none), none.elsewhere], [[], 2]);
});

test('host scope: localhost, IP addresses and a suffix list that disagrees', async () => {
  fill(mk('a', 'localhost', '/checkout'), mk('b', 'app.localhost'));
  const local = await listCookies(site('http://localhost:8931/', 'localhost'), { scope: 'host' });
  assert.deepEqual([names(local), local.elsewhere], [['a'], 1]);
  fill(mk('ip', '127.0.0.1', '/admin'));
  assert.deepEqual(names(await listCookies(site('http://127.0.0.1:8931/', '127.0.0.1'), { scope: 'host' })), ['ip']);
  // The browser accepts a cookie on a domain our list calls a public suffix: the URL query still finds it.
  fill(mk('wide', '.shop.example'));
  assert.deepEqual(names(await listCookies(site('https://app.shop.example/', 'app.shop.example'), { scope: 'host' })), ['wide']);
});

test('embedded: third-party cookies partitioned under the site are counted, and listed on request', async () => {
  const top = 'https://shop.example';
  fill(mk('mine', 'app.shop.example'), mk('widget', 'cdn.widgets.example', '/', { secure: true, partitionKey: { topLevelSite: top } }), mk('mine_chips', 'app.shop.example', '/api', { secure: true, partitionKey: { topLevelSite: top } }));
  const s = site('https://app.shop.example/', 'shop.example');
  const off = await listCookies(s, { scope: 'host' });
  assert.deepEqual([names(off), off.embeddedCount], [['mine', 'mine_chips'], 1]);
  const on = await listCookies(s, { scope: 'host', embedded: true });
  assert.deepEqual(names(on), ['mine', 'mine_chips', 'widget']);
  assert.equal(on.embeddedIds.size, 1);
});

test('domainMatches: host-only, domain cookies and look-alike suffixes', () => {
  const c = (domain) => ({ domain, hostOnly: !domain.startsWith('.') });
  assert.equal(domainMatches(c('app.shop.example'), 'app.shop.example'), true);
  assert.equal(domainMatches(c('shop.example'), 'app.shop.example'), false, 'host-only on the apex does not reach a sub-domain');
  assert.equal(domainMatches(c('.shop.example'), 'app.shop.example'), true);
  assert.equal(domainMatches(c('.shop.example'), 'shop.example'), true);
  assert.equal(domainMatches(c('.app.shop.example'), 'shop.example'), false, 'a sub-domain cookie does not reach the apex');
  assert.equal(domainMatches(c('.hop.example'), 'shop.example'), false, 'label boundaries count');
  assert.equal(domainMatches(c('.api.shop.example'), 'app.shop.example'), false);
});

test('removeCookie: a same-named cookie on the parent domain is not taken instead, and survives', async () => {
  // remove() would take the older parent cookie first. The https attempt must keep going until ours is gone.
  fill(mk('sessionid', '.shop.example', '/', { value: 'parent' }), mk('sessionid', 'app.shop.example', '/', { value: 'mine', secure: true }), mk('other', 'app.shop.example'));
  const s = site('https://app.shop.example/', 'shop.example');
  assert.equal(await removeCookie(s, { name: 'sessionid', domain: 'app.shop.example', hostOnly: true, path: '/' }), true);
  assert.deepEqual(live(), ['other@app.shop.example/=v_other', 'sessionid@.shop.example/=parent']);
  // three with one name: parent domain, the host, and the host on a longer path. Remove the middle one.
  fill(mk('sid', '.shop.example', '/', { value: 'parent' }), mk('sid', 'app.shop.example', '/', { value: 'mine' }), mk('sid', 'app.shop.example', '/api', { value: 'api' }));
  assert.equal(await removeCookie(s, { name: 'sid', domain: 'app.shop.example', hostOnly: true, path: '/' }), true);
  assert.deepEqual(live(), ['sid@.shop.example/=parent', 'sid@app.shop.example/api=api']);
  assert.equal(await removeCookie(s, { name: 'sid', domain: 'app.shop.example', hostOnly: true, path: '/' }), false, 'nothing left to remove');
});

test('import: Merge never removes a live cookie because the file holds an expired one; Replace treats it as absent', async () => {
  const s = site('https://app.shop.example/', 'shop.example');
  const ctx = { site: s, scope: 'host', embedded: false };
  const past = Date.now() / 1000 - 86400;
  const file = [fileCookie('sid', 'app.shop.example', '/', { expires: past }), fileCookie('theme', 'app.shop.example')];
  fill(mk('sid', 'app.shop.example', '/', { value: 'fresh' }), mk('keep', 'app.shop.example'));
  let rep = await restoreImages(ctx, await importImages(ctx, { cookies: file }, ['cookies'], 'merge', { cookieScope: 'host' }));
  assert.deepEqual(live(), ['keep@app.shop.example/=v_keep', 'sid@app.shop.example/=fresh', 'theme@app.shop.example/=file_theme']);
  assert.deepEqual([rep.total.ok, rep.total.failed, rep.total.skipped.map((x) => x.reason)], [1, [], ['already expired']]);
  rep = await restoreImages(ctx, await importImages(ctx, { cookies: file }, ['cookies'], 'replace', { cookieScope: 'host' }));
  assert.deepEqual(live(), ['theme@app.shop.example/=file_theme'], 'Replace: the site matches the file, where sid no longer exists');
  assert.deepEqual(rep.total.failed, []);
});

test('import: cookies for other sites are left out and reported, never written', async () => {
  const s = site('https://app.shop.example/', 'shop.example');
  const ctx = { site: s, scope: 'host', embedded: false };
  fill(mk('session', '.bank.example', '/', { value: 'real' }));
  const file = [fileCookie('session', '.bank.example'), fileCookie('lookalike', 'notshop.example'), fileCookie('mine', '.shop.example'), fileCookie('widget', 'cdn.widgets.example', '/', { secure: true, partitionKey: { topLevelSite: 'https://shop.example' } })];
  const images = await importImages(ctx, { cookies: file }, ['cookies'], 'replace');
  const rep = await restoreImages(ctx, images);
  assert.deepEqual(live(), ['mine@.shop.example/=file_mine', 'session@.bank.example/=real', 'widget@cdn.widgets.example/=file_widget'], 'the bank cookie is untouched');
  assert.match(rep.total.skipped[0].reason, /for other sites/);
  assert.equal(rep.total.skipped[0].item, '2 cookies');
});

test('Replace only removes cookies inside the part of the site the file covers', async () => {
  const s = site('https://app.shop.example/dashboard', 'shop.example');
  const seed = () => fill(mk('a', 'app.shop.example'), mk('api_path', '.shop.example', '/api'), mk('sibling', 'admin.shop.example'));
  const file = [fileCookie('a', 'app.shop.example')];
  const run = async (viewScope, source) => { seed(); const ctx = { site: s, scope: viewScope, embedded: false }; await restoreImages(ctx, await importImages(ctx, { cookies: file }, ['cookies'], 'replace', source)); return live(); };
  // snapshot taken under Host, restored while the list shows Site: the other sub-domain is not the snapshot's business
  assert.deepEqual(await run('site', { cookieScope: 'host' }), ['a@app.shop.example/=file_a', 'sibling@admin.shop.example/=v_sibling']);
  // taken under Site and restored under Site: everything not in the file goes
  assert.deepEqual(await run('site', { cookieScope: 'site' }), ['a@app.shop.example/=file_a']);
  // taken under Site, restored under Host: the narrower of the two
  assert.deepEqual(await run('host', { cookieScope: 'site' }), ['a@app.shop.example/=file_a', 'sibling@admin.shop.example/=v_sibling']);
  // no recorded scope (another tool's file, or a Larder file from before the host scope): only what is sent to this URL
  assert.deepEqual(await run('site', {}), ['a@app.shop.example/=file_a', 'api_path@.shop.example/api=v_api_path', 'sibling@admin.shop.example/=v_sibling']);
  assert.deepEqual(await run('site', undefined), ['a@app.shop.example/=file_a', 'api_path@.shop.example/api=v_api_path', 'sibling@admin.shop.example/=v_sibling']);
  assert.deepEqual(fileCookieScope({ cookieScope: 'site', embedded: true }, { scope: 'site', embedded: false }), { scope: 'site', embedded: false });
});

test('undo copies: what cannot be brought back is found, and only a missing copy is worth stopping for', async () => {
  const { unrecoverable } = await import('../../src/core/undo.js');
  const locked = { $t: 'unsupported', kind: 'CryptoKey', reason: 'is not extractable' };
  const before = [
    { kind: 'cookies', present: [], absent: [] },
    { kind: 'idb.all', dbs: [{ name: 'keys', stores: [{ name: 's', records: [{ key: 'a', value: { key: locked } }, { key: 'b', value: [1, locked] }, { key: 'c', value: { fine: true } }] }] }] },
    { kind: 'cache.all', caches: [{ name: 'c', entries: [{ request: { url: 'https://x/1' }, response: { body: { opaque: true } } }, { request: { url: 'https://x/2' }, response: { body: { encoding: 'base64', data: '' } } }] }] },
    { kind: 'files', tooLarge: true, label: 'Files', scope: {} },
    { kind: 'idb.all', tooLarge: true, label: 'IndexedDB', reason: 'The page did not answer.', scope: {} },
  ];
  assert.deepEqual(unrecoverable(before), [
    { what: '2 IndexedDB values (CryptoKey)', why: 'cannot be copied out of the browser', ask: false },
    { what: '1 opaque cached response', why: 'cannot be read by any script', ask: false },
    { what: 'Files', why: 'is too large to keep an undo copy', ask: true },
    { what: 'IndexedDB', why: 'could not be read, so there is no undo copy (The page did not answer.)', ask: true },
  ]);
  assert.deepEqual(unrecoverable([{ kind: 'kv', area: 'local', mode: 'all', present: [], absent: [] }]), []);
});

test('the page script: an unknown origin is refused before anything runs, and clearing files is a no-op where there are none', async () => {
  const { agent } = await import('../../src/agent/agent.js');
  globalThis.location = { origin: 'https://app.shop.example' };
  try {
    const moved = JSON.parse(await agent('fs.clear', '{}', 'https://login.shop.example'));
    assert.deepEqual([moved.ok, moved.error.name], [false, 'Moved']);
    assert.match(moved.error.message, /now on https:\/\/app\.shop\.example, not https:\/\/login\.shop\.example/);
    // same origin (or none given): runs. Node has no private file system, like a plain-http page.
    assert.deepEqual(JSON.parse(await agent('fs.clear', '{}', 'https://app.shop.example')), { ok: true, data: { ok: 0, supported: false } });
    assert.deepEqual(JSON.parse(await agent('fs.clear', '{}')), { ok: true, data: { ok: 0, supported: false } });
  } finally { delete globalThis.location; }
});
