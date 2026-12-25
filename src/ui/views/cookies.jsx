// Cookies: list, filters, bulk actions and the editor.
import { useEffect, useMemo, useState } from 'preact/hooks';
import { blankCookie, cookieHost, cookieId, cookieSize, expiryInfo, validateCookie } from '../../shared/cookies.js';
import { detectTag } from '../../shared/detect.js';
import { cx, fmtBytes, fromLocalInput, oneLine, plural, sortBy, toLocalInput } from '../../shared/util.js';
import { copyText, deleteCookies, exportSelection, openDialog, openMenu, saveCookie, setEmbedded, setScope, togglePin } from '../actions.js';
import { MOD } from '../../shared/api.js';
import { useStore } from '../store.js';
import { Btn, Chip, Empty, Field, Flags, Icon, IconBtn, Kbd, Note, sameSiteShort, Seg, Skeleton, Stamp, Switch, Tag } from '../components/base.jsx';
import { StatusBar } from '../components/chrome.jsx';
import { Grid } from '../components/grid.jsx';
import { ValueField } from '../components/value.jsx';
import { Detail, SaveBtn, SelBar, useNow, useUi, useViewKeys } from './shared.jsx';

const COLS = '30px minmax(0,20fr) minmax(0,29fr) minmax(0,23fr) minmax(0,8fr) 96px 116px';
const FILTERS = [
  ['secure', 'Secure', (c) => c.secure], ['httpOnly', 'HttpOnly', (c) => c.httpOnly], ['session', 'Session', (c) => c.expires == null],
  ['partitioned', 'Partitioned', (c) => !!c.partitionKey], ['soon', 'Expiring within a day', (c, now) => expiryInfo(c, now).kind === 'soon'],
];
const SORT = { name: (c) => c.name.toLowerCase(), value: (c) => c.value, domain: (c) => cookieHost(c).split('.').reverse().join('.'), path: (c) => c.path, expires: (c) => (c.expires == null ? Infinity : c.expires) };
const PRESETS = [['+1 h', 3600], ['+1 d', 86400], ['+7 d', 7 * 86400], ['+30 d', 30 * 86400], ['+1 y', 365 * 86400]];

