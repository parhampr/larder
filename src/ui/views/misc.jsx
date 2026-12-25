// Service workers, Files (origin private file system), Activity (undo log) and Find everywhere.
import { useMemo, useRef, useState } from 'preact/hooks';
import { IS_FIREFOX, MOD, SHIFT } from '../../shared/api.js';
import { TYPE } from '../../shared/bundle.js';
import { tryJson } from '../../shared/detect.js';
import { typedText } from '../../shared/typed.js';
import { b64ToBytes, bytesToB64, bytesToText, cx, fmtBytes, fmtDateTime, hexdump, isTextMime, looksLikeText, plural, relTime, textToB64 } from '../../shared/util.js';
import { copyText, deleteFiles, doRedo, doUndo, downloadFile, jumpTo, openDialog, openFile, openInTab, runFind, toastError, unregisterWorker, updateWorker, writeFiles } from '../actions.js';
import { useStore } from '../store.js';
import { Btn, Empty, Field, Icon, IconBtn, Kbd, Note, Skeleton, TypeDot } from '../components/base.jsx';
import { ScriptBlocked, StatusBar } from '../components/chrome.jsx';
import { Grid } from '../components/grid.jsx';
import { JsonTree } from '../components/value.jsx';
import { Detail, SaveBtn, SelBar, useNow, useUi, useViewKeys } from './shared.jsx';

// ---------- service workers ----------
export function WorkersView() {
  const { workers, agentError } = useStore((s) => ({ workers: s.workers, agentError: s.agentError }));
  if (agentError && workers.status !== 'ready') return <main class="stage"><ScriptBlocked what="Service workers" /><StatusBar>Service workers</StatusBar></main>;
  const loading = workers.status === 'idle' || workers.status === 'loading';
  return (
    <main class="stage" data-view="workers">
      {loading ? <Skeleton rows={4} /> : workers.status === 'error' ? <Empty icon="warning" title="Service workers could not be read">{workers.error}</Empty> : !workers.supported ? (
        <Empty icon="lock" title="No service workers on this page">Browsers only allow service workers on secure pages: https, or http://localhost.</Empty>
      ) : !workers.items.length ? (
        <Empty brand title="No service workers">This site has not registered a service worker. They are listed here for reference and can be unregistered; a site registers its own when it loads.</Empty>
      ) : (
        <div class="cards">
          {workers.items.map((w) => (
            <div class="card" key={w.scope}>
              <div class="ch">
                <Icon name="cog" />
                <h3 title={w.scope}>{w.scope}</h3>
                <span class={cx('pill', w.active ? 'ok' : 'warn')}><i />{w.state}</span>
              </div>
              <dl class="kv">
                <dt>Script</dt><dd class="mono">{w.scriptURL || '–'}</dd>
                <dt>Update check</dt><dd>bypasses the HTTP cache for {w.updateViaCache === 'none' ? 'the script and its imports' : w.updateViaCache === 'all' ? 'nothing' : 'the script only'} ({w.updateViaCache})</dd>
                {(w.waiting || w.installing) && <><dt>Also</dt><dd>{[w.waiting && 'a new version is waiting', w.installing && 'a new version is installing'].filter(Boolean).join(', ')}</dd></>}
              </dl>
              <div class="ca">
                <Btn sm icon="refresh" onClick={() => updateWorker(w.scope)}>Check for update</Btn>
                <Btn sm icon="copy" disabled={!w.scriptURL} onClick={() => copyText(w.scriptURL, 'Copied script URL')}>Copy script URL</Btn>
                <span class="grow" />
                <Btn sm icon="trash" kind="danger" onClick={() => openDialog('confirm', { title: 'Unregister this service worker?', body: `${w.scope} will stop being controlled after the next reload. This cannot be undone from Larder; the site registers its worker again when it loads.`, confirm: 'Unregister', danger: true, onConfirm: () => unregisterWorker(w.scope) })}>Unregister</Btn>
              </div>
            </div>
          ))}
        </div>
      )}
      <StatusBar>{plural(workers.items.length, 'service worker')}, listed for reference</StatusBar>
    </main>
  );
}

