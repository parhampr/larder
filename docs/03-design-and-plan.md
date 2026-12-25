# Larder — design and implementation plan

Stage 4 of 6.

**Goal:** one codebase that builds a Chrome and a Firefox MV3 extension for viewing, editing, exporting, importing and clearing a site's cookies and storage.

**Architecture:** the UI page talks to the browser APIs directly; there is no message bus. Cookies go through the `cookies` API. Everything else goes through one self-contained function (the *agent*) that is injected into the tab on demand with `scripting.executeScript` and returns JSON. Export, import, clear, snapshots and undo are all the same two operations — *capture* a scope and *restore* an image — so there is one code path to test.

**Tech stack:** Preact 11 + JSX, esbuild, plain CSS with custom properties, no runtime dependencies beyond Preact. Tests: `node:test` for pure modules, Puppeteer driving the installed Chrome and Firefox for end-to-end.

---

## 1. Runtime pieces

```
┌──────────────── extension ────────────────┐         ┌────────── tab ──────────┐
│ app.html  (side panel · tab · popup)      │         │ page (top frame)        │
│  ui/        views, dialogs, components    │         │                         │
│  core/      site · rpc · engine · undo    │ execute │  agent(op, args)        │
│             snapshots · db · settings     │ Script  │   codec (typed JSON)    │
│  shared/    bundle · formats · detect     │ ───────▶│   kv · idb · cache      │
│             cookies · psl · util          │ ◀─JSON──│   sw · fs · search      │
│                                           │         │                         │
│ background  toolbar click, shortcuts,     │         │  prelude (document_start│
│             surface preference            │         │   only for blocked IDB) │
│ IndexedDB "larder": snapshots, undo       │         └─────────────────────────┘
│ storage.local: settings, pins             │
└───────────────────────────────────────────┘
        │ cookies API (tab's own store, all partitions)
        ▼
   browser cookie jar
```

| Piece | File | Responsibility |
|---|---|---|
| Agent | `src/agent/agent.js` | One function with no outer references. Reads and writes localStorage, sessionStorage, IndexedDB, Cache Storage, service workers and OPFS; encodes and decodes typed JSON. Chrome runs it in the isolated world, Firefox in the main world |
| Prelude | `src/agent/prelude.js` | Registered only during "reload and retry": at `document_start` it reads a marker from sessionStorage and recreates IndexedDB schemas before page scripts run |
| RPC | `src/core/rpc.js` | `call(tabId, op, args)` → runs the agent, parses the result, maps errors |
| Site | `src/core/site.js` | Target tab → `{origin, host, registrable domain, cookie store, container, restricted reason, permission}`; follows the active tab |
| Cookies | `src/core/cookiejar.js` (+ `src/shared/cookies.js`) | List by scope, set, remove; API ⇄ file shape |
| Engine | `src/core/engine.js`, `src/core/transfer.js` | Per data type: capture a whole type, capture a scope, restore an image. On top: export, import, clear |
| Undo | `src/core/undo.js` | `mutate(label, scopes, fn)` captures before-images, runs `fn`, stores the entry; undo captures the redo image first |
| Snapshots | `src/core/snapshots.js` | CRUD over bundles in the extension's IndexedDB |
| Bundle | `src/shared/bundle.js` | File format: build, serialise, gzip, parse, validate, summarise, diff, foreign-format conversion |
| Formats | `src/shared/formats.js` | Copy-as and paste-in cookie formats |
| Detect | `src/shared/detect.js` | JSON / JWT / URL-encoded / Base64 / timestamp detection and decoding |
| PSL | `src/shared/psl.js` + generated data | Registrable domain |
| UI | `src/ui/**` | Store, components (virtual grid, dialogs, menu, palette, toasts, JSON tree, value field), views, dialogs |
| Background | `src/background/background.js` | Toolbar click → side panel / sidebar / tab / popup, per setting |

## 2. Data flow

**Read:** view asks the store to refresh → engine calls the cookies API or `rpc.call` → store updates → view re-renders. A 2.5 s poll (only while visible) fetches a cheap fingerprint from the agent; a changed fingerprint refreshes the open section and flashes changed rows. `cookies.onChanged` does the same for cookies.

**Write:** every mutation goes through `undo.mutate`:
1. capture the before-image of exactly the items about to change;
2. apply the change;
3. store `{label, images}` in the undo log and show a toast with *Undo*.

**Undo:** capture the same scopes again (that is the redo image), restore the before-image.

