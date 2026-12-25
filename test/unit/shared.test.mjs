import test from 'node:test';
import assert from 'node:assert/strict';
import { registrableDomain, publicSuffix, schemefulSite } from '../../src/shared/psl.js';
import { belongsToSite, cookieId, cookieUrl, fromApi, normalizeCookie, toApiSet, validateCookie, expiryInfo } from '../../src/shared/cookies.js';
import { formatCookies, parseCookieText, parseNetscape, toNetscape, toHeader, toSetCookie, parseSetCookie, toPlaywright, normalizeForeignCookie } from '../../src/shared/formats.js';
import { detect, decodeJwt, asTime, detectTag } from '../../src/shared/detect.js';
import { makeBundle, serializeBundle, validateBundle, parseInput, diffData, diffTotals, countData, rewriteCookieDomains, bundleToBlob, readAsText, notExportable, notExportableText, FORMAT } from '../../src/shared/bundle.js';
import { typedSegments, typedText, validateTyped, findUnsupported } from '../../src/shared/typed.js';
import { fmtBytes, fuzzy, relTime, fmtDuration, byteLen, b64Size } from '../../src/shared/util.js';

const cookie = (o = {}) => ({ name: 'sid', value: 'abc', domain: 'app.example.com', hostOnly: true, path: '/', secure: true, httpOnly: true, sameSite: 'lax', expires: null, ...o });

test('psl: registrable domains', () => {
  assert.equal(registrableDomain('a.b.example.co.uk'), 'example.co.uk');
  assert.equal(registrableDomain('shop.northwind.dev'), 'northwind.dev');
  assert.equal(registrableDomain('user.github.io'), 'user.github.io');
  assert.equal(registrableDomain('localhost'), 'localhost');
  assert.equal(registrableDomain('127.0.0.1'), '127.0.0.1');
  assert.equal(registrableDomain('www.city.kobe.jp'), 'city.kobe.jp'); // exception rule
  assert.equal(registrableDomain('a.b.kobe.jp'), 'a.b.kobe.jp'); // wildcard rule
  assert.equal(publicSuffix('foo.com'), 'com');
  assert.equal(schemefulSite('https://a.b.example.co.uk:8443/x'), 'https://example.co.uk');
  assert.equal(schemefulSite('http://localhost:8931/'), 'http://localhost');
});

test('cookies: api round trip and identity', () => {
  const api = { name: 'a', value: 'b', domain: '.example.com', hostOnly: false, path: '/', secure: true, httpOnly: false, sameSite: 'no_restriction', session: false, expirationDate: 1900000000.5, storeId: '0', partitionKey: { topLevelSite: 'https://top.example', hasCrossSiteAncestor: true } };
  const c = fromApi(api);
  assert.deepEqual(c, { name: 'a', value: 'b', domain: '.example.com', hostOnly: false, path: '/', secure: true, httpOnly: false, sameSite: 'none', expires: 1900000000.5, partitionKey: { topLevelSite: 'https://top.example', hasCrossSiteAncestor: true } });
  const set = toApiSet(c, { storeId: '0' });
  assert.equal(set.url, 'https://example.com/');
  assert.equal(set.domain, '.example.com');
  assert.equal(set.sameSite, 'no_restriction');
  assert.equal(set.expirationDate, 1900000000.5);
  assert.deepEqual(set.partitionKey, { topLevelSite: 'https://top.example', hasCrossSiteAncestor: true });
  const host = toApiSet(cookie(), {});
  assert.equal(host.domain, undefined);
  assert.equal(cookieUrl(cookie({ secure: false, path: '/x' })), 'http://app.example.com/x');
  assert.notEqual(cookieId(cookie()), cookieId(cookie({ domain: '.app.example.com', hostOnly: false })));
  assert.equal(fromApi({ name: 'x', value: '', domain: 'example.com', hostOnly: true, path: '/', sameSite: 'unspecified', session: true }).expires, null);
});

