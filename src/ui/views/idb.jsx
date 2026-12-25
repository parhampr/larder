// IndexedDB: databases → object stores → indexes, records, and schema edits.
import { useMemo, useState } from 'preact/hooks';
import { typedSegments, typedText, validateTyped } from '../../shared/typed.js';
import { cx, fmtCount, plural } from '../../shared/util.js';
import { clearStore, copyText, deleteDatabase, deleteRecords, keyFromValue, loadRecords, openDialog, openMenu, saveRecord, schemaChange, selectStore } from '../actions.js';
import { useStore } from '../store.js';
import { Btn, Empty, Field, Icon, IconBtn, Kbd, Note, Seg, Skeleton } from '../components/base.jsx';
import { ScriptBlocked, StatusBar } from '../components/chrome.jsx';
import { Grid } from '../components/grid.jsx';
import { JsonTree, Segments } from '../components/value.jsx';
import { Detail, SaveBtn, SelBar, useUi, useViewKeys } from './shared.jsx';

const recId = (r) => JSON.stringify(r.key);
const kpText = (kp) => (kp == null ? 'none (keys are given separately)' : Array.isArray(kp) ? `[${kp.join(', ')}]` : kp === '' ? '(the value itself)' : kp);

function parseTyped(text, what) {
  if (!text.trim()) return { empty: true };
  let v;
  try { v = JSON.parse(text); } catch (e) { return { error: `${what} is not valid JSON: ${e.message}` }; }
  const errs = validateTyped(v, what.toLowerCase());
  return errs.length ? { error: errs[0] } : { v };
}

