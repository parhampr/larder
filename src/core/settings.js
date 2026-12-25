// Settings and pins, kept in storage.local.
import { api } from '../shared/api.js';

export const DEFAULTS = {
  theme: 'system', // system | light | dark
  toolbarOpens: 'panel', // panel | popup
  cookieScope: 'host', // host | site
  reloadAfterImport: true,
  reloadAfterClear: true,
  reloadAfterSwitch: true,
  gzip: false,
  keepPins: true,
  exportTypes: ['cookies', 'local', 'session', 'idb', 'cache', 'workers', 'files'],
  hintsSeen: false,
};

export async function loadSettings() {
  const { settings } = await api.storage.local.get('settings');
  const out = { ...DEFAULTS, ...(settings || {}) };
  if (out.cookieScope !== 'site') out.cookieScope = 'host'; // saved as 'page' by earlier builds
  return out;
}
export async function saveSettings(patch) {
  const next = { ...(await loadSettings()), ...patch };
  await api.storage.local.set({ settings: next });
  return next;
}

const EMPTY = { cookies: [], local: [], session: [] };
export async function loadPins(siteKey) {
  const { pins } = await api.storage.local.get('pins');
  return { ...EMPTY, ...((pins && pins[siteKey]) || {}) };
}
export async function savePins(siteKey, value) {
  const { pins } = await api.storage.local.get('pins');
  const all = pins || {};
  if (!value.cookies.length && !value.local.length && !value.session.length) delete all[siteKey];
  else all[siteKey] = value;
  await api.storage.local.set({ pins: all });
}