test('cookies: validation', () => {
  assert.ok(validateCookie(cookie()).ok);
  assert.ok(validateCookie(cookie({ sameSite: 'none', secure: false })).errors.sameSite);
  assert.ok(validateCookie(cookie({ name: '__Host-x', hostOnly: false, domain: '.example.com' })).errors.domain);
  assert.ok(validateCookie(cookie({ name: '__Secure-x', secure: false })).errors.secure);
  assert.ok(validateCookie(cookie({ name: 'a b' })).errors.name);
  assert.ok(validateCookie(cookie({ value: 'a;b' })).errors.value);
  assert.ok(validateCookie(cookie({ path: 'x' })).errors.path);
  assert.ok(validateCookie(cookie({ partitionKey: { topLevelSite: 'nope' } })).errors.partitionKey);
  assert.equal(validateCookie(cookie({ expires: 10 }), 100).warnings.length, 1);
  assert.equal(validateCookie(cookie({ value: 'x'.repeat(5000) })).warnings.length, 1);
  assert.equal(expiryInfo(cookie({ expires: 100 + 3600 }), 100).kind, 'soon');
  assert.equal(expiryInfo(cookie({ expires: 50 }), 100).kind, 'expired');
  assert.equal(expiryInfo(cookie(), 100).kind, 'session');
});

