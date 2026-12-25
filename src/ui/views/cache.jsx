// Cache Storage: caches, cached responses, body preview, add and edit.
import { useMemo, useState } from 'preact/hooks';
import { tryJson } from '../../shared/detect.js';
import { b64Size, b64ToBytes, bytesToText, cx, fmtBytes, fmtCount, hexdump, isTextMime, looksLikeText, plural, shellQuote, textToB64 } from '../../shared/util.js';
import { saveBlob } from '../../core/transfer.js';
import { copyText, createCache, deleteCache, deleteCacheEntries, openCacheEntry, openDialog, openMenu, saveCacheEntry, selectCache, toast } from '../actions.js';
import { useStore } from '../store.js';
import { Btn, Empty, Field, Icon, IconBtn, Kbd, Note, Skeleton } from '../components/base.jsx';
import { ScriptBlocked, StatusBar } from '../components/chrome.jsx';
import { Grid } from '../components/grid.jsx';
import { JsonTree } from '../components/value.jsx';
import { Detail, SaveBtn, SelBar, useUi, useViewKeys } from './shared.jsx';

const entryId = (e) => `${e.method} ${e.url}`;
const COLS = '30px minmax(0,44fr) minmax(0,22fr) 64px minmax(0,20fr) 76px';
function parts(url) {
  try { const u = new URL(url); return { path: u.pathname + u.search, host: u.host }; } catch { return { path: url, host: '' }; }
}
const headerText = (pairs) => (pairs || []).map(([k, v]) => `${k}: ${v}`).join('\n');
function parseHeaders(text) {
  const out = [];
  for (const line of text.split('\n')) {
    if (!line.trim()) continue;
    const i = line.indexOf(':');
    if (i < 1) return { error: `“${line.trim()}” is not a header. Write one “name: value” per line.` };
    out.push([line.slice(0, i).trim(), line.slice(i + 1).trim()]);
  }
  return { headers: out };
}
const contentType = (headers) => ((headers || []).find(([k]) => k.toLowerCase() === 'content-type') || [])[1] || '';