**Export:** `captureAll` for each ticked type → bundle → JSON (→ gzip) → `downloads.download`.

**Import:** parse → validate → diff against `captureAll` of the live site → user picks types and mode → before-images captured → each type restored from an image built from the file (*replace*: full image; *merge*: present-only image) → per-type report → optional reload.

**Clear:** restore an empty image per ticked type, minus pinned items.

**Snapshot switch:** import-replace from the stored bundle.

## 3. Capture and restore images

| Image kind | Scope | Restore does |
|---|---|---|
| `cookies` | list of cookie identities | set the present ones, remove the absent ones |
| `kv` | area + keys, or whole area | set / remove keys, or clear and refill |
| `idb.records` | db, store, keys | put / delete |
| `idb.store` | db, store | clear and refill |
| `idb.db` | db | delete or (re)create with schema, then fill |
| `idb.all` | origin | make the set of databases match |
| `cache.entries` | cache, requests | put / delete |
| `cache.cache`, `cache.all` | cache / origin | delete or recreate and fill |
| `files` | paths, or whole tree | write / delete |
| `snapshot`, `pins` | extension-side records | put back |

IndexedDB restore picks the cheapest safe path: same schema → clear and refill in place; missing → create; different → delete and recreate, falling back to the prelude flow when the page blocks it.

## 4. UI structure

```
App
├─ TopBar          brand · site chip (tab picker) · state chip (snapshots) · palette · Export · Import · Clear · undo · more
├─ Shelf           tickets per data type · Snapshots · Activity · usage bar
├─ Stage           one of: CookiesView · KvView(local|session) · IdbView · CacheView · WorkersView · FilesView
│                  · SnapshotsView (list + compare) · ActivityView · FindView · state screens
├─ Detail          editor for the selected item — pane (wide) or sheet (compact)
├─ HintBar         contextual keys (wide)
└─ Overlays        dialogs (Export, Import, Clear, Copy as, Save snapshot, Schema, Settings, Shortcuts, Confirm) · Palette · Menu · Toasts
```

Shared components: `Grid` (virtualised, sortable, keyboard-driven, switches to two-line rows by measured width), `ValueField` (edit + inspect tabs), `JsonTree` (plain and typed JSON), `Dialog`, `Menu`, `Seg`, `Switch`, `TypeList`.

State lives in one small observable store (`src/ui/store.js`); views subscribe with a selector hook.

## 5. Build

`node scripts/build.mjs` → `dist/chrome`, `dist/firefox`, then `larder-chrome-<v>.zip` and `larder-firefox-<v>.zip`.

- esbuild bundles `ui/main.jsx`, `background.js` and `prelude.js`; no minification, so the injected agent keeps its exact source and reviewers can read the code.
- Manifest = `manifest.base.json` merged with `manifest.chrome.json` or `manifest.firefox.json`.
- Fonts, icons and CSS are copied as they are. Icons are rendered from the SVG mark by a script.

## 6. Build order

| # | Task | Verified by |
|---|---|---|
| 1 | Tooling, manifests, empty app that loads in both browsers | e2e smoke: page opens, no console errors |
| 2 | `shared/`: util, psl, cookies shape, formats, detect, bundle | unit tests |
| 3 | Agent: codec, kv, idb, cache, sw, fs, search | unit tests for the codec in Node; e2e against the test site |
| 4 | Core: site, rpc, cookies, type modules, engine, undo, snapshots | e2e: export → clear → import round trip compared field by field |
| 5 | UI foundation: store, shell, shelf, grid, detail, overlays | screenshots |
| 6 | Views: cookies, local/session, IndexedDB, cache, workers, files | e2e per view |
| 7 | Dialogs and extras: export, import, clear, copy-as, snapshots, compare, find, palette, settings, shortcuts | e2e + screenshots |
| 8 | Background, surfaces, restricted and permission states | e2e |
| 9 | Cross-browser file exchange, invalid files, both themes | e2e matrix, screenshot review |
| 10 | README, final report, ZIPs | — |

## 7. Test plan

- **Unit** (`npm test`): cookie formats in and out, bundle validation errors, diff, PSL, value detection (JWT, JSON, Base64), typed-JSON codec round trip.
- **End to end** (`npm run e2e`): a local test site (`test/site`) seeds every storage type, including HttpOnly and partitioned cookies, IndexedDB records with Dates, Blobs, typed arrays, Maps, Sets, BigInt and cycles, binary cache bodies, a service worker and OPFS files. A second page has a strict CSP; a third holds an IndexedDB connection open and ignores `versionchange`.
  The runner loads the built extension into the installed Chrome and Firefox with throwaway profiles and drives the real UI: edit, delete, undo, export, clear, import, snapshot switch, compare, invalid files, restricted page. It then exchanges export files between the two browsers.