// ---------- files (OPFS) ----------
const FCOLS = '30px minmax(0,54fr) 84px minmax(0,22fr) minmax(0,24fr)';
const readAsB64 = (file) => file.arrayBuffer().then((b) => bytesToB64(new Uint8Array(b)));

export function FilesView() {
  const { files, agentError, surface } = useStore((s) => ({ files: s.files, agentError: s.agentError, surface: s.surface }));
  const [ui, setUi] = useUi('files');
  const picker = useRef(null);
  const rows = useMemo(() => {
    const q = ui.q.trim().toLowerCase();
    return q ? files.entries.filter((e) => e.path.toLowerCase().includes(q)) : files.entries;
  }, [files.entries, ui.q]);
  const byPath = useMemo(() => new Map(files.entries.map((e) => [e.path, e])), [files.entries]);
  const selected = [...ui.sel].filter((p) => byPath.has(p));
  const cur = ui.cur != null ? byPath.get(ui.cur) : null;
  const dirOf = () => (cur ? (cur.kind === 'directory' ? `${cur.path}/` : cur.path.includes('/') ? `${cur.path.slice(0, cur.path.lastIndexOf('/'))}/` : '') : '');
  // Firefox closes a popup when a file dialog opens, so uploads from the popup move to a tab
  const upload = () => { if (surface === 'popup' && IS_FIREFOX) openInTab(); else if (picker.current) picker.current.click(); };
  useViewKeys(upload);
  const onPick = async (e) => {
    const list = Array.from(e.currentTarget.files || []);
    e.currentTarget.value = '';
    if (!list.length) return;
    try {
      const dir = dirOf();
      const entries = [];
      for (const f of list) entries.push({ path: dir + f.name, kind: 'file', type: f.type, lastModified: f.lastModified, data: await readAsB64(f) });
      await writeFiles(entries, `Uploaded ${plural(entries.length, 'file')}${dir ? ` to ${dir}` : ''}`);
    } catch (err) { toastError(err); }
  };
  const newFolder = () => openDialog('prompt', { title: 'New folder', label: 'Folder path', value: dirOf(), placeholder: 'data/cache', confirm: 'Create folder', validate: (v) => (!v.trim() || v.split('/').some((s) => s === '..' || s === '.') ? 'Enter a relative path, such as data/cache.' : byPath.has(v.replace(/\/+$/, '')) ? 'That path already exists.' : null), onSubmit: (v) => writeFiles([{ path: v.replace(/^\/+|\/+$/g, ''), kind: 'directory' }], `Created folder ${v}`) });
  const columns = [
    { id: 'path', label: 'Name', cls: 'c-main', title: (e) => e.path, render: (e, two) => { const depth = e.path.split('/').length - 1; return <><span style={{ paddingLeft: two ? '0' : `${depth * 16}px`, display: 'inline-flex', gap: '6px', alignItems: 'center', minWidth: '0' }}><Icon name={e.kind === 'directory' ? 'folder' : 'file'} size={14} /><span class="trunc">{two ? e.path : e.path.split('/').pop()}</span></span></>; } },
    { id: 'size', label: 'Size', cls: 'c-num c-meta', render: (e) => (e.kind === 'directory' ? '' : fmtBytes(e.size)) },
    { id: 'type', label: 'Type', cls: 'c-val', render: (e) => (e.kind === 'directory' ? 'Folder' : e.type || '–') },
    { id: 'mod', label: 'Modified', cls: 'c-b', render: (e) => (e.lastModified ? fmtDateTime(e.lastModified) : '') },
  ];
  const onKey = (e, item) => {
    const targets = selected.length ? selected : item ? [item.path] : [];
    if ((e.key === 'Delete' || e.key === 'Backspace') && targets.length) { e.preventDefault(); deleteFiles(targets); }
  };
  if (agentError && files.status !== 'ready') return <main class="stage"><ScriptBlocked what="Files" /><StatusBar>Files</StatusBar></main>;
  const loading = files.status === 'idle' || files.status === 'loading';
  const total = files.entries.reduce((n, e) => n + (e.size || 0), 0);
  return (
    <>
      <main class="stage" data-view="files">
        <div class={cx('toolbar', selected.length > 0 && 'has-sel')}>
          <label class="search"><Icon name="search" size={14} /><input type="search" placeholder="Search files" aria-label="Search files" value={ui.q} onInput={(e) => setUi({ q: e.currentTarget.value })} /><Kbd>/</Kbd></label>
          <Btn icon="folder" disabled={!files.supported} onClick={newFolder}><span class="only-wide">New folder</span></Btn>
          <Btn kind="primary" icon="upload" disabled={!files.supported} title="Upload files into the selected folder (N)" onClick={upload}>Upload</Btn>
          <input ref={picker} type="file" multiple hidden onChange={onPick} data-testid="opfs-upload" />
          {selected.length > 0 && (
            <SelBar n={selected.length} noun="item" total={rows.length} all={rows.length > 0 && rows.every((e) => ui.sel.has(e.path))} onAll={() => setUi({ sel: new Set(rows.map((e) => e.path)) })} onClear={() => setUi({ sel: new Set() })} actions={[
              { id: 'delete', label: 'Delete', icon: 'trash', danger: true, onClick: () => deleteFiles(selected) },
            ]} />
          )}
        </div>
        {loading ? <Skeleton /> : files.status === 'error' ? <Empty icon="warning" title="Files could not be read">{files.error}</Empty> : !files.supported ? (
          <Empty icon="lock" title="No private file system on this page">{files.reason || 'This browser does not offer an origin private file system here.'}</Empty>
        ) : (
          <Grid name="files" label="Files" items={rows} getId={(e) => e.path} columns={columns} cols={FCOLS}
            sel={ui.sel} onSel={(sel) => setUi({ sel })} cur={ui.cur} onCur={(id) => setUi({ cur: id })} onOpen={(item) => { if (item.kind === 'file') { setUi({ open: true }); openFile(item.path); } }} onKey={onKey}
            actions={(e) => (
              <>
                {e.kind === 'file' && <IconBtn icon="download" iconSize={14} title="Download" onClick={() => downloadFile(e.path)} />}
                <IconBtn icon="trash" iconSize={14} kind="danger" title="Delete" onClick={() => deleteFiles([e.path])} />
              </>
            )}
            empty={files.entries.length ? (
              <Empty icon="search" title="No files match" actions={<Btn onClick={() => setUi({ q: '' })}>Clear search</Btn>}>Nothing matches “{ui.q}”.</Empty>
            ) : (
              <Empty brand title="The private file system is empty" actions={<><Btn kind="primary" icon="upload" onClick={upload}>Upload files</Btn><Btn icon="import" onClick={() => openDialog('import')}>Import</Btn></>}>Sites use this for databases and large files that never leave the browser. This one has stored nothing yet.</Empty>
            )} />
        )}
        <StatusBar>{plural(files.entries.filter((e) => e.kind === 'file').length, 'file')}, {fmtBytes(total)}</StatusBar>
      </main>
      {ui.open && files.file && <FileDetail key={files.file.path} state={files.file} onClose={() => setUi({ open: false })} />}
    </>
  );
}