export function CacheView() {
  const { cache, agentError, site } = useStore((s) => ({ cache: s.cache, agentError: s.agentError, site: s.site }));
  const [ui, setUi] = useUi('cache');
  const ents = cache.entries;
  const rows = useMemo(() => {
    const q = ui.q.trim().toLowerCase();
    return q ? ents.items.filter((e) => e.url.toLowerCase().includes(q) || e.contentType.toLowerCase().includes(q)) : ents.items;
  }, [ents.items, ui.q]);
  const byId = useMemo(() => new Map(ents.items.map((e) => [entryId(e), e])), [ents.items]);
  const selected = [...ui.sel].map((id) => byId.get(id)).filter(Boolean);
  const add = () => { if (cache.name) setUi({ draft: 'new', open: true }); else openDialog('prompt', { title: 'New cache', label: 'Cache name', placeholder: 'static-v1', confirm: 'Create cache', onSubmit: createCache }); };
  useViewKeys(add);

  const columns = [
    { id: 'url', label: 'URL', cls: 'c-main', title: (e) => e.url, render: (e) => <span>{e.method !== 'GET' && <span class="tag bin" style={{ marginRight: '6px' }}>{e.method}</span>}{parts(e.url).path}</span> },
    { id: 'host', label: 'Host', cls: 'c-val', render: (e) => parts(e.url).host },
    { id: 'status', label: 'Status', cls: 'c-meta', render: (e) => <span class={cx('stamp', e.type === 'opaque' ? 'session' : e.status >= 400 ? 'expired' : '')} title={e.type === 'opaque' ? 'Opaque response: scripts cannot read it' : e.statusText}>{e.type === 'opaque' ? 'opaque' : e.status}</span> },
    { id: 'type', label: 'Type', cls: 'c-b', title: (e) => e.contentType, render: (e) => e.contentType.split(';')[0] || '–' },
    { id: 'size', label: 'Size', cls: 'c-num', render: (e) => (e.length == null ? '–' : fmtBytes(e.length)) },
  ];
  const onKey = (e, item) => {
    const targets = selected.length ? selected : item ? [item] : [];
    if ((e.key === 'Delete' || e.key === 'Backspace') && targets.length) { e.preventDefault(); deleteCacheEntries(targets); } else if (e.key === 'c' && (e.metaKey || e.ctrlKey) && item) { e.preventDefault(); copyText(item.url, 'Copied URL'); }
  };
  const newCache = () => openDialog('prompt', { title: 'New cache', label: 'Cache name', placeholder: 'static-v1', confirm: 'Create cache', validate: (v) => (cache.caches.some((c) => c.name === v) ? 'A cache with this name exists.' : null), onSubmit: createCache });
  const menu = (e) => openMenu(e.currentTarget, [
    { label: 'New cache…', icon: 'box', onSelect: newCache },
    cache.name && { label: `Delete cache ${cache.name}`, icon: 'trash', danger: true, onSelect: () => deleteCache(cache.name) },
  ], { align: 'right' });

  if (agentError && cache.status !== 'ready') return <main class="stage"><ScriptBlocked what="Cache storage" /><StatusBar>Cache storage</StatusBar></main>;
  const loading = cache.status === 'idle' || cache.status === 'loading';
  const open = ui.open && (ui.draft || cache.entry);
  return (
    <>
      <main class="stage" data-view="cache">
        <div class={cx('toolbar wrap', selected.length > 0 && 'has-sel')}>
          {cache.caches.length > 0 && (
            <span class="crumbs only-compact">
              <select class="select" aria-label="Cache" value={cache.name || ''} onChange={(e) => selectCache(e.currentTarget.value)}>
                {cache.caches.map((c) => <option key={c.name} value={c.name}>{c.name} ({fmtCount(c.count)})</option>)}
              </select>
            </span>
          )}
          <label class="search"><Icon name="search" size={14} /><input type="search" placeholder="Search cached URLs" aria-label="Search cached URLs" value={ui.q} onInput={(e) => setUi({ q: e.currentTarget.value })} /><Kbd>/</Kbd></label>
          <IconBtn icon="more" title="Caches" onClick={menu} />
          <Btn kind="primary" icon="plus" disabled={!cache.supported} title="Add response (N)" onClick={add}>Add</Btn>
          {selected.length > 0 && (
            <SelBar n={selected.length} noun="response" total={rows.length} all={rows.length > 0 && rows.every((e) => ui.sel.has(entryId(e)))} onAll={() => setUi({ sel: new Set(rows.map(entryId)) })} onClear={() => setUi({ sel: new Set() })} actions={[
              { id: 'copy', label: 'Copy', title: 'Copy URLs', icon: 'copy', onClick: () => copyText(selected.map((e) => e.url).join('\n'), `Copied ${plural(selected.length, 'URL')}`) },
              { id: 'delete', label: 'Delete', icon: 'trash', danger: true, onClick: () => deleteCacheEntries(selected) },
            ]} />
          )}
        </div>
        <div class="split">
          <div class="subnav" aria-label="Caches">
            <div class="hd">Caches<IconBtn sm kind="ghost" icon="plus" title="New cache" onClick={newCache} /></div>
            {cache.caches.map((c) => (
              <button type="button" key={c.name} class="tn l1" aria-current={c.name === cache.name ? 'true' : undefined} onClick={() => selectCache(c.name)}>
                <Icon name="box" size={14} /><span class="trunc">{c.name}</span><span class="ct">{fmtCount(c.count)}</span>
              </button>
            ))}
          </div>
          {loading ? <div class="grow"><Skeleton /></div> : cache.status === 'error' ? <Empty icon="warning" title="Cache storage could not be read">{cache.error}</Empty> : !cache.supported ? (
            <Empty icon="lock" title="No Cache Storage on this page">Browsers only offer Cache Storage on secure pages: https, or http://localhost. This page is {site.origin}.</Empty>
          ) : !cache.caches.length ? (
            <Empty brand title="No caches" actions={<><Btn kind="primary" icon="plus" onClick={newCache}>New cache</Btn><Btn icon="import" onClick={() => openDialog('import')}>Import</Btn></>}>This site has not opened any caches.</Empty>
          ) : ents.status === 'error' ? <Empty icon="warning" title="The cache could not be read">{ents.error}</Empty> : (
            <Grid name="cache" label={`Responses in ${cache.name}`} items={rows} getId={entryId} columns={columns} cols={COLS}
              sel={ui.sel} onSel={(sel) => setUi({ sel })} cur={ui.cur} onCur={(id) => setUi({ cur: id, draft: null })} onOpen={(item) => { setUi({ open: true, draft: null }); openCacheEntry(item); }} onKey={onKey}
              actions={(e) => (
                <>
                  <IconBtn icon="copy" iconSize={14} title="Copy URL" onClick={() => copyText(e.url, 'Copied URL')} />
                  <IconBtn icon="trash" iconSize={14} kind="danger" title="Delete" onClick={() => deleteCacheEntries([e])} />
                </>
              )}
              empty={ents.status === 'loading' ? <Skeleton /> : ents.items.length ? (
                <Empty icon="search" title="No cached URLs match" actions={<Btn onClick={() => setUi({ q: '' })}>Clear search</Btn>}>Nothing matches “{ui.q}”.</Empty>
              ) : (
                <Empty icon="box" title={`${cache.name} is empty`} actions={<Btn kind="primary" icon="plus" onClick={add}>Add response</Btn>}>No responses are stored in this cache.</Empty>
              )} />
          )}
        </div>
        <StatusBar>{cache.name ? `${cache.name}, ${plural(ents.items.length, 'response')}` : plural(cache.caches.length, 'cache')}</StatusBar>
      </main>
      {open && (ui.draft
        ? <EntryEditor key={ui.draft === 'new' ? 'new' : `edit:${ui.cur}`} seed={ui.draft === 'new' ? null : ui.draft} site={site} onClose={() => setUi({ draft: null, open: ui.draft !== 'new' })} />
        : <EntryDetail state={cache.entry} onClose={() => setUi({ open: false })} onEdit={(entry) => setUi({ draft: entry })} />)}
    </>
  );
}