export function IdbView() {
  const { idb, flash, agentError } = useStore((s) => ({ idb: s.idb, flash: s.flash, agentError: s.agentError }));
  const [ui, setUi] = useUi('idb');
  const [openDbs, setOpenDbs] = useState({});
  const db = idb.dbs.find((d) => d.name === idb.db) || null;
  const store = db ? db.stores.find((s) => s.name === idb.store) || null : null;
  const recs = idb.records;
  const rows = useMemo(() => {
    const q = ui.q.trim().toLowerCase();
    if (!q) return recs.items;
    return recs.items.filter((r) => `${typedText(r.key, 200)} ${typedText(r.value, 4000)}`.toLowerCase().includes(q));
  }, [recs.items, ui.q]);
  const byId = useMemo(() => new Map(recs.items.map((r) => [recId(r), r])), [recs.items]);
  const selected = [...ui.sel].map((id) => byId.get(id)).filter(Boolean);
  const current = ui.cur != null ? byId.get(ui.cur) : null;
  const add = () => { if (store) setUi({ draft: 'new', open: true }); };
  useViewKeys(add);

  const columns = [
    { id: 'key', label: store && store.keyPath != null ? `Key (${kpText(store.keyPath)})` : 'Key', cls: 'c-main mono', title: (r) => typedText(r.key, 300), render: (r) => <span style={{ fontWeight: 400 }}><Segments segs={typedSegments(r.key, 80)} /></span> },
    ...(idb.index ? [{ id: 'ikey', label: idb.index, cls: 'c-a mono', render: (r) => <Segments segs={typedSegments(r.ikey, 60)} /> }] : []),
    { id: 'value', label: 'Value', cls: 'c-val', render: (r) => <Segments segs={typedSegments(r.value, 320)} /> },
  ];
  const cols = idb.index ? '30px minmax(0,20fr) minmax(0,18fr) minmax(0,62fr)' : '30px minmax(0,22fr) minmax(0,78fr)';
  const onKey = (e, item) => {
    const mod = e.metaKey || e.ctrlKey;
    const targets = selected.length ? selected : item ? [item] : [];
    if ((e.key === 'Delete' || e.key === 'Backspace') && targets.length) { e.preventDefault(); deleteRecords(targets.map((r) => r.key)); } else if (e.key === 'c' && mod && item) { e.preventDefault(); copyText(JSON.stringify(item.value, null, 2), 'Copied record as typed JSON'); }
  };

  const schemaMenu = (e) => openMenu(e.currentTarget, [
    { label: 'New database…', icon: 'database', onSelect: () => openDialog('newDb') },
    db && { label: `New object store in ${db.name}…`, icon: 'table', onSelect: () => openDialog('newStore', { db: db.name, version: db.version }) },
    store && { label: `New index on ${store.name}…`, icon: 'index', onSelect: () => openDialog('newIndex', { db: db.name, store: store.name, version: db.version }) },
    store && store.indexes.length > 0 && { sep: true },
    ...(store ? store.indexes.map((ix) => ({ label: `Delete index ${ix.name}`, danger: true, onSelect: () => schemaChange(`Delete index ${ix.name}`, `Deleted index ${ix.name}`, db.name, { action: 'deleteIndex', db: db.name, store: store.name, index: ix.name }) })) : []),
    db && { sep: true },
    store && { label: `Clear ${store.name}`, icon: 'trash', danger: true, onSelect: () => clearStore(db.name, store.name) },
    store && { label: `Delete object store ${store.name}`, danger: true, onSelect: () => schemaChange(`Delete object store ${store.name}`, `Deleted object store ${store.name}`, db.name, { action: 'deleteStore', db: db.name, store: store.name }) },
    db && { label: `Delete database ${db.name}`, danger: true, onSelect: () => deleteDatabase(db.name) },
  ], { align: 'right' });

  if (agentError && idb.status !== 'ready') return <main class="stage"><ScriptBlocked what="IndexedDB" /><StatusBar>IndexedDB</StatusBar></main>;
  const loading = idb.status === 'idle' || idb.status === 'loading';
  const indexOptions = store ? [{ value: '', label: 'Primary key' }, ...store.indexes.map((ix) => ({ value: ix.name, label: ix.name }))] : [];

  return (
    <>
      <main class="stage" data-view="idb">
        <div class={cx('toolbar wrap', selected.length > 0 && 'has-sel')}>
          {idb.dbs.length > 0 && (
            <span class="crumbs only-compact">
              <select class="select" aria-label="Database" value={idb.db || ''} onChange={(e) => { const d = idb.dbs.find((x) => x.name === e.currentTarget.value); selectStore(d.name, d.stores[0] ? d.stores[0].name : null); }}>
                {idb.dbs.map((d) => <option key={d.name} value={d.name}>{d.name}</option>)}
              </select>
              <Icon name="chevronRight" size={12} />
              <select class="select" aria-label="Object store" value={idb.store || ''} disabled={!db || !db.stores.length} onChange={(e) => selectStore(db.name, e.currentTarget.value)}>
                {db && db.stores.map((s) => <option key={s.name} value={s.name}>{s.name} ({fmtCount(s.count)})</option>)}
              </select>
            </span>
          )}
          <label class="search"><Icon name="search" size={14} /><input type="search" placeholder="Filter loaded records" aria-label="Filter loaded records" value={ui.q} onInput={(e) => setUi({ q: e.currentTarget.value })} /><Kbd>/</Kbd></label>
          {store && store.indexes.length > 0 && (store.indexes.length <= 2
            ? <Seg class="only-wide" label="Order by" value={idb.index || ''} onChange={(v) => selectStore(db.name, store.name, v || null)} options={indexOptions} />
            : <select class="select only-wide" style={{ width: 'auto' }} aria-label="Order by" value={idb.index || ''} onChange={(e) => selectStore(db.name, store.name, e.currentTarget.value || null)}>{indexOptions.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}</select>)}
          {store && store.indexes.length > 0 && (
            <select class="select only-compact" style={{ width: 'auto' }} aria-label="Order by" value={idb.index || ''} onChange={(e) => selectStore(db.name, store.name, e.currentTarget.value || null)}>{indexOptions.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}</select>
          )}
          <Btn icon="settings" title="Databases, object stores and indexes" onClick={schemaMenu}>Schema</Btn>
          <Btn kind="primary" icon="plus" disabled={!store} title="Add record (N)" onClick={add}>Add</Btn>
          {selected.length > 0 && (
            <SelBar n={selected.length} noun="record" total={rows.length} all={rows.length > 0 && rows.every((r) => ui.sel.has(recId(r)))} onAll={() => setUi({ sel: new Set(rows.map(recId)) })} onClear={() => setUi({ sel: new Set() })} actions={[
              { id: 'copy', label: 'Copy', title: 'Copy as typed JSON', icon: 'copy', onClick: () => copyText(JSON.stringify(selected, null, 2), `Copied ${plural(selected.length, 'record')} as typed JSON`) },
              { id: 'delete', label: 'Delete', icon: 'trash', danger: true, onClick: () => deleteRecords(selected.map((r) => r.key)) },
            ]} />
          )}
        </div>
        <div class="split">
          <div class="subnav" role="tree" aria-label="Databases">
            <div class="hd">Databases<IconBtn sm kind="ghost" icon="plus" title="New database" onClick={() => openDialog('newDb')} /></div>
            {idb.dbs.map((d) => {
              const open = openDbs[d.name] ?? (d.name === idb.db || idb.dbs.length <= 3);
              return (
                <div key={d.name} role="group">
                  <button type="button" class="tn l1" role="treeitem" aria-expanded={String(open)} title={d.error || d.name} onClick={() => setOpenDbs({ ...openDbs, [d.name]: !open })}>
                    <Icon name={open ? 'chevronDown' : 'chevronRight'} size={12} /><Icon name="database" size={14} /><span class="trunc">{d.name}</span><span class="ct">{d.error ? '!' : `v${d.version}`}</span>
                  </button>
                  {open && d.stores.map((s) => (
                    <div key={s.name}>
                      <button type="button" class="tn l2" role="treeitem" aria-current={d.name === idb.db && s.name === idb.store && !idb.index ? 'true' : undefined} onClick={() => selectStore(d.name, s.name)}>
                        <Icon name="table" size={14} /><span class="trunc">{s.name}</span><span class="ct">{fmtCount(s.count)}</span>
                      </button>
                      {s.indexes.map((ix) => (
                        <button type="button" key={ix.name} class="tn l3" role="treeitem" title={`Index on ${kpText(ix.keyPath)}${ix.unique ? ', unique' : ''}${ix.multiEntry ? ', multi-entry' : ''}`} aria-current={d.name === idb.db && s.name === idb.store && idb.index === ix.name ? 'true' : undefined} onClick={() => selectStore(d.name, s.name, ix.name)}>
                          <Icon name="index" size={12} /><span class="trunc">{ix.name}</span>
                        </button>
                      ))}
                    </div>
                  ))}
                  {open && !d.stores.length && <div class="tn l2 faint">{d.error ? 'Could not open' : 'No object stores'}</div>}
                </div>
              );
            })}
          </div>
          {loading ? <div class="grow"><Skeleton /></div> : idb.status === 'error' ? <Empty icon="warning" title="IndexedDB could not be read">{idb.error}</Empty> : !idb.dbs.length ? (
            <Empty brand title="No IndexedDB databases" actions={<><Btn kind="primary" icon="plus" onClick={() => openDialog('newDb')}>New database</Btn><Btn icon="import" onClick={() => openDialog('import')}>Import</Btn></>}>This site has not created any databases.</Empty>
          ) : !store ? (
            <Empty icon="table" title={db && db.error ? `${db.name} could not be opened` : `${db.name} has no object stores`} actions={!db.error && <Btn kind="primary" icon="plus" onClick={() => openDialog('newStore', { db: db.name, version: db.version })}>New object store</Btn>}>{db && db.error ? db.error : 'A database needs at least one object store to hold records.'}</Empty>
          ) : recs.status === 'error' ? <Empty icon="warning" title="Records could not be read">{recs.error}</Empty> : (
            <Grid name="idb" label={`Records in ${store.name}`} items={rows} getId={recId} columns={columns} cols={cols}
              sel={ui.sel} onSel={(sel) => setUi({ sel })} cur={ui.cur} onCur={(id) => setUi({ cur: id, draft: null })} onOpen={() => setUi({ open: true, draft: null })} onKey={onKey} flash={flash}
              actions={(r) => (
                <>
                  <IconBtn icon="copy" iconSize={14} title="Copy record as typed JSON" onClick={() => copyText(JSON.stringify(r.value, null, 2), 'Copied record as typed JSON')} />
                  <IconBtn icon="trash" iconSize={14} kind="danger" title="Delete" onClick={() => deleteRecords([r.key])} />
                </>
              )}
              footer={!recs.done && !ui.q && <Btn sm onClick={() => loadRecords({ reset: false })}>Load 100 more of {fmtCount(recs.total - recs.items.length)}</Btn>}
              empty={recs.status === 'loading' ? <Skeleton /> : recs.items.length ? (
                <Empty icon="search" title="No loaded records match" actions={<Btn onClick={() => setUi({ q: '' })}>Clear filter</Btn>}>The filter looks at the {recs.items.length} records loaded so far. Use Find everywhere to search the whole store.</Empty>
              ) : (
                <Empty icon="table" title={`${store.name} is empty`} actions={<Btn kind="primary" icon="plus" onClick={add}>Add record</Btn>}>No records in this object store.</Empty>
              )} />
          )}
        </div>
        <StatusBar>{store ? <>{db.name} / {store.name}, {fmtCount(recs.items.length)} of {fmtCount(recs.total)} loaded, key path <span class="mono">{kpText(store.keyPath)}</span>{store.autoIncrement ? ', auto-increment' : ''}</> : plural(idb.dbs.length, 'database')}</StatusBar>
      </main>
      {ui.open && store && (ui.draft || current) && (
        <RecordEditor key={ui.draft === 'new' ? 'new' : ui.draft ? `copy:${ui.cur}` : ui.cur} record={ui.draft && ui.draft !== 'new' ? ui.draft : current} isNew={!!ui.draft} store={store}
          onClose={() => setUi({ open: false, draft: null })} onDuplicate={(r) => setUi({ draft: { key: r.key, value: r.value }, open: true })} />
      )}
    </>
  );
}

