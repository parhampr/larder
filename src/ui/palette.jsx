// Command palette: every action, section and snapshot, plus quick hits in loaded data.
import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { MOD, SHIFT } from '../shared/api.js';
import { cookieId } from '../shared/cookies.js';
import { COPY_FORMATS } from '../shared/formats.js';
import { cx, fuzzy, oneLine } from '../shared/util.js';
import { closePalette, copyCookiesAs, doRedo, doUndo, jumpTo, openDialog, openInTab, refreshAll, reloadTab, runFind, setScope, setSection, switchSnapshot, toggleTheme } from './actions.js';
import { setUi, useStore } from './store.js';
import { Icon, Kbd } from './components/base.jsx';
import { SECTION_LABEL } from './components/chrome.jsx';
import { viewKeys } from './views/shared.jsx';

const SECTION_ICON = { cookies: 'cookie', local: 'key', session: 'key', idb: 'database', cache: 'box', workers: 'cog', files: 'file' };

function commands(s) {
  const ok = s.site && s.site.status === 'ready';
  const list = [];
  const add = (group, label, icon, run, k, words, long) => list.push({ group, label, icon, run, k, words, long });
  if (ok) {
    Object.keys(SECTION_LABEL).forEach((id, i) => add('Go to', SECTION_LABEL[id], SECTION_ICON[id], () => setSection(id), String(i + 1), 'open shelf', `Go to ${SECTION_LABEL[id]}`));
    add('Go to', 'Snapshots', 'camera', () => setSection('snapshots'), '8', 'states', 'Go to Snapshots');
    add('Go to', 'Activity', 'history', () => setSection('activity'), '9', 'undo history log', 'Go to Activity');
    add('Site data', 'Export site data…', 'export', () => openDialog('export'), 'E', 'save file download backup');
    add('Site data', 'Import from a file or pasted text…', 'import', () => openDialog('import'), 'I', 'restore load');
    add('Site data', 'Clear site data…', 'trash', () => openDialog('clear'), null, 'delete reset wipe remove everything');
    add('Site data', 'Find everywhere…', 'search', () => runFind(''), `${SHIFT}${MOD}F`, 'search all token value');
    add('Site data', 'Add cookie', 'plus', () => { setSection('cookies'); setUi('cookies', { draft: 'new', open: true }); }, null, 'new create');
    add('Site data', 'Add local storage key', 'plus', async () => { await setSection('local'); setUi('local', { draft: 'new', open: true }); }, null, 'new create');
    add('Site data', 'Add session storage key', 'plus', async () => { await setSection('session'); setUi('session', { draft: 'new', open: true }); }, null, 'new create');
    for (const f of COPY_FORMATS) add('Copy cookies as', f.label, 'copy', () => copyCookiesAs(f.id, s.cookies.items), null, f.hint, `Copy cookies as ${f.label}`);
    add('Site data', s.scope === 'site' ? 'Show cookies for this host only' : 'Show cookies for the whole site', 'cookie', () => setScope(s.scope === 'site' ? 'host' : 'site'), null, 'scope sub-domains host path');
    add('Snapshots', 'Save current state as a snapshot…', 'camera', () => openDialog('saveSnapshot'), null, 'save state login');
    for (const snap of s.snapshots) add('Snapshots', `Switch to ${snap.name}`, 'play', () => switchSnapshot(snap.id), null, 'apply restore state snapshot');
    add('Tab', 'Reload tab', 'refresh', reloadTab, null, 'refresh page');
    add('Tab', 'Refresh Larder', 'refresh', refreshAll, 'R', 'reread');
    add('Edit', 'Undo', 'undo', doUndo, `${MOD}Z`);
    add('Edit', 'Redo', 'redo', doRedo, `${SHIFT}${MOD}Z`);
    add('View', 'Storage used', 'database', () => openDialog('usage'), null, 'quota size');
  }
  if (s.surface !== 'tab') add('View', 'Open in a tab', 'external', () => openInTab(), null, 'workbench window bigger');
  add('View', s.theme === 'dark' ? 'Use light theme' : 'Use dark theme', s.theme === 'dark' ? 'sun' : 'moon', toggleTheme, null, 'appearance mode');
  add('View', 'Settings', 'settings', () => openDialog('settings'), null, 'preferences options');
  add('View', 'Keyboard shortcuts', 'command', () => openDialog('shortcuts'), '?', 'help keys');
  return list;
}

