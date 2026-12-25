// One handle for the extension APIs in both browsers.
export const api = globalThis.browser ?? globalThis.chrome;
/* global __BROWSER__, __VERSION__ */
export const BROWSER = typeof __BROWSER__ !== 'undefined' ? __BROWSER__ : globalThis.browser ? 'firefox' : 'chrome';
export const IS_FIREFOX = BROWSER === 'firefox';
export const VERSION = typeof __VERSION__ !== 'undefined' ? __VERSION__ : '0.0.0';
export const BROWSER_NAME = IS_FIREFOX ? 'Firefox' : 'Chrome';
export const IS_MAC = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent || '');
export const MOD = IS_MAC ? '⌘' : 'Ctrl+';
export const SHIFT = IS_MAC ? '⇧' : 'Shift+';
export function browserVersion() {
  const m = (typeof navigator !== 'undefined' ? navigator.userAgent : '').match(IS_FIREFOX ? /Firefox\/(\d+)/ : /Chrome\/(\d+)/);
  return m ? m[1] : '';
}
