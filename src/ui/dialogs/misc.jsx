// Smaller dialogs: copy-as, save snapshot, settings, shortcuts, storage used, prompt, confirm, schema.
import { useState } from 'preact/hooks';
import { BROWSER_NAME, IS_FIREFOX, MOD, SHIFT, VERSION } from '../../shared/api.js';
import { IMPORTABLE, TYPE, TYPES } from '../../shared/bundle.js';
import { COPY_FORMATS, formatCookies } from '../../shared/formats.js';
import { cx, fmtBytes, plural } from '../../shared/util.js';
import { answerAsk, changeSettings, closeDialog, copyCookiesAs, openDialog, saveSnapshot, schemaChange, toastError } from '../actions.js';
import { useStore } from '../store.js';
import { Btn, Field, Icon, Kbd, Note, Seg, Switch, TypeDot } from '../components/base.jsx';
import { usageParts } from '../components/chrome.jsx';
import { Dialog } from '../components/overlays.jsx';
import { ExportDialog, ClearDialog, ImportDialog, ReportDialog, TypeList } from './transfer.jsx';

function CopyAsDialog({ cookies }) {
  const { site, local } = useStore((s) => ({ site: s.site, local: s.local }));
  const preview = (id) => {
    try {
      const t = formatCookies(id, cookies.slice(0, 2), { url: site.url, origins: [{ origin: site.origin, localStorage: local.items.slice(0, 1) }] });
      const line = t.split('\n').find((l) => l.trim() && !l.startsWith('#') && !/^[[{]\s*$/.test(l)) || '';
      return line.trim().slice(0, 90);
    } catch { return ''; }
  };
  return (
    <Dialog title={`Copy ${plural(cookies.length, 'cookie')} as`} size="sm" onClose={closeDialog}>
      <div class="typelist" role="menu">
        {COPY_FORMATS.map((f, i) => (
          <button type="button" key={f.id} class="typerow" role="menuitem" data-format={f.id} data-autofocus={i === 0 ? '' : undefined} style={{ gridTemplateColumns: 'minmax(0,1fr)', textAlign: 'left' }} onClick={() => { closeDialog(); copyCookiesAs(f.id, cookies); }}>
            <span class="tm" style={{ paddingLeft: '12px' }}><span class="nm">{f.label}<small class="mono trunc" style={{ display: 'block' }}>{preview(f.id) || f.hint}</small></span><Icon name="copy" size={14} /></span>
          </button>
        ))}
      </div>
    </Dialog>
  );
}

function SaveSnapshotDialog() {
  const s = useStore((x) => ({ counts: x.counts, agentError: x.agentError, snapshots: x.snapshots, site: x.site, scope: x.scope }));
  const suggestions = ['Logged in', 'Logged out', 'Admin', 'Fresh install', 'Before change'].filter((n) => !s.snapshots.some((x) => x.name === n));
  const [name, setName] = useState('');
  const [checked, setChecked] = useState(() => new Set(['cookies', 'local', 'session', 'idb'].filter((id) => id === 'cookies' || !s.agentError)));
  const n = (id, one) => (s.counts[id] == null ? '–' : plural(s.counts[id], one));
  const rows = [
    { id: 'cookies', sub: s.scope === 'site' ? `Every cookie on ${s.site.registrable}` : `Every cookie that applies to ${s.site.host}`, right: <span class="meta">{n('cookies', 'cookie')}</span> },
    { id: 'local', right: <span class="meta">{n('local', 'key')}</span>, disabled: !!s.agentError },
    { id: 'session', right: <span class="meta">{n('session', 'key')}</span>, disabled: !!s.agentError },
    { id: 'idb', right: <span class="meta">{n('idb', 'database')}</span>, disabled: !!s.agentError },
    { id: 'cache', sub: 'Usually not part of a login state', right: <span class="meta">{n('cache', 'cache')}</span>, disabled: !!s.agentError },
    { id: 'files', right: <span class="meta">{n('files', 'file')}</span>, disabled: !!s.agentError },
  ];
  const types = IMPORTABLE.filter((id) => checked.has(id));
  const clash = s.snapshots.find((x) => x.name === name.trim());
  const go = async () => {
    if (!name.trim() || !types.length) return;
    closeDialog();
    await saveSnapshot({ name: name.trim(), types, id: clash ? clash.id : undefined });
  };
  return (
    <Dialog title="Save current state" onClose={closeDialog}
      footer={<><span class="grow" /><Btn onClick={closeDialog}>Cancel</Btn><Btn kind="primary" icon="camera" disabled={!name.trim() || !types.length} onClick={go}>{clash ? 'Replace snapshot' : 'Save snapshot'}</Btn></>}>
      <Field label="Name" for="snap-name" warn={clash ? 'A snapshot with this name exists and will be replaced.' : null}>
        <input id="snap-name" class="input" value={name} placeholder="Logged in" data-autofocus="" onInput={(e) => setName(e.currentTarget.value)} onKeyDown={(e) => { if (e.key === 'Enter') go(); }} />
        {suggestions.length > 0 && <div class="presets">{suggestions.map((x) => <button type="button" key={x} class="chip" onClick={() => setName(x)}>{x}</button>)}</div>}
      </Field>
      <TypeList rows={rows} checked={checked} onToggle={(id) => { const c = new Set(checked); if (c.has(id)) c.delete(id); else c.add(id); setChecked(c); }} />
    </Dialog>
  );
}

function SettingsDialog() {
  const settings = useStore((s) => s.settings);
  const Row = ({ title, sub, children }) => <div class="setrow"><div class="st"><b>{title}</b>{sub && <span>{sub}</span>}</div>{children}</div>;
  return (
    <Dialog title="Settings" onClose={closeDialog} footer={<><span class="grow faint">Larder {VERSION} for {BROWSER_NAME}. Nothing leaves this browser.</span><Btn kind="primary" onClick={closeDialog}>Done</Btn></>}>
      <div>
        <Row title="Theme"><Seg label="Theme" value={settings.theme} onChange={(theme) => changeSettings({ theme })} options={[{ value: 'system', label: 'System' }, { value: 'light', label: 'Light' }, { value: 'dark', label: 'Dark' }]} /></Row>
        <Row title="Toolbar button opens" sub={IS_FIREFOX ? 'The sidebar stays open while you use the page. In Firefox a popup closes when a file dialog opens, so file import moves to a tab.' : 'The side panel stays open while you use the page.'}>
          <Seg label="Toolbar button opens" value={settings.toolbarOpens} onChange={(toolbarOpens) => changeSettings({ toolbarOpens })} options={[{ value: 'panel', label: IS_FIREFOX ? 'Sidebar' : 'Side panel' }, { value: 'popup', label: 'Popup' }]} />
        </Row>
        <Row title="Reload the tab after import" sub="Lets the page start from the imported state."><Switch plain checked={settings.reloadAfterImport} onChange={(v) => changeSettings({ reloadAfterImport: v })} /></Row>
        <Row title="Reload the tab after clearing"><Switch plain checked={settings.reloadAfterClear} onChange={(v) => changeSettings({ reloadAfterClear: v })} /></Row>
        <Row title="Reload the tab after switching snapshot"><Switch plain checked={settings.reloadAfterSwitch} onChange={(v) => changeSettings({ reloadAfterSwitch: v })} /></Row>
        <Row title="Keep pinned items when clearing"><Switch plain checked={settings.keepPins} onChange={(v) => changeSettings({ keepPins: v })} /></Row>
        <Row title="Compress exports" sub="Writes .json.gz. Larder reads both."><Switch plain checked={settings.gzip} onChange={(v) => changeSettings({ gzip: v })} /></Row>
        <Row title="Keyboard shortcuts"><Btn onClick={() => openDialog('shortcuts')}>Show</Btn></Row>
      </div>
    </Dialog>
  );
}

const SHORTCUTS = [
  ['Search actions', [`${MOD}K`]], ['Find everywhere', [`${SHIFT}${MOD}F`]], ['Search this list', ['/']], ['Go to a shelf', ['1', '…', '9']],
  ['Move', ['↑', '↓']], ['Open or edit', ['↵']], ['Select', ['Space']], ['Select all', [`${MOD}A`]],
  ['New item', ['N']], ['Save', [`${MOD}↵`]], ['Delete', ['⌫']], ['Copy value', [`${MOD}C`]],
  ['Pin', ['P']], ['Refresh', ['R']], ['Export', ['E']], ['Import', ['I']],
  ['Undo', [`${MOD}Z`]], ['Redo', [`${SHIFT}${MOD}Z`]], ['Close', ['Esc']], ['This sheet', ['?']],
];
function ShortcutsDialog() {
  return (
    <Dialog title="Keyboard shortcuts" size="lg" onClose={closeDialog} footer={<><span class="grow faint">Open Larder from any page with Alt+Shift+L, or in a tab with Alt+Shift+K. Change these in the browser's extension shortcut settings.</span><Btn kind="primary" onClick={closeDialog}>Done</Btn></>}>
      <div class="shortcuts">{SHORTCUTS.map(([label, keys]) => <div key={label}><span>{label}</span><kbd>{keys.map((k) => (k === '…' ? <span key={k} class="faint">to</span> : <Kbd key={k}>{k}</Kbd>))}</kbd></div>)}</div>
    </Dialog>
  );
}

function UsageDialog() {
  const { usage, site, counts } = useStore((s) => ({ usage: s.usage, site: s.site, counts: s.counts }));
  const u = usageParts(usage);
  const label = (id) => (id === 'other' ? 'Other storage (IndexedDB, caches, files)' : TYPE[id].label);
  return (
    <Dialog title={`Storage used by ${site.host}`} onClose={closeDialog} footer={<><span class="grow" /><Btn kind="primary" onClick={closeDialog}>Done</Btn></>}>
      {!usage ? <Note>The page has not reported its storage yet.</Note> : (
        <>
          <div class="usage" style={{ padding: 0 }}>
            <span class="bar" style={{ height: '12px' }}>{u.parts.map((x) => <i key={x.id} style={{ flex: `${Math.max(x.n / (u.total || 1), 0.012)} 1 0`, background: x.color }} />)}</span>
            <p><b>{fmtBytes(u.total)}</b>{u.quota ? ` of ${fmtBytes(u.quota)} available to this site` : ''}</p>
          </div>
          <div class="typelist">
            {u.parts.map((x) => (
              <div class="typerow" key={x.id} style={{ '--c': x.color, gridTemplateColumns: '4px minmax(0,1fr)', cursor: 'default' }}>
                <span class="edge" /><span class="tm" style={{ paddingLeft: '12px' }}><span class="nm">{label(x.id)}</span><span class="meta">{x.id !== 'other' && counts[x.id] != null ? `${counts[x.id]} · ` : ''}{fmtBytes(x.n)}</span></span>
              </div>
            ))}
          </div>
          <Note>{usage.details ? `Cookie, local storage and session storage sizes are measured by Larder; the rest is what ${BROWSER_NAME} reports.` : `${BROWSER_NAME} reports one total without a per-type breakdown, so only cookie, local storage, session storage and file sizes are measured separately.`}</Note>
        </>
      )}
    </Dialog>
  );
}

function PromptDialog({ title, label, value = '', placeholder, confirm = 'Save', validate, onSubmit }) {
  const [v, setV] = useState(value);
  const [tried, setTried] = useState(false);
  const error = !v.trim() ? 'Enter a name.' : validate ? validate(v) : null;
  const go = async () => {
    setTried(true);
    if (error) return;
    closeDialog();
    try { await onSubmit(v); } catch (e) { toastError(e); }
  };
  return (
    <Dialog title={title} size="sm" onClose={closeDialog} footer={<><span class="grow" /><Btn onClick={closeDialog}>Cancel</Btn><Btn kind="primary" onClick={go}>{confirm}</Btn></>}>
      <Field label={label} for="prompt-input" error={tried ? error : null}>
        <input id="prompt-input" class={cx('input', tried && error && 'bad')} value={v} placeholder={placeholder} spellcheck={false} data-autofocus="" onInput={(e) => setV(e.currentTarget.value)} onKeyDown={(e) => { if (e.key === 'Enter') go(); }} />
      </Field>
    </Dialog>
  );
}

function ConfirmDialog({ title, body, confirm = 'Confirm', danger, onConfirm }) {
  return (
    <Dialog title={title} size="sm" onClose={closeDialog} footer={<><span class="grow" /><Btn onClick={closeDialog}>Cancel</Btn><Btn kind={danger ? 'danger solid' : 'primary'} data-autofocus="" onClick={() => { closeDialog(); onConfirm(); }}>{confirm}</Btn></>}>
      <p class="lead">{body}</p>
    </Dialog>
  );
}

const parseKeyPath = (text) => {
  const t = text.trim();
  if (!t) return null;
  return t.includes(',') ? t.split(',').map((x) => x.trim()).filter(Boolean) : t;
};

function StoreFields({ st, set }) {
  return (
    <>
      <Field label="Object store name" for="os-name"><input id="os-name" class="input mono" value={st.name} spellcheck={false} placeholder="todos" onInput={(e) => set({ ...st, name: e.currentTarget.value })} /></Field>
      <Field label="Key path" for="os-kp" hint="The property that holds each record's key, such as id. Leave empty to give keys separately. Separate several with commas for a compound key.">
        <input id="os-kp" class="input mono" value={st.keyPath} spellcheck={false} placeholder="id" onInput={(e) => set({ ...st, keyPath: e.currentTarget.value })} />
      </Field>
      <Switch plain checked={st.autoIncrement} onChange={(autoIncrement) => set({ ...st, autoIncrement })}>Generate keys automatically (auto-increment)</Switch>
    </>
  );
}

function NewDbDialog() {
  const dbs = useStore((s) => s.idb.dbs);
  const [name, setName] = useState('');
  const [st, setSt] = useState({ name: '', keyPath: 'id', autoIncrement: false });
  const [tried, setTried] = useState(false);
  const error = !name.trim() ? 'Enter a name.' : dbs.some((d) => d.name === name) ? 'A database with this name exists.' : null;
  const go = async () => {
    setTried(true);
    if (error) return;
    closeDialog();
    const stores = st.name.trim() ? [{ name: st.name.trim(), keyPath: parseKeyPath(st.keyPath), autoIncrement: st.autoIncrement, indexes: [] }] : [];
    await schemaChange(`Create database ${name}`, `Created database ${name}`, name, { action: 'createDb', name, version: 1, stores });
  };
  return (
    <Dialog title="New database" onClose={closeDialog} footer={<><span class="grow" /><Btn onClick={closeDialog}>Cancel</Btn><Btn kind="primary" onClick={go}>Create database</Btn></>}>
      <Field label="Database name" for="db-name" error={tried ? error : null}><input id="db-name" class="input mono" value={name} spellcheck={false} placeholder="app-db" data-autofocus="" onInput={(e) => setName(e.currentTarget.value)} /></Field>
      <div class="sect">First object store (optional)</div>
      <StoreFields st={st} set={setSt} />
    </Dialog>
  );
}

function NewStoreDialog({ db, version }) {
  const dbs = useStore((s) => s.idb.dbs);
  const [st, setSt] = useState({ name: '', keyPath: 'id', autoIncrement: false });
  const [tried, setTried] = useState(false);
  const live = dbs.find((d) => d.name === db);
  const error = !st.name.trim() ? 'Enter a name.' : live && live.stores.some((s) => s.name === st.name.trim()) ? 'An object store with this name exists.' : null;
  const go = async () => {
    setTried(true);
    if (error) return;
    closeDialog();
    await schemaChange(`Create object store ${st.name}`, `Created object store ${st.name}`, db, { action: 'createStore', db, store: { name: st.name.trim(), keyPath: parseKeyPath(st.keyPath), autoIncrement: st.autoIncrement, indexes: [] } });
  };
  return (
    <Dialog title={`New object store in ${db}`} onClose={closeDialog} footer={<><span class="grow" /><Btn onClick={closeDialog}>Cancel</Btn><Btn kind="primary" onClick={go}>Create object store</Btn></>}>
      <Note kind="warn">Changing the structure raises the database version from {version} to {version + 1}. A page that asks for a fixed version may need a reload. The page must not be holding the database open.</Note>
      <StoreFields st={st} set={setSt} />
      {tried && error && <span class="msg-err" role="alert">{error}</span>}
    </Dialog>
  );
}

function NewIndexDialog({ db, store, version }) {
  const dbs = useStore((s) => s.idb.dbs);
  const [ix, setIx] = useState({ name: '', keyPath: '', unique: false, multiEntry: false });
  const [tried, setTried] = useState(false);
  const live = (dbs.find((d) => d.name === db) || { stores: [] }).stores.find((s) => s.name === store);
  const error = !ix.name.trim() ? 'Enter a name.' : !ix.keyPath.trim() ? 'Enter the property to index.' : live && live.indexes.some((x) => x.name === ix.name.trim()) ? 'An index with this name exists.' : null;
  const go = async () => {
    setTried(true);
    if (error) return;
    closeDialog();
    await schemaChange(`Create index ${ix.name}`, `Created index ${ix.name}`, db, { action: 'createIndex', db, store, index: { name: ix.name.trim(), keyPath: parseKeyPath(ix.keyPath), unique: ix.unique, multiEntry: ix.multiEntry } });
  };
  return (
    <Dialog title={`New index on ${store}`} onClose={closeDialog} footer={<><span class="grow" /><Btn onClick={closeDialog}>Cancel</Btn><Btn kind="primary" onClick={go}>Create index</Btn></>}>
      <Note kind="warn">Raises the version of {db} from {version} to {version + 1}.</Note>
      <Field label="Index name" for="ix-name"><input id="ix-name" class="input mono" value={ix.name} spellcheck={false} placeholder="by_owner" data-autofocus="" onInput={(e) => setIx({ ...ix, name: e.currentTarget.value })} /></Field>
      <Field label="Key path" for="ix-kp" hint="The property to index, such as owner. Separate several with commas."><input id="ix-kp" class="input mono" value={ix.keyPath} spellcheck={false} placeholder="owner" onInput={(e) => setIx({ ...ix, keyPath: e.currentTarget.value })} /></Field>
      <Switch plain checked={ix.unique} onChange={(unique) => setIx({ ...ix, unique })}>Unique: no two records may share a value</Switch>
      <Switch plain checked={ix.multiEntry} onChange={(multiEntry) => setIx({ ...ix, multiEntry })}>Multi-entry: index each item of an array</Switch>
      {tried && error && <span class="msg-err" role="alert">{error}</span>}
    </Dialog>
  );
}

const DIALOGS = { export: ExportDialog, import: ImportDialog, clear: ClearDialog, report: ReportDialog, copyAs: CopyAsDialog, saveSnapshot: SaveSnapshotDialog, settings: SettingsDialog, shortcuts: ShortcutsDialog, usage: UsageDialog, prompt: PromptDialog, confirm: ConfirmDialog, newDb: NewDbDialog, newStore: NewStoreDialog, newIndex: NewIndexDialog };

/** A question from a running operation. Sits above any open dialog and keeps it mounted underneath. */
export function AskHost() {
  const ask = useStore((s) => s.ask);
  if (!ask) return null;
  return (
    <Dialog title={ask.title} size="sm" onClose={() => answerAsk(false)}
      footer={<><span class="grow" /><Btn data-autofocus="" data-action="ask-cancel" onClick={() => answerAsk(false)}>Cancel</Btn><Btn kind="danger solid" data-action="ask-confirm" onClick={() => answerAsk(true)}>{ask.confirm || 'Continue'}</Btn></>}>
      <p class="lead">{ask.body}</p>
      {ask.items && ask.items.length > 0 && <ul class="asklist">{ask.items.map((t, i) => <li key={i}>{t}</li>)}</ul>}
    </Dialog>
  );
}

export function DialogHost() {
  const dialog = useStore((s) => s.dialog);
  if (!dialog) return null;
  const C = DIALOGS[dialog.type];
  return C ? <C key={dialog.type} {...dialog.props} /> : null;
}
export { TYPES, TypeDot };
