# Larder — specification

Stage 2 of 6. Larder is a Manifest V3 extension for Chrome and Firefox that lets a developer
view, edit, copy, export, import and clear everything a site has stored in their own browser.

Everything runs locally. The extension makes no network requests and ships no remote code.

## 1. Surfaces

One app (`app.html`) rendered in three places. Layout adapts to the width it is given.

| Surface | How it opens | Target tab |
|---|---|---|
| **Side panel** (Chrome `sidePanel`, Firefox sidebar) — default | Toolbar button, or `Alt+Shift+L` | Follows the active tab of its window, live |
| **Workbench tab** | "Open in tab" button, command palette | Fixed to the tab it was opened from; a tab picker switches it |
| **Popup** (optional, off by default) | Toolbar button when chosen in Settings | Active tab at the moment it opens |

Width classes: *narrow* < 560 px (side panel), *medium* 560–899 px (popup), *wide* ≥ 900 px (workbench).

## 2. Sections

`Cookies · Local · Session · IndexedDB · Cache · Workers · Files` plus `Snapshots` and `Activity`.
Each section shows a live count. Digits `1`–`9` switch section.

### 2.1 Cookies
- **Scope**: *Host* (every cookie that applies to the tab's host: its own and those of its parent domains, on every path, in every partition) or *Site* (registrable domain and all sub-domains; uses the bundled Public Suffix List). Neither is limited to what the browser sends to the page URL, so a cookie on `Path=/api` is listed on a page outside `/api`. A chip adds third-party cookies partitioned under this site when any exist. When the host has no cookies but the site does, the empty state gives the count and switches to *Site*.
- **Narrow layout**: no Domain and Path columns; a row carries a label (`.example.com/api`, `/checkout`) when its cookie is not host-only on the tab's host with path `/`.
- **Import safety**: only cookies of the current site (and third-party cookies partitioned under it) are written; Replace removes cookies only inside the scope the file records (`source.cookieScope`, `source.embedded`), or what the page URL receives when the file records none; expired cookies in a file are skipped.
- **List**: name, value, domain, path, expiry (relative, absolute on hover), size, flags (Secure, HttpOnly, SameSite, Partitioned, Session, host-only). Sort by any column. Search across name, value and domain. Filter menu: Secure, HttpOnly, Session, Partitioned, expiring within a day, Pinned.
- **Editor**: name, value, domain (or host-only), path, expiry (date-time, *Session*, presets +1 h / +1 d / +7 d / +30 d / +1 y, *Expire now*), Secure, HttpOnly, SameSite (Unset / Lax / Strict / None), Partitioned with its top-level site. HttpOnly and partitioned cookies are fully editable.
- **Validation before saving**: `SameSite=None` needs Secure; `__Host-` needs Secure, `Path=/`, host-only; `__Secure-` needs Secure; Partitioned needs Secure; size over 4096 bytes warns; expiry beyond 400 days notes the browser cap.
- **Actions** on one, several or all: copy value, copy as (§5.2), duplicate, pin, delete, export selection, import, clear.
- Changing name, domain, path or partition replaces the old cookie only after the new one has been stored.
- Live: `cookies.onChanged` refreshes the list and flashes changed rows.

### 2.2 Local storage and Session storage
List (key, value preview, detected type, size), search, add, edit key and value, duplicate, pin, delete one / several / all, copy key, copy value, copy all as JSON, export, import.

### 2.3 IndexedDB
- Tree: databases → object stores (record count) → indexes.
- Records: paged table (100 per page, "load more"), browse by primary key or by any index, filter loaded rows. *Find everywhere* jumps straight to a matching record.
- Record editor: key and value in *typed JSON* (§4.3) with validation; add, edit, duplicate, delete one / several; clear store.
- Schema: create database, delete database, create / delete object store (name, key path, auto-increment), create / delete index (name, key path, unique, multi-entry). Schema changes bump the version and say so before running.
- Dates, Blobs, Files, typed arrays, ArrayBuffers, Maps, Sets, BigInt, RegExp, `undefined`, `NaN`/`±Infinity`/`-0`, sparse arrays, Error objects, ImageData, extractable CryptoKeys, shared references and cycles round-trip. Values that cannot be exported (non-extractable CryptoKey, file-system handles) are reported per record and never silently dropped.

### 2.4 Cache Storage
- Caches → entries (method, URL, status, content type, size).
- Entry detail: request headers, response headers, body preview (pretty JSON, text, image, hex), download body, copy URL, copy as cURL.
- Add or edit an entry (URL, status, headers, text body); delete entries; create / delete a cache.
- Export and import include response bodies (binary safe). Opaque responses cannot be read by any script; they are listed and reported as skipped.

### 2.5 Service workers
List each registration: scope, script URL, state (installing / waiting / active), `updateViaCache`. Actions: unregister (confirmation; not undoable), update, copy script URL. Exported for reference only; never re-registered on import.

### 2.6 Files (origin private file system) — stretch
Tree with sizes, preview (text, image, hex), download, upload, new folder, delete, clear. Included in export/import.

### 2.7 Storage usage
Header meter: usage and quota from `navigator.storage.estimate()`. Popover breakdown: browser-reported per-type usage where available (Chrome), plus cookie, localStorage and sessionStorage sizes computed by Larder.

### 2.8 Clear site data
One dialog: tick the types (all by default), see counts, choose "keep pinned items" and "reload tab afterwards". Red confirm button. Everything except service-worker unregistration can be undone. If the site stores more than the undo budget (150 MB) the dialog says which types will be cleared without an undo copy.

## 3. Developer extras

| Feature | Behaviour |
|---|---|
| **Snapshots** | Save the site's current state under a name (choose types). One click switches to a snapshot (replace + reload). Update, rename, duplicate, delete (undoable), export to file, import a file as a snapshot. Stored in the extension's own IndexedDB |
| **Compare** | Any two of: snapshots and the current state (a file can be saved as a snapshot first). Per type: added / removed / changed with old → new values |
| **Copy as** | Cookies as JSON, `Cookie:` header, `Set-Cookie` lines, cURL, Netscape `cookies.txt`, `document.cookie` script, Playwright `storageState` |
| **Value inspector** | Auto-detects and decodes JSON (tree, pretty-print, minify), JWT (header, payload, signature, issued / expiry with countdown), URL-encoded, Base64, Unix timestamps |
| **Undo / redo** | Every mutation is recorded with the state it replaced. `⌘Z` / `⇧⌘Z`, a toast with *Undo*, and an Activity list. 30 steps per site, kept across panel reopen |
| **Find everywhere** | One query across cookies, localStorage, sessionStorage, IndexedDB records, cache URLs and file names; results jump to the item |
| **Command palette** | `⌘K`: every action, section and snapshot, fuzzy-matched |
| **Pins** | Pinned cookies and storage keys survive *Clear* |
| **Live view** | Sections refresh when the page changes its data; changed rows flash |
| **Expiry tools** | Presets and *Expire now* for testing session handling |
| **Import from other tools** | Larder file, Playwright `storageState`, cookie JSON arrays (EditThisCookie / Cookie-Editor / Puppeteer field names), Netscape `cookies.txt`, raw `Cookie:` header, key–value JSON object for storage |
| **Cross-site import** | When the file comes from another host, offer to rewrite cookie domains to the current site (staging → localhost) |
| **Firefox containers** | Works on the tab's container store; shows the container name and colour |
| **Reload control** | Optional reload after import, clear and snapshot switch |

## 4. Single-file export and import

### 4.1 Export
Dialog: tick types (counts shown), optional gzip; the file name is shown before saving. Produces one file, `larder-<host>-<yyyymmdd-hhmmss>.json` (or `.json.gz`). Selection export (chosen cookies or keys) uses the same format.

### 4.2 File format (`larder.site-data`, version 1)

```jsonc
{
  "format": "larder.site-data",
  "version": 1,
  "exportedAt": "2026-12-25T09:30:00.000Z",
  "generator": { "name": "Larder", "version": "1.0.0", "browser": "chrome", "browserVersion": "159" },
  "source": { "url": "https://app.example.com/dashboard", "origin": "https://app.example.com", "host": "app.example.com", "title": "Dashboard" },
  "data": {
    "cookies": [
      { "name": "sid", "value": "abc", "domain": "app.example.com", "hostOnly": true, "path": "/",
        "secure": true, "httpOnly": true, "sameSite": "lax",        // none | lax | strict | unspecified
        "expires": 1798761600,                                      // unix seconds, null = session cookie
        "partitionKey": { "topLevelSite": "https://example.com", "hasCrossSiteAncestor": true }, // optional
        "firstPartyDomain": "example.com" }                         // optional, Firefox only
    ],
    "localStorage":   [["key", "value"]],
    "sessionStorage": [["key", "value"]],
    "indexedDB": [
      { "name": "app", "version": 3,
        "stores": [
          { "name": "todos", "keyPath": "id", "autoIncrement": false,
            "indexes": [{ "name": "by_done", "keyPath": "done", "unique": false, "multiEntry": false }],
            "records": [{ "key": 1, "value": { "id": 1, "due": { "$t": "date", "v": 1798761600000 } } }] }
        ] }
    ],
    "cacheStorage": [
      { "name": "static-v1",
        "entries": [
          { "request":  { "url": "https://app.example.com/app.js", "method": "GET", "headers": [["accept", "*/*"]] },
            "response": { "status": 200, "statusText": "OK", "type": "basic", "headers": [["content-type", "text/javascript"]],
                          "body": { "encoding": "base64", "data": "Y29uc29sZS5sb2coMSk=" } } }   // body: null when empty, {"opaque": true} when unreadable
        ] }
    ],
    "serviceWorkers": [{ "scope": "https://app.example.com/", "scriptURL": "https://app.example.com/sw.js", "state": "activated", "updateViaCache": "imports" }],
    "files": [{ "path": "docs/a.txt", "kind": "file", "type": "text/plain", "lastModified": 1798761600000, "data": "aGk=" },
              { "path": "empty-dir", "kind": "directory" }]
  }
}
```

A type that was not exported is absent from `data`. An exported-but-empty type is an empty array. The file is plain JSON so it can be read, diffed and generated by scripts. Binary data is Base64.

### 4.3 Typed JSON (IndexedDB keys and values)
Strings, finite numbers, booleans, `null`, arrays and plain objects are written as ordinary JSON. Everything else is an object with a `$t` tag:

| `$t` | Fields | Meaning |
|---|---|---|
| `undefined` | — | `undefined` |
| `number` | `v`: `"NaN"`, `"Infinity"`, `"-Infinity"`, `"-0"` | Non-JSON numbers |
| `bigint` | `v`: decimal string | BigInt |
| `date` | `v`: epoch ms, or `null` for an invalid date | Date |
| `regexp` | `source`, `flags` | RegExp |
| `map` | `entries`: `[[key, value], …]` | Map |
| `set` | `values`: `[…]` | Set |
| `arraybuffer` | `b64` | ArrayBuffer |
| `typedarray` | `kind` (`Uint8Array`, … `DataView`), `b64` | Typed array or DataView |
| `blob` | `type`, `b64` | Blob |
| `file` | `name`, `type`, `lastModified`, `b64` | File |
| `error` | `name`, `message`, `stack?` | Error and subclasses |
| `imagedata` | `width`, `height`, `colorSpace?`, `b64` | ImageData |
| `cryptokey` | `algorithm`, `extractable`, `usages`, `keyType`, `jwk` | Extractable CryptoKey |
| `boxed` | `kind` (`Boolean`/`Number`/`String`), `v` | Boxed primitive |
| `array` | `length`, `items`: `{index: value}` | Sparse array |
| `object` | `entries`: `[[key, value], …]` | Plain object that itself has a `$t` key |
| `def` / `ref` | `id`, `v` / `id` | Shared reference or cycle |
| `unsupported` | `kind`, `reason` | Value the browser will not let a script export |

### 4.4 Import
1. **Read**: file picker, drag-and-drop, or paste. Gzip is detected by its magic bytes.
2. **Validate**: must be JSON; recognised format; supported version; each type structurally checked. Errors name the path (`data.cookies[3].name: expected string`). Other tools' formats (§3) are converted to a Larder bundle first.
3. **Preview**: per type — in file / on site now / new / will change / unchanged / will be removed (replace only). Tick the types to import. Warn when the file's origin differs; offer cookie-domain rewrite.
4. **Mode**: *Merge* (add and overwrite, keep everything else) or *Replace* (the type ends up exactly as in the file).
5. **Run** with progress; the previous state is captured first so the whole import is one undo step.
6. **Report**: per type, how many succeeded, each failure with its reason, anything skipped; *Undo import*, *Copy report*, *Reload tab*.

IndexedDB replace: if a database exists with an identical schema, its stores are cleared and refilled in place (never blocked). Otherwise it is deleted and recreated at the file's version. If the page blocks that by holding the database open, the report offers *Reload tab and retry*, which recreates the schema at `document_start` before the page's scripts run, then fills it.

## 5. Flows

### 5.1 Common tasks and their click counts
| Task | Clicks |
|---|---|
| See this site's cookies | 1 (toolbar button) |
| Copy a cookie value | 1 (copy button on the row) |
| Edit a cookie value | 2 (row, type, `⌘↵`) |
| Delete a cookie | 1 (row delete) — undo in the toast |
| Switch to a saved login state | 2 (state menu, snapshot) |
| Export everything | 2 (Export, Export) |
| Clear all site data | 2 (Clear, confirm) |
| Find where a value is stored | `⌘⇧F`, type |

### 5.2 Keyboard
`⌘K` palette · `⌘⇧F` find everywhere · `/` search · `1`–`9` sections · `↑ ↓` or `j k` move · `Space` select · `⌘A` select all · `Enter` open · `N` new · `⌘↵` or `⌘S` save · `Delete` delete · `⌘C` copy value · `P` pin · `R` refresh · `E` export · `I` import · `⌘Z` / `⇧⌘Z` undo / redo · `Esc` close · `?` shortcut sheet. `Ctrl` replaces `⌘` off macOS.

## 6. States
- **Loading**: skeleton rows per section; counts show a dash until known.
- **Empty**: per-section message with the primary action (e.g. "No cookies for this page — Add cookie · Import").
- **No results**: search term echoed, *Clear search*.
- **Restricted page** (`chrome://`, `about:`, extension pages, `view-source:`, `file:`, Web Store / AMO): full-panel explanation of what the browser blocks and why; nothing is clickable that cannot work.
- **Scripting blocked only**: cookies still work; storage sections explain the block.
- **Permission missing**: "Grant access to this site" button (`permissions.request`).
- **Tab closed** (workbench): a message with a tab picker. Navigation inside the tab is followed.
- **Error**: inline, with the browser's own message and a retry.
- **Success**: toast with the result and *Undo* where it applies.

## 7. Permissions

| Permission | Why |
|---|---|
| `cookies` + host access `<all_urls>` | Read and write cookies, including HttpOnly, for whatever site you are testing |
| `scripting` | Run the storage agent in the tab, on demand |
| `tabs` | Know the active tab's URL and reload it |
| `storage`, `unlimitedStorage` | Settings; snapshots and undo history in the extension's own IndexedDB |
| `downloads` | Save the export file |
| `sidePanel` (Chrome) | Docked panel |
| `contextualIdentities` (Firefox) | Container name and colour |

No content script is registered permanently. The only dynamic registration is the short-lived `document_start` script used by "reload and retry" for a blocked IndexedDB restore.

## 8. Edge cases
- Cookie rejected by the browser → the browser's message is shown next to the field; nothing is removed.
- Editing a cookie that changed underneath you → the editor shows "changed on the page" and offers reload or overwrite.
- Very long values → truncated in the list with full value in the editor; lists are virtualised.
- Values with newlines or binary-looking text are escaped in previews.
- IndexedDB in-line keys: the key field is derived from the value and read-only.
- Auto-increment stores: importing explicit keys advances the generator as the browser defines.
- Cache entries with `Vary`: request headers are stored so the entry matches again after import.
- Responses with status 204/205/304 are restored with a null body; status 206 and opaque responses cannot be put back and are reported.
- Private windows and Firefox containers: all operations use the tab's own cookie store.
- Cross-origin iframes have their own storage; Larder shows the top-level origin only (documented limit).
- Page navigates mid-operation → the operation fails with a clear message and nothing is half-reported as success.
- Import file larger than memory allows (hundreds of MB of JSON) → a clear error, not a hang.

## 9. Documented browser limits
- Opaque cached responses cannot be read or exported (both browsers).
- Restored cache responses have `type: "default"`; the original `url`/`redirected` flags cannot be set by scripts.
- `storage.estimate()` gives no per-type breakdown in Firefox.
- Non-extractable CryptoKeys cannot leave the browser.
- Service workers cannot be re-registered from a file; reload the page to let the site register its own.
- Browsers cap cookie lifetime (Chrome: 400 days).
