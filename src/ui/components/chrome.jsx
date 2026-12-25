// The frame around every view: top bar, shelf, status bar, hint bar, and whole-panel states.
import { useLayoutEffect, useRef, useState } from 'preact/hooks';
import { api, BROWSER_NAME, MOD, SHIFT } from '../../shared/api.js';
import { TYPES } from '../../shared/bundle.js';
import { cx, fmtBytes, fmtCount } from '../../shared/util.js';
import { copyText, doRedo, doUndo, grantAccess, openDialog, openInTab, openMenu, openPalette, pickTab, refreshAll, reloadTab, runFind, setSection, switchSnapshot, toggleTheme } from '../actions.js';
import { useStore } from '../store.js';
import { Brand, Btn, Empty, Icon, IconBtn, Kbd } from './base.jsx';

export const SECTION_LABEL = { cookies: 'Cookies', local: 'Local', session: 'Session', idb: 'IndexedDB', cache: 'Cache', workers: 'Workers', files: 'Files' };
const COLOR = Object.fromEntries(TYPES.map((t) => [t.id, t.color]));

const hue = (s) => { let h = 0; for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) % 360; return h; };
function Fav({ site }) {
  if (site.favIconUrl && site.favIconUrl.startsWith('data:')) return <img class="fav" src={site.favIconUrl} alt="" />;
  const host = site.host || '';
  const letter = (site.registrable || host || '?').replace(/^www\./, '')[0] || '?';
  return <span class="fav" style={host ? { background: `hsl(${hue(host)} 42% 38%)`, color: '#fff' } : undefined}>{letter.toUpperCase()}</span>;
}

async function tabMenu(target, site, surface) {
  const rect = target; // read before awaiting
  let tabs = [];
  try { tabs = await api.tabs.query(surface === 'tab' ? {} : { currentWindow: true }); } catch { /* none */ }
  const web = tabs.filter((t) => /^https?:/.test(t.url || '') && t.id !== site.tabId).slice(0, 14);
  openMenu(rect, [
    site.status === 'ready' && { label: 'Reload tab', icon: 'refresh', onSelect: reloadTab },
    site.url && { label: 'Copy URL', icon: 'copy', onSelect: () => copyText(site.url, 'Copied URL') },
    web.length && { sep: true },
    web.length && { header: surface === 'tab' ? 'Work on another tab' : 'Switch to tab' },
    ...web.map((t) => {
      let host = '';
      try { host = new URL(t.url).host; } catch { /* skip */ }
      return { label: host, sub: t.title, icon: 'globe', onSelect: () => (surface === 'tab' ? pickTab(t.id) : api.tabs.update(t.id, { active: true })) };
    }),
  ]);
}

