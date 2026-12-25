# Larder — research summary

Stage 1 of 6. What exists, what to adopt, what to avoid, and how Chrome and Firefox differ.
Claims marked **probed** were checked on 2026-12-25 by running a throwaway extension in
Chrome 159 and Firefox 160; everything else comes from documentation or store listings.

## 1. Existing tools

| Tool | What it does well | Where it falls short |
|---|---|---|
| Cookie-Editor (cgagnier), EditThisCookie and its successors | One-click popup, cookie list for the current tab, JSON / Netscape / header export | Cookies only. Popup closes as soon as you click the page. No undo. Several look-alike listings; one carries sponsored content |
| Browser DevTools (Chrome Application panel, Firefox Storage Inspector) | Covers every storage type, authoritative | No export or import, no snapshots, no bulk copy, IndexedDB is read-mostly, several clicks deep, different in each browser |
| StorageDump, Storage Explorer, StashView and similar | Several storage types in one view; some export to ZIP or JSON | Tiny user bases, read-mostly IndexedDB, restore needs the database to exist already, no cross-browser file, generic UI |
| Session Importer, State Mover | Snapshot a login state and restore it; staging step before import | Cookies and localStorage only; no diff; no IndexedDB or Cache Storage |
| DB clients used as a UI reference (TablePlus, Postico), API clients (Bruno, HTTPie), launchers (Raycast, Linear's palette) | Dense grids, inline editing, keyboard-first, command palette, visible undo | — |

Store listings are vendor copy, and one comparison page was a paid placement, so I treated
them as feature inventories, not as evidence of quality.

### Adopt
- **Current-site focus with zero setup**: open it and you are looking at this tab's data.
- **A docked surface that stays open** while you click around the page (side panel / sidebar), instead of a popup that closes on blur. The same app also opens in a full tab.
- **Dense grid + detail editor** from database clients; one click to copy a value.
- **A staging step before import** (validate → preview → merge or replace → report).
- **Named snapshots** for login states, with one-click switching and a diff.
- **Command palette and single-key shortcuts**; undo for everything destructive.
- **Copy-as formats developers paste every day**: JSON, `Cookie:` header, `Set-Cookie`, cURL, Netscape, `document.cookie`, Playwright `storageState`.

### Avoid
- Cookie-only scope; a popup as the only surface.
- Destructive actions with a confirm box and no undo.
- IndexedDB restore that needs the schema to exist first, or that flattens Dates, Blobs, Maps and Sets to strings.
- A ZIP of loose files (hard to diff, hard to validate) — one self-describing JSON file instead, optionally gzipped.
- Any network access, analytics, sponsored content or remote code.
- An always-on content script. Larder injects on demand only.

## 2. Chrome and Firefox API differences

| Topic | Chrome 159 | Firefox 160 | Decision |
|---|---|---|---|
| Background | `service_worker` | `background.scripts` (event page) | Separate manifests from one base; background is tiny, the UI talks to the APIs directly |
| Docked UI | `sidePanel` API, opens on toolbar click via `setPanelBehavior` | `sidebar_action`, `sidebarAction.toggle()` inside `action.onClicked` | Same `app.html` in both |
| API namespace | `chrome.*` (promises) | `browser.*` (promises) | `globalThis.browser ?? globalThis.chrome` |
| Page storage from an injected script, **isolated world** (**probed**) | Everything works: localStorage, sessionStorage, IndexedDB, Cache Storage, service workers, OPFS | Works for strings, but IndexedDB values arrive behind Xray wrappers (`instanceof Map` is false) and OPFS async iteration throws | Chrome: isolated world. Firefox: `world: "MAIN"` (supported since Firefox 128) |
| Page storage, **main world** (**probed**) | Works | Works, values behave normally | — |
| `executeScript` payload size (**probed**) | 80 MB argument and 80 MB result both pass | Same | Page through data in ~8–16 MB batches anyway; no chunk protocol needed for normal sizes |
| `executeScript` result type | JSON-serialised | Structured clone | The page agent always returns a JSON string, so both behave the same |
| Cookie `sameSite` (**probed**) | `no_restriction`, `lax`, `strict`, `unspecified` | Same four values (returns `unspecified` too) | File format uses `none`/`lax`/`strict`/`unspecified` |
| Partitioned cookies (**probed**) | `partitionKey: {topLevelSite, hasCrossSiteAncestor}`; `getAll({partitionKey: {}})` returns all partitions | Same shape and behaviour | One code path |
| First-party isolation | — | `firstPartyDomain` on every cookie | Kept in the file when non-empty; ignored by Chrome |
| Cookie stores | `"0"`, `"1"` (incognito) | `firefox-default`, `firefox-private`, `firefox-container-N`; `tab.cookieStoreId` | Always operate on the tab's own store, which gives container support for free; container name and colour via `contextualIdentities` (Firefox only) |
| `SameSite=None` without `Secure` (**probed**) | Rejected | Rejected with a clear message | Validate in the editor before saving |
| `storage.estimate()` (**probed**) | Returns `usageDetails` per type | Total only | Show the breakdown where the browser provides it; compute cookie / localStorage / sessionStorage sizes ourselves |
| Match patterns with a port (**probed**) | Accepted in `tabs.query` | `tabs.query({url: "http://localhost:8931/*"})` matches nothing | Never put ports in patterns; filter tabs in code |
| Host permissions | Granted at install | Granted at install since Firefox 127; user can revoke | Request `<all_urls>`, check with `permissions.contains`, show a "Grant access" state if missing |
| File pickers in popups | Fine | Opening a file dialog closes the popup | Default surface is the side panel; in popup mode file actions open the workbench tab |
| Restricted pages | `chrome://`, Web Store, `view-source:` | `about:`, addons.mozilla.org and other restricted domains | Scheme check for a full-page message; per-section error when only scripting is blocked |
| IndexedDB `deleteDatabase` / version change | Blocked while the page holds a connection | Same | Timeout → fall back to emptying stores; for schema changes offer "reload and retry", which recreates the schema at `document_start` before page scripts run |

## 3. Testing approach found during research
- Branded Chrome ≥ 137 ignores `--load-extension`, but Puppeteer's `browser.installExtension()` (CDP `Extensions.loadUnpacked` over a pipe) loads an unpacked extension into the **real installed Chrome 159**, headless, with a throwaway profile (**probed**).
- Firefox 160 installs a temporary add-on through WebDriver BiDi (`webExtension.install`). Navigating to `moz-extension://` pages additionally needs `MOZ_REMOTE_ALLOW_SYSTEM_ACCESS=1` and a fixed UUID via the `extensions.webextensions.uuids` pref (**probed**).
- Neither run touches the everyday browser profile.

## 4. What developers need most (drives the "extras")
Ranked by how often the task comes up when testing a site:
1. Switch between login states (logged out / user / admin) without logging in again → **snapshots**.
2. "Start clean" without losing one or two things → **clear site data with pinned items kept**, plus **undo**.
3. Move a state to another browser, machine, teammate or test runner → **one-file export/import**, **Playwright `storageState`**.
4. Find where a token lives → **find everywhere** across all storage types.
5. Read a value → **JSON formatting, JWT decoding with expiry, URL/Base64 decoding, timestamp detection**.
6. Reproduce a request → **copy as cURL / header**.
7. Test expiry handling → **expiry presets, "expire now"**.
8. Watch what the page writes → **live refresh with change highlighting**.

## Sources
- [Chrome `cookies` API reference](https://developer.chrome.com/docs/extensions/reference/api/cookies)
- [Chrome `scripting` API reference](https://developer.chrome.com/docs/extensions/reference/api/scripting.md)
- [Chrome `sidePanel` API reference](https://developer.chrome.com/docs/extensions/reference/api/sidePanel)
- [Mozilla add-ons blog: Manifest V3 updates landed in Firefox 128](https://blog.mozilla.org/addons/2024/07/10/manifest-v3-updates-landed-in-firefox-128/)
- [Bugzilla 1736575: execution world MAIN in `scripting.executeScript()`](https://bugzilla.mozilla.org/show_bug.cgi?id=1736575)
- [PSA: removing `--load-extension` in branded Chrome builds](https://groups.google.com/a/chromium.org/g/chromium-extensions/c/1-g8EFx2BBY/m/S0ET5wPjCAAJ)
- [Cookie-Editor on addons.mozilla.org](https://addons.mozilla.org/en-GB/firefox/addon/cookie-editor/)
- [Cookie-Editor on the Chrome Web Store](https://chromewebstore.google.com/detail/gieaaboadafdijjoamoeeokabfddiplg)
- [StorageDump on the Chrome Web Store](https://chromewebstore.google.com/detail/storagedump/kihoghfekemdccfnpjefmggehpgnjnab)
- [Session Importer on addons.mozilla.org](https://addons.mozilla.org/addon/session-importer/)
- [State Mover on addons.mozilla.org](https://addons.mozilla.org/en-US/firefox/addon/state-mover/)