export function CookiesView() {
  const { cookies, scope, embedded, embeddedCount, pins, site, flash } = useStore((s) => ({ cookies: s.cookies, scope: s.scope, embedded: s.embedded, embeddedCount: s.embeddedCount, pins: s.pins, site: s.site, flash: s.flash }));
  const [ui, setUi] = useUi('cookies');
  const now = useNow();
  const nowSec = now / 1000;
  const pinSet = useMemo(() => new Set(pins.cookies), [pins]);
  const filters = ui.filters || [];
  const sort = ui.sort || { col: 'name', dir: 1 };

  const rows = useMemo(() => {
    const q = ui.q.trim().toLowerCase();
    let list = cookies.items;
    if (q) list = list.filter((c) => c.name.toLowerCase().includes(q) || c.value.toLowerCase().includes(q) || c.domain.toLowerCase().includes(q));
    for (const f of filters) {
      if (f === 'pinned') list = list.filter((c) => pinSet.has(cookieId(c)));
      else { const def = FILTERS.find((x) => x[0] === f); if (def) list = list.filter((c) => def[2](c, nowSec)); }
    }
    return sortBy(list, SORT[sort.col] || SORT.name, sort.dir);
  }, [cookies.items, ui.q, filters.join(), sort.col, sort.dir, pinSet]);

  const byId = useMemo(() => new Map(cookies.items.map((c) => [cookieId(c), c])), [cookies.items]);
  const selected = [...ui.sel].map((id) => byId.get(id)).filter(Boolean);
  const current = ui.cur != null ? byId.get(ui.cur) : null;
  const add = () => setUi({ draft: 'new', open: true });
  useViewKeys(add);
  const allSelected = rows.length > 0 && rows.every((c) => ui.sel.has(cookieId(c)));
  const selectAll = () => setUi({ sel: new Set(rows.map(cookieId)) });

  const toggleFilter = (f) => setUi({ filters: filters.includes(f) ? filters.filter((x) => x !== f) : [...filters, f] });
  const filterMenu = (e) => openMenu(e.currentTarget, [
    { header: 'Show only' },
    ...FILTERS.map(([id, label]) => ({ label, checked: filters.includes(id), onSelect: () => toggleFilter(id) })),
    { label: `Pinned (${pinSet.size})`, checked: filters.includes('pinned'), onSelect: () => toggleFilter('pinned') },
    embeddedCount > 0 && { sep: true },
    embeddedCount > 0 && { label: `Include ${plural(embeddedCount, 'third-party cookie')} partitioned under this site`, checked: embedded, onSelect: () => setEmbedded(!embedded) },
    { sep: true },
    { label: `Select all ${rows.length}`, icon: 'check', k: `${MOD}A`, disabled: !rows.length || allSelected, onSelect: selectAll },
    { label: 'Copy cookies as…', icon: 'copy', onSelect: () => openDialog('copyAs', { cookies: selected.length ? selected : rows }) },
  ]);

  // The narrow list has no Domain and Path columns. Say where a cookie applies when it is not simply
  // "this host, every path": two cookies with one name would otherwise look the same.
  const where = (c) => `${cookieHost(c) !== site.host ? c.domain : ''}${c.path !== '/' ? c.path : ''}`;
  const columns = [
    { id: 'name', label: 'Name', cls: 'c-main', sortable: true, title: (c) => c.name, render: (c) => <><span>{c.name || <i class="faint">(no name)</i>}</span>{where(c) && <span class="where only-compact" data-where={where(c)} title={`Domain ${c.domain}, path ${c.path}`} />}{pinSet.has(cookieId(c)) && <Icon name="pin" size={13} class="pin" />}</> },
    { id: 'value', label: 'Value', cls: 'c-val', sortable: true, render: (c) => { const t = detectTag(c.value); return <>{t && <Tag kind={t} />}{oneLine(c.value, 300)}</>; } },
    { id: 'domain', label: 'Domain', cls: 'c-a', sortable: true, title: (c) => c.domain, render: (c) => c.domain },
    { id: 'path', label: 'Path', cls: 'c-b mono', sortable: true, title: (c) => c.path, render: (c) => c.path },
    { id: 'expires', label: 'Expires', cls: 'c-meta', sortable: true, render: (c) => <Stamp c={c} now={nowSec} /> },
    { id: 'flags', label: 'Flags', cls: 'c-flags', render: (c) => <><Flags c={c} /><span class="c-ss" title={`SameSite: ${c.sameSite}`}>{sameSiteShort(c)}</span></> },
  ];

  const onKey = (e, item) => {
    const mod = e.metaKey || e.ctrlKey;
    const targets = selected.length ? selected : item ? [item] : [];
    if ((e.key === 'Delete' || e.key === 'Backspace') && targets.length) { e.preventDefault(); deleteCookies(targets); } else if (e.key === 'c' && mod && item) { e.preventDefault(); copyText(item.value, `Copied value of ${item.name}`); } else if (e.key === 'p' && !mod && targets.length) { e.preventDefault(); togglePin('cookies', targets.map(cookieId)); }
  };

  const totalBytes = cookies.items.reduce((n, c) => n + cookieSize(c), 0);
  const detailOpen = ui.open && (ui.draft === 'new' || current || ui.draft);

  return (
    <>
      <main class="stage" data-view="cookies">
        <div class={cx('toolbar', selected.length > 0 && 'has-sel')}>
          <label class="search"><Icon name="search" size={14} /><input type="search" placeholder="Search cookies" aria-label="Search cookies" value={ui.q} onInput={(e) => setUi({ q: e.currentTarget.value })} /><Kbd>/</Kbd></label>
          <Seg label="Cookie scope" value={scope} onChange={setScope} options={[{ value: 'host', label: 'Host', title: `Every cookie that applies to ${site.host}, on any path` }, { value: 'site', label: 'Site', title: `Every cookie on ${site.registrable} and its sub-domains` }]} />
          {embeddedCount > 0 && <Chip class="only-wide" pressed={embedded} n={embeddedCount} title="Third-party cookies partitioned under this site" onClick={() => setEmbedded(!embedded)}>Embedded</Chip>}
          <IconBtn icon="filter" on={filters.length > 0} title="Filter and copy" onClick={filterMenu} />
          <Btn class="only-wide" icon="copy" disabled={!rows.length} onClick={() => openDialog('copyAs', { cookies: selected.length ? selected : rows })}>Copy as</Btn>
          <Btn kind="primary" icon="plus" title="Add cookie (N)" onClick={add}>Add</Btn>
          {selected.length > 0 && (
            <SelBar n={selected.length} noun="cookie" total={rows.length} all={allSelected} onAll={selectAll} onClear={() => setUi({ sel: new Set() })} actions={[
              { id: 'copy', label: 'Copy', title: 'Copy as…', icon: 'copy', onClick: () => openDialog('copyAs', { cookies: selected }) },
              { id: 'export', label: 'Export', title: 'Export the selected cookies to a file', icon: 'export', onClick: () => exportSelection('cookies', selected) },
              { id: 'pin', label: 'Pin', title: 'Pin: keep when clearing', icon: 'pin', onClick: () => togglePin('cookies', selected.map(cookieId)) },
              { id: 'delete', label: 'Delete', icon: 'trash', danger: true, onClick: () => deleteCookies(selected) },
            ]} />
          )}
        </div>
        {cookies.status === 'idle' || cookies.status === 'loading' ? <Skeleton /> : cookies.status === 'error' ? (
          <Empty icon="warning" title="Cookies could not be read">{cookies.error}</Empty>
        ) : (
          <Grid name="cookies" label="Cookies" items={rows} getId={cookieId} columns={columns} cols={COLS} sort={sort} onSort={(s) => setUi({ sort: s })}
            sel={ui.sel} onSel={(sel) => setUi({ sel })} cur={ui.cur} onCur={(id) => setUi({ cur: id, draft: null })} onOpen={() => setUi({ open: true, draft: null })} onKey={onKey} flash={flash}
            actions={(c) => (
              <>
                <IconBtn icon="copy" iconSize={14} title="Copy value" onClick={() => copyText(c.value, `Copied value of ${c.name}`)} />
                <IconBtn icon="pin" iconSize={14} title={pinSet.has(cookieId(c)) ? 'Unpin' : 'Pin: keep when clearing'} onClick={() => togglePin('cookies', [cookieId(c)])} />
                <IconBtn icon="trash" iconSize={14} kind="danger" title="Delete" onClick={() => deleteCookies([c])} />
              </>
            )}
            empty={cookies.items.length ? (
              <Empty icon="search" title="No cookies match" actions={<Btn onClick={() => setUi({ q: '', filters: [] })}>Clear search and filters</Btn>}>Nothing matches{ui.q ? ` “${ui.q}”` : ' these filters'}.</Empty>
            ) : (
              scope !== 'site' && cookies.elsewhere > 0 ? (
                <Empty brand title="No cookies for this host" actions={<><Btn kind="primary" data-action="show-site" onClick={() => setScope('site')}>Show site cookies</Btn><Btn icon="plus" onClick={add}>Add cookie</Btn></>}>
                  Nothing applies to {site.host}, but {plural(cookies.elsewhere, 'cookie')} {cookies.elsewhere === 1 ? 'is' : 'are'} stored elsewhere on {site.registrable}.
                </Empty>
              ) : (
                <Empty brand title={scope === 'site' ? 'No cookies for this site' : 'No cookies for this host'} actions={<><Btn kind="primary" icon="plus" onClick={add}>Add cookie</Btn><Btn icon="import" onClick={() => openDialog('import')}>Import</Btn></>}>
                  Nothing is stored for {site.registrable} or its sub-domains.
                </Empty>
              )
            )} />
        )}
        <StatusBar>{rows.length === cookies.items.length ? plural(cookies.items.length, 'cookie') : `${rows.length} of ${plural(cookies.items.length, 'cookie')}`}, {fmtBytes(totalBytes)}</StatusBar>
      </main>
      {detailOpen && <CookieEditor key={ui.draft === 'new' ? 'new' : ui.draft ? `copy:${ui.cur}` : ui.cur} original={ui.draft ? null : current} seed={ui.draft && ui.draft !== 'new' ? ui.draft : null} site={site} pinned={current && pinSet.has(cookieId(current))} onClose={() => setUi({ open: false, draft: null })} onDuplicate={(c) => setUi({ draft: { ...c, name: `${c.name}_copy` }, open: true })} />}
    </>
  );
}

