# Larder

A browser extension for Chrome and Firefox that shows everything the site in your current tab has stored in the browser, and lets you edit it, copy it, save it to one file, load it back and clear it. It is made for developers who test websites all day.

![Cookies with the editor open](docs/screenshots/chrome-cookies-wide-light.png)

## What it does

- Shows and edits **cookies** (including HttpOnly and partitioned ones), **localStorage**, **sessionStorage**, **IndexedDB**, **Cache Storage**, **service workers** and the **origin private file system**, in one panel that follows the tab you are on.
- Saves a whole site to **one file** that imports in either browser: export in Chrome, import in Firefox, or the other way round.
- Keeps **snapshots** of a site's state, such as logged out, user and admin, so you can switch between them, and shows the **difference** between any two.
- **Undoes** any change, including a whole import or a full clear.
- Reads cookies from other tools: Playwright `storageState`, Netscape `cookies.txt`, cookie JSON, a pasted `Cookie:` header.
- Has a **command palette** and single-key shortcuts for everything.
- Runs **entirely in your browser**. It makes no network requests, has no analytics and loads no remote code.

| Side panel | IndexedDB | Import preview |
|---|---|---|
| ![Side panel](docs/screenshots/chrome-cookies-narrow-dark.png) | ![IndexedDB](docs/screenshots/chrome-indexeddb-wide-light.png) | ![Import preview](docs/screenshots/chrome-import-preview-wide-light.png) |

## Contents

