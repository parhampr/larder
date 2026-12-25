// Local storage and session storage share one view.
import { useEffect, useMemo, useState } from 'preact/hooks';
import { TYPE } from '../../shared/bundle.js';
import { detectTag } from '../../shared/detect.js';
import { byteLen, cx, fmtBytes, oneLine, plural, sortBy } from '../../shared/util.js';
import { copyText, deleteKv, exportSelection, openDialog, openMenu, saveKv, togglePin } from '../actions.js';
import { MOD } from '../../shared/api.js';
import { useStore } from '../store.js';
import { Btn, Empty, Field, Icon, IconBtn, Kbd, Note, Skeleton, Tag } from '../components/base.jsx';
import { ScriptBlocked, StatusBar } from '../components/chrome.jsx';
import { Grid } from '../components/grid.jsx';
import { ValueField } from '../components/value.jsx';
import { Detail, SaveBtn, SelBar, useUi, useViewKeys } from './shared.jsx';

const COLS = '30px minmax(0,28fr) minmax(0,60fr) 84px';
const SORT = { key: (e) => e[0].toLowerCase(), value: (e) => e[1], size: (e) => e[0].length + e[1].length };

export function KvView({ area }) {
  const { data, pins, flash, agentError } = useStore((s) => ({ data: s[area], pins: s.pins, flash: s.flash, agentError: s.agentError }));
  const [ui, setUi] = useUi(area);
  const label = TYPE[area].label;
  const pinSet = useMemo(() => new Set(pins[area]), [pins, area]);
  const sort = ui.sort || { col: 'key', dir: 1 };
  const rows = useMemo(() => {
    const q = ui.q.trim().toLowerCase();
    let list = data.items;
    if (q) list = list.filter(([k, v]) => k.toLowerCase().includes(q) || v.toLowerCase().includes(q));
    if (ui.pinnedOnly) list = list.filter(([k]) => pinSet.has(k));
    return sortBy(list, SORT[sort.col] || SORT.key, sort.dir);
  }, [data.items, ui.q, ui.pinnedOnly, sort.col, sort.dir, pinSet]);
  const map = useMemo(() => new Map(data.items), [data.items]);
  const selected = [...ui.sel].filter((k) => map.has(k));
  const current = ui.cur != null && map.has(ui.cur) ? [ui.cur, map.get(ui.cur)] : null;
  const add = () => setUi({ draft: 'new', open: true });
  useViewKeys(add);
  const allSelected = rows.length > 0 && rows.every((e) => ui.sel.has(e[0]));
  const selectAll = () => setUi({ sel: new Set(rows.map((e) => e[0])) });

  const columns = [
    { id: 'key', label: 'Key', cls: 'c-main', sortable: true, title: (e) => e[0], render: (e) => <><span>{e[0] === '' ? <i class="faint">(empty key)</i> : e[0]}</span>{pinSet.has(e[0]) && <Icon name="pin" size={13} class="pin" />}</> },
    { id: 'value', label: 'Value', cls: 'c-val', sortable: true, render: (e) => { const t = detectTag(e[1]); return <>{t && <Tag kind={t} />}{e[1] === '' ? <i class="faint">(empty)</i> : oneLine(e[1], 300)}</>; } },
    { id: 'size', label: 'Size', cls: 'c-num c-meta', sortable: true, render: (e) => fmtBytes(byteLen(e[0]) + byteLen(e[1])) },
  ];
  const onKey = (e, item) => {
    const mod = e.metaKey || e.ctrlKey;
    const targets = selected.length ? selected : item ? [item[0]] : [];
    if ((e.key === 'Delete' || e.key === 'Backspace') && targets.length) { e.preventDefault(); deleteKv(area, targets); } else if (e.key === 'c' && mod && item) { e.preventDefault(); copyText(item[1], `Copied value of ${item[0]}`); } else if (e.key === 'p' && !mod && targets.length) { e.preventDefault(); togglePin(area, targets); }
  };
  const moreMenu = (e) => openMenu(e.currentTarget, [
    { label: `Select all ${rows.length}`, icon: 'check', k: `${MOD}A`, disabled: !rows.length || allSelected, onSelect: selectAll },
    { label: 'Copy all as JSON', icon: 'copy', disabled: !rows.length, onSelect: () => copyText(JSON.stringify(Object.fromEntries(rows), null, 2), `Copied ${plural(rows.length, 'key')} as JSON`) },
    { label: `Show pinned only (${pinSet.size})`, checked: !!ui.pinnedOnly, onSelect: () => setUi({ pinnedOnly: !ui.pinnedOnly }) },
    { sep: true },
    { label: `Import into ${label.toLowerCase()}…`, icon: 'import', onSelect: () => openDialog('import') },
  ], { align: 'right' });
  const bytes = data.items.reduce((n, [k, v]) => n + byteLen(k) + byteLen(v), 0);

  if (agentError && data.status !== 'ready') return <main class="stage"><ScriptBlocked what={label} /><StatusBar>{label}</StatusBar></main>;
  return (
    <>
      <main class="stage" data-view={area}>
        <div class={cx('toolbar', selected.length > 0 && 'has-sel')}>
          <label class="search"><Icon name="search" size={14} /><input type="search" placeholder={`Search ${label.toLowerCase()}`} aria-label={`Search ${label.toLowerCase()}`} value={ui.q} onInput={(e) => setUi({ q: e.currentTarget.value })} /><Kbd>/</Kbd></label>
          <IconBtn icon="more" title="More" on={!!ui.pinnedOnly} onClick={moreMenu} />
          <Btn kind="primary" icon="plus" title="Add key (N)" onClick={add}>Add</Btn>
          {selected.length > 0 && (
            <SelBar n={selected.length} noun="key" total={rows.length} all={allSelected} onAll={selectAll} onClear={() => setUi({ sel: new Set() })} actions={[
              { id: 'copy', label: 'Copy', title: 'Copy as JSON', icon: 'copy', onClick: () => copyText(JSON.stringify(Object.fromEntries(selected.map((k) => [k, map.get(k)])), null, 2), `Copied ${plural(selected.length, 'key')} as JSON`) },
              { id: 'export', label: 'Export', title: 'Export the selected keys to a file', icon: 'export', onClick: () => exportSelection(area, selected.map((k) => [k, map.get(k)])) },
              { id: 'pin', label: 'Pin', title: 'Pin: keep when clearing', icon: 'pin', onClick: () => togglePin(area, selected) },
              { id: 'delete', label: 'Delete', icon: 'trash', danger: true, onClick: () => deleteKv(area, selected) },
            ]} />
          )}
        </div>
        {data.status === 'idle' || data.status === 'loading' ? <Skeleton /> : data.status === 'error' ? (
          <Empty icon="warning" title={`${label} could not be read`}>{data.error}</Empty>
        ) : (
          <Grid name={area} label={label} items={rows} getId={(e) => e[0]} columns={columns} cols={COLS} sort={sort} onSort={(s) => setUi({ sort: s })}
            sel={ui.sel} onSel={(sel) => setUi({ sel })} cur={ui.cur} onCur={(id) => setUi({ cur: id, draft: null })} onOpen={() => setUi({ open: true, draft: null })} onKey={onKey} flash={flash}
            actions={(e) => (
              <>
                <IconBtn icon="copy" iconSize={14} title="Copy value" onClick={() => copyText(e[1], `Copied value of ${e[0]}`)} />
                <IconBtn icon="pin" iconSize={14} title={pinSet.has(e[0]) ? 'Unpin' : 'Pin: keep when clearing'} onClick={() => togglePin(area, [e[0]])} />
                <IconBtn icon="trash" iconSize={14} kind="danger" title="Delete" onClick={() => deleteKv(area, [e[0]])} />
              </>
            )}
            empty={data.items.length ? (
              <Empty icon="search" title="No keys match" actions={<Btn onClick={() => setUi({ q: '', pinnedOnly: false })}>Clear search</Btn>}>Nothing matches{ui.q ? ` “${ui.q}”` : ''}.</Empty>
            ) : (
              <Empty brand title={`${label} is empty`} actions={<><Btn kind="primary" icon="plus" onClick={add}>Add key</Btn><Btn icon="import" onClick={() => openDialog('import')}>Import</Btn></>}>
                This page has not stored anything in {area === 'local' ? 'localStorage' : 'sessionStorage'}.
              </Empty>
            )} />
        )}
        <StatusBar>{rows.length === data.items.length ? plural(data.items.length, 'key') : `${rows.length} of ${plural(data.items.length, 'key')}`}, {fmtBytes(bytes)}</StatusBar>
      </main>
      {ui.open && (ui.draft || current) && (
        <KvEditor key={ui.draft === 'new' ? 'new' : ui.draft ? `copy:${ui.cur}` : ui.cur} area={area} original={ui.draft ? null : current} seed={ui.draft && ui.draft !== 'new' ? ui.draft : null} existing={map} pinned={current && pinSet.has(current[0])}
          onClose={() => setUi({ open: false, draft: null })} onDuplicate={(e) => setUi({ draft: [`${e[0]}_copy`, e[1]], open: true })} />
      )}
    </>
  );
}