export function TopBar() {
  const { site, active, snapshots, log, surface, theme, layout, busy } = useStore((s) => ({ site: s.site, active: s.active, snapshots: s.snapshots, log: s.log, surface: s.surface, theme: s.theme, layout: s.layout, busy: s.busy }));
  const ok = site && site.status === 'ready';
  const canUndo = log.some((e) => e.kind === 'undo');
  const canRedo = log.some((e) => e.kind === 'redo');
  const stateMenu = (e) => openMenu(e.currentTarget, [
    snapshots.length ? { header: 'Switch to' } : { header: 'No snapshots for this site yet' },
    ...snapshots.slice(0, 12).map((s) => ({ label: s.name, checked: !!active && active.id === s.id, onSelect: () => switchSnapshot(s.id) })),
    { sep: true },
    { label: 'Save current state…', icon: 'camera', onSelect: () => openDialog('saveSnapshot') },
    { label: 'Manage and compare', icon: 'compare', onSelect: () => setSection('snapshots') },
  ]);
  const moreMenu = (e) => openMenu(e.currentTarget, [
    { label: 'Undo', icon: 'undo', k: `${MOD}Z`, disabled: !canUndo, onSelect: doUndo },
    { label: 'Redo', icon: 'redo', k: `${SHIFT}${MOD}Z`, disabled: !canRedo, onSelect: doRedo },
    { sep: true },
    { label: 'Refresh', icon: 'refresh', k: 'R', disabled: !ok, onSelect: refreshAll },
    { label: 'Find everywhere', icon: 'search', k: `${SHIFT}${MOD}F`, disabled: !ok, onSelect: () => runFind('') },
    { label: 'Storage used', icon: 'database', disabled: !ok, onSelect: () => openDialog('usage') },
    { sep: true },
    surface !== 'tab' && { label: 'Open in a tab', icon: 'external', onSelect: () => openInTab() },
    { label: theme === 'dark' ? 'Light theme' : 'Dark theme', icon: theme === 'dark' ? 'sun' : 'moon', onSelect: toggleTheme },
    { label: 'Settings', icon: 'settings', onSelect: () => openDialog('settings') },
    { label: 'Keyboard shortcuts', icon: 'command', k: '?', onSelect: () => openDialog('shortcuts') },
  ], { align: 'right' });
  return (
    <header class="top">
      <div class="toprow a">
        <span class="brand" title="Larder"><Brand /><span>Larder</span></span>
        {site && (
          <button type="button" class="sitechip" title={site.url} onClick={(e) => tabMenu(e.currentTarget, site, surface)}>
            <Fav site={site} />
            <span class="host trunc">{site.host ? `${site.host}${site.port ? `:${site.port}` : ''}` : site.url ? site.url.replace(/^([a-z-]+:\/\/[^/]+).*/, '$1') : 'No page'}</span>
            {site.container && <span class="ctx" style={site.container.color ? { background: 'transparent', boxShadow: `inset 0 0 0 1.5px ${site.container.color}`, color: 'inherit' } : undefined}>{site.container.name}</span>}
            {site.private && <span class="ctx">Private</span>}
            <Icon name="chevronDown" size={12} />
          </button>
        )}
        {ok && (
          <button type="button" class={cx('statechip', !active && 'none')} title={active ? `Last switched to the snapshot “${active.name}”` : 'Save and switch between states of this site'} onClick={stateMenu}>
            {active ? <i /> : <Icon name="camera" size={14} />}
            <span class="trunc">{active ? active.name : layout === 'wide' ? 'Snapshots' : 'States'}</span>
            <Icon name="chevronDown" size={12} />
          </button>
        )}
        <IconBtn class="only-compact" icon="more" title="More" onClick={moreMenu} />
      </div>
      <div class="toprow b">
        <button type="button" class="palettebtn only-wide" onClick={() => openPalette()}>
          <Icon name="search" size={14} /><span class="grow" style={{ textAlign: 'left' }}>Search actions</span><Kbd>{MOD}K</Kbd>
        </button>
        <Btn icon="export" disabled={!ok || !!busy} title="Export site data to one file (E)" onClick={() => openDialog('export')}>Export</Btn>
        <Btn icon="import" disabled={!ok || !!busy} title="Import from a file or pasted text (I)" onClick={() => openDialog('import')}>Import</Btn>
        <Btn icon="trash" kind="danger" disabled={!ok || !!busy} title="Clear site data" onClick={() => openDialog('clear')}>Clear…</Btn>
        <span class="grow only-compact" />
        <IconBtn class="only-compact" icon="search" title={`Search actions (${MOD}K)`} onClick={() => openPalette()} />
        <IconBtn icon="undo" title={canUndo ? `Undo: ${[...log].reverse().find((e) => e.kind === 'undo').label} (${MOD}Z)` : 'Nothing to undo'} disabled={!canUndo || !!busy} onClick={doUndo} />
        <IconBtn class="only-wide" icon="more" title="More" onClick={moreMenu} />
      </div>
    </header>
  );
}