function FileDetail({ state, onClose }) {
  const name = state.path.split('/').pop();
  const bytes = useMemo(() => (state.data != null ? b64ToBytes(state.data) : null), [state.data]);
  const isText = bytes && (isTextMime(state.type) || looksLikeText(bytes)) && bytes.length <= 1e6;
  const [text, setText] = useState(null);
  const original = isText ? bytesToText(bytes) : null;
  const value = text ?? original ?? '';
  const dirty = isText && text != null && text !== original;
  const save = async () => { if (dirty) await writeFiles([{ path: state.path, kind: 'file', type: state.type, lastModified: Date.now(), data: textToB64(value) }], `Saved ${name}`); };
  if (state.status === 'loading') return <Detail title={name} onClose={onClose}><Skeleton rows={6} /></Detail>;
  if (state.status === 'error') return <Detail title={name} onClose={onClose}><Note kind="bad">{state.error}</Note></Detail>;
  const json = isText && /json/.test(state.type + name) ? tryJson(value) : undefined;
  return (
    <Detail title={name} onClose={onClose} onSave={isText ? save : undefined}
      footer={<>{isText && <SaveBtn onClick={save} disabled={!dirty} />}<Btn icon="download" onClick={() => downloadFile(state.path)}>Download</Btn><span class="grow" /><Btn icon="trash" kind="danger" onClick={() => deleteFiles([state.path])}>Delete</Btn></>}>
      <dl class="kv"><dt>Path</dt><dd class="mono">{state.path}</dd><dt>Size</dt><dd>{fmtBytes(state.size)}</dd><dt>Type</dt><dd>{state.type || 'unknown'}</dd><dt>Modified</dt><dd>{fmtDateTime(state.lastModified, true)}</dd></dl>
      {state.tooLarge ? <Note>This file is too large to preview. Download it instead.</Note>
        : state.type.startsWith('image/') ? <img class="preview-img" alt={name} src={`data:${state.type};base64,${state.data}`} />
          : isText ? (
            <>
              {json !== undefined && <JsonTree value={json} hintTimes />}
              <Field label="Contents" for="fs-text"><textarea id="fs-text" class="textarea mono" rows={Math.min(18, Math.max(4, value.split('\n').length))} value={value} spellcheck={false} onInput={(e) => setText(e.currentTarget.value)} /></Field>
            </>
          ) : <div><div class="sect">First bytes</div><div class="code hex">{hexdump(bytes, 512)}</div></div>}
    </Detail>
  );
}

