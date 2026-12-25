// Helpers for "typed JSON": the JSON form of IndexedDB keys and values (see the specification, §4.3).
// The codec itself lives in the agent, because only the page can touch the real values.
import { b64Size, fmtBytes } from './util.js';

export const TYPED_TAGS = ['undefined', 'number', 'bigint', 'date', 'regexp', 'map', 'set', 'arraybuffer', 'typedarray', 'blob', 'file', 'error', 'imagedata', 'cryptokey', 'boxed', 'array', 'object', 'def', 'ref', 'unsupported', 'hole'];
const TYPED_KINDS = ['Int8Array', 'Uint8Array', 'Uint8ClampedArray', 'Int16Array', 'Uint16Array', 'Int32Array', 'Uint32Array', 'Float16Array', 'Float32Array', 'Float64Array', 'BigInt64Array', 'BigUint64Array', 'DataView'];

export const isTagged = (v) => v !== null && typeof v === 'object' && !Array.isArray(v) && typeof v.$t === 'string';

/** Short type label: "Date", "Map(2)", "Blob 18.2 kB". Null for plain JSON values. */
export function typedLabel(v) {
  if (!isTagged(v)) return null;
  switch (v.$t) {
    case 'undefined': return 'undefined';
    case 'number': return String(v.v);
    case 'bigint': return 'BigInt';
    case 'date': return 'Date';
    case 'regexp': return 'RegExp';
    case 'map': return `Map(${v.entries?.length ?? 0})`;
    case 'set': return `Set(${v.values?.length ?? 0})`;
    case 'arraybuffer': return `ArrayBuffer(${b64Size(v.b64)})`;
    case 'typedarray': return `${v.kind}`;
    case 'blob': return 'Blob';
    case 'file': return 'File';
    case 'error': return v.name || 'Error';
    case 'imagedata': return 'ImageData';
    case 'cryptokey': return 'CryptoKey';
    case 'boxed': return v.kind;
    case 'array': return `Array(${v.length})`;
    case 'object': return 'Object';
    case 'def': return typedLabel(v.v);
    case 'ref': return 'ref';
    case 'unsupported': return v.kind || 'unsupported';
    default: return v.$t;
  }
}

/** Detail text after the label: "2027-01-04T09:00:00.000Z", "application/pdf, 18.2 kB". */
export function typedDetail(v) {
  if (!isTagged(v)) return '';
  switch (v.$t) {
    case 'bigint': return `${v.v}n`;
    case 'date': return v.v == null ? 'Invalid Date' : new Date(v.v).toISOString();
    case 'regexp': return `/${v.source}/${v.flags || ''}`;
    case 'typedarray': return `${fmtBytes(b64Size(v.b64))}`;
    case 'blob': return `${v.type || 'no type'}, ${fmtBytes(b64Size(v.b64))}`;
    case 'file': return `${v.name}, ${v.type || 'no type'}, ${fmtBytes(b64Size(v.b64))}`;
    case 'error': return v.message || '';
    case 'imagedata': return `${v.width}×${v.height}`;
    case 'cryptokey': return `${v.algorithm?.name || ''} ${v.keyType || ''}`.trim();
    case 'boxed': return JSON.stringify(v.v);
    case 'ref': return `#${v.id}`;
    case 'unsupported': return v.reason || 'cannot be exported';
    default: return '';
  }
}

/** Children for tree rendering: [{k: label|null, kv: keyValue|undefined, v: value}] or null for leaves. */
export function typedChildren(v) {
  if (Array.isArray(v)) return v.map((x, i) => ({ k: String(i), v: x }));
  if (v === null || typeof v !== 'object') return null;
  if (!isTagged(v)) return Object.keys(v).map((k) => ({ k, v: v[k] }));
  switch (v.$t) {
    case 'map': return (v.entries || []).map(([k, val]) => ({ kv: k, v: val }));
    case 'set': return (v.values || []).map((x, i) => ({ k: String(i), v: x }));
    case 'array': return Object.keys(v.items || {}).map((k) => ({ k, v: v.items[k] }));
    case 'object': return (v.entries || []).map(([k, val]) => ({ k, v: val }));
    case 'def': return typedChildren(v.v);
    default: return null;
  }
}