- [Status](#status)
- [Install](#install)
- [Using it](#using-it)
- [Export file format](#export-file-format)
- [Privacy and permissions](#privacy-and-permissions)
- [Differences between browsers, and limits](#differences-between-browsers-and-limits)
- [Development](#development)
- [Documentation](#documentation)
- [Licence](#licence)

## Status

Version 1.0.0. Larder is not in the Chrome Web Store or on addons.mozilla.org; you install it from source, as described below.

It was built and tested on macOS with Chrome 159 and Firefox 160. There are 37 unit tests, and an end-to-end suite of 48 steps that drives the built extension in both browsers, including moving an export file from each browser to the other. It has not been tested on Windows or Linux. [`docs/04-final-report.md`](docs/04-final-report.md) lists what was tested and what was not.

## Install

You need [Node.js](https://nodejs.org) 22 or later.

```sh
git clone https://github.com/parhampr/larder.git
cd larder
npm ci
npm run build
```

The build writes `dist/chrome` and `dist/firefox`, and a ZIP of each.

### Chrome (and other Chromium browsers), version 120 or later
1. Open `chrome://extensions` and turn on **Developer mode**.
2. Click **Load unpacked** and choose the `dist/chrome` folder.
3. Pin Larder to the toolbar. Clicking it opens the side panel.

To update, pull, run `npm run build` again, and press the reload button on Larder's card in `chrome://extensions`.

### Firefox, version 128 or later
1. Open `about:debugging#/runtime/this-firefox`.
2. Click **Load Temporary Add-on…** and choose `dist/firefox/manifest.json`.
3. Click the Larder toolbar button to open the sidebar.

Firefox removes a temporary add-on when it closes, and Larder's snapshots and settings go with it. Export anything you want to keep.

## Using it

| To do this | Do this |
|---|---|
| See a site's data | Open the site, click the Larder button (or `Alt+Shift+L`). The panel follows the tab you are on |
| Work in a full tab | **More → Open in a tab**, or `Alt+Shift+K` |
| Switch data type | Click a shelf ticket, or press `1`–`9`. In a narrow panel the shelf is one row: scroll it with the mouse wheel or the arrows at its ends |
| Copy a value | Hover the row and click the copy icon, or `⌘C` on the row |
| Edit | Click a row, change it, `⌘↵` |
| Add | **Add**, or `N` |
| Delete | Row trash icon, or `⌫`. **Undo** appears in a toast and under `⌘Z` |
| Act on several rows | Tick them. The toolbar turns into a selection bar: **Select all**, Copy, Export, Pin, Delete. `⌘A` selects everything shown; `Esc` or **×** leaves selection mode |
| Copy cookies for another tool | **Copy as**: JSON, `Cookie:` header, `Set-Cookie` lines, cURL, Netscape `cookies.txt`, a `document.cookie` script, Playwright `storageState` |
| Keep an item through a clear | Pin it (`P`) |
| Save everything to a file | **Export** (`E`), tick the types, **Export** |
| Load a file | **Import** (`I`), drop or choose the file, check the preview, choose **Merge** or **Replace** |
| Start clean | **Clear…**, **Clear site data** |
| Save a state | **Snapshots → Save state** |
| Return to a state | The state menu in the top bar, or **Switch** on a snapshot |
| Compare two states | **Compare** on a snapshot, then pick the other side |
| Find where a value lives | `⌘⇧F`, type it |
| Do anything by name | `⌘K` |

`Ctrl` replaces `⌘` on Windows and Linux. Press `?` for the full shortcut sheet.

### Cookie scope
**Host** lists every cookie that applies to the tab's host, on any path: the ones set on that host and the ones set on a parent domain (on `app.example.com` that includes `.example.com`). **Site** adds the other sub-domains of the registrable domain. Export, clear and snapshots use whichever scope is selected.

Neither scope is limited to what the browser sends to the page's own URL. A session cookie on `Path=/api` is listed while you are on `/dashboard`, as it is in the browser's developer tools. When the host has no cookies but the rest of the site does, the empty list says how many and offers **Show site cookies**.

The narrow panel has no Domain and Path columns, so a row carries a small label when its cookie is not simply "this host, every path": `.example.com/api`, or `/checkout`. Two cookies with the same name are then told apart at a glance.

Larder lists this site's cookies and third-party cookies partitioned under it (**Embedded**). The browser's developer tools also list unpartitioned cookies of *other* sites the page loads from, such as an analytics or sign-in provider on its own domain. Those belong to the other site and are shared with every page that uses it, so Larder leaves them alone.

### Merge and Replace
*Merge* adds what is in the file and overwrites items with the same key; nothing else is touched. *Replace* makes each ticked type match the file exactly, so items that are not in the file are removed. The preview shows the counts before anything changes, and the whole import is one undo step.

Details that keep an import from doing more than it says:

- **Only this site's cookies are written.** A file can hold cookies for any domain (a whole-browser `cookies.txt`, for one). Cookies outside the current site are left out, and the preview names the sites they belong to.
- **Replace removes cookies only inside what the file covers.** A file records whether it was made under *Host* or *Site*. A snapshot taken under *Host* never removes cookies of other sub-domains, whatever the list shows when you switch to it. Files without that record (other tools' formats, older Larder files) are taken to cover only what the browser sends to the page's URL.
- **An expired cookie in a file is skipped.** Under Merge the live cookie with the same name stays; under Replace it is treated like any other cookie that is not in the file.
- **Merge does not change a database's version** unless the file's version is higher. A page that opens its database with a fixed version could no longer open one that had moved past it. Stores the site does not have are then left out and listed.
- **Values the browser will not hand out** (a non-extractable key, an opaque cached response) are listed as left out, at export and at import. They are not counted as failures.

### What import accepts
Larder files (`.json` or `.json.gz`), Playwright `storageState` files, cookie arrays from EditThisCookie, Cookie-Editor or Puppeteer, Netscape `cookies.txt`, a pasted `Cookie:` header or `Set-Cookie` lines, and a flat JSON object of keys and values for storage.

When a Larder file comes from a different host (staging to localhost, for example), the preview offers to rewrite cookie domains to the current site. `localhost` and IP addresses cannot hold a domain cookie, so `.example.com` arrives there as a host-only cookie. On an `http` page the preview also says how many of the file's cookies are `Secure` and will not be sent.

### Undo, and what it cannot bring back
Every change keeps a copy of what it replaced, saved before the change starts, so closing the panel half-way does not lose it. An undo that cannot finish (the tab is gone, or the page is holding a database) keeps its copy for another try.

Some things have no copy: a site over the 150 MB undo limit, data that could not be read, non-extractable keys, opaque cached responses, and service worker registrations. When a whole type has no copy, Larder asks before going on. For single values it says so in the message afterwards. The **Undo** button only appears when there is something to undo.

### One operation at a time
While an export, import, clear, snapshot or undo is running, a second one is refused. If you switch tabs meanwhile, the side panel finishes on the tab it started with and follows you afterwards. A dialog opened for one site closes when the panel moves to another, and nothing is read from or written to a tab that has navigated to a different origin.

## Export file format

One UTF-8 JSON file, optionally gzip-compressed. `format` is `larder.site-data`, `version` is `1`.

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
        "secure": true, "httpOnly": true,
        "sameSite": "lax",                 // none | lax | strict | unspecified
        "expires": 1798761600,             // unix seconds; null for a session cookie
        "partitionKey": { "topLevelSite": "https://example.com", "hasCrossSiteAncestor": true },  // only on partitioned cookies
        "firstPartyDomain": "example.com"  // only from Firefox with first-party isolation
      }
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
            "response": { "status": 200, "statusText": "OK", "type": "basic",
                          "headers": [["content-type", "text/javascript"]],
                          "body": { "encoding": "base64", "data": "Y29uc29sZS5sb2coMSk=" } } }
        ] }
    ],
    "serviceWorkers": [{ "scope": "https://app.example.com/", "scriptURL": "https://app.example.com/sw.js", "state": "activated", "updateViaCache": "imports" }],
    "files": [
      { "path": "docs", "kind": "directory" },
      { "path": "docs/a.txt", "kind": "file", "type": "text/plain", "lastModified": 1798761600000, "data": "aGk=" }
    ]
  }
}
```

- A type that was not exported is absent from `data`. An exported type with nothing in it is `[]`.
- Domain cookies carry a leading dot in `domain` and `"hostOnly": false`; host-only cookies have neither.
- A response `body` is `null` when empty and `{"opaque": true}` when the browser would not let it be read.
- `serviceWorkers` is for reference. Import never registers a worker.
- The file has one cookie, key, record or cache entry per line, so it diffs well.

### Typed JSON: IndexedDB keys and values
Strings, finite numbers, booleans, `null`, arrays and plain objects are ordinary JSON. Everything else is an object with a `$t` tag. You can write these by hand in the record editor and in files.

| `$t` | Other fields | Stands for |
|---|---|---|
| `undefined` | | `undefined` |
| `number` | `v`: `"NaN"`, `"Infinity"`, `"-Infinity"` or `"-0"` | Numbers JSON cannot hold |
| `bigint` | `v`: decimal string | BigInt |
| `date` | `v`: epoch milliseconds, or `null` for an invalid date | Date |
| `regexp` | `source`, `flags` | RegExp |
| `map` | `entries`: `[[key, value], …]` | Map |
| `set` | `values`: `[…]` | Set |
| `arraybuffer` | `b64` | ArrayBuffer |
| `typedarray` | `kind` (`Uint8Array`, `Float64Array`, `DataView`, …), `b64` | Typed array or DataView |
| `blob` | `type`, `b64` | Blob |
| `file` | `name`, `type`, `lastModified`, `b64` | File |
| `error` | `name`, `message`, `stack` | Error and its subclasses |
| `imagedata` | `width`, `height`, `colorSpace`, `b64` | ImageData |
| `cryptokey` | `algorithm`, `extractable`, `usages`, `keyType`, `jwk` | An extractable CryptoKey |
| `boxed` | `kind` (`Boolean`, `Number`, `String`), `v` | A boxed primitive |
| `array` | `length`, `items`: `{index: value}` | An array with holes |
| `object` | `entries`: `[[key, value], …]` | A plain object that itself has a `$t` key |
| `def` / `ref` | `id`, `v` / `id` | A value referenced more than once, or a cycle |
| `unsupported` | `kind`, `reason` | Something the browser will not export; reported on import |

## Privacy and permissions

Larder works only inside your browser.

- It makes no network requests. There is no server, no analytics and no remote code. The fonts and the public suffix list are bundled.
- It reads a site's data when you open Larder on that site, and changes only what you tell it to.
- Snapshots, undo history and settings are kept in the extension's own storage on your machine.
- Export files are saved where your browser saves downloads. They hold whatever the site stored, including session cookies and tokens, so treat them like passwords.

It asks for access to all sites because it has to work on whichever site you are testing.

| Permission | Why |
|---|---|
| Access to all sites, `cookies` | To read and write cookies, including HttpOnly, for whichever site you are testing |
| `scripting` | To read and write the page's storage. A script is injected only when Larder needs it; nothing runs in the background of your pages |
| `tabs` | To know the active tab's address and to reload it |
| `storage`, `unlimitedStorage` | Settings; snapshots and undo history in Larder's own storage |
| `downloads` | To save export files |
| `sidePanel` (Chrome), `contextualIdentities` (Firefox) | The docked panel; container names |

## Differences between browsers, and limits

| | Chrome | Firefox |
|---|---|---|
| Docked surface | Side panel | Sidebar |
| Where the page script runs | Isolated world | Main world (Firefox's isolated world wraps IndexedDB values and cannot iterate the private file system) |
| Storage size breakdown per type | Yes | Total only; Firefox does not report a breakdown |
| Container tabs | n/a | Larder works on the tab's own container and shows its name |
| File dialog from a popup | Works | Firefox closes a popup when a file dialog opens, so in popup mode **Choose file** opens the workbench tab |

Limits that come from the browsers, not from Larder:

- **Opaque cached responses** (cross-origin `no-cors`) cannot be read by any script. They are listed, exported as `{"opaque": true}`, and reported as skipped on import.
- **Non-extractable CryptoKeys** cannot leave the browser. They are exported as `unsupported` and reported on import; the rest of the database is restored.
- **Restored cache responses** have `type: "default"`. Scripts cannot set a response's original `url` or `redirected` flag. Status 206 cannot be stored.
- **Service workers** cannot be registered from a file. Reload the page and the site registers its own.
- **A database the page is holding open** cannot be deleted or restructured until the page lets go. When you delete one, Larder empties it at once and the delete completes on the next reload. For an import, a snapshot switch or an undo that needs a different structure, Larder reloads the tab and rebuilds the database before the page's scripts start (or offers **Reload tab and retry** when reloading is switched off). Nothing is deleted until that can finish. If a second tab of the same site is holding the database too, the report says so; close or reload that tab.
- **Cookie names that are not ASCII** are shown garbled by Firefox's cookie API (`ünï` appears as `Ã¼nÃ¯`). They are still exported and restored correctly.
- **Cookie lifetime** is capped by the browser (about 400 days).
- **Other origins inside the page** (cross-origin iframes) have their own storage. Larder works on the top-level page's origin.
- **Browser pages** (`chrome://`, `about:`, the extension stores) and local `file:` pages are off limits to extensions. Larder says so instead of showing an empty list.
- **Private windows**: Chrome runs an extension there only after you tick *Allow in Incognito*; Firefox, *Run in Private Windows*.
- **Very large sites**: data moves through memory as JSON. Sites holding several hundred megabytes export slowly, and a single value over roughly 80 MB may fail and is then reported. Undo copies are kept up to 150 MB per action.

## Development

```sh
npm ci
npm run build        # dist/chrome, dist/firefox, larder-chrome-<v>.zip, larder-firefox-<v>.zip
npm test             # unit tests: formats, file validation, diff, cookie rules, value detection, typed-JSON codec
npm run e2e          # drives the built extension in the installed Chrome and Firefox (headless, throwaway profiles)
node test/e2e/surfaces.mjs   # real side panel, popup, download naming (Chrome); container tabs (Firefox)
node scripts/contrast.mjs    # contrast ratios of every text/background pair
```

`npm run e2e` needs Google Chrome and Firefox installed. Set `CHROME_PATH` or `FIREFOX_PATH` if they are not in `/Applications`. Add `chrome` or `firefox` to run one browser, `--headed` to watch, `--no-shots` to skip the screenshots. A full run takes about seven minutes, starts a local test site on ports 8931 and 8932, and writes screenshots of every screen, in both themes and both browsers, to `docs/screenshots`. Only the four used on this page are kept in the repository.

The build is not minified: the function that Larder injects into pages is sent as source text, so the code you can read is the code that runs.

### Layout

```
src/
  manifest.base.json + manifest.chrome.json + manifest.firefox.json   merged by the build
  app.html                     the one UI page (side panel, tab, popup)
  background/background.js     what the toolbar button opens
  agent/agent.js               the function injected into the tab; includes the typed-JSON codec
  agent/prelude.js             document_start helper for "reload and retry"
  shared/                      pure modules: file format, cookie formats, value detection, public suffix list
  core/                        cookie API, RPC to the agent, capture/restore engine, undo log, snapshots
  ui/                          Preact components, views, dialogs, styles
test/
  unit/                        node:test
  site/                        local test site that fills every kind of storage
  e2e/                         Puppeteer runs against the real browsers
scripts/                       build, icon and public-suffix generators, contrast check
vendor/                        the Public Suffix List the build compiles in
docs/                          research, specification, mockups, design and plan, test report
```

### How it works
Cookies go through the browser's cookie API. Everything else goes through one self-contained function that Larder injects into the tab on demand; it reads or writes the page's storage and answers in JSON. Export, import, clear, snapshots and undo are all built from two operations, *capture* and *restore*, described in [`docs/03-design-and-plan.md`](docs/03-design-and-plan.md).

## Documentation

| Document | What it covers |
|---|---|
| [`docs/01-research.md`](docs/01-research.md) | What the two browsers' extension APIs can and cannot do, with what was probed in each |
| [`docs/02-specification.md`](docs/02-specification.md) | Every feature, state and edge case |
| [`docs/03-design-and-plan.md`](docs/03-design-and-plan.md) | Architecture, the capture and restore engine, and what changed while building |
| [`docs/04-final-report.md`](docs/04-final-report.md) | Test results, what was not tested, and every bug found and fixed |
| [`docs/mockups`](docs/mockups) | The three visual directions that were considered, and why one was chosen |

## Licence

MIT; see [`LICENSE`](LICENSE). Bundled third-party material and its licence notices are in [`THIRD-PARTY.md`](THIRD-PARTY.md).