function CookieEditor({ original, seed, site, pinned, onClose, onDuplicate }) {
  const isNew = !original;
  const [d, setD] = useState(() => (original ? { ...original } : seed ? { ...seed } : blankCookie(site)));
  const baseSig = original ? JSON.stringify(original) : '';
  const [base, setBase] = useState(baseSig);
  const [touched, setTouched] = useState(false);
  const [saving, setSaving] = useState(false);
  const [serverErr, setServerErr] = useState(null);
  const sig = JSON.stringify(d);
  const dirty = isNew || sig !== base;
  const stale = !isNew && base !== baseSig && sig !== baseSig;
  // adopt page-side changes when there is nothing to lose
  useEffect(() => { if (!isNew && baseSig !== base && sig === base) { setD({ ...original }); setBase(baseSig); } }, [baseSig]);

  const v = validateCookie(d);
  const err = (f) => (touched ? v.errors[f] : null);
  const up = (patch) => { setD((x) => ({ ...x, ...patch })); setTouched(true); setServerErr(null); };
  const host = cookieHost(d);
  const save = async () => {
    setTouched(true);
    if (!v.ok || saving) return;
    setSaving(true);
    const r = await saveCookie(d, isNew ? null : original);
    setSaving(false);
    if (r.ok) setBase(JSON.stringify(d));
    else if (r.report) setServerErr(r.report.total.failed[0] ? r.report.total.failed[0].reason : 'The browser rejected this cookie.');
  };
  const setExpires = (sec) => up({ expires: sec });
  const now = Date.now() / 1000;

  return (
    <Detail title={isNew ? 'New cookie' : original.name || '(no name)'} onClose={onClose} onSave={save}
      footer={<><SaveBtn onClick={save} disabled={!dirty || saving} label={isNew ? 'Add cookie' : 'Save'} />{!isNew && <Btn onClick={() => onDuplicate(original)}>Duplicate</Btn>}<span class="grow" />{!isNew && <IconBtn icon="pin" on={pinned} title={pinned ? 'Unpin' : 'Pin: keep when clearing'} onClick={() => togglePin('cookies', [cookieId(original)])} />}{!isNew && <Btn icon="trash" kind="danger" onClick={() => deleteCookies([original])}>Delete</Btn>}</>}>
      {stale && <Note kind="warn">This cookie changed on the page while you were editing. <button type="button" class="linkbtn" onClick={() => { setD({ ...original }); setBase(baseSig); }}>Use the page's version</button></Note>}
      {serverErr && <Note kind="bad"><b>Not saved.</b> {serverErr}</Note>}
      <Field label="Name" for="ck-name" error={err('name')}>
        <input id="ck-name" class={cx('input mono', err('name') && 'bad')} value={d.name} spellcheck={false} data-autofocus={isNew ? '' : undefined} onInput={(e) => up({ name: e.currentTarget.value })} />
      </Field>
      <ValueField id="ck-value" value={d.value} onChange={(value) => up({ value })} error={err('value')} />
      <div class="frow wide-first">
        <Field label="Domain" for="ck-domain" error={err('domain')} hint={d.hostOnly ? `Sent to ${host || 'this host'} only` : `Sent to ${host || 'this domain'} and its sub-domains`}>
          <input id="ck-domain" class={cx('input mono', err('domain') && 'bad')} value={host} spellcheck={false} onInput={(e) => { const h = e.currentTarget.value.trim().replace(/^\./, ''); up({ domain: d.hostOnly ? h : `.${h}` }); }} />
        </Field>
        <Field label="Path" for="ck-path" error={err('path')}>
          <input id="ck-path" class={cx('input mono', err('path') && 'bad')} value={d.path} spellcheck={false} onInput={(e) => up({ path: e.currentTarget.value })} />
        </Field>
      </div>
      <Field label="Expires" for="ck-exp" error={err('expires')} hint={d.expires == null ? 'Session cookie: deleted when the browser session ends' : undefined}>
        <input id="ck-exp" type="datetime-local" step="1" class="input mono" value={d.expires == null ? '' : toLocalInput(d.expires * 1000)} onInput={(e) => { const ms = fromLocalInput(e.currentTarget.value); setExpires(ms == null ? null : ms / 1000); }} />
        <div class="presets">
          <Chip pressed={d.expires == null} onClick={() => setExpires(null)}>Session</Chip>
          {PRESETS.map(([label, sec]) => <Chip key={label} onClick={() => setExpires(Math.round(now + sec))}>{label}</Chip>)}
          <Chip title="Set the expiry to the past; saving removes the cookie" onClick={() => setExpires(Math.round(now - 1))}>Expire now</Chip>
        </div>
      </Field>
      <Field label="SameSite" error={err('sameSite')}>
        <Seg label="SameSite" style={{ alignSelf: 'flex-start' }} value={d.sameSite} onChange={(sameSite) => up({ sameSite })} options={[{ value: 'unspecified', label: 'Unset' }, { value: 'lax', label: 'Lax' }, { value: 'strict', label: 'Strict' }, { value: 'none', label: 'None' }]} />
      </Field>
      <Field label="Attributes" error={err('secure') || err('partitionKey')}>
        <div class="presets">
          <Switch checked={d.secure} onChange={(secure) => up({ secure })}>Secure</Switch>
          <Switch checked={d.httpOnly} onChange={(httpOnly) => up({ httpOnly })}>HttpOnly</Switch>
          <Switch checked={d.hostOnly} title="Host-only cookies have no Domain attribute" onChange={(hostOnly) => up({ hostOnly, domain: hostOnly ? host : `.${host}` })}>Host-only</Switch>
          <Switch checked={!!d.partitionKey} onChange={(on) => { const { partitionKey, ...rest } = d; setD(on ? { ...rest, partitionKey: { topLevelSite: site.topLevelSite } } : rest); setTouched(true); }}>Partitioned</Switch>
        </div>
      </Field>
      {d.partitionKey && (
        <Field label="Partition (top-level site)" for="ck-part">
          <input id="ck-part" class="input mono" value={d.partitionKey.topLevelSite} spellcheck={false} onInput={(e) => up({ partitionKey: { ...d.partitionKey, topLevelSite: e.currentTarget.value.trim() } })} />
        </Field>
      )}
      {touched && v.warnings.map((w) => <Note key={w} kind="warn">{w}</Note>)}
      {!isNew && <dl class="kv"><dt>Size</dt><dd>{fmtBytes(cookieSize(d))}</dd>{original.firstPartyDomain && <><dt>First-party domain</dt><dd class="mono">{original.firstPartyDomain}</dd></>}</dl>}
    </Detail>
  );
}