/**
 * One-line preview as coloured segments: [{c: class, s: text}].
 * Classes: p (punctuation), k (key), s (string), n (number), l (literal), t (type tag), d (dim).
 */
export function typedSegments(value, budget = 220) {
  const out = [];
  let left = budget;
  const push = (c, s) => {
    if (left <= 0) return;
    if (s.length > left) s = s.slice(0, left) + '…';
    left -= s.length;
    out.push({ c, s });
  };
  const walk = (v, depth) => {
    if (left <= 0) return;
    if (v === null) return push('l', 'null');
    const t = typeof v;
    if (t === 'string') return push('s', JSON.stringify(v.length > 80 ? v.slice(0, 80) + '…' : v));
    if (t === 'number') return push('n', String(v));
    if (t === 'boolean') return push('l', String(v));
    if (Array.isArray(v)) {
      if (depth > 2) return push('d', `Array(${v.length})`);
      push('p', '[');
      v.forEach((x, i) => { if (i) push('p', ', '); walk(x, depth + 1); });
      return push('p', ']');
    }
    if (isTagged(v)) {
      if (v.$t === 'def') return walk(v.v, depth);
      if (v.$t === 'undefined') return push('l', 'undefined');
      if (v.$t === 'number') return push('n', String(v.v));
      if (v.$t === 'object') {
        // a plain object that happens to own a "$t" key: show it as the object it is
        if (depth > 2) return push('d', '{…}');
        push('p', '{');
        (v.entries || []).forEach(([k, x], i) => {
          if (i) push('p', ', ');
          push('k', /^[A-Za-z_$][\w$]*$/.test(k) ? k : JSON.stringify(k));
          push('p', ': ');
          walk(x, depth + 1);
        });
        return push('p', '}');
      }
      push('t', typedLabel(v));
      const d = typedDetail(v);
      if (d) push('d', ' ' + d);
      return;
    }
    if (depth > 2) return push('d', '{…}');
    push('p', '{');
    Object.keys(v).forEach((k, i) => {
      if (i) push('p', ', ');
      push('k', /^[A-Za-z_$][\w$]*$/.test(k) ? k : JSON.stringify(k));
      push('p', ': ');
      walk(v[k], depth + 1);
    });
    push('p', '}');
  };
  walk(value, 0);
  return out;
}
export const typedText = (v, budget) => typedSegments(v, budget).map((s) => s.s).join('');