// ---------- activity ----------
export function ActivityView() {
  const { log, busy } = useStore((s) => ({ log: s.log, busy: s.busy }));
  const now = useNow(15000);
  const undos = log.filter((e) => e.kind === 'undo');
  const redos = log.filter((e) => e.kind === 'redo');
  // newest change first; undone changes sit above the ones still applied
  const items = [...[...redos].sort((a, b) => a.at - b.at).map((e) => ({ ...e, undone: true })), ...[...undos].reverse()];
  const nextUndo = undos[undos.length - 1];
  const nextRedo = redos[redos.length - 1];
  return (
    <main class="stage" data-view="activity">
      <div class="toolbar">
        <span class="grow dim">Every change Larder makes on this site, newest first.</span>
        <Btn icon="undo" k={`${MOD}Z`} disabled={!nextUndo || !!busy} onClick={doUndo}>Undo</Btn>
        <Btn icon="redo" k={`${SHIFT}${MOD}Z`} disabled={!nextRedo || !!busy} onClick={doRedo}>Redo</Btn>
      </div>
      {!items.length ? <Empty icon="history" title="No changes yet">Edits, deletes, imports and clears on this site appear here, and each one can be undone.</Empty> : (
        <div class="cards">
          {items.map((e) => (
            <div key={e.id} class={cx('card', nextUndo && e.id === nextUndo.id && 'cur')} style={e.undone ? { opacity: 0.62 } : undefined}>
              <div class="ch">
                <Icon name={e.undone ? 'redo' : 'undo'} />
                <h3 title={e.label} style={e.undone ? { textDecoration: 'line-through' } : undefined}>{e.label}</h3>
                {nextUndo && e.id === nextUndo.id && <Btn sm onClick={doUndo} disabled={!!busy}>Undo</Btn>}
                {nextRedo && e.id === nextRedo.id && <Btn sm onClick={doRedo} disabled={!!busy}>Redo</Btn>}
              </div>
              <div class="cm"><span>{relTime(e.at, now)}</span><span>{fmtDateTime(e.at, true)}</span><span>undo copy {fmtBytes(e.bytes)}</span>{e.partial && <span class="msg-warn">partly too large to undo</span>}{e.undone && <span>undone</span>}</div>
            </div>
          ))}
        </div>
      )}
      <StatusBar>{plural(undos.length, 'step')} to undo, {plural(redos.length, 'step')} to redo</StatusBar>
    </main>
  );
}

