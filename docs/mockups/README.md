# Larder — mockups

Stage 3 of 6. Three directions were built as real HTML, rendered in Chrome and compared. The
winner was then refined over three rounds of screenshots. The renders are not kept in the repository; `npm run mockups` writes them to `shots/`.

To re-render: `npm run mockups` (uses the installed Chrome, headless).

## The three directions

| | A — Enamel | B — Bench | C — TTY |
|---|---|---|---|
| Idea | The larder itself: enamel white, bottle green, shelf-edge tickets, "best before" stamps | Test equipment: aluminium panels, LCD status strip, orange key, LED flag matrix | A terminal UI in the browser: all monospace, box-drawn panes, inline key hints |
| Type | Bricolage Grotesque + Commit Mono | Archivo + JetBrains Mono | IBM Plex Mono only |
| Files | `direction-a-enamel.html` | `direction-b-bench.html` | `direction-c-tty.html` |
| Shots | `a-wide.png`, `a-narrow.png` | `b-wide.png`, `b-narrow.png` | `c-wide.png`, `c-narrow.png` |

### What the screenshots showed
- **A — Enamel** read best at both widths. The shelf tickets make the seven data types scannable at a glance and collapse cleanly into a strip in the 380 px side panel. Names in a sans face and values in mono separate "what it is" from "what it holds". Weak points: rows were tall, and the single-letter flag chips were ambiguous (`S` for Secure and for Strict).
- **B — Bench** had the best single idea: fixed flag columns, so Secure / HttpOnly / Partitioned line up down the table and can be scanned vertically. The LCD strip and orange-on-black header, though, are the default look of "developer tool", and anonymous LED dots lose their meaning once the column header is hidden in the narrow layout.
- **C — TTY** was the densest and the most distinctive, and its bottom key-hint bar is useful. But text-drawn radio buttons and checkboxes are poor mouse targets and poor accessibility, and a wall of one font weight makes a long list harder to scan, not easier.

### Decision: Enamel, with two transplants
Enamel is the base because its identity comes from the subject (a larder: shelves, labels, expiry dates) instead of from the genre, it stays friendly over a full working day, and it was the only direction that looked intentional at 380 px. It takes:
- from **Bench**, fixed flag slots: `S` `H` `P` always in the same place, lit or ghosted, with SameSite spelled out beside them;
- from **TTY**, the key-hint bar along the bottom of the wide layout and digit keys for the shelves.

The one loud element is the shelf: colour-edged tickets with a count stub, echoed by the stratified storage bar under it. Everything else is quiet.

## Design system (as built in `src/ui/styles/app.css`)

- **Colour** — Enamel (light): background `#E8EDE7`, surface `#FAFBF9`, ink `#12241B`, bottle green `#1B5B42`. Cellar (dark): background `#0D1310`, surface `#131A16`, ink `#E5EDE6`, mint `#5CC495`. Mustard is reserved for "expiring soon" and pins, beet red for destructive actions and "expired". Each data type has a lid colour used on its ticket, in the usage bar, in diffs and in dialogs.
- **Type** — Bricolage Grotesque (variable; 400 body, 600 names and buttons, 700–800 titles and wordmark) and Commit Mono for stored values, keys and code. 13 px body, 12 px data.
- **Density** — 31 px rows with columns when the list is at least 620 px wide; 50 px two-line rows below that.
- **Layout** — wide (≥ 900 px): shelf, list, detail pane. Compact: two-row header, ticket strip, list, detail as a sheet.
- **Motion** — only in response to an action (sheet slides in, dialog pops, toast rises) plus one ambient cue: a row flashes mustard when the page changes it. Reduced-motion is respected.
- **Accessibility** — text contrast is at least 4.5:1 in both themes, focus is always a visible 2 px ring, every control is a real button or input, state is never colour-only (flags carry letters, stamps carry words, diffs carry `+ − ~`).

## Screens

| Screen | Light | Dark |
|---|---|---|
| Cookies with editor, workbench | `m-cookies-wide.png` | `m-cookies-wide-dark.png` |
| Cookies, side panel | `m-cookies-narrow.png` | `m-cookies-narrow-dark.png` |
| Cookie editor sheet, side panel | `m-editor-narrow.png` | |
| IndexedDB browser with typed values | `m-idb-wide.png` | `m-idb-wide-dark.png` |
| Import preview | `m-import-wide.png` | `m-import-narrow-dark.png` |
| Compare snapshot with current state | `m-compare-wide.png` | `m-compare-wide-dark.png` |
| Clear site data | `m-clear-narrow.png` | |
| Command palette | | `m-palette-wide-dark.png` |
| Empty state and undo toast | `m-empty-narrow.png` | |
| Restricted page | | `m-restricted-narrow-dark.png` |

## Fixed during review
1. Narrow header wrapped to three rows → two explicit rows.
2. Flag chips were ambiguous → fixed `S H P` slots plus SameSite as a word.
3. Domain column truncated while Value had spare room → column weights rebalanced.
4. Two-line rows overlapped beside the IndexedDB tree → row mode is now set from the measured list width, so row height and layout can never disagree.
5. Import rows broke in the narrow panel → counts wrap under the type name.
6. JWT timestamp and its date ran together → spacing owned by the tree component, not by whitespace.

The end-to-end run writes screenshots of the finished extension, in both browsers and both themes, to `docs/screenshots/`.
