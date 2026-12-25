// Export, Import (pick → preview → run → report), Clear, and the shared report.
import { useMemo, useRef, useState } from 'preact/hooks';
import { BROWSER_NAME, IS_FIREFOX } from '../../shared/api.js';
import { bundleFileName, countData, diffData, IMPORTABLE, parseInput, readAsText, rewriteCookieDomains, sourceLabel, TYPE, TYPES } from '../../shared/bundle.js';
import { belongsToSite, cookieHost } from '../../shared/cookies.js';
import { cx, errMsg, fmtBytes, fmtCount, fmtDateTime, plural, relTime } from '../../shared/util.js';
import { UNDO_BUDGET } from '../../core/engine.js';
import { applyImport, captureForPreview, changeSettings, clearNow, closeDialog, copyText, doUndo, exportNow, importAsSnapshot, openInTab, reloadTab, retryBlockedImport, toastError } from '../actions.js';
import { useStore } from '../store.js';
import { Btn, CheckMark, Field, Icon, Note, Seg, Switch } from '../components/base.jsx';
import { Dialog } from '../components/overlays.jsx';
import { DiffCounts, DiffView } from '../views/snapshots.jsx';

const KEY = Object.fromEntries(TYPES.map((t) => [t.id, t.key]));

/** Tickable list of data types. rows: [{id, label, sub, right, disabled}] */
export function TypeList({ rows, checked, onToggle }) {
  return (
    <div class="typelist" role="group" aria-label="Data types">
      {rows.map((r) => {
        const on = checked.has(r.id) && !r.disabled;
        const flip = () => { if (!r.disabled) onToggle(r.id); };
        return (
          <div key={r.id} class="typerow" role="checkbox" tabIndex={r.disabled ? -1 : 0} aria-checked={String(on)} aria-disabled={r.disabled ? 'true' : undefined} data-type={r.id} style={{ '--c': TYPE[r.id].color }} onClick={flip} onKeyDown={(e) => { if (e.key === ' ' || e.key === 'Enter') { e.preventDefault(); flip(); } }}>
            <span class="edge" /><CheckMark on={on} />
            <span class="tm"><span class="nm">{r.label || TYPE[r.id].label}{r.sub && <small>{r.sub}</small>}</span>{r.right}</span>
          </div>
        );
      })}
    </div>
  );
}
const toggleIn = (set, id) => { const n = new Set(set); if (n.has(id)) n.delete(id); else n.add(id); return n; };
const Meta = ({ children }) => <span class="meta">{children}</span>;

function liveRows(s) {
  const c = s.counts;
  const blocked = !!s.agentError;
  const n = (id, one, many) => (c[id] == null ? '–' : plural(c[id], one, many));
  return [
    { id: 'cookies', sub: s.scope === 'site' ? `Every cookie on ${s.site.registrable} and its sub-domains` : `Every cookie that applies to ${s.site.host}`, right: <Meta>{n('cookies', 'cookie')}</Meta>, disabled: c.cookies == null },
    { id: 'local', right: <Meta>{n('local', 'key')}</Meta>, disabled: blocked },
    { id: 'session', right: <Meta>{n('session', 'key')}</Meta>, disabled: blocked },
    { id: 'idb', right: <Meta>{n('idb', 'database')}</Meta>, disabled: blocked },
    { id: 'cache', right: <Meta>{n('cache', 'cache')}</Meta>, disabled: blocked },
    { id: 'workers', right: <Meta>{n('workers', 'worker')}</Meta>, disabled: blocked },
    { id: 'files', right: <Meta>{n('files', 'file')}</Meta>, disabled: blocked },
  ];
}

