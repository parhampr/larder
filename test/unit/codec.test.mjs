// The typed-JSON codec lives inside the page agent. Node 22 has Blob, File, structuredClone and
// WebCrypto, so the same function can be exercised here; browsers are covered by the e2e run.
import test from 'node:test';
import assert from 'node:assert/strict';
import { agent } from '../../src/agent/agent.js';
import { validateTyped } from '../../src/shared/typed.js';

const { encode, decode } = await agent('__internals');
const viaJson = async (v) => decode(JSON.parse(JSON.stringify(await encode(v))));

test('agent is self-contained (no outer references)', () => {
  const fn = new Function(`return (${agent.toString()})`)();
  assert.equal(typeof fn, 'function');
});

test('plain JSON passes through unchanged', async () => {
  const v = { a: 1, b: 'x', c: [true, null, { d: 2.5 }], e: '' };
  assert.deepEqual(await encode(v), v);
  assert.deepEqual(await viaJson(v), v);
});

test('special numbers, undefined, bigint', async () => {
  const v = { nan: NaN, inf: Infinity, ninf: -Infinity, nz: -0, u: undefined, big: 9007199254740993n };
  const enc = await encode(v);
  assert.equal(validateTyped(enc).length, 0);
  const out = await viaJson(v);
  assert.ok(Number.isNaN(out.nan));
  assert.equal(out.inf, Infinity);
  assert.equal(out.ninf, -Infinity);
  assert.ok(Object.is(out.nz, -0));
  assert.ok('u' in out && out.u === undefined);
  assert.equal(out.big, 9007199254740993n);
});

test('Date, RegExp, Map, Set, nested', async () => {
  const v = { d: new Date(1798761600000), bad: new Date(NaN), r: /a+b/gi, m: new Map([[1, 'one'], [{ k: 1 }, new Set([1, 'two', new Date(5)])]]), s: new Set() };
  const out = await viaJson(v);
  assert.equal(out.d.getTime(), 1798761600000);
  assert.ok(Number.isNaN(out.bad.getTime()));
  assert.equal(String(out.r), '/a+b/gi');
  assert.ok(out.m instanceof Map && out.m.get(1) === 'one');
  const [k2, s2] = [...out.m][1];
  assert.deepEqual(k2, { k: 1 });
  assert.ok(s2 instanceof Set && s2.has('two') && [...s2][2].getTime() === 5);
  assert.equal(out.s.size, 0);
  assert.equal(validateTyped(await encode(v)).length, 0);
});

test('binary: ArrayBuffer, typed arrays, DataView, Blob, File', async () => {
  const bytes = Uint8Array.from({ length: 300 }, (_, i) => i % 256);
  const v = {
    ab: bytes.buffer.slice(0),
    u8: bytes,
    f64: new Float64Array([1.5, -2.25, Math.PI]),
    i16: new Int16Array([-5, 300]),
    big: new BigInt64Array([-(2n ** 60n), 7n]),
    view: new Uint8Array(bytes.buffer, 10, 4),
    dv: new DataView(bytes.buffer, 2, 6),
    blob: new Blob([bytes], { type: 'application/octet-stream' }),
    file: new File(['héllo'], 'a.txt', { type: 'text/plain', lastModified: 1234 }),
  };
  const out = await viaJson(v);
  assert.deepEqual(new Uint8Array(out.ab), bytes);
  assert.ok(out.u8 instanceof Uint8Array);
  assert.deepEqual(out.u8, bytes);
  assert.deepEqual([...out.f64], [1.5, -2.25, Math.PI]);
  assert.deepEqual([...out.i16], [-5, 300]);
  assert.deepEqual([...out.big], [-(2n ** 60n), 7n]);
  assert.deepEqual([...out.view], [10, 11, 12, 13]);
  assert.ok(out.dv instanceof DataView && out.dv.byteLength === 6 && out.dv.getUint8(0) === 2);
  assert.equal(out.blob.type, 'application/octet-stream');
  assert.deepEqual(new Uint8Array(await out.blob.arrayBuffer()), bytes);
  assert.ok(out.file instanceof File);
  assert.deepEqual([out.file.name, out.file.type, out.file.lastModified, await out.file.text()], ['a.txt', 'text/plain', 1234, 'héllo']);
  assert.equal(validateTyped(await encode(v)).length, 0);
});