function usageParts(usage) {
  if (!usage) return { parts: [], total: null };
  const d = usage.details || {};
  const p = usage.parts || {};
  const parts = [
    ['cookies', p.cookies], ['local', p.local], ['session', p.session], ['idb', d.indexedDB], ['cache', d.caches], ['workers', d.serviceWorkerRegistrations], ['files', d.fileSystem ?? p.files],
  ].filter(([, n]) => n > 0).map(([id, n]) => ({ id, n, color: COLOR[id] }));
  const known = parts.reduce((n, x) => n + x.n, 0);
  const total = Math.max(usage.usage || 0, known);
  if (total > known && !usage.details) parts.push({ id: 'other', n: total - known, color: 'var(--ink3)' });
  return { parts, total, quota: usage.quota };
}
export { usageParts };

export function Shelf() {
  const { section, counts, snapshots, usage, log, agentError, layout } = useStore((s) => ({ section: s.section, counts: s.counts, snapshots: s.snapshots, usage: s.usage, log: s.log, agentError: s.agentError, layout: s.layout }));
  const u = usageParts(usage);
  // In a narrow panel the shelf is one row that scrolls sideways, without a scrollbar. It has to be
  // reachable with a plain mouse wheel, show that there is more on either side, and keep the current section in sight.
  const ref = useRef(null);
  const [more, setMore] = useState({ left: false, right: false });
  const measure = () => {
    const el = ref.current;
    if (!el) return;
    const left = el.scrollLeft > 2;
    const right = el.scrollLeft + el.clientWidth < el.scrollWidth - 2;
    setMore((m) => (m.left === left && m.right === right ? m : { left, right }));
  };
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return undefined;
    const onWheel = (e) => {
      if (el.scrollWidth <= el.clientWidth || Math.abs(e.deltaY) <= Math.abs(e.deltaX)) return; // nothing to scroll sideways, or already a sideways gesture
      el.scrollLeft += e.deltaY;
      e.preventDefault();
    };
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    el.addEventListener('wheel', onWheel, { passive: false });
    el.addEventListener('scroll', measure, { passive: true });
    return () => { ro.disconnect(); el.removeEventListener('wheel', onWheel); el.removeEventListener('scroll', measure); };
  }, []);
  useLayoutEffect(() => {
    const cur = ref.current && ref.current.querySelector('[aria-current="true"]');
    if (cur && layout === 'compact') cur.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    measure();
  }, [section, layout]);
  const step = (dir) => { const el = ref.current; el.scrollBy({ left: dir * Math.max(140, el.clientWidth * 0.6) }); }; // not animated: a section picked right after must not race a scroll in flight
  return (
    <div class="shelfwrap">
    <nav class="shelf" aria-label="Data types" ref={ref}>
      {Object.keys(SECTION_LABEL).map((id, i) => {
        const n = counts[id];
        const err = id !== 'cookies' && !!agentError;
        return (
          <button type="button" key={id} class={cx('ticket', err && 'err')} style={{ '--c': COLOR[id] }} aria-current={section === id ? 'true' : undefined} title={`${SECTION_LABEL[id]} (${i + 1})`} data-section={id} onClick={() => setSection(id)}>
            <span class="edge" /><span class="nm">{SECTION_LABEL[id]}</span><span class="ct">{err ? '!' : n == null ? '–' : fmtCount(n)}</span>
          </button>
        );
      })}
      <hr />
      <button type="button" class="plain" aria-current={section === 'snapshots' ? 'true' : undefined} data-section="snapshots" onClick={() => setSection('snapshots')}><Icon name="camera" />Snapshots<span class="ct">{snapshots.length || ''}</span></button>
      <button type="button" class="plain" aria-current={section === 'activity' ? 'true' : undefined} data-section="activity" onClick={() => setSection('activity')}><Icon name="history" />Activity<span class="ct">{log.filter((e) => e.kind === 'undo').length || ''}</span></button>
      <button type="button" class="usage" title="Storage used by this site" onClick={() => openDialog('usage')}>
        <span class="bar">{u.parts.map((x) => <i key={x.id} style={{ flex: `${Math.max(x.n / (u.total || 1), 0.012)} 1 0`, background: x.color }} />)}</span>
        <p>{u.total == null ? 'Storage used: –' : <><b>{fmtBytes(u.total)}</b>{u.quota ? ` of ${fmtBytes(u.quota)} used` : ' used'}</>}</p>
      </button>
    </nav>
    {more.left && <button type="button" class="shelfnav l" tabIndex={-1} aria-label="Show the sections before these" title="More sections" onClick={() => step(-1)}><Icon name="chevronLeft" size={14} /></button>}
    {more.right && <button type="button" class="shelfnav r" tabIndex={-1} aria-label="Show the sections after these" title="More sections" onClick={() => step(1)}><Icon name="chevronRight" size={14} /></button>}
    </div>
  );
}