test('formats: every copy format', () => {
  const cs = [cookie(), cookie({ name: 'theme', value: 'dark', domain: '.example.com', hostOnly: false, httpOnly: false, secure: false, sameSite: 'unspecified', expires: 1900000000 })];
  assert.equal(toHeader(cs), 'Cookie: sid=abc; theme=dark');
  assert.match(formatCookies('curl', cs, { url: "https://app.example.com/it's" }), /^curl 'https:\/\/app\.example\.com\/it'\\''s' \\\n {2}-b 'sid=abc; theme=dark'$/);
  const sc = toSetCookie(cs).split('\n');
  assert.equal(sc[0], 'Set-Cookie: sid=abc; Path=/; Secure; HttpOnly; SameSite=Lax');
  assert.match(sc[1], /^Set-Cookie: theme=dark; Domain=example\.com; Path=\/; Expires=.* GMT$/);
  assert.match(formatCookies('js', cs), /HttpOnly cookies cannot be set from script\ndocument\.cookie = "theme=dark; path=\/; domain=example\.com; expires=/);
  const pw = JSON.parse(toPlaywright(cs, [{ origin: 'https://app.example.com', localStorage: [['k', 'v']] }]));
  assert.equal(pw.cookies[0].expires, -1);
  assert.equal(pw.cookies[1].sameSite, 'Lax');
  assert.deepEqual(pw.origins[0].localStorage, [{ name: 'k', value: 'v' }]);
  assert.equal(JSON.parse(formatCookies('json', cs)).length, 2);
});

test('formats: Netscape round trip keeps HttpOnly, host-only and session', () => {
  const cs = [cookie(), cookie({ name: 'theme', value: 'da\trk'.replace('\t', ''), domain: '.example.com', hostOnly: false, httpOnly: false, secure: false, sameSite: 'unspecified', expires: 1900000000 })];
  const back = parseNetscape(toNetscape(cs));
  assert.equal(back.length, 2);
  assert.deepEqual(back[0], { ...cs[0], sameSite: 'unspecified' });
  assert.deepEqual(back[1], cs[1]);
  assert.equal(parseCookieText(toNetscape(cs)).format, 'netscape');
});

test('formats: header, Set-Cookie and foreign JSON', () => {
  const h = parseCookieText('Cookie: a=1; b=two=2', { host: 'x.test', scheme: 'https' });
  assert.equal(h.format, 'header');
  assert.deepEqual(h.cookies.map((c) => [c.name, c.value, c.domain, c.hostOnly]), [['a', '1', 'x.test', true], ['b', 'two=2', 'x.test', true]]);
  assert.equal(parseCookieText('a=1; b=2', { host: 'x.test' }).cookies.length, 2);
  const sc = parseSetCookie('Set-Cookie: id=7; Domain=.x.test; Path=/a; Max-Age=60; Secure; HttpOnly; SameSite=None', { host: 'x.test' }, 1000);
  assert.deepEqual(sc[0], { name: 'id', value: '7', domain: '.x.test', hostOnly: false, path: '/a', secure: true, httpOnly: true, sameSite: 'none', expires: 1060 });
  const etc = normalizeForeignCookie({ name: 'n', value: 'v', domain: '.x.test', path: '/', secure: true, httpOnly: false, sameSite: 'no_restriction', expirationDate: 1900000000, hostOnly: false, storeId: '0' });
  assert.equal(etc.sameSite, 'none');
  assert.equal(etc.expires, 1900000000);
  const pw = normalizeForeignCookie({ name: 'n', value: 'v', domain: 'x.test', path: '/', expires: -1, httpOnly: true, secure: false, sameSite: 'Strict' });
  assert.equal(pw.expires, null);
  assert.equal(pw.hostOnly, true);
  assert.equal(pw.sameSite, 'strict');
  assert.equal(normalizeForeignCookie({ name: 'n', value: 'v', domain: 'x', expires: 1900000000000 }).expires, 1900000000);
  assert.equal(normalizeForeignCookie({ value: 'v' }), null);
});

test('detect: JWT, JSON, time, URL, Base64', () => {
  const b64u = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
  const jwt = `${b64u({ alg: 'HS256', typ: 'JWT' })}.${b64u({ sub: 'u_1', exp: 2000 })}.sig`;
  const d = decodeJwt(jwt, 1000 * 1000);
  assert.equal(d.header.alg, 'HS256');
  assert.equal(d.payload.sub, 'u_1');
  assert.equal(d.status.kind, 'ok');
  assert.equal(decodeJwt(jwt, 3000 * 1000).status.kind, 'bad');
  assert.equal(decodeJwt('a.b.c'), null);
  assert.equal(detect(jwt).kind, 'jwt');
  assert.equal(detect('{"a":1}').kind, 'json');
  assert.equal(detect('[1,2]').tag, 'JSON');
  assert.equal(detect('"just a string"').kind, null);
  assert.equal(detect('1798204500').kind, 'time');
  assert.equal(asTime('1798204500000'), 1798204500000);
  assert.equal(asTime('12345'), undefined);
  assert.equal(detect('a%20b%3Dc').text, 'a b=c');
  assert.equal(detect(Buffer.from('{"role":"admin","n":1}').toString('base64')).kind, 'b64');
  assert.equal(detect('deadbeefdeadbeefdeadbeef').kind, null);
  assert.equal(detect('hello').kind, null);
  assert.equal(detectTag(jwt), 'JWT');
  assert.equal(detectTag('{"a":1}'), 'JSON');
  assert.equal(detectTag('en-GB'), null);
});

const sample = () => makeBundle({
  site: { url: 'https://app.example.com/x', origin: 'https://app.example.com', host: 'app.example.com', title: 'T' },
  generator: { name: 'Larder', version: '1.0.0', browser: 'chrome', browserVersion: '159' },
  data: {
    cookies: [cookie()],
    localStorage: [['k', 'v'], ['j', '{"a":1}']],
    sessionStorage: [],
    indexedDB: [{ name: 'db', version: 2, stores: [{ name: 's', keyPath: 'id', autoIncrement: false, indexes: [{ name: 'by_n', keyPath: 'n', unique: false, multiEntry: false }], records: [{ key: 1, value: { id: 1, n: 'x', when: { $t: 'date', v: 5 } } }, { key: 2, value: { id: 2, m: { $t: 'map', entries: [['a', { $t: 'set', values: [1] }]] } } }] }] }],
    cacheStorage: [{ name: 'c', entries: [{ request: { url: 'https://app.example.com/a.js', method: 'GET', headers: [] }, response: { status: 200, statusText: 'OK', type: 'basic', headers: [['content-type', 'text/javascript']], body: { encoding: 'base64', data: 'YWJj' } } }] }],
    serviceWorkers: [{ scope: 'https://app.example.com/', scriptURL: 'https://app.example.com/sw.js', state: 'activated', updateViaCache: 'imports' }],
    files: [{ path: 'd', kind: 'directory' }, { path: 'd/a.txt', kind: 'file', type: 'text/plain', lastModified: 1, data: 'aGk=' }],
  },
});

test('bundle: serialise → parse is lossless and readable', async () => {
  const b = sample();
  const text = serializeBundle(b).join('');
  assert.deepEqual(JSON.parse(text), b);
  assert.ok(text.split('\n').length > 20, 'one item per line');
  const res = parseInput(text);
  assert.equal(res.ok, true);
  assert.equal(res.sourceFormat, 'larder');
  // gzip round trip
  const gz = await bundleToBlob(b, { gzip: true });
  const head = new Uint8Array(await gz.arrayBuffer()).subarray(0, 2);
  assert.deepEqual([...head], [0x1f, 0x8b]);
  assert.deepEqual(JSON.parse(await readAsText(gz)), b);
  assert.deepEqual(JSON.parse(await readAsText(await bundleToBlob(b))), b);
  // empty types
  const e = makeBundle({ site: {}, data: { cookies: [], indexedDB: [], cacheStorage: [] } });
  assert.deepEqual(JSON.parse(serializeBundle(e).join('')), e);
});

test('bundle: validation errors name the path', () => {
  assert.match(parseInput('{"format":"nope"}').errors[0], /format/);
  assert.match(parseInput('{oops').errors[0], /Not valid JSON/);
  assert.equal(parseInput('').ok, false);
  assert.match(parseInput(JSON.stringify({ format: FORMAT, version: 99, data: {} })).errors[0], /format version 99/);
  const b = sample();
  b.data.cookies[0].name = 5;
  b.data.cookies.push({ name: 'x' });
  b.data.localStorage.push(['only-key']);
  b.data.indexedDB[0].stores[0].records.push({ key: 1, value: { $t: 'wat' } });
  b.data.cacheStorage[0].entries[0].response.body = 'text';
  b.data.files.push({ path: '../etc', kind: 'file', data: '' });
  const { errors } = validateBundle(b);
  const joined = errors.join('\n');
  assert.match(joined, /data\.cookies\[0\]\.name: expected a string/);
  assert.match(joined, /data\.cookies\[1\]\.value/);
  assert.match(joined, /data\.localStorage\[2\]/);
  assert.match(joined, /records\[2\]\.value: unknown type tag "wat"/);
  assert.match(joined, /response\.body/);
  assert.match(joined, /data\.files\[2\]\.path/);
  assert.equal(validateBundle(sample()).errors.length, 0);
});

test('bundle: foreign inputs become bundles', () => {
  const ctx = { host: 'app.example.com', origin: 'https://app.example.com', scheme: 'https' };
  const arr = parseInput(JSON.stringify([{ name: 'a', value: '1', domain: '.example.com', path: '/', expirationDate: 1900000000, sameSite: 'lax' }, { foo: 1 }]), ctx);
  assert.equal(arr.sourceFormat, 'cookie-json');
  assert.equal(arr.bundle.data.cookies.length, 1);
  assert.equal(arr.notes.length, 1);
  assert.equal(validateBundle(arr.bundle).errors.length, 0);
  const pw = parseInput(JSON.stringify({ cookies: [{ name: 'a', value: '1', domain: 'app.example.com', path: '/', expires: -1, httpOnly: false, secure: true, sameSite: 'Lax' }], origins: [{ origin: 'https://app.example.com', localStorage: [{ name: 'k', value: 'v' }] }] }), ctx);
  assert.equal(pw.sourceFormat, 'playwright');
  assert.deepEqual(pw.bundle.data.localStorage, [['k', 'v']]);
  assert.equal(validateBundle(pw.bundle).errors.length, 0);
  const kv = parseInput('{"theme":"dark","count":3}', ctx);
  assert.equal(kv.sourceFormat, 'kv-object');
  assert.deepEqual(kv.bundle.data.localStorage, [['theme', 'dark'], ['count', '3']]);
  assert.equal(parseInput('Cookie: a=1', ctx).sourceFormat, 'header');
  assert.equal(parseInput('{"a":{"b":1}}', ctx).ok, false);
  assert.equal(parseInput('[1,2,3]', ctx).ok, false);
});

test('bundle: diff', () => {
  const a = sample().data;
  const b = sample().data;
  assert.deepEqual(diffTotals(diffData(a, b)), { added: 0, removed: 0, changed: 0, same: 1 + 2 + 0 + 3 + 1 + 1 + 2 });
  b.cookies[0].value = 'zzz';
  b.cookies.push(cookie({ name: 'new' }));
  b.localStorage = [['k', 'v2']];
  b.indexedDB[0].stores[0].records[0].value.n = 'y';
  b.indexedDB[0].stores[0].records.push({ key: 3, value: { id: 3 } });
  b.cacheStorage[0].entries[0].response.body.data = 'eHl6';
  b.files.pop();
  const d = diffData(a, b);
  assert.equal(d.cookies.changed.length, 1);
  assert.deepEqual([d.cookies.changed[0].before, d.cookies.changed[0].after], ['abc', 'zzz']);
  assert.equal(d.cookies.added[0].key, 'new');
  assert.deepEqual([d.local.changed.length, d.local.removed.length], [1, 1]);
  assert.deepEqual([d.idb.changed.length, d.idb.added.length, d.idb.same], [1, 1, 2]);
  assert.equal(d.cache.changed.length, 1);
  assert.equal(d.files.removed[0].key, 'd/a.txt');
  // restricting to types
  assert.deepEqual(Object.keys(diffData(a, b, ['cookies'])), ['cookies']);
  // a type present on one side only
  assert.equal(diffData({}, { localStorage: [['a', 'b']] }).local.added.length, 1);
});

test('bundle: counts and domain rewrite', () => {
  const c = countData(sample().data);
  assert.deepEqual([c.cookies.count, c.local.count, c.idb.count, c.idb.dbs, c.cache.count, c.cache.bytes, c.files.count, c.files.dirs], [1, 2, 2, 1, 1, 3, 1, 1]);
  const { cookies, changed } = rewriteCookieDomains([
    cookie({ domain: 'staging.example.com' }),
    cookie({ domain: '.example.com', hostOnly: false }),
    cookie({ domain: 'auth.example.com' }),
    cookie({ domain: 'cdn.other.net' }),
    cookie({ domain: 'w.x', partitionKey: { topLevelSite: 'https://example.com' } }),
  ], 'staging.example.com', 'localhost', 'http');
  // localhost cannot hold a domain cookie: ".example.com" becomes host-only "localhost", not ".localhost"
  assert.deepEqual(cookies.map((x) => [x.domain, x.hostOnly]), [['localhost', true], ['localhost', true], ['auth.localhost', true], ['cdn.other.net', true], ['w.x', true]]);
  assert.equal(cookies[4].partitionKey.topLevelSite, 'http://localhost');
  assert.equal(changed, 3);
  // an IP address has no sub-domains: the host and its parent domain map to it, a sibling sub-domain is left alone
  const ip = rewriteCookieDomains([cookie({ domain: 'staging.example.com' }), cookie({ domain: '.example.com', hostOnly: false }), cookie({ domain: 'auth.example.com' })], 'staging.example.com', '192.168.1.20', 'http').cookies;
  assert.deepEqual(ip.map((x) => [x.domain, x.hostOnly]), [['192.168.1.20', true], ['192.168.1.20', true], ['auth.example.com', true]]);
  // between two real domains a domain cookie stays a domain cookie
  const real = rewriteCookieDomains([cookie({ domain: '.example.com', hostOnly: false }), cookie({ domain: '.api.example.com', hostOnly: false })], 'app.example.com', 'app.shop.test', 'https').cookies;
  assert.deepEqual(real.map((x) => [x.domain, x.hostOnly]), [['.shop.test', false], ['.api.shop.test', false]]);
});

test('cookies: stored form and which site a cookie belongs to', () => {
  assert.deepEqual([normalizeCookie({ domain: 'Example.COM', hostOnly: false }).domain, normalizeCookie({ domain: '.example.com', hostOnly: true }).domain, normalizeCookie({ domain: 'example.com' }).hostOnly], ['.example.com', 'example.com', false]);
  const site = { host: 'app.example.com', registrable: 'example.com', topLevelSite: 'https://example.com' };
  assert.equal(belongsToSite({ domain: '.example.com' }, site), true);
  assert.equal(belongsToSite({ domain: 'api.example.com' }, site), true);
  assert.equal(belongsToSite({ domain: '.bank.com' }, site), false);
  assert.equal(belongsToSite({ domain: 'notexample.com' }, site), false, 'a look-alike suffix is another site');
  assert.equal(belongsToSite({ domain: 'cdn.widgets.net', partitionKey: { topLevelSite: 'https://example.com' } }, site), true, 'partitioned under this site');
  assert.equal(belongsToSite({ domain: 'cdn.widgets.net', partitionKey: { topLevelSite: 'https://other.com' } }, site), false);
  assert.equal(belongsToSite({ domain: 'localhost' }, { host: 'localhost', registrable: 'localhost' }), true);
});

test('bundle: a file records which cookies it covers, and a bare file still parses', () => {
  const b = makeBundle({ site: { host: 'a.example.com' }, data: { cookies: [] }, covers: { cookieScope: 'site', embedded: true } });
  assert.deepEqual([b.source.cookieScope, b.source.embedded], ['site', true]);
  assert.equal(makeBundle({ site: {}, data: { localStorage: [] }, covers: { cookieScope: 'site' } }).source.cookieScope, undefined, 'no cookies, nothing to cover');
  const bare = parseInput(JSON.stringify({ format: FORMAT, version: 1, data: { cookies: [{ name: 'a', value: 'b', domain: 'Example.com', hostOnly: false, path: '/', secure: false, httpOnly: false, sameSite: 'lax', expires: null }] } }), {});
  assert.equal(bare.ok, true);
  assert.deepEqual([bare.bundle.source, bare.bundle.generator], [{}, {}], 'missing source and generator become empty objects');
  assert.equal(bare.bundle.data.cookies[0].domain, '.example.com', 'the domain is put in the stored form');
});

test('typed: previews and validation', () => {
  const v = { id: 1, due: { $t: 'date', v: 0 }, items: { $t: 'map', entries: [['a', 1]] }, blob: { $t: 'blob', type: 'text/plain', b64: 'aGk=' }, big: { $t: 'bigint', v: '12' }, u: { $t: 'undefined' }, n: { $t: 'number', v: 'NaN' } };
  assert.equal(typedText(v), '{id: 1, due: Date 1970-01-01T00:00:00.000Z, items: Map(1), blob: Blob text/plain, 2 B, big: BigInt 12n, u: undefined, n: NaN}');
  assert.ok(typedSegments(v).some((s) => s.c === 't' && s.s === 'Date'));
  assert.equal(validateTyped(v).length, 0);
  assert.equal(validateTyped({ $t: 'date', v: 'x' }).length, 1);
  assert.equal(validateTyped({ a: [{ $t: 'typedarray', kind: 'Nope', b64: '' }] }).length, 1);
  assert.equal(validateTyped({ $t: 'blob', b64: '!!' }).length, 1);
  assert.deepEqual(findUnsupported({ a: [{ $t: 'unsupported', kind: 'CryptoKey' }] }), ['CryptoKey']);
  assert.ok(typedText({ a: 'x'.repeat(1000) }, 50).length <= 52);
  assert.equal(typedText({ $t: 'object', entries: [['$t', 'looks like a tag'], ['n', 1]] }), '{$t: "looks like a tag", n: 1}');
});

test('util', () => {
  assert.equal(fmtBytes(571), '571 B');
  assert.equal(fmtBytes(2400000), '2.4 MB');
  assert.equal(fmtBytes(18200), '18.2 kB');
  assert.equal(fmtBytes(10e9), '10 GB');
  assert.equal(fmtDuration(6 * 86400e3), '6 days');
  assert.equal(relTime(1000 + 12 * 3600e3, 1000), 'in 12 hours');
  assert.equal(relTime(0, 130000), '2 minutes ago');
  assert.equal(byteLen('héllo'), 6);
  assert.equal(b64Size('aGk='), 2);
  assert.ok(fuzzy('exp', 'Export site data').score > fuzzy('exp', 'Clear expired').score);
  assert.equal(fuzzy('zzz', 'Export'), null);
  assert.ok(fuzzy('swad', 'Switch to Admin'));
});

test('bundle: what the browser would not export is counted for the export message', () => {
  const locked = { $t: 'unsupported', kind: 'CryptoKey', reason: 'is not extractable' };
  const data = {
    indexedDB: [{ name: 'keys', version: 1, stores: [{ name: 's', records: [{ key: 'a', value: { key: locked, label: 'device' } }, { key: 'b', value: 'plain' }] }] }],
    cacheStorage: [{ name: 'c', entries: [{ request: { url: 'https://x/1' }, response: { body: { opaque: true } } }, { request: { url: 'https://x/2' }, response: { body: null } }, { request: { url: 'https://x/3' }, response: { body: { opaque: true } } }] }],
  };
  assert.deepEqual(notExportable(data), { values: 1, kinds: ['CryptoKey'], opaque: 2 });
  assert.equal(notExportableText(data), 'Not in it: 1 IndexedDB value the browser will not export (CryptoKey), and the bodies of 2 opaque cached responses.');
  assert.equal(notExportableText({ cookies: [], localStorage: [['a', 'b']] }), '');
  assert.deepEqual(notExportable(), { values: 0, kinds: [], opaque: 0 });
});
