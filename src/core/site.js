// Turn a tab into the "site" Larder works on, and explain pages it cannot work on.
import { api, BROWSER_NAME, IS_FIREFOX } from '../shared/api.js';
import { registrableDomain, schemefulSite } from '../shared/psl.js';

const CHROME_BLOCKED = ['chromewebstore.google.com', 'chrome.google.com'];
const FIREFOX_BLOCKED = ['addons.mozilla.org', 'accounts.firefox.com', 'accounts-static.cdn.mozilla.net', 'api.accounts.firefox.com', 'content.cdn.mozilla.net', 'discovery.addons.mozilla.org', 'install.mozilla.org', 'oauth.accounts.firefox.com', 'profile.accounts.firefox.com', 'support.mozilla.org', 'sync.services.mozilla.com'];

/** Why a URL is off limits, or null. → {title, body, scheme} */
export function restriction(url) {
  let u;
  try { u = new URL(url); } catch { u = null; }
  if (!url || !u) return { title: 'Nothing to show yet', body: 'This tab has no page loaded. Open a website and Larder will show its cookies and storage.', scheme: '' };
  const scheme = u.protocol.replace(':', '');
  if (scheme === 'http' || scheme === 'https') return null;
  if (scheme === 'file') return { scheme, title: 'Local files have no site data to manage', body: 'Pages opened from disk have no cookies, and browsers keep extensions out of their storage. Serve the page from localhost to work on it.' };
  if (['chrome', 'about', 'edge', 'brave', 'resource', 'view-source', 'devtools', 'chrome-error'].includes(scheme)) return { scheme, title: `${BROWSER_NAME} keeps this page off limits`, body: `Extensions cannot read or change ${BROWSER_NAME}'s own pages. Open a website and Larder will show its cookies and storage.` };
  if (scheme === 'chrome-extension' || scheme === 'moz-extension') return { scheme, title: 'This is an extension page', body: 'Extensions cannot manage each other\'s data. Switch to a website tab.' };
  return { scheme, title: 'This kind of page has no site data', body: `Larder works on http and https pages. This tab is showing a ${scheme}: URL.` };
}

export const isStorePage = (host) => (IS_FIREFOX ? FIREFOX_BLOCKED : CHROME_BLOCKED).includes(host);

async function storeIdFor(tab) {
  if (tab.cookieStoreId) return tab.cookieStoreId; // Firefox
  try {
    const stores = await api.cookies.getAllCookieStores();
    const s = stores.find((x) => x.tabIds && x.tabIds.includes(tab.id));
    if (s) return s.id;
  } catch { /* fall through */ }
  return tab.incognito ? '1' : '0';
}

async function containerFor(storeId) {
  if (!IS_FIREFOX || !api.contextualIdentities || !/^firefox-container-/.test(storeId)) return null;
  const fallback = { name: `Container ${storeId.replace('firefox-container-', '')}`, color: null };
  try {
    const c = await api.contextualIdentities.get(storeId);
    return c && c.name ? { name: c.name, color: c.colorCode || c.color || null } : fallback;
  } catch { return fallback; } // containers created by other tools are not listed, but their cookie store still works
}

/** tab → site description used everywhere else. */
export async function describeTab(tab) {
  const base = { tabId: tab.id, windowId: tab.windowId, url: tab.url || '', title: tab.title || '', favIconUrl: tab.favIconUrl || '', incognito: !!tab.incognito, loading: tab.status === 'loading' };
  const r = restriction(base.url);
  if (r) return { ...base, status: 'restricted', restriction: r, host: '', origin: '', key: `restricted:${base.url}` };
  const u = new URL(base.url);
  const storeId = await storeIdFor(tab);
  const site = {
    ...base,
    status: 'ready',
    scheme: u.protocol.replace(':', ''),
    host: u.hostname,
    port: u.port,
    origin: u.origin,
    registrable: registrableDomain(u.hostname),
    topLevelSite: schemefulSite(base.url),
    storeId,
    container: await containerFor(storeId),
    private: !!tab.incognito,
    storePage: isStorePage(u.hostname),
  };
  site.key = `${site.origin}|${storeId}`;
  try {
    const granted = await api.permissions.contains({ origins: [`*://${u.hostname}/*`] });
    if (!granted) site.status = 'noperm';
  } catch { /* assume granted */ }
  return site;
}

export async function requestAccess(site) {
  return api.permissions.request({ origins: [`*://${site.host}/*`] });
}

export async function activeTab(windowId) {
  const q = windowId != null ? { active: true, windowId } : { active: true, currentWindow: true };
  const [tab] = await api.tabs.query(q);
  return tab || null;
}