// ---------- export ----------
export function ExportDialog() {
  const s = useStore((x) => ({ counts: x.counts, agentError: x.agentError, scope: x.scope, site: x.site, settings: x.settings, busy: x.busy }));
  const rows = liveRows(s).map((r) => (r.id === 'workers' ? { ...r, sub: 'Listed in the file for reference; never re-registered' } : r));
  const [checked, setChecked] = useState(() => new Set(s.settings.exportTypes.filter((id) => !rows.find((r) => r.id === id).disabled)));
  const [gzip, setGzip] = useState(s.settings.gzip);
  const types = TYPES.map((t) => t.id).filter((id) => checked.has(id));
  const go = async () => {
    closeDialog();
    await changeSettings({ exportTypes: types, gzip });
    await exportNow({ types, gzip });
  };
  return (
    <Dialog title={`Export ${s.site.host}`} onClose={closeDialog}
      footer={<><span class="grow faint mono trunc" title="File name">{bundleFileName(s.site.host, new Date(), gzip)}</span><Btn onClick={closeDialog}>Cancel</Btn><Btn kind="primary" icon="export" disabled={!types.length || !!s.busy} onClick={go}>Export {plural(types.length, 'type')}</Btn></>}>
      <p class="lead">Everything ticked goes into one JSON file that Larder can import again in Chrome or Firefox.</p>
      {s.agentError && <Note kind="warn">Only cookies can be read on this page. {s.agentError}</Note>}
      <TypeList rows={rows} checked={checked} onToggle={(id) => setChecked(toggleIn(checked, id))} />
      <Switch plain checked={gzip} onChange={setGzip}>Compress the file (.json.gz)</Switch>
    </Dialog>
  );
}

// ---------- report ----------
export function ReportBody({ report }) {
  const ids = TYPES.map((t) => t.id).filter((id) => report.byType[id]);
  return (
    <div class="report">
      {ids.map((id) => {
        const r = report.byType[id];
        const state = r.failed.length ? (r.ok ? 'warn' : 'bad') : r.skipped.length ? 'warn' : 'ok'; // left-out items are not failures, but the line should not look complete
        return (
          <div class="rline" key={id} data-type={id} data-state={state}>
            <Icon name={state === 'ok' ? 'check' : 'warning'} class={cx('ic', state)} />
            <div>
              <b>{TYPE[id].label}</b>{' '}
              <span class="dim">{id === 'workers' ? `${plural(r.ok, 'worker')} unregistered` : `${plural(r.ok, 'item')} applied`}{r.failed.length ? `, ${fmtCount(r.failed.length)} failed` : ''}{r.skipped.length ? `, ${fmtCount(r.skipped.length)} skipped` : ''}</span>
              {(r.failed.length > 0 || r.skipped.length > 0 || r.notes.length > 0) && (
                <ul>
                  {r.failed.slice(0, 8).map((f, i) => <li key={`f${i}`}><code>{f.item}</code>: {f.reason}</li>)}
                  {r.failed.length > 8 && <li>and {fmtCount(r.failed.length - 8)} more failures (use Copy report for the full list)</li>}
                  {r.skipped.slice(0, 4).map((f, i) => <li key={`s${i}`}>Skipped <code>{f.item}</code>: {f.reason}</li>)}
                  {r.skipped.length > 4 && <li>and {fmtCount(r.skipped.length - 4)} more skipped</li>}
                  {r.notes.map((n, i) => <li key={`n${i}`}>{n}</li>)}
                </ul>
              )}
            </div>
          </div>
        );
      })}
      {!ids.length && <Note>Nothing was changed.</Note>}
    </div>
  );
}
export function reportText(title, report) {
  const out = [title];
  for (const t of TYPES) {
    const r = report.byType[t.id];
    if (!r) continue;
    out.push('', `${t.label}: ${r.ok} applied, ${r.failed.length} failed, ${r.skipped.length} skipped`);
    for (const f of r.failed) out.push(`  FAILED  ${f.item}: ${f.reason}`);
    for (const f of r.skipped) out.push(`  SKIPPED ${f.item}: ${f.reason}`);
    for (const n of r.notes) out.push(`  NOTE    ${n}`);
  }
  return out.join('\n');
}
export function ReportDialog({ title, report }) {
  return (
    <Dialog title={title} onClose={closeDialog} footer={<><Btn icon="copy" onClick={() => copyText(reportText(title, report), 'Copied report')}>Copy report</Btn><span class="grow" /><Btn kind="primary" onClick={closeDialog}>Done</Btn></>}>
      <ReportBody report={report} />
    </Dialog>
  );
}