test('sparse arrays, objects with a $t key, __proto__ keys, boxed primitives, errors', async () => {
  const sparse = [1, , 3]; // eslint-disable-line no-sparse-arrays
  sparse[9] = 'x';
  const tricky = JSON.parse('{"$t":"date","v":1,"__proto__":{"polluted":true}}');
  const v = { sparse, tricky, boxed: [Object(5), Object('s'), Object(false)], err: new RangeError('nope') };
  const enc = await encode(v);
  assert.equal(enc.sparse.$t, 'array');
  assert.equal(enc.tricky.$t, 'object');
  assert.equal(validateTyped(enc).length, 0);
  const out = await viaJson(v);
  assert.equal(out.sparse.length, 10);
  assert.ok(!(1 in out.sparse) && out.sparse[2] === 3 && out.sparse[9] === 'x');
  assert.deepEqual(Object.keys(out.tricky), ['$t', 'v', '__proto__']);
  assert.equal(out.tricky.$t, 'date');
  assert.equal({}.polluted, undefined);
  assert.ok(out.boxed[0] instanceof Number && out.boxed[0].valueOf() === 5);
  assert.ok(out.boxed[1] instanceof String && out.boxed[2] instanceof Boolean);
  assert.ok(out.err instanceof RangeError && out.err.message === 'nope');
});

test('shared references and cycles survive', async () => {
  const shared = { n: 1 };
  const v = { a: shared, b: shared, list: [shared] };
  v.self = v;
  const m = new Map();
  m.set('me', m);
  v.m = m;
  const enc = await encode(v);
  assert.equal(validateTyped(enc).length, 0);
  const out = await decode(JSON.parse(JSON.stringify(enc)));
  assert.equal(out.a, out.b);
  assert.equal(out.list[0], out.a);
  assert.equal(out.self, out);
  assert.equal(out.m.get('me'), out.m);
  // agrees with the platform's own structured clone
  const sc = structuredClone(v);
  assert.equal(sc.a === sc.b, out.a === out.b);
});

test('CryptoKey: extractable round-trips, non-extractable is reported', async () => {
  const key = await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, true, ['encrypt', 'decrypt']);
  const out = await viaJson({ key });
  assert.equal(out.key.algorithm.name, 'AES-GCM');
  const iv = new Uint8Array(12);
  const ct = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, new TextEncoder().encode('secret'));
  assert.equal(new TextDecoder().decode(await crypto.subtle.decrypt({ name: 'AES-GCM', iv }, out.key, ct)), 'secret');
  const hmac = await crypto.subtle.generateKey({ name: 'HMAC', hash: 'SHA-256' }, true, ['sign']);
  assert.equal((await viaJson(hmac)).algorithm.hash.name, 'SHA-256');
  const locked = await crypto.subtle.generateKey({ name: 'AES-GCM', length: 128 }, false, ['encrypt']);
  const enc = await encode({ locked });
  assert.equal(enc.locked.$t, 'unsupported');
  await assert.rejects(() => decode(enc), /not extractable/);
});

test('unknown operations and bad values fail cleanly', async () => {
  const res = JSON.parse(await agent('nope'));
  assert.deepEqual(res, { ok: false, error: { name: 'BadRequest', message: 'Unknown operation nope' } });
  await assert.rejects(() => decode({ $t: 'ref', id: 4 }), /before its "def"/);
  await assert.rejects(() => decode({ $t: 'mystery' }), /Unknown type tag/);
});