/** Structural check of a typed-JSON value. Returns a list of problems (empty = valid). */
export function validateTyped(v, path = 'value', errors = [], depth = 0) {
  if (errors.length > 20 || depth > 400) return errors;
  if (v === null || typeof v === 'string' || typeof v === 'boolean') return errors;
  if (typeof v === 'number') {
    if (!Number.isFinite(v)) errors.push(`${path}: not a JSON number`);
    return errors;
  }
  if (typeof v !== 'object') { errors.push(`${path}: unsupported JSON type`); return errors; }
  if (Array.isArray(v)) { v.forEach((x, i) => validateTyped(x, `${path}[${i}]`, errors, depth + 1)); return errors; }
  if (!('$t' in v)) { for (const k of Object.keys(v)) validateTyped(v[k], `${path}.${k}`, errors, depth + 1); return errors; }
  const need = (cond, msg) => { if (!cond) errors.push(`${path}: ${msg}`); };
  const b64ok = (s) => typeof s === 'string' && /^[A-Za-z0-9+/]*={0,2}$/.test(s) && s.length % 4 === 0;
  switch (v.$t) {
    case 'undefined': case 'hole': break;
    case 'number': need(['NaN', 'Infinity', '-Infinity', '-0'].includes(v.v), '"number" needs v: "NaN", "Infinity", "-Infinity" or "-0"'); break;
    case 'bigint': need(typeof v.v === 'string' && /^-?\d+$/.test(v.v), '"bigint" needs v as a decimal string'); break;
    case 'date': need(v.v === null || (typeof v.v === 'number' && Number.isFinite(v.v)), '"date" needs v as epoch milliseconds or null'); break;
    case 'regexp': need(typeof v.source === 'string', '"regexp" needs a source string'); break;
    case 'map':
      need(Array.isArray(v.entries) && v.entries.every((e) => Array.isArray(e) && e.length === 2), '"map" needs entries: [[key, value], …]');
      if (Array.isArray(v.entries)) v.entries.forEach((e, i) => { if (Array.isArray(e)) { validateTyped(e[0], `${path}.entries[${i}][0]`, errors, depth + 1); validateTyped(e[1], `${path}.entries[${i}][1]`, errors, depth + 1); } });
      break;
    case 'set':
      need(Array.isArray(v.values), '"set" needs values: […]');
      if (Array.isArray(v.values)) v.values.forEach((x, i) => validateTyped(x, `${path}.values[${i}]`, errors, depth + 1));
      break;
    case 'arraybuffer': need(b64ok(v.b64), '"arraybuffer" needs b64 as Base64'); break;
    case 'typedarray': need(TYPED_KINDS.includes(v.kind), `"typedarray" needs kind, one of ${TYPED_KINDS.join(', ')}`); need(b64ok(v.b64), '"typedarray" needs b64 as Base64'); break;
    case 'blob': need(b64ok(v.b64), '"blob" needs b64 as Base64'); break;
    case 'file': need(typeof v.name === 'string', '"file" needs a name'); need(b64ok(v.b64), '"file" needs b64 as Base64'); break;
    case 'error': need(typeof v.message === 'string' || v.message === undefined, '"error" message must be a string'); break;
    case 'imagedata': need(Number.isInteger(v.width) && Number.isInteger(v.height) && v.width > 0 && v.height > 0, '"imagedata" needs width and height'); need(b64ok(v.b64), '"imagedata" needs b64 as Base64'); break;
    case 'cryptokey': need(v.jwk && typeof v.jwk === 'object', '"cryptokey" needs a jwk'); need(v.algorithm && typeof v.algorithm === 'object', '"cryptokey" needs an algorithm'); break;
    case 'boxed': need(['Boolean', 'Number', 'String'].includes(v.kind), '"boxed" needs kind Boolean, Number or String'); break;
    case 'array':
      need(Number.isInteger(v.length) && v.length >= 0, '"array" needs a length');
      need(v.items && typeof v.items === 'object', '"array" needs items: {index: value}');
      if (v.items && typeof v.items === 'object') for (const k of Object.keys(v.items)) validateTyped(v.items[k], `${path}.items[${k}]`, errors, depth + 1);
      break;
    case 'object':
      need(Array.isArray(v.entries) && v.entries.every((e) => Array.isArray(e) && e.length === 2 && typeof e[0] === 'string'), '"object" needs entries: [[key, value], …]');
      if (Array.isArray(v.entries)) v.entries.forEach((e, i) => Array.isArray(e) && validateTyped(e[1], `${path}.entries[${i}][1]`, errors, depth + 1));
      break;
    case 'def': need(Number.isInteger(v.id), '"def" needs an integer id'); validateTyped(v.v, `${path}.v`, errors, depth + 1); break;
    case 'ref': need(Number.isInteger(v.id), '"ref" needs an integer id'); break;
    case 'unsupported': break;
    default: errors.push(`${path}: unknown type tag "${v.$t}"`);
  }
  return errors;
}

/** Does this typed value contain anything the browser refused to export? */
export function findUnsupported(v, found = [], depth = 0, max = 6) {
  if (v === null || typeof v !== 'object' || depth > 400 || found.length >= max) return found;
  if (Array.isArray(v)) { for (const x of v) findUnsupported(x, found, depth + 1, max); return found; }
  if (v.$t === 'unsupported') { found.push(v.kind || 'value'); return found; }
  for (const k of Object.keys(v)) if (k !== 'b64') findUnsupported(v[k], found, depth + 1, max);
  return found;
}