export function Palette() {
  const palette = useStore((s) => s.palette);
  return palette ? <PaletteBody initial={palette.query} /> : null;
}

function PaletteBody({ initial }) {
  const s = useStore((x) => ({ site: x.site, snapshots: x.snapshots, cookies: x.cookies, local: x.local, session: x.session, surface: x.surface, theme: x.theme, scope: x.scope }));
  const [q, setQ] = useState(initial || '');
  const [cur, setCur] = useState(0);
  const listRef = useRef(null);
  const all = useMemo(() => commands(s), [s.site, s.snapshots, s.cookies.items, s.surface, s.theme, s.scope]);
  const items = useMemo(() => {
    const query = q.trim();
    if (!query) return all.filter((c) => c.group !== 'Copy cookies as');
    const scored = all.map((c) => ({ c, m: fuzzy(query, `${c.long || c.label} ${c.words || ''}`) })).filter((x) => x.m).sort((a, b) => b.m.score - a.m.score).slice(0, 12).map((x) => ({ ...x.c, label: x.c.long || x.c.label, group: 'Actions' }));
    const needle = query.toLowerCase();
    const hits = [];
    if (s.site && s.site.status === 'ready') {
      for (const c of s.cookies.items) { if (hits.length >= 5) break; if (c.name.toLowerCase().includes(needle) || c.value.toLowerCase().includes(needle)) hits.push({ group: 'In this site\'s data', label: c.name, sub: `cookie, ${oneLine(c.value, 60)}`, icon: 'cookie', run: () => jumpTo({ type: 'cookies', id: cookieId(c) }) }); }
      for (const area of ['local', 'session']) for (const [k, v] of s[area].items) { if (hits.length >= 9) break; if (k.toLowerCase().includes(needle) || v.toLowerCase().includes(needle)) hits.push({ group: 'In this site\'s data', label: k, sub: `${area} storage, ${oneLine(v, 60)}`, icon: 'key', run: () => jumpTo({ type: area, key: k }) }); }
      hits.push({ group: 'In this site\'s data', label: `Find “${query}” everywhere`, icon: 'search', k: `${SHIFT}${MOD}F`, run: () => runFind(query) });
    }
    return [...scored, ...hits];
  }, [q, all]);
  useEffect(() => setCur(0), [q]);
  useEffect(() => { const el = listRef.current && listRef.current.querySelector('.pi.cur'); if (el) el.scrollIntoView({ block: 'nearest' }); }, [cur, items]);
  const pick = (it) => { closePalette(); if (it && it.run) Promise.resolve(it.run()).catch(() => {}); };
  const onKeyDown = (e) => {
    if (e.key === 'ArrowDown') { e.preventDefault(); setCur((cur + 1) % Math.max(items.length, 1)); } else if (e.key === 'ArrowUp') { e.preventDefault(); setCur((cur - 1 + items.length) % Math.max(items.length, 1)); } else if (e.key === 'Enter') { e.preventDefault(); pick(items[cur]); } else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); closePalette(); }
  };
  let lastGroup = null;
  return (
    <div class="scrim" style={{ placeItems: 'start center' }} onMouseDown={(e) => { if (e.target === e.currentTarget) closePalette(); }}>
      <div class="palette" role="dialog" aria-label="Search actions" onKeyDown={onKeyDown}>
        <div class="pin"><Icon name="search" /><input type="text" role="combobox" aria-expanded="true" aria-controls="palette-list" aria-label="Search actions and data" placeholder="Type an action, a snapshot or a value" value={q} spellcheck={false} ref={(el) => el && el.focus()} onInput={(e) => setQ(e.currentTarget.value)} /><Kbd>esc</Kbd></div>
        <div class="plist" id="palette-list" role="listbox" ref={listRef}>
          {!items.length && <div class="pempty">No action matches “{q}”.</div>}
          {items.map((it, i) => {
            const head = it.group !== lastGroup ? <div class="pg" key={`g${i}`}>{it.group}</div> : null;
            lastGroup = it.group;
            return [head, (
              <button type="button" key={i} role="option" aria-selected={String(i === cur)} class={cx('pi', i === cur && 'cur')} onMouseMove={() => i !== cur && setCur(i)} onClick={() => pick(it)}>
                <Icon name={it.icon || 'chevronRight'} /><span>{it.label}</span>{it.sub && <small class="trunc">{it.sub}</small>}{it.k && <span class="k">{it.k}</span>}
              </button>
            )];
          })}
        </div>
      </div>
    </div>
  );
}
export { viewKeys };
