// The undo log. Every change is recorded with the image of what it replaced.
import { uid } from '../shared/util.js';
import { dbAll, dbDelete, dbGet, dbPut, fromBlob, toBlob } from './db.js';
import { findUnsupported } from '../shared/typed.js';
import { captureScopes, finishBlocked, restoreImages, scopeOf } from './engine.js';

const MAX_PER_SITE = 30;
const MAX_TOTAL_BYTES = 400e6;
const MAX_AGE = 14 * 86400e3;
let seq = 0;
const now = () => Date.now() + (seq = (seq + 1) % 1000) / 1000; // strictly increasing inside one millisecond

const meta = ({ blob, ...m }) => m;

export async function listLog(siteKey) {
  const all = await dbAll('undo', 'site', siteKey);
  return all.map(meta).sort((a, b) => a.at - b.at);
}

async function prune(siteKey) {
  const mine = (await dbAll('undo', 'site', siteKey)).filter((e) => e.kind === 'undo').sort((a, b) => a.at - b.at);
  while (mine.length > MAX_PER_SITE) await dbDelete('undo', mine.shift().id);
  const all = (await dbAll('undo')).sort((a, b) => a.at - b.at);
  let total = all.reduce((n, e) => n + (e.bytes || 0), 0);
  const cutoff = Date.now() - MAX_AGE;
  for (const e of all) {
    if (total <= MAX_TOTAL_BYTES && e.at >= cutoff) break;
    await dbDelete('undo', e.id);
    total -= e.bytes || 0;
  }
}

async function push(siteKey, kind, label, images, extra = {}) {
  const blob = toBlob(images);
  const entry = { id: uid(), site: siteKey, at: now(), kind, label, bytes: blob.size, partial: images.some((i) => i.tooLarge), ...extra, blob };
  await dbPut('undo', entry);
  return meta(entry);
}

/** Record a finished change. Drops the redo stack: history has branched. */
export async function record(site, label, beforeImages, extra) {
  for (const e of await dbAll('undo', 'site', site.key)) if (e.kind === 'redo') await dbDelete('undo', e.id);
  const entry = await push(site.key, 'undo', label, beforeImages, extra);
  await prune(site.key);
  return entry;
}

/**
 * Apply a change with an undo copy.
 *  images: what the affected data should become (restored with the engine), or
 *  run:    a function that performs the change itself; then `scopes` says what it touches.
 */
export async function mutate(ctx, { label, images = [], scopes, run, undoable = true, extra }) {
  const sc = (scopes || images.map(scopeOf)).filter(Boolean);
  const before = undoable && sc.length ? await captureScopes(ctx, sc, ctx.undoBudget) : [];
  // Some of what is about to be replaced may have no usable copy: too large to keep, unreadable, or
  // holding values the browser will not hand out. Ask before destroying it.
  const loss = unrecoverable(before);
  const grave = loss.filter((l) => l.ask);
  if (grave.length && ctx.confirmLoss && !(await ctx.confirmLoss(grave, label))) return { report: null, entry: null, loss, cancelled: true };
  // The copy is saved before anything changes. If the panel closes half-way, it is the only way back.
  const entry = undoable && before.length ? await record(ctx.site, label, before, extra) : null;
  let report;
  try { report = run ? await run() : await restoreImages(ctx, images); } catch (e) {
    if (entry) await dropEntry(entry.id); // a change that threw did not happen
    throw e;
  }
  return { report, entry, loss };
}

const cacheEntries = (img) => (img.kind === 'cache.all' ? (img.caches || []).flatMap((c) => c.entries || []) : img.kind === 'cache.cache' ? img.entries || [] : img.kind === 'cache.entries' ? img.present || [] : []);
/**
 * What an undo of these before-images could not bring back. → [{what, why, ask}]
 * `ask` marks a whole type with no copy at all (too large, or unreadable): worth stopping for.
 * The rest are single values no script can copy; they are reported afterwards.
 */
export function unrecoverable(before) {
  const out = [];
  for (const img of before) {
    const kind = String(img.kind);
    if (img.tooLarge) { out.push({ what: img.label || kind, why: img.reason ? `could not be read, so there is no undo copy (${img.reason})` : 'is too large to keep an undo copy', ask: true }); continue; }
    if (kind.startsWith('idb')) {
      const kinds = findUnsupported(img, [], 0, 10000);
      if (kinds.length) out.push({ what: `${kinds.length} IndexedDB value${kinds.length === 1 ? '' : 's'} (${[...new Set(kinds)].join(', ')})`, why: 'cannot be copied out of the browser', ask: false });
    } else if (kind.startsWith('cache')) {
      const n = cacheEntries(img).filter((e) => e.response && e.response.body && e.response.body.opaque).length;
      if (n) out.push({ what: `${n} opaque cached response${n === 1 ? '' : 's'}`, why: 'cannot be read by any script', ask: false });
    }
  }
  return out;
}

async function step(ctx, from, to) {
  const all = (await dbAll('undo', 'site', ctx.site.key)).filter((e) => e.kind === from).sort((a, b) => a.at - b.at);
  const entry = all[all.length - 1];
  if (!entry) return null;
  const images = await fromBlob(entry.blob);
  const mirror = await captureScopes(ctx, images.map((i) => i.scope || scopeOf(i)));
  const report = await restoreImages(ctx, images);
  // Databases the page holds open are rebuilt through a reload rather than left half-restored.
  const reloaded = report.total.blocked.length ? await finishBlocked(ctx, report) : false;
  // If the restore did not go through (tab unreachable, a database still blocked), this entry is
  // the only copy of the data: keep it so the step can be tried again.
  if (report.total.blocked.length || report.total.failed.some((f) => f.whole)) return { label: entry.label, report, reload: entry.reload, reloaded, kept: true };
  await dbDelete('undo', entry.id);
  await push(ctx.site.key, to, entry.label, mirror, { reload: entry.reload });
  return { label: entry.label, report, reload: entry.reload, reloaded };
}

export const undo = (ctx) => step(ctx, 'undo', 'redo');
export const redo = (ctx) => step(ctx, 'redo', 'undo');
export async function dropEntry(id) { if (await dbGet('undo', id)) await dbDelete('undo', id); }