// ---------- import ----------
/** "a.com, b.com and 3 more" for the cookies that are not this site's. */
function otherHosts(cookies) {
  const hosts = [...new Set(cookies.map((c) => cookieHost(c)))];
  return hosts.length > 3 ? `${hosts.slice(0, 3).join(', ')} and ${hosts.length - 3} more` : hosts.join(', ');
}
export function ImportDialog({ asSnapshot = false }) {
  const { site, settings, surface, snapshots } = useStore((x) => ({ site: x.site, settings: x.settings, surface: x.surface, snapshots: x.snapshots }));
  const [step, setStep] = useState('pick');
  const [err, setErr] = useState(null);
  const [src, setSrc] = useState(null);
  const [live, setLive] = useState(null);
  const [checked, setChecked] = useState(new Set());
  const [mode, setMode] = useState('merge');
  const [rewrite, setRewrite] = useState(true);
  const [area, setArea] = useState('local');
  const [reload, setReload] = useState(settings.reloadAfterImport);
  const [over, setOver] = useState(false);
  const [pasting, setPasting] = useState(false);
  const [pasted, setPasted] = useState('');
  const [details, setDetails] = useState(false);
  const [result, setResult] = useState(null);
  const [canUndo, setCanUndo] = useState(false);
  const [loss, setLoss] = useState([]);
  const [retrying, setRetrying] = useState(false);
  const picker = useRef(null);
  const ctx = { host: site.host, origin: site.origin, scheme: site.scheme, topLevelSite: site.topLevelSite, url: site.url, title: site.title };

  const load = async (name, input) => {
    try {
      const text = typeof input === 'string' ? input : await readAsText(input);
      const parsed = parseInput(text, ctx);
      if (!parsed.ok) { setErr({ name, errors: parsed.errors }); return; }
      setErr(null);
      setSrc({ name, parsed });
      const ids = IMPORTABLE.filter((id) => parsed.bundle.data[KEY[id]] !== undefined);
      setChecked(new Set(ids));
      setStep('preview');
      setLive('loading');
      try { setLive(await captureForPreview(ids.flatMap((id) => (parsed.sourceFormat === 'kv-object' && id === 'local' ? ['local', 'session'] : [id])), parsed.bundle.source)); } catch (e) { setLive({ data: null, errors: {}, failed: errMsg(e) }); }
    } catch (e) { setErr({ name, errors: [errMsg(e)] }); }
  };
  const pick = () => { if (surface === 'popup' && IS_FIREFOX) openInTab('&action=import'); else picker.current.click(); };

  const bundle = src ? src.parsed.bundle : null;
  const foreign = !!bundle && src.parsed.sourceFormat === 'larder' && !!bundle.source.host && bundle.source.host !== site.host;
  // cookies in the file that belong to other sites are never written: "Import into X" means X
  const split = useMemo(() => {
    if (!bundle || !bundle.data.cookies) return { mine: null, others: [] };
    const all = foreign && rewrite ? rewriteCookieDomains(bundle.data.cookies, bundle.source.host, site.host, site.scheme).cookies : bundle.data.cookies;
    return { mine: all.filter((c) => belongsToSite(c, site)), others: all.filter((c) => !belongsToSite(c, site)) };
  }, [bundle, foreign, rewrite, site.key]);
  const data = useMemo(() => {
    if (!bundle) return null;
    const d = { ...bundle.data };
    if (split.mine) d.cookies = split.mine;
    if (src.parsed.sourceFormat === 'kv-object' && area === 'session') { d.sessionStorage = d.localStorage; delete d.localStorage; }
    return d;
  }, [bundle, split, area]);
  // Chrome sends Secure cookies to http://localhost; Firefox does not, and neither sends them to other http hosts
  const loopback = ['localhost', '127.0.0.1', '[::1]'].includes(site.host) || site.host.endsWith('.localhost');
  const secureOnHttp = data && data.cookies && site.scheme === 'http' && (IS_FIREFOX || !loopback) ? data.cookies.filter((c) => c.secure).length : 0;
  const inFile = data ? TYPES.map((t) => t.id).filter((id) => data[KEY[id]] !== undefined) : [];
  const importable = inFile.filter((id) => IMPORTABLE.includes(id));
  const counts = data ? countData(data) : {};
  const diff = useMemo(() => (data && live && live !== 'loading' && live.data ? diffData(live.data, data, importable) : null), [data, live]);
  const types = importable.filter((id) => checked.has(id));
  const removing = diff && mode === 'replace' ? types.reduce((n, id) => n + (diff[id] ? diff[id].removed.length : 0), 0) : 0;

  const sub = (id) => {
    const c = counts[id];
    if (!c) return null;
    if (id === 'idb') return `${plural(c.dbs, 'database')}, ${plural(c.count, 'record')}`;
    if (id === 'cache') return `${plural(c.caches, 'cache')}, ${plural(c.count, 'response')}, ${fmtBytes(c.bytes)}`;
    if (id === 'files') return `${plural(c.count, 'file')}, ${fmtBytes(c.bytes)}`;
    if (id === 'workers') return 'Listed in the file for reference. Not imported.';
    return null;
  };
  const rows = inFile.map((id) => ({
    id,
    sub: sub(id),
    disabled: id === 'workers',
    right: id === 'workers' ? <Meta>{counts.workers.count}</Meta> : live === 'loading' ? <Meta>comparing…</Meta> : diff && diff[id] ? <DiffCounts d={diff[id]} hideRemoved={mode === 'merge'} /> : <Meta>{plural(counts[id].count, 'item')}</Meta>,
  }));

  const run = async () => {
    setStep('running');
    try {
      changeSettings({ reloadAfterImport: reload });
      const picked = {};
      for (const id of types) picked[KEY[id]] = data[KEY[id]];
      const r = await applyImport({ data: picked, types, mode, label: `Import ${src.name}`, reload, source: bundle.source });
      if (r.cancelled) { setStep('preview'); return; }
      setCanUndo(!!r.entry);
      setLoss(r.loss || []);
      setResult(r.report);
      setStep('done');
    } catch (e) { toastError(e); setStep('preview'); }
  };
  const retry = async () => {
    setRetrying(true);
    try { setResult({ ...(await retryBlockedImport(result)) }); } catch (e) { toastError(e); }
    setRetrying(false);
  };
  const asSnap = async () => {
    const name = src.name.replace(/\.json(\.gz)?$/i, '').replace(/^larder-/, '').slice(0, 60) || 'Imported state';
    await importAsSnapshot({ ...bundle, data }, snapshots.some((x) => x.name === name) ? `${name} (file)` : name);
    closeDialog();
  };

  if (step === 'pick') {
    return (
      <Dialog title={asSnapshot ? 'Snapshot from a file' : `Import into ${site.host}`} onClose={closeDialog} footer={<><span class="grow" /><Btn onClick={closeDialog}>Cancel</Btn></>}>
        <div class={cx('dropzone', over && 'over')} onDragOver={(e) => { e.preventDefault(); setOver(true); }} onDragLeave={() => setOver(false)}
          onDrop={(e) => { e.preventDefault(); setOver(false); const f = e.dataTransfer.files && e.dataTransfer.files[0]; if (f) load(f.name, f); else { const t = e.dataTransfer.getData('text'); if (t) load('dropped text', t); } }}>
          <Icon name="import" size={28} />
          <b>Drop a file here</b>
          <span>A Larder export, Playwright storageState, cookie JSON or Netscape cookies.txt</span>
          <div class="acts" style={{ display: 'flex', gap: '6px', flexWrap: 'wrap', justifyContent: 'center' }}>
            <Btn kind="primary" data-autofocus="" onClick={pick}>Choose file</Btn>
            <Btn onClick={() => setPasting(!pasting)}>Paste text</Btn>
          </div>
          <input ref={picker} type="file" hidden accept=".json,.gz,.txt,application/json,application/gzip,text/plain" data-testid="import-file" onChange={(e) => { const f = e.currentTarget.files[0]; e.currentTarget.value = ''; if (f) load(f.name, f); }} />
        </div>
        {pasting && (
          <Field label="Pasted text" for="imp-paste" hint="JSON, a Cookie: header, Set-Cookie lines or cookies.txt.">
            <textarea id="imp-paste" class="textarea mono" rows={5} value={pasted} spellcheck={false} placeholder="Cookie: session_id=8f3a9c; theme=dark" onInput={(e) => setPasted(e.currentTarget.value)} />
            <Btn kind="primary" style={{ alignSelf: 'flex-start' }} disabled={!pasted.trim()} onClick={() => load('pasted text', pasted)}>Read pasted text</Btn>
          </Field>
        )}
        {err && (
          <Note kind="bad">
            <b>{err.name} cannot be imported.</b>
            <ul style={{ margin: '4px 0 0', paddingLeft: '16px' }}>{err.errors.slice(0, 8).map((e, i) => <li key={i} class="mono" style={{ overflowWrap: 'anywhere' }}>{e}</li>)}</ul>
            {err.errors.length > 8 && <span>and {err.errors.length - 8} more problems.</span>}
          </Note>
        )}
      </Dialog>
    );
  }

  if (step === 'running') {
    return <Dialog title={`Importing ${src.name}`} onClose={() => {}}><Progress /></Dialog>;
  }

  if (step === 'done') {
    const total = result.total;
    const blocked = total.blocked.length > 0;
    return (
      <Dialog title={total.failed.length ? 'Imported with problems' : 'Import finished'} onClose={closeDialog}
        footer={<>{canUndo && <Btn icon="undo" onClick={() => { closeDialog(); doUndo(); }}>Undo import</Btn>}<Btn icon="copy" onClick={() => copyText(reportText(`Import ${src.name} into ${site.host}`, result), 'Copied report')}>Copy report</Btn><span class="grow" />{!reload && !blocked && <Btn icon="refresh" onClick={reloadTab}>Reload tab</Btn>}<Btn kind="primary" onClick={closeDialog}>Done</Btn></>}>
        {!total.failed.length && <Note kind="ok"><b>{fmtCount(total.ok)} items applied</b> from {src.name}{reload ? ', and the tab was reloaded' : ''}.{total.skipped.length ? ` ${plural(total.skipped.length, 'item')} could not be written and ${total.skipped.length === 1 ? 'is' : 'are'} listed below.` : ''}</Note>}
        <ReportBody report={result} />
        {loss.length > 0 && <Note data-note="loss">Undo cannot bring back {loss.map((l) => l.what).join(' or ')}.</Note>}
        {blocked && (
          <Note kind="warn">
            <b>{plural(total.blocked.length, 'database')} could not be replaced</b> because the page holds {total.blocked.length === 1 ? 'it' : 'them'} open. Larder can reload the tab and rebuild {total.blocked.length === 1 ? 'it' : 'them'} before the page's scripts start.{' '}
            <Btn sm kind="primary" disabled={retrying} onClick={retry}>{retrying ? 'Reloading…' : 'Reload tab and retry'}</Btn>
          </Note>
        )}
      </Dialog>
    );
  }

  // preview
  const g = bundle.generator || {};
  const when = bundle.exportedAt && src.parsed.sourceFormat === 'larder' ? Date.parse(bundle.exportedAt) : NaN;
  return (
    <Dialog title={asSnapshot ? 'Snapshot from a file' : `Import into ${site.host}`} size={details ? 'lg' : undefined} onClose={closeDialog}
      footer={asSnapshot
        ? <><Btn onClick={() => { setStep('pick'); setSrc(null); }}>Choose another file</Btn><span class="grow" /><Btn onClick={closeDialog}>Cancel</Btn><Btn kind="primary" icon="camera" onClick={asSnap}>Save as snapshot</Btn></>
        : <><Btn disabled={!diff} on={details} onClick={() => setDetails(!details)}>Details</Btn><Btn icon="camera" title="Keep the file as a snapshot without changing the site" onClick={asSnap}><span class="only-wide">Save as snapshot</span></Btn><span class="grow" /><Btn class="only-wide" onClick={closeDialog}>Cancel</Btn><Btn kind={mode === 'replace' ? 'danger solid' : 'primary'} disabled={!types.length} onClick={run}>{mode === 'replace' ? 'Import and replace' : 'Import and merge'}</Btn></>}>
      <Note kind="ok"><b>{src.name}</b> is a valid {sourceLabel(src.parsed.sourceFormat)}{g.browser ? `, exported from ${g.browser === 'firefox' ? 'Firefox' : 'Chrome'}${g.browserVersion ? ` ${g.browserVersion}` : ''}` : ''}{Number.isFinite(when) ? ` ${relTime(when)} (${fmtDateTime(when)})` : ''}.</Note>
      {foreign && (
        <Note kind="warn">
          This file comes from <b>{bundle.source.host}</b>. {data.cookies ? (rewrite ? 'Cookie domains will be rewritten to this site. ' : 'Cookies keep their original domains, so most will not be sent to this site. ') : 'Storage is written to this site as it is. '}
          {data.cookies && <button type="button" class="linkbtn" onClick={() => setRewrite(!rewrite)}>{rewrite ? 'Keep original domains' : 'Rewrite domains to this site'}</button>}
        </Note>
      )}
      {split.others.length > 0 && (
        <Note kind="warn" data-note="other-sites">
          <b>{plural(split.others.length, 'cookie')} in this file {split.others.length === 1 ? 'belongs' : 'belong'} to other sites</b> ({otherHosts(split.others)}) and will be left out. Larder only writes cookies for {site.registrable}.
        </Note>
      )}
      {secureOnHttp > 0 && <Note data-note="secure-http">{plural(secureOnHttp, 'cookie')} in this file {secureOnHttp === 1 ? 'is' : 'are'} marked Secure. {BROWSER_NAME} will store {secureOnHttp === 1 ? 'it' : 'them'}, but will not send {secureOnHttp === 1 ? 'it' : 'them'} to this http page.</Note>}
      {src.parsed.notes.map((n, i) => <Note key={i}>{n}</Note>)}
      {src.parsed.warnings.map((n, i) => <Note key={`w${i}`} kind="warn">{n}</Note>)}
      {src.parsed.sourceFormat === 'kv-object' && <Field label="Write these keys to"><Seg label="Storage area" style={{ alignSelf: 'flex-start' }} value={area} onChange={(v) => { setArea(v); setChecked(new Set([v])); }} options={[{ value: 'local', label: 'Local storage' }, { value: 'session', label: 'Session storage' }]} /></Field>}
      {live && live !== 'loading' && live.tooLarge && <Note>This site stores too much to compare item by item, so only the file's counts are shown.</Note>}
      {live && live !== 'loading' && live.failed && <Note kind="warn">The site's current data could not be read for comparison: {live.failed}</Note>}
      <TypeList rows={rows} checked={checked} onToggle={(id) => setChecked(toggleIn(checked, id))} />
      {details && diff && <div style={{ border: '1px solid var(--line)', borderRadius: '6px', maxHeight: '300px', overflow: 'auto' }}><DiffView diff={Object.fromEntries(types.map((id) => [id, diff[id]]).filter((x) => x[1]))} hideRemoved={mode === 'merge'} /></div>}
      {!asSnapshot && (
        <>
          <Field label="How to apply" hint={mode === 'merge' ? 'Merge adds and overwrites what is in the file and leaves everything else alone.' : `Replace makes each ticked type match the file exactly.${removing ? ` ${plural(removing, 'item')} not in the file will be removed.` : ''}`}>
            <Seg label="How to apply" style={{ alignSelf: 'flex-start' }} value={mode} onChange={setMode} options={[{ value: 'merge', label: 'Merge' }, { value: 'replace', label: 'Replace' }]} />
          </Field>
          <Switch plain checked={reload} onChange={setReload}>Reload the tab when done</Switch>
        </>
      )}
    </Dialog>
  );
}

function Progress() {
  const busy = useStore((s) => s.busy);
  const pct = busy && busy.total ? Math.min(100, Math.round((busy.done / busy.total) * 100)) : null;
  return (
    <>
      <p class="lead" aria-live="polite">{busy ? `${busy.label}${busy.total ? ` (${fmtCount(busy.done)} of ${fmtCount(busy.total)})` : ''}…` : 'Working…'}</p>
      <div class="progress" role="progressbar" aria-valuenow={pct ?? undefined}><i style={{ width: pct == null ? '35%' : `${pct}%` }} /></div>
    </>
  );
}

// ---------- clear ----------
export function ClearDialog() {
  const s = useStore((x) => ({ counts: x.counts, agentError: x.agentError, scope: x.scope, site: x.site, settings: x.settings, pins: x.pins, usage: x.usage, busy: x.busy }));
  const rows = liveRows(s).map((r) => (r.id === 'workers' ? { ...r, sub: 'Unregistering cannot be undone' } : r));
  const [checked, setChecked] = useState(() => new Set(rows.filter((r) => !r.disabled).map((r) => r.id)));
  const pinCount = s.pins.cookies.length + s.pins.local.length + s.pins.session.length;
  const [keepPins, setKeepPins] = useState(s.settings.keepPins);
  const [reload, setReload] = useState(s.settings.reloadAfterClear);
  const types = TYPES.map((t) => t.id).filter((id) => checked.has(id));
  const big = s.usage && s.usage.usage > UNDO_BUDGET && (checked.has('idb') || checked.has('cache') || checked.has('files'));
  const go = async () => {
    closeDialog();
    await changeSettings({ keepPins, reloadAfterClear: reload });
    await clearNow({ types, keepPins: keepPins && pinCount > 0, reload });
  };
  return (
    <Dialog title="Clear site data" size="sm" onClose={closeDialog}
      footer={<><span class="grow" /><Btn onClick={closeDialog}>Cancel</Btn><Btn kind="danger solid" disabled={!types.length || !!s.busy} data-autofocus="" onClick={go}>Clear site data</Btn></>}>
      <p class="lead">Removes what {s.site.host} has stored in {BROWSER_NAME}. You can undo this from Larder afterwards.</p>
      {s.agentError && <Note kind="warn">Only cookies can be cleared on this page. {s.agentError}</Note>}
      <TypeList rows={rows} checked={checked} onToggle={(id) => setChecked(toggleIn(checked, id))} />
      {big && <Note kind="warn">This site stores {fmtBytes(s.usage.usage)}. Larder keeps undo copies up to {fmtBytes(UNDO_BUDGET)}, so the largest types will be cleared without one. Export first if you may want them back.</Note>}
      {pinCount > 0 && <Switch plain checked={keepPins} onChange={setKeepPins}>Keep {plural(pinCount, 'pinned item')}</Switch>}
      <Switch plain checked={reload} onChange={setReload}>Reload the tab afterwards</Switch>
    </Dialog>
  );
}
