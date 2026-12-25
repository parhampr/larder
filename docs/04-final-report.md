# Larder — final report

Stage 6 of 6. Written 2026-12-25 and updated the same day after review feedback (see "Changes after the first report") and after a review of the whole extension (see "Whole-extension review").

## Result

The extension is built for Chrome and Firefox from one codebase and passes every automated check in both. The two ZIPs in the project root are the builds that were tested.

| Check | Result |
|---|---|
| Unit tests (`npm test`) | 37 of 37 pass |
| End-to-end, Chrome 159.0.8154.113 | 48 of 48 steps pass |
| End-to-end, Firefox 160.0 | 48 of 48 steps pass |
| Real browser surfaces (`test/e2e/surfaces.mjs`) | Chrome 7 of 7, Firefox 1 of 1 |
| Contrast (`scripts/contrast.mjs`) | every text/background pair is at least 4.5:1 in both themes |

The end-to-end runs drive the real UI of the built extension in the installed browsers, headless, with throwaway profiles, on macOS. Per-step results are in `test/out/<browser>/results.json`.

## "Done when" checklist

| Requirement | Status | Evidence |
|---|---|---|
| Loads without errors in Chrome and Firefox | Met | Both runs load the build, attach to the test site and end with "no errors were logged by the extension pages" |
| Every specified feature works in both, apart from documented limits | Met for everything exercised; see "Not tested" below for the gaps | 48 steps per browser |
| Export, clear, import of one file restores every importable type | Met | The site is dumped by independent code before export and after import; cookies, localStorage, sessionStorage, IndexedDB (schema, indexes, records, key generator), Cache Storage (headers and bodies) and OPFS compare equal. The two things browsers refuse to hand over (an opaque response, a non-extractable CryptoKey) are named in the import report |
| A file from each browser imports in the other | Met, both directions | Firefox imports Chrome's export; a second Chrome run imports Firefox's export; both compare equal to the exporter's own data |
| Invalid files and restricted pages show clear errors | Met | Six bad files (not JSON, broken JSON, wrong format, newer version, bad structure, truncated gzip) each show their reason and change nothing; a file with no `source` block still imports; `about:blank` shows the restricted-page message with actions disabled |
| Screenshots reviewed in both themes and both browsers | Met in part | A full run generates 113 screenshots into `docs/screenshots` (four are kept in the repository; the run makes the rest again). I looked at about 30 of them: light and dark, wide and narrow, in both browsers. I did not open every file |

## What the end-to-end run covers