export function StatusBar({ children }) {
  const { log, agentError, busy } = useStore((s) => ({ log: s.log, agentError: s.agentError, busy: s.busy }));
  const last = [...log].reverse().find((e) => e.kind === 'undo');
  return (
    <div class="statusbar">
      <span class={cx('live', agentError && 'off')} title={agentError || 'Updates when the page changes its data'}><i />{agentError ? 'Cookies only' : 'Live'}</span>
      <span class="trunc">{busy ? `${busy.label}${busy.total ? ` ${fmtCount(busy.done)} of ${fmtCount(busy.total)}` : busy.done ? ` ${fmtCount(busy.done)}` : ''}…` : children}</span>
      <span class="grow" />
      {last && !busy && <span class="undo"><span class="trunc">{last.label}</span><button type="button" class="linkbtn" onClick={doUndo}>Undo</button></span>}
    </div>
  );
}

export function HintBar() {
  const section = useStore((s) => s.section);
  const list = ['cookies', 'local', 'session', 'idb', 'cache', 'files'].includes(section);
  return (
    <footer class="hintbar" aria-hidden="true">
      {list && <><span><Kbd>↑</Kbd><Kbd>↓</Kbd>move</span><span><Kbd>↵</Kbd>open</span><span><Kbd>N</Kbd>new</span><span><Kbd>Space</Kbd>select</span><span><Kbd>{MOD}C</Kbd>copy value</span>{['cookies', 'local', 'session'].includes(section) && <span><Kbd>P</Kbd>pin</span>}<span><Kbd>⌫</Kbd>delete</span></>}
      <span><Kbd>/</Kbd>search</span><span><Kbd>1</Kbd>–<Kbd>9</Kbd>shelves</span><span><Kbd>{MOD}K</Kbd>actions</span>
      <span class="grow" />
      <span><Kbd>?</Kbd>all shortcuts</span>
    </footer>
  );
}

// ---------- whole-panel states ----------
export function SiteState({ site }) {
  if (site.status === 'restricted') return <Empty icon="lock" title={site.restriction.title}>{site.restriction.body}{site.url && site.restriction.scheme ? <><br /><code>{site.url.length > 80 ? `${site.url.slice(0, 80)}…` : site.url}</code></> : null}</Empty>;
  if (site.status === 'noperm') {
    return (
      <Empty icon="lock" title={`Larder needs access to ${site.host}`} actions={<Btn kind="primary" onClick={grantAccess}>Grant access to this site</Btn>}>
        {BROWSER_NAME} has not given Larder permission to read this site's cookies and storage. Nothing leaves your browser.
      </Empty>
    );
  }
  if (site.status === 'closed') {
    return (
      <Empty icon="external" title="The tab was closed" actions={<Btn kind="primary" onClick={(e) => tabMenu(e.currentTarget, site, 'tab')}>Choose another tab</Btn>}>
        This workbench was showing {site.host || 'a tab'} that is no longer open.
      </Empty>
    );
  }
  return null;
}

export function ScriptBlocked({ what }) {
  const { agentError, site } = useStore((s) => ({ agentError: s.agentError, site: s.site }));
  return (
    <Empty icon="lock" title={`${what} cannot be read on this page`} actions={<Btn icon="refresh" onClick={refreshAll}>Try again</Btn>}>
      {site && site.storePage ? `${BROWSER_NAME} does not let extensions run on its own store pages. ` : ''}{agentError} Cookies still work.
    </Empty>
  );
}