function BodyPreview({ entry }) {
  const body = entry.response.body;
  const type = contentType(entry.response.headers);
  const bytes = useMemo(() => (body && body.data ? b64ToBytes(body.data) : null), [body]);
  if (!body) return <Note>No body.</Note>;
  if (body.opaque) return <Note kind="warn">This is an opaque response from another origin. Browsers do not let any script read it, so it cannot be shown, exported or restored.</Note>;
  if (body.tooLarge) return <Note>The body is {fmtBytes(body.size)}, too large to preview. Download it instead.</Note>;
  if (type.startsWith('image/')) return <img class="preview-img" alt="Cached image" src={`data:${type.split(';')[0]};base64,${body.data}`} />;
  if (isTextMime(type) || looksLikeText(bytes)) {
    const text = bytesToText(bytes);
    const json = /json/.test(type) || /^[[{]/.test(text.trim()) ? tryJson(text) : undefined;
    if (json !== undefined) return <JsonTree value={json} hintTimes />;
    return <div class="code">{text.length > 20000 ? `${text.slice(0, 20000)}\n… ${fmtBytes(bytes.length - 20000)} more` : text}</div>;
  }
  return <div class="code hex">{hexdump(bytes, 512)}</div>;
}

const Headers = ({ pairs }) => (pairs && pairs.length ? <div class="hdrs">{pairs.map(([k, v], i) => [<span key={`k${i}`}>{k}</span>, <span key={`v${i}`}>{v}</span>])}</div> : <span class="faint">None</span>);

function EntryDetail({ state, onClose, onEdit }) {
  if (!state) return null;
  const item = state.item;
  const { path } = parts(item.url);
  if (state.status === 'loading') return <Detail title={path} onClose={onClose}><Skeleton rows={6} /></Detail>;
  if (state.status === 'error') return <Detail title={path} onClose={onClose}><Note kind="bad">{state.error}</Note></Detail>;
  const e = state.entry;
  const body = e.response.body;
  const canSave = body && body.data;
  const download = async () => {
    const name = decodeURIComponent(parts(e.request.url).path.split('?')[0].split('/').filter(Boolean).pop() || 'response');
    await saveBlob(new Blob([b64ToBytes(body.data)], { type: contentType(e.response.headers) || 'application/octet-stream' }), name);
    toast(`Downloaded ${name}`);
  };
  const curl = `curl ${shellQuote(e.request.url)}${e.request.method !== 'GET' ? ` -X ${e.request.method}` : ''}${e.request.headers.map(([k, v]) => ` \\\n  -H ${shellQuote(`${k}: ${v}`)}`).join('')}`;
  return (
    <Detail title={path} onClose={onClose}
      actions={<Btn sm icon="copy" onClick={() => copyText(e.request.url, 'Copied URL')}>Copy URL</Btn>}
      footer={<><Btn icon="edit" disabled={!!(body && (body.opaque || body.tooLarge))} onClick={() => onEdit(e)}>Edit</Btn><Btn icon="download" disabled={!canSave} onClick={download}>Download</Btn><span class="grow" /><Btn icon="trash" kind="danger" onClick={() => deleteCacheEntries([item])}>Delete</Btn></>}>
      <dl class="kv">
        <dt>URL</dt><dd class="mono">{e.request.url}</dd>
        <dt>Status</dt><dd>{e.response.type === 'opaque' ? 'opaque (hidden by the browser)' : `${e.response.status} ${e.response.statusText}`}</dd>
        <dt>Type</dt><dd>{e.response.type}</dd>
        {e.size != null && <><dt>Body</dt><dd>{fmtBytes(e.size)}</dd></>}
      </dl>
      <div><div class="sect">Body</div><BodyPreview entry={e} /></div>
      <div><div class="sect">Response headers</div><Headers pairs={e.response.headers} /></div>
      <div><div class="sect">Request headers<span class="sp" /><Btn sm icon="copy" onClick={() => copyText(curl, 'Copied as cURL')}>Copy as cURL</Btn></div><Headers pairs={e.request.headers} /></div>
    </Detail>
  );
}

function EntryEditor({ seed, site, onClose }) {
  const isNew = !seed;
  const seedBytes = seed && seed.response.body && seed.response.body.data ? b64ToBytes(seed.response.body.data) : null;
  const seedType = seed ? contentType(seed.response.headers) : '';
  const binary = !!seedBytes && !(isTextMime(seedType) || looksLikeText(seedBytes));
  const [url, setUrl] = useState(seed ? seed.request.url : `${site.origin}/`);
  const [status, setStatus] = useState(seed ? String(seed.response.status) : '200');
  const [statusText, setStatusText] = useState(seed ? seed.response.statusText : 'OK');
  const [headers, setHeaders] = useState(seed ? headerText(seed.response.headers) : 'content-type: application/json');
  const [body, setBody] = useState(seedBytes && !binary ? bytesToText(seedBytes) : isNew ? '{}' : '');
  const [replace, setReplace] = useState(!binary);
  const [tried, setTried] = useState(false);
  const [saving, setSaving] = useState(false);
  let urlError = null;
  try { const u = new URL(url); if (!/^https?:$/.test(u.protocol)) urlError = 'Caches only hold http and https URLs.'; } catch { urlError = 'Enter a full URL, such as https://example.com/api/data.'; }
  const st = Number(status);
  const statusError = Number.isInteger(st) && st >= 200 && st <= 599 && st !== 206 ? null : 'Use a status from 200 to 599 (206 cannot be cached).';
  const h = parseHeaders(headers);
  const save = async () => {
    setTried(true);
    if (urlError || statusError || h.error || saving) return;
    setSaving(true);
    const noBody = st === 204 || st === 205 || st === 304;
    const data = noBody ? null : replace ? (body ? { encoding: 'base64', data: textToB64(body) } : null) : seed.response.body;
    await saveCacheEntry({ request: { url: new URL(url).href, method: 'GET', headers: seed ? seed.request.headers : [] }, response: { status: st, statusText, headers: h.headers, body: data } }, seed ? { url: seed.request.url, method: seed.request.method } : null);
    setSaving(false);
  };
  return (
    <Detail title={isNew ? 'New cached response' : 'Edit cached response'} onClose={onClose} onSave={save}
      footer={<><SaveBtn onClick={save} disabled={saving} label={isNew ? 'Add response' : 'Save'} /><Btn onClick={onClose}>Cancel</Btn></>}>
      <Field label="URL" for="ce-url" error={tried ? urlError : null}>
        <input id="ce-url" class={cx('input mono', tried && urlError && 'bad')} value={url} spellcheck={false} data-autofocus="" onInput={(e) => setUrl(e.currentTarget.value)} />
      </Field>
      <div class="frow" style={{ gridTemplateColumns: '90px minmax(0,1fr)' }}>
        <Field label="Status" for="ce-status" error={tried ? statusError : null}><input id="ce-status" class="input mono" inputMode="numeric" value={status} onInput={(e) => setStatus(e.currentTarget.value)} /></Field>
        <Field label="Status text" for="ce-st"><input id="ce-st" class="input mono" value={statusText} onInput={(e) => setStatusText(e.currentTarget.value)} /></Field>
      </div>
      <Field label="Response headers" for="ce-h" error={tried ? h.error : null} hint="One “name: value” per line.">
        <textarea id="ce-h" class="textarea mono" rows={Math.min(8, Math.max(3, headers.split('\n').length))} value={headers} spellcheck={false} onInput={(e) => setHeaders(e.currentTarget.value)} />
      </Field>
      {binary && !replace ? (
        <Note>The body is binary ({fmtBytes(b64Size(seed.response.body.data))}) and is kept as it is. <button type="button" class="linkbtn" onClick={() => setReplace(true)}>Replace it with text</button></Note>
      ) : (
        <Field label="Body" for="ce-body" hint="Text only. Import a file to restore binary bodies.">
          <textarea id="ce-body" class="textarea mono" rows={Math.min(14, Math.max(4, body.split('\n').length))} value={body} spellcheck={false} onInput={(e) => setBody(e.currentTarget.value)} />
        </Field>
      )}
    </Detail>
  );
}