Cookies: list, host and site scope (including a page on a sub-domain whose session cookies sit on the parent domain under `Path=/api`: listed, cleared, restored by undo, with another sub-domain's cookie left alone), edit value, edit an HttpOnly cookie and confirm the server receives it, edit every attribute, validation messages, add, rename, delete, bulk delete, export a selection, copy as, pin and filter. Local and session storage: add, edit, delete, live update when the page writes. IndexedDB: browse stores and indexes, typed previews, edit a record without losing Date / Map / Set / BigInt / RegExp / `undefined` / `NaN` / `-0`, add, delete, clear a store, create a store and an index, delete a database. Cache Storage: read bodies and headers, image preview, delete, edit, add, create and delete a cache. Service workers: list, check for update, unregister through *Clear*. OPFS: preview, edit, upload, new folder. Find everywhere, command palette, shortcuts, theme switch. Export (plain and gzip), clear with a pinned item, import with preview, merge and replace, undo and redo of a whole import, compressed import, snapshots (save, compare, switch, rename, duplicate, export, delete, from a file), activity log, cookies.txt and pasted `Cookie:` header import, a strict-CSP page, and a page that holds a database open (delete completes on reload; import retries with a reload).

Added by the whole-extension review: databases the page holds open (Merge, an unfinished Replace, undo of a delete), a reload that redirects to another host, the question asked before destroying data that has no undo copy, the page script's origin check, reading large records in batches, two cookies with one name, a whole-browser `cookies.txt`, a session carried from a sub-domain site to `localhost`, the narrow panel's section strip and row labels.

Every destructive step is followed by undo and a comparison with the original state.

Chrome only: the toolbar button opens the real side panel (360 px), the panel follows the active tab, a dialog opened for one site closes when the panel moves to another, an operation keeps its tab when the user switches tabs half-way and a second operation is refused meanwhile, export is saved under the chosen file name, popup mode opens a real 780 × 580 popup, and "Open in a tab" opens the workbench.
Firefox only: a container tab keeps its own cookies and Larder edits that container, not the default one.

## Not tested, stated plainly

- **Manual install through the browser UI.** The builds were loaded with the automation equivalents of *Load unpacked* (Chrome) and *Load Temporary Add-on* (Firefox). Nobody clicked through `chrome://extensions` or `about:debugging`.
- **Firefox sidebar opened from the toolbar button, and Firefox popup mode.** Automation cannot click Firefox's toolbar. The same page was tested in a tab at side-panel width.
- **A headed browser.** All runs and screenshots are headless.
- **Windows and Linux.** macOS only.
- **Private / incognito windows**, and the *Grant access* state after host permission is revoked.
- **User-created Firefox containers.** The test used containers created by the automation, which Firefox does not list by name, so the name chip showed the fallback "Container 6". Named containers use the standard `contextualIdentities.get` call but were not seen working.
- **Large data.** The largest value in the test site is 100 kB. Sites with hundreds of megabytes, or lists with thousands of rows, were not measured.
- **Clipboard contents.** The copy formats are unit-tested and the UI confirms the copy; the clipboard itself was not read back in a browser.
- **Cookie-domain rewrite for cross-site import**: unit-tested only.
- **The reporter's own site.** Nothing was run against the app the cookie-scope bug was reported from, or in a real browser profile.
- **Closing the popup or panel in the middle of a change.** The undo copy is now saved first, but the interruption itself was not simulated.
- **A site really over the 150 MB undo limit.** The question Larder asks was tested by forcing a tiny limit. Batch reading was tested with 9 MB of 300 kB records, not with hundreds of megabytes.
- **A late answer from a previous tab.** The guard is in place; the race was not reproduced.
- **Real sites, logged in.** The real-site runs used fresh profiles, so no account data, and no site with a non-extractable key that matters for sign-in.
- **Some buttons** not clicked by a test: *New database*, per-worker *Unregister*, the tab picker, arrow-key navigation in lists, *Storage used*. Their underlying operations are covered through other paths.

## Bugs the testing found (all fixed)

1. Chrome sorts object keys in script arguments, so restoring an IndexedDB record reordered its keys. Arguments now travel as a JSON string.
2. A view opened just before its data arrived stayed on the loading skeleton. Store subscriptions now happen synchronously.
3. A first-party partitioned cookie on `http://localhost` could not be written back in Chrome. The cookie API is now tried with a second URL scheme.
4. Undoing "new folder `a/b`" left `a` behind.
5. Escape did not close a dialog when focus was outside it.
6. Preview of an object that has a `$t` key of its own showed only "Object".
7. Two colour pairs were below 4.5:1.
8. Undo and redo of an import or clear did not wait for the tab to finish reloading, so a redo straight after an undo could act on a page that was still navigating. It showed up once as a failed redo in Firefox. Both now wait.

Found in real use, not by the tests:

9. **The default cookie list said "No cookies" on a site that had them.** The default scope listed only what the browser would send to the tab's own URL, so cookies on another path were hidden. The app in question keeps its three session cookies on the parent domain under `Path=/api`; none of them is sent to the page itself, so the list was empty while the browser's developer tools showed all three. *Clear* and *Export* skipped them for the same reason. The tests did not catch it because one of them asserted that behaviour as intended. See "Changes after the first report".

## Changes after the first report

Made in response to review, each followed by the full run in both browsers.

- **Export and Import icons were swapped.** They were drawn from the file's point of view (export = download arrow). They now follow the usual convention: arrow out of the tray for Export, into it for Import. Download and Upload buttons keep their own icons.
- **Select all.** The side panel hides the header row, so there was no visible way to select everything. The first attempt added a button to the selection bar, which then wrapped onto two lines at a 590 px panel. That was shipped without being looked at, and was wrong.
- **Selection bar redesigned.** Ticking a row now turns the toolbar into the selection bar in place: clear, count ("2 of 12 selected"), **Select all**, then Copy, Export, Pin, Delete. It is always one line; labels collapse to icons below 560 px. Because it covers the toolbar instead of adding a row, the list no longer jumps down when the first row is ticked. Selected rows use a lighter tint than the bar so the two do not merge. The end-to-end run asserts the one-line and no-jump properties, and the bar's colour pairs are in the contrast check. It was checked by eye at 360, 590 and 1280 px in both themes.
- **Whole-extension review.** 25 fixes; see the section of that name below.
- **Cookie scope *Page* became *Host*.** *Host* lists every cookie that applies to the tab's host on any path: its own and those of its parent domains. *Site* still adds the other sub-domains. The list is built from the cookies on the registrable domain, filtered by domain match, instead of from a URL query. When the host has no cookies but the site does, the empty state says how many and has a **Show site cookies** button. *Clear*, *Export* and snapshots follow the same scope, so they now include those cookies. A saved `page` setting is read as `host`. Exports and snapshots made before this change do not contain cookies on other paths; switching to such a snapshot removes them from the browser (one undo brings them back), so retake it. New unit tests cover the listing against a stand-in cookie store (they fail on the old listing), and a new end-to-end step reproduces the reported case in both browsers. Checked by eye in Chrome: the list at 360, 590 and 1280 px (dark), the new empty state at 360 and 1280 px (light) and 590 px (dark), and the *Clear* and *Export* dialogs at 590 px (dark); in Firefox, the list and the empty state at 590 px. The remaining width and theme combinations were measured for overflow (none) but not looked at.

## Whole-extension review

Done on 2026-12-25 after the request to review everything end to end and fix what turned up.

### How it was reviewed

- **An independent read of the code.** A separate reviewer with no part in writing it read all of `src` for correctness bugs. It reported 18. I agreed with all of them after reading the code they pointed at, and ten were then shown by a test that fails on the old code (see below).
- **Real sites.** Twelve public sites in Chrome and twelve in Firefox, in throwaway profiles (example.com, Wikipedia, GitHub, MDN, YouTube, web.dev, Stack Overflow, BBC News, x.com, Notion, Figma, Excalidraw; x.com did not load in headless Chrome). For each: Larder's count per data type against the page's own count; in Chrome, Larder's cookie list against the list the developer tools build; then snapshot, clear, restore and compare.
- **Awkward data.** A round trip of empty keys, `__proto__` and `constructor` as keys, a database with an empty name, a database at version 2^40, an object store whose values are their own keys, keys at ±Infinity and nested arrays, caches and files with spaces and emoji in their names, a nameless cookie. Snapshot, clear, restore, undo twice, compared with the page's own dump each time.
- **The real side panel**, switching tabs while a dialog is open and while an operation runs.

### What the real sites showed

- Every count matched the page's own, in both browsers, on every site that loaded. No section failed to load and no extension error was logged.
- In Chrome, no cookie of the site itself was missing from Larder's list compared with the developer tools. (Firefox has no equivalent call to compare against.)
- The awkward-data round trip came back identical in both browsers.
- Sites that keep IndexedDB open (YouTube, web.dev, BBC, Excalidraw): with reloading switched off, a snapshot switch straight after a clear used to end "with problems" and stay that way. It now names the databases the page is holding and offers **Reload tab and finish** (fix 25). After that, in both browsers, every one of these sites had at least its earlier count of every data type back, apart from service workers, which a site registers again by itself (YouTube in Firefox had not yet done so when counted). The counts are higher on BBC and Excalidraw because the pages wrote data of their own after the reload.
- With reloading on, which is the default, the same four sites were checked in Chrome before the fixes: what came back differed from the snapshot only where the page had written new values meanwhile and where the browser will not export a value (41 opaque cached responses on web.dev, 2 non-extractable keys on BBC). That run was not repeated on the final build.
- The final build was run again on all twelve sites in both browsers: no count mismatch, no extension error, and in Chrome no cookie of the site missing against the developer tools.

### Fixed

Data could be lost:

| # | What was wrong | Fix |
|---|---|---|
| 1 | A **Merge** import into a database the page holds open, when the file needed a new store, deleted the database and rebuilt it from the file. Live records that were not in the file were gone | The retry adds what is missing and deletes nothing |
| 2 | A **Replace** that reported "could not be replaced" had already queued a delete. If the retry was not taken, the database vanished on the next reload | Larder first checks, with a version change that is always rolled back, whether the delete can finish now. Otherwise nothing is queued |
| 3 | A failed **Undo** used up its copy. After deleting a held-open database, Undo failed and the records could not be recovered | An undo that does not go through keeps its copy. Undo and redo rebuild held-open databases through a reload |
| 4 | The undo copy was saved after the change, so closing the popup mid-change left a half-changed site and no copy | Saved before the change starts |
| 5 | Above the 150 MB undo limit, Replace and snapshot switch destroyed data with no copy and no warning | Larder asks first when a whole type has no copy |
| 6 | A Merge that added a store raised the database version, after which a page that opens its database at a fixed version could not open it | The version only moves when the file's is higher; otherwise the store is left out and listed |

Something could happen to the wrong site:

| # | What was wrong | Fix |
|---|---|---|
| 7 | Switching tabs during an import, clear or undo sent the finishing steps (reload, database rebuild) to the newly active tab | The side panel stays on the tab it is working on and follows afterwards |
| 8 | After a reload that redirected to another host (a login page), Larder kept showing the old site and its next write went into the new origin | Larder looks at the tab again after every operation, and the page script refuses to run when the tab is not on the expected origin |
| 9 | A Clear or Import dialog opened for one site stayed open when the panel moved to another, and then acted on that one | Site dialogs, menus and the palette close when the site changes |
| 10 | A slow answer from the previous tab could be listed under the new site | Answers are dropped when the panel has moved on |
| 11 | A second operation could be started from a menu, the palette or a shortcut while one was running | Refused, with a message; small edits run one after another |
| 12 | Import wrote every cookie in the file, whatever its domain. With access to all sites, a whole-browser `cookies.txt` or a crafted file could plant cookies on unrelated sites | Only the current site's cookies are written; the preview names the others |
| 13 | Replace and snapshot switch removed cookies according to the scope the list was showing, not the scope the file was made with | The file records what it covers; nothing outside that is removed |

Cookies:

| # | What was wrong | Fix |
|---|---|---|
| 14 | Deleting a cookie failed, or could remove the wrong one, when a cookie with the same name existed on a parent domain. The browser's `remove` takes the first match | Repeated until the right one is gone; any other is put back |
| 15 | A Merge of an old export deleted a live cookie when the file held an expired cookie with the same name | Expired cookies in a file are skipped |
| 16 | Moving a session to `localhost` or an IP address wrote a domain cookie (`.localhost`) that the browser stores differently, so a second Replace removed the cookie it had just written | Such hosts get host-only cookies; cookie domains are normalised when a file is read |

Smaller ones:

| # | What was wrong | Fix |
|---|---|---|
| 17 | "Undo" on the toast after clearing only service workers reverted an unrelated earlier change | Undo is offered only when a copy was kept |
| 18 | A Larder file without a `source` block broke the import dialog | Read with defaults |
| 19 | Clear reported a failure on pages without a private file system (plain http, private windows) | Nothing to clear is not a failure |
| 20 | Reading a store of large records loaded up to 500 of them to return the few that fit | Read in batches that grow only while records are small |
| 21 | Values the browser will not export (a non-extractable key, an opaque cached response) were mentioned only at import, and counted as failures | Said at export and snapshot time too; counted as left out; the message after a clear or switch says what undo cannot bring back |
| 22 | In the narrow panel, sections past the edge of the shelf could not be reached with a plain mouse, and a section chosen by key could be out of sight | Arrow buttons at the ends, mouse-wheel scrolling, current section kept in view |
| 23 | In the narrow panel a row did not show its cookie's domain or path, so two cookies with one name looked the same | A small label when the cookie is not simply "this host, every path" |
| 24 | Long messages were cut off at one line | They wrap |
| 25 | With reloading switched off, a snapshot switch straight after a clear failed on databases that were still waiting to be deleted | Such a database counts as gone when the undo copy is taken; the switch then offers **Reload tab and finish**, which rebuilds them |

1–5, 7, 8 and 10–20 are the reviewer's findings (7 I had also found by reading the tab-following code); 6, 9 and 21–25 came from the hands-on pass or while fixing.

### How the fixes were checked

Most have a test. For 1, 2, 3, 7, 8, 9, 12, 13, 14 and 15 the new test was also run against the old code and failed there. Three have no test of their own: 4 (closing the panel in the middle of a change was not simulated), 10 (a late answer from another tab was not simulated) and 24 (looked at, not asserted).

- Unit: cookie listing, removal and import against a stand-in cookie store that removes "first match" as the browsers do; undo-copy gaps; the origin guard; domain rewriting.
- End-to-end, both browsers: held-open databases (Merge keeps live records, an unfinished Replace deletes nothing, undo of a delete brings the records back); a reload that redirects to another host; the question before destroying data with no copy (forced with a tiny budget); the origin guard; batch reading of 300 kB records; same-named cookies; a whole-browser `cookies.txt`; staging to localhost, imported twice; a bare file; no Undo without a copy; the shelf and the row labels.
- Chrome's real side panel: a dialog across sites; switching tabs during an operation; a second operation refused.
- Looked at by eye, in Chrome: cookie rows at 360 px (dark and light), 590 px (dark) and 1280 px (light); the shelf at 590 px with Files selected; wrapped messages at 360 px (dark); the question dialog at 360 px (dark); the import notes at 590 px (dark). The other width and theme combinations were measured for overflow and not looked at. Firefox was not looked at for these screens.

### Not changed

- **Cookies of other sites that the page loads from** (an analytics or sign-in provider on its own domain) appear in the developer tools and not in Larder, unless they are partitioned under this site. They are shared with every site that uses that provider, so clearing or restoring them from here would reach beyond the site being tested. On the real sites this was the only difference from the developer tools (Wikipedia: 5 such cookies; Notion: 18). Showing them read-only is possible; it is a decision about what "this site's data" means.
- **Two tabs of the same site holding one database**: a rebuild in one tab waits for the other. The report now says so and asks to close or reload the other tab; Larder does not reload tabs it was not asked about.
- **Cookie names that are not ASCII** are shown garbled by Firefox's cookie API. They export and restore correctly.

## Known limitations

Listed in full in the README under "Differences between browsers, and limits". The ones most likely to matter:

- Opaque cached responses and non-extractable CryptoKeys cannot be exported by any extension; they are reported, not silently dropped.
- *Replace* for IndexedDB makes the origin's set of databases match the file, so databases not in the file are deleted. The preview shows the count first.
- A database the page keeps open is emptied at once but only disappears on reload.
- Only the top-level page's origin is managed, not cross-origin iframes.
- The Firefox build is unsigned, so it installs as a temporary add-on and is removed when Firefox closes, along with its snapshots.

## Decisions that differ from the brief's starting ideas

- **Side panel, not popup, is the default surface.** A popup closes when you click the page, which defeats watching data change while testing. Popup mode is in Settings.
- **One JSON file, optionally gzipped**, instead of a ZIP: it can be read, diffed and generated by scripts.
- **No DevTools panel.** The side panel already sits beside DevTools, and a DevTools panel could not be covered by the automated tests.
- Both stretch goals are included: the origin private file system, and Firefox containers.

## Re-running

```sh
npm run build
npm test
npm run e2e                    # about 5 minutes: Chrome, Firefox, Chrome again for the reverse import
node test/e2e/surfaces.mjs
```

Do not run `npm run build` while an end-to-end run is in progress; the build replaces `dist/`.
