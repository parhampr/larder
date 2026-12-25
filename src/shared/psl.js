// Registrable domain ("site") lookup with the bundled Public Suffix List.
import { PSL_RULES } from './psl-data.js';

let rules;
let wild;
let exceptions;

function load() {
  if (rules) return;
  rules = new Set();
  wild = new Set();
  exceptions = new Set();
  for (const r of PSL_RULES.split(' ')) {
    if (r.startsWith('!')) exceptions.add(r.slice(1));
    else if (r.startsWith('*.')) wild.add(r.slice(2));
    else rules.add(r);
  }
}

export const isIp = (host) => /^\d{1,3}(\.\d{1,3}){3}$/.test(host) || host.includes(':') || host.startsWith('[');

/** The public suffix of a host name ("co.uk" for "a.b.co.uk"). */
export function publicSuffix(host) {
  load();
  const labels = host.toLowerCase().replace(/\.$/, '').split('.');
  for (let i = 0; i < labels.length; i++) {
    const cand = labels.slice(i).join('.');
    if (exceptions.has(cand)) return labels.slice(i + 1).join('.');
    if (rules.has(cand)) return cand;
    if (i + 1 < labels.length && wild.has(labels.slice(i + 1).join('.'))) return cand;
  }
  return labels[labels.length - 1]; // implicit "*" rule
}

/** eTLD+1. IP addresses and single-label hosts (localhost) are returned unchanged. */
export function registrableDomain(host) {
  if (!host) return host;
  host = host.toLowerCase().replace(/\.$/, '');
  if (isIp(host) || !host.includes('.')) return host;
  const suffix = publicSuffix(host);
  if (host === suffix) return host;
  const keep = suffix.split('.').length + 1;
  return host.split('.').slice(-keep).join('.');
}

/** Schemeful site as used in cookie partition keys: "https://example.com". */
export function schemefulSite(url) {
  try {
    const u = new URL(url);
    return `${u.protocol}//${registrableDomain(u.hostname)}`;
  } catch { return ''; }
}