- **Visual**: screenshots of every main screen in both themes and both browsers, reviewed by eye.

## 8. What changed while building

Recorded here so the plan matches the code.

| Planned | Built | Why |
|---|---|---|
| Agent arguments passed as objects | Passed as one JSON string | Chrome rebuilds script arguments with object keys sorted, which reordered the keys of every restored IndexedDB object. Found by the first end-to-end round trip |
| One URL per cookie for the cookie API | Up to two candidate URLs, tried in order | On localhost Chrome wants a first-party partitioned cookie's URL to carry the top-level site's scheme, while Firefox wants https for anything Secure |
| Views subscribe to the store in an effect | In a layout effect | Preact runs effects after the next paint; a tab in the background never paints, so views opened there showed stale data |
| Filter chips above the cookie list | One filter menu (plus the *Embedded* chip) | Chips did not fit the 360 px side panel next to search, scope and Add |
| `src/core/types/*.js`, one module per data type | One `engine.js` | Capture and restore share helpers (batching, reports, schema comparison); splitting them added imports without adding clarity |
| Cookie scope *Page*: what the browser would send to the tab's URL | Cookie scope *Host*: every cookie that applies to the tab's host, on any path | A session cookie on `Path=/api` is never sent to the page itself, so the default list said "No cookies" on a site that had them, and *Clear* and *Export* skipped them. Reported from real use on an app whose three session cookies sit on the parent domain under `/api` |
| The side panel re-attaches on every tab switch | Not while an operation runs; it follows afterwards. One long operation at a time; small edits run one after another | The finishing steps of an import or clear (reload, rebuild) read the *current* tab, so a switch half-way sent them to another site. Found by review |
| Page calls carry a tab id | They also carry the expected origin, and the page script refuses when the tab is elsewhere | A reload can redirect to another host (a login page); the next write would have gone into that origin |
| Dialogs live until closed | A dialog, menu or palette opened for one site closes when the panel moves to another (Settings and Shortcuts stay) | A Clear or Import dialog silently became about the other site |
| The undo copy is stored after the change | Stored before it; an undo that does not go through keeps its copy; undo and redo finish blocked databases through a reload | Closing the popup mid-change lost the only copy, and a failed undo used it up |
| Replace of a database with another structure: delete, then create | Probe first with a version change that is always aborted; delete only when it can finish now | A delete that has to wait cannot be taken back: it ran on the next reload with nothing left to refill the database |
| A blocked Merge was retried as delete-and-recreate | Retried as "add what is missing" | Live records that were not in the file were lost |
| Merge adds stores at live version + 1 | Only when the file's version is higher; otherwise the store is left out and listed | A page opening its database at a fixed version cannot open a newer one |
| `idb.read` loads up to `limit` records, then applies the byte budget | Reads in batches that grow only while records are small | 500 one-megabyte records were loaded to return the dozen that fit |
| Import writes every cookie in the file | Only cookies of the current site | With access to all sites, a whole-browser cookies.txt or a crafted file could plant cookies anywhere |
| Replace removes what the current list scope shows | What the file records it covers (`source.cookieScope`), never more | A snapshot taken under Host, switched to under Site, removed other sub-domains' cookies |
| Expired cookie in a file: delete the live one | Skip it (the cookie editor keeps "expired means delete") | A Merge of an old export logged people out |
| `cookies.remove` once per URL scheme | Repeated while something is still being removed, bystanders put back | The API removes the first cookie matching URL and name; a same-named cookie on the parent domain went instead |
| Values the browser will not export count as failures | Counted as left out; reported at export too | "Imported with problems" and "Undo was incomplete" for a known limit; nothing at export time |
| Compact shelf: a strip with a fade | Arrow buttons at the ends, mouse-wheel scrolling, current section kept in view | Sections past the edge could not be reached with a plain mouse |
| Toasts on one line | Wrap up to five lines | The messages that matter most were cut off in a narrow panel |
| DevTools panel | Not built | Considered and dropped: the side panel already sits beside DevTools, and a DevTools panel cannot be driven by the automated browser tests |