function RecordEditor({ record, isNew, store, onClose, onDuplicate }) {
  const inline = store.keyPath != null;
  const [keyText, setKeyText] = useState(record && !(isNew && store.autoIncrement) ? JSON.stringify(record.key) : '');
  const [text, setText] = useState(record ? JSON.stringify(record.value, null, 2) : inline ? '{\n  \n}' : '');
  const [saving, setSaving] = useState(false);
  const [tried, setTried] = useState(false);
  const tooBig = text.length > 600000;
  const val = useMemo(() => parseTyped(text, 'Value'), [text]);
  const key = useMemo(() => parseTyped(keyText, 'Key'), [keyText]);
  const derived = inline && val.v !== undefined ? keyFromValue(val.v, store.keyPath) : undefined;
  const base = record && !isNew ? JSON.stringify(record.value, null, 2) : null;
  const dirty = isNew || text !== base || (!inline && keyText !== JSON.stringify(record.key));
  let keyError = null;
  if (!inline) {
    if (key.error) keyError = key.error;
    else if (key.empty && !store.autoIncrement) keyError = 'This object store needs a key for every record.';
  } else if (val.v !== undefined && derived === undefined && !store.autoIncrement) keyError = `The value has nothing at the key path “${kpText(store.keyPath)}”.`;
  const valueError = val.error || (val.empty ? 'Enter a value.' : null);
  const save = async () => {
    setTried(true);
    if (saving || keyError || valueError) return;
    setSaving(true);
    await saveRecord({ key: inline ? undefined : key.empty ? undefined : key.v, value: val.v, oldKey: isNew ? undefined : record.key });
    setSaving(false);
  };
  const title = isNew ? 'New record' : typedText(record.key, 60);
  return (
    <Detail title={title} titleMono={!isNew} onClose={onClose} onSave={save}
      actions={!isNew && <Btn sm icon="copy" onClick={() => copyText(JSON.stringify(record.value, null, 2), 'Copied record as typed JSON')}>Copy</Btn>}
      footer={<><SaveBtn onClick={save} disabled={!dirty || saving || tooBig} label={isNew ? 'Add record' : 'Save'} />{!isNew && <Btn onClick={() => onDuplicate(record)}>Duplicate</Btn>}<span class="grow" />{!isNew && <Btn icon="trash" kind="danger" onClick={() => deleteRecords([record.key])}>Delete</Btn>}</>}>
      {inline ? (
        <Field label={<>Key <Icon name="lock" size={12} /><span class="faint" style={{ fontWeight: 400 }}>read from “{kpText(store.keyPath)}” in the value</span></>} error={tried || !isNew ? keyError : null}>
          <input class="input mono" value={derived !== undefined ? JSON.stringify(derived) : store.autoIncrement ? '(generated by the browser)' : ''} disabled aria-label="Key" />
        </Field>
      ) : (
        <Field label="Key" for="rec-key" error={tried || keyText ? keyError : null} hint={store.autoIncrement ? 'Leave empty to let the browser generate one.' : 'Typed JSON: "text", 42, {"$t":"date","v":0}, or an array of those.'}>
          <input id="rec-key" class={cx('input mono', (tried || keyText) && keyError && 'bad')} value={keyText} spellcheck={false} data-autofocus={isNew ? '' : undefined} onInput={(e) => setKeyText(e.currentTarget.value)} />
        </Field>
      )}
      {val.v !== undefined && <div><div class="sect">Value</div><JsonTree value={val.v} /></div>}
      {tooBig ? <Note kind="warn">This record is {fmtCount(text.length)} characters of JSON, too large to edit here. Export it, edit the file and import it back.</Note> : (
        <Field label="Typed JSON" for="rec-value" error={tried || text !== (base ?? text) ? valueError : null} hint={<>Non-JSON values are written with a <code>$t</code> tag, for example <code>{'{"$t":"date","v":1798761600000}'}</code>. The README lists every tag.</>}>
          <textarea id="rec-value" class={cx('textarea mono', valueError && tried && 'bad')} rows={Math.min(16, Math.max(5, text.split('\n').length))} value={text} spellcheck={false} onInput={(e) => setText(e.currentTarget.value)} />
        </Field>
      )}
    </Detail>
  );
}