function KvEditor({ area, original, seed, existing, pinned, onClose, onDuplicate }) {
  const isNew = !original;
  const [key, setKey] = useState(original ? original[0] : seed ? seed[0] : '');
  const [value, setValue] = useState(original ? original[1] : seed ? seed[1] : '');
  const [base, setBase] = useState(original ? original[1] : '');
  const [saving, setSaving] = useState(false);
  const pageValue = original ? original[1] : '';
  const dirty = isNew || key !== original[0] || value !== base;
  const stale = !isNew && pageValue !== base && value !== pageValue;
  useEffect(() => { if (!isNew && pageValue !== base && value === base) { setValue(pageValue); setBase(pageValue); } }, [pageValue]);
  const clash = (isNew || key !== original[0]) && existing.has(key);
  const save = async () => {
    if (saving || !dirty) return;
    setSaving(true);
    const r = await saveKv(area, key, value, isNew ? null : original[0]);
    setSaving(false);
    if (r && r.ok) setBase(value);
  };
  return (
    <Detail title={isNew ? 'New key' : original[0] || '(empty key)'} onClose={onClose} onSave={save}
      footer={<><SaveBtn onClick={save} disabled={!dirty || saving} label={isNew ? 'Add key' : 'Save'} />{!isNew && <Btn onClick={() => onDuplicate(original)}>Duplicate</Btn>}<span class="grow" />{!isNew && <IconBtn icon="pin" on={pinned} title={pinned ? 'Unpin' : 'Pin: keep when clearing'} onClick={() => togglePin(area, [original[0]])} />}{!isNew && <Btn icon="trash" kind="danger" onClick={() => deleteKv(area, [original[0]])}>Delete</Btn>}</>}>
      {stale && <Note kind="warn">The page changed this value while you were editing. <button type="button" class="linkbtn" onClick={() => { setValue(pageValue); setBase(pageValue); }}>Use the page's version</button></Note>}
      <Field label="Key" for="kv-key" warn={clash ? 'A key with this name exists. Saving replaces its value.' : null}>
        <input id="kv-key" class={cx('input mono')} value={key} spellcheck={false} data-autofocus={isNew ? '' : undefined} onInput={(e) => setKey(e.currentTarget.value)} />
      </Field>
      <ValueField id="kv-value" value={value} onChange={setValue} />
      <dl class="kv"><dt>Size</dt><dd>{fmtBytes(byteLen(key) + byteLen(value))}</dd></dl>
    </Detail>
  );
}
