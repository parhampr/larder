// Cookies through the browser API, always in the tab's own cookie store and across all partitions.
import { api, IS_FIREFOX } from '../shared/api.js';
import { cookieHost, cookieId, cookieUrls, domainMatches, fromApi, toApiRef, toApiSet } from '../shared/cookies.js';

const opts = (site) => ({ storeId: site.storeId, firefox: IS_FIREFOX });
const base = (site) => (IS_FIREFOX ? { storeId: site.storeId, firstPartyDomain: null, partitionKey: {} } : { storeId: site.storeId, partitionKey: {} });

const clean = (e) => String((e && e.message) || e).replace(/^Error:\s*/, '');

async function getAll(details) {
  try { return await api.cookies.getAll(details); } catch (e) {
    // Older builds reject partitionKey: {} — retry without it rather than show nothing.
    if (details.partitionKey) { const { partitionKey, ...rest } = details; return api.cookies.getAll(rest); }
    throw e;
  }
}

/**
 * Cookies for the site.
 *  scope 'host': every cookie that applies to the tab's host, on any path
 *  scope 'site': every cookie on the registrable domain and its sub-domains
 *  scope 'url':  only what the browser would send to the tab's URL (what files made before the host scope cover)
 *  embedded: also third-party cookies partitioned under this site
 * `elsewhere` counts the cookies on the registrable domain that the host scope leaves out.
 *
 * The host scope is not "what the browser sends to this URL": a session cookie on Path=/api
 * belongs to the page's host but is never sent to the page itself, and a list that hides it
 * reads as "this site has no cookies".
 */
export async function listCookies(site, { scope = 'host', embedded = false } = {}) {
  const onSite = scope === 'url' ? [] : (await getAll({ ...base(site), domain: site.registrable })).map(fromApi);
  let own = onSite;
  let elsewhere = 0;
  if (scope === 'url') own = (await getAll({ ...base(site), url: site.url })).map(fromApi);
  else if (scope !== 'site') {
    own = onSite.filter((c) => domainMatches(c, site.host));
    elsewhere = onSite.length - own.length;
    // Normally a subset of the above. Kept so a browser whose public suffix list differs from the bundled one cannot hide a cookie.
    try { own = own.concat((await getAll({ ...base(site), url: site.url })).map(fromApi)); } catch { /* the domain query already answered */ }
  }
  const seen = new Set();
  const out = [];
  const add = (c) => { const id = cookieId(c); if (seen.has(id)) return false; seen.add(id); out.push(c); return true; };
  own.forEach(add);
  let embeddedIds = new Set();
  let embeddedCount = 0;
  try {
    const part = (await api.cookies.getAll({ storeId: site.storeId, partitionKey: { topLevelSite: site.topLevelSite }, ...(IS_FIREFOX ? { firstPartyDomain: null } : {}) })).map(fromApi);
    const extra = part.filter((c) => !seen.has(cookieId(c)));
    embeddedCount = extra.length;
    if (embedded) { embeddedIds = new Set(extra.map(cookieId)); extra.forEach(add); }
  } catch { /* partition query unsupported */ }
  return { cookies: out, embeddedCount, embeddedIds, elsewhere };
}

/** The live cookie with the same identity as `ref`, or null. */
export async function findCookie(site, ref) {
  const id = cookieId(ref);
  const found = await getAll({ ...base(site), domain: cookieHost(ref), name: ref.name });
  for (const raw of found) { const c = fromApi(raw); if (cookieId(c) === id) return c; }
  return null;
}

export async function setCookie(site, c) {
  if (c.expires != null && c.expires <= Date.now() / 1000) { await removeCookie(site, c); return null; } // an expired cookie is a delete
  let firstError = null;
  for (const url of cookieUrls(c)) {
    try {
      const res = await api.cookies.set(toApiSet(c, { ...opts(site), url }));
      if (res) return fromApi(res);
      firstError = firstError || (api.runtime.lastError && api.runtime.lastError.message) || 'The browser rejected this cookie.';
    } catch (e) { firstError = firstError || clean(e); }
  }
  throw new Error(firstError || 'The browser rejected this cookie.');
}

/**
 * Remove exactly one cookie. cookies.remove() matches by URL and name, which can also hit a
 * same-named cookie on a parent domain or path; any such bystander is put back.
 */
export async function removeCookie(site, ref) {
  const live = await findCookie(site, ref);
  if (!live) return false;
  const id = cookieId(live);
  const around = { ...base(site), name: live.name, domain: site.registrable && cookieHost(live).endsWith(site.registrable) ? site.registrable : cookieHost(live) };
  const before = (await getAll(around)).map(fromApi);
  let after = new Set(before.map(cookieId));
  let error = null;
  urls: for (const url of cookieUrls(live)) {
    // remove() takes the first cookie that matches the URL and name. With a same-named cookie on a
    // parent domain or another path, that may not be ours, so keep going while something still goes.
    for (let turn = 0; turn <= before.length; turn++) {
      try { await api.cookies.remove(toApiRef(live, { ...opts(site), url })); } catch (e) { error = error || clean(e); }
      const now = new Set((await getAll(around)).map((c) => cookieId(fromApi(c))));
      const shrank = now.size < after.size;
      after = now;
      if (!after.has(id)) break urls;
      if (!shrank) break; // this URL does not reach it; try the other scheme
    }
  }
  for (const c of before) {
    if (cookieId(c) !== id && !after.has(cookieId(c))) { try { await setCookie(site, c); } catch { /* best effort */ } }
  }
  if (after.has(id)) throw new Error(error || 'The browser did not remove this cookie.');
  return true;
}

/** Subscribe to cookie changes that may concern `getSite()`. Returns an unsubscribe function. */
export function onCookiesChanged(getSite, cb) {
  const handler = (info) => {
    const site = getSite();
    if (!site || site.status !== 'ready') return;
    const c = info.cookie;
    if (c.storeId && c.storeId !== site.storeId) return;
    const host = String(c.domain).replace(/^\./, '');
    const mine = host === site.host || site.host.endsWith(`.${host}`) || host.endsWith(`.${site.registrable}`) || host === site.registrable || (c.partitionKey && c.partitionKey.topLevelSite === site.topLevelSite);
    if (mine) cb(info);
  };
  api.cookies.onChanged.addListener(handler);
  return () => api.cookies.onChanged.removeListener(handler);
}