// ---------- find everywhere ----------
const FIND_LABEL = { cookies: 'Cookies', local: 'Local storage', session: 'Session storage', idb: 'IndexedDB', cache: 'Cache storage', files: 'Files' };
function Marked({ text, q }) {
  const s = String(text ?? '');
  const i = s.toLowerCase().indexOf(q.toLowerCase());
  if (i < 0 || !q) return s.length > 160 ? `${s.slice(0, 160)}…` : s;
  const from = Math.max(0, i - 40);
  return <>{from > 0 ? '…' : ''}{s.slice(from, i)}<mark class="hit">{s.slice(i, i + q.length)}</mark>{s.slice(i + q.length, i + q.length + 100)}{s.length > i + q.length + 100 ? '…' : ''}</>;
}
export function FindView() {
  const find = useStore((s) => s.find);
  const [q, setQ] = useState(find.q);
  const groups = useMemo(() => {
    const g = {};
    for (const h of find.hits) (g[h.type] ||= []).push(h);
    return g;
  }, [find.hits]);
  const keyOf = (h) => (h.type === 'idb' ? `${h.db} / ${h.store} / ${typedText(h.key, 60)}` : h.type === 'cache' ? `${h.cache} / ${h.url}` : h.type === 'files' ? h.path : h.key);
  return (
    <main class="stage" data-view="find">
      <form class="toolbar" onSubmit={(e) => { e.preventDefault(); runFind(q); }}>
        <label class="search wide"><Icon name="search" size={14} /><input type="search" placeholder="Find a name or value in everything this site stores" aria-label="Find everywhere" value={q} data-autofocus="" ref={(el) => el && find.status === 'idle' && el.focus()} onInput={(e) => setQ(e.currentTarget.value)} /></label>
        <Btn kind="primary" type="submit" disabled={!q.trim()}>Find</Btn>
      </form>
      {find.status === 'idle' ? <Empty icon="search" title="Find everywhere">Type part of a name or value. Larder looks in cookies, local and session storage, IndexedDB records, cached URLs and file names.</Empty>
        : find.status === 'loading' ? <Skeleton />
          : !find.hits.length ? <Empty icon="search" title={`Nothing contains “${find.q}”`}>{find.notes.length ? find.notes.join(' ') : 'No cookie, key, record, cached URL or file name matches.'}</Empty> : (
            <div class="center" style={{ display: 'block' }}>
              <div class="diff">
                {Object.keys(FIND_LABEL).filter((t) => groups[t]).map((t) => (
                  <div class="dsec" key={t}>
                    <button type="button" tabIndex={-1}><TypeDot color={TYPE[t].color} />{FIND_LABEL[t]}<span class="sp" /><span class="dcount same">{groups[t].length}</span></button>
                    {groups[t].map((h, i) => (
                      <button type="button" key={i} class="drow" style={{ width: '100%', textAlign: 'left', cursor: 'pointer' }} onClick={() => jumpTo(h)}>
                        <span class="sg"><Icon name="chevronRight" size={12} /></span>
                        <span class="dk"><Marked text={keyOf(h)} q={find.q} /></span>
                        <span class="dv dim"><Marked text={h.snippet} q={find.q} /></span>
                      </button>
                    ))}
                  </div>
                ))}
                {(find.truncated || find.notes.length > 0) && <div style={{ padding: '12px' }}><Note>{find.truncated ? 'Showing the first 300 matches. ' : ''}{find.notes.join('. ')}</Note></div>}
              </div>
            </div>
          )}
      <StatusBar>{find.status === 'ready' ? `${plural(find.hits.length, 'match', 'matches')} for “${find.q}”` : 'Find everywhere'}</StatusBar>
    </main>
  );
}
