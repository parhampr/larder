// Snapshots: saved states of the site, one-click switching, and comparison.
import { useState } from 'preact/hooks';
import { diffToText, diffTotals, TYPE, TYPES } from '../../shared/bundle.js';
import { cx, fmtBytes, fmtCount, plural, relTime } from '../../shared/util.js';
import { copyText, deleteSnap, duplicateSnap, exportSnap, openDialog, openMenu, renameSnap, runCompare, saveSnapshot, switchSnapshot } from '../actions.js';
import { update, useStore } from '../store.js';
import { Btn, Empty, Icon, IconBtn, Skeleton, TypeDot } from '../components/base.jsx';
import { StatusBar } from '../components/chrome.jsx';
import { useNow, useViewKeys } from './shared.jsx';

const NOUN = { cookies: ['cookie', 'cookies'], local: ['local key', 'local keys'], session: ['session key', 'session keys'], idb: ['record', 'records'], cache: ['response', 'responses'], workers: ['worker', 'workers'], files: ['file', 'files'] };

export function DiffCounts({ d, hideRemoved }) {
  if (!d) return null;
  const a = d.added.length;
  const c = d.changed.length;
  const r = hideRemoved ? 0 : d.removed.length;
  return (
    <span class="diffs">
      {a > 0 && <span class="dcount add">+{fmtCount(a)} new</span>}
      {c > 0 && <span class="dcount chg">~{fmtCount(c)} changed</span>}
      {r > 0 && <span class="dcount del">−{fmtCount(r)} removed</span>}
      {(d.same > 0 || (!a && !c && !r)) && <span class="dcount same">{fmtCount(d.same)} same</span>}
    </span>
  );
}

function Rows({ kind, sign, items }) {
  const [limit, setLimit] = useState(150);
  return (
    <>
      {items.slice(0, limit).map((i) => (
        <div key={`${kind}:${i.id}`} class={cx('drow', kind)}>
          <span class="sg" aria-label={kind === 'add' ? 'added' : kind === 'del' ? 'removed' : 'changed'}>{sign}</span>
          <span class="dk">{i.key}{i.sub && <span class="faint" style={{ fontWeight: 400, display: 'block' }}>{i.sub}</span>}</span>
          <span class="dv">{kind === 'chg' ? <><span class="old">{i.before}</span><span class="new">{i.after}</span></> : kind === 'add' ? i.after : i.before}</span>
        </div>
      ))}
      {items.length > limit && <div class="drow"><span /><button type="button" class="linkbtn" style={{ gridColumn: '2 / -1', textAlign: 'left' }} onClick={() => setLimit(limit + 500)}>Show {Math.min(500, items.length - limit)} more of {fmtCount(items.length - limit)}</button></div>}
    </>
  );
}

/** Per-type list of what was added, removed and changed. */
export function DiffView({ diff, hideRemoved }) {
  const [closed, setClosed] = useState({});
  return (
    <div class="diff">
      {TYPES.filter((t) => diff[t.id]).map((t) => {
        const d = diff[t.id];
        const any = d.added.length + d.changed.length + (hideRemoved ? 0 : d.removed.length) > 0;
        const open = any && !closed[t.id];
        return (
          <div class="dsec" key={t.id}>
            <button type="button" aria-expanded={String(open)} disabled={!any} style={{ opacity: 1 }} onClick={() => setClosed({ ...closed, [t.id]: open })}>
              <Icon name={open ? 'chevronDown' : 'chevronRight'} size={12} /><TypeDot color={t.color} />{t.label}<span class="sp" /><DiffCounts d={d} hideRemoved={hideRemoved} />
            </button>
            {open && <><Rows kind="chg" sign="~" items={d.changed} /><Rows kind="add" sign="+" items={d.added} />{!hideRemoved && <Rows kind="del" sign="−" items={d.removed} />}</>}
          </div>
        );
      })}
    </div>
  );
}

function Counts({ snap }) {
  return (
    <div class="counts">
      {TYPES.filter((t) => snap.counts[t.id]).map((t) => {
        const c = snap.counts[t.id];
        return <span key={t.id} title={t.label}><TypeDot color={t.color} />{plural(c.count, ...NOUN[t.id])}</span>;
      })}
    </div>
  );
}

export function SnapshotsView() {
  const { snapshots, active, compare, layout, busy, site } = useStore((s) => ({ snapshots: s.snapshots, active: s.active, compare: s.compare, layout: s.layout, busy: s.busy, site: s.site }));
  const now = useNow(20000);
  const comparing = compare.a != null;
  const save = () => openDialog('saveSnapshot');
  useViewKeys(save);
  const nameOf = (id) => (id === 'current' ? 'Current state' : (snapshots.find((s) => s.id === id) || {}).name || 'Snapshot');
  const menu = (e, s) => openMenu(e.currentTarget, [
    { label: 'Rename…', icon: 'edit', onSelect: () => openDialog('prompt', { title: 'Rename snapshot', label: 'Name', value: s.name, confirm: 'Rename', onSubmit: (v) => renameSnap(s.id, v.trim()) }) },
    { label: 'Update with current state', icon: 'save', onSelect: () => saveSnapshot({ id: s.id, name: s.name, types: s.types }) },
    { label: 'Duplicate', icon: 'copy', onSelect: () => duplicateSnap(s.id) },
    { label: 'Export to file', icon: 'export', onSelect: () => exportSnap(s.id) },
    { sep: true },
    { label: 'Delete', icon: 'trash', danger: true, onSelect: () => deleteSnap(s.id) },
  ], { align: 'right' });
  const totals = compare.diff ? diffTotals(compare.diff) : null;

  const list = (
    <div class="cards" style={comparing && layout === 'wide' ? { flex: '0 0 340px', borderRight: '1px solid var(--line2)' } : undefined}>
      {snapshots.map((s) => {
        const cur = active && active.id === s.id;
        return (
          <div key={s.id} class={cx('card', cur && 'cur')} data-snapshot={s.name}>
            <div class="ch">
              <h3 title={s.name}>{s.name}</h3>
              {cur && <span class="pill ok" title="The state you last switched to"><i />last used</span>}
              <IconBtn sm kind="ghost" icon="more" title={`More actions for ${s.name}`} onClick={(e) => menu(e, s)} />
            </div>
            <Counts snap={s} />
            <div class="cm"><span>Saved {relTime(s.updatedAt, now)}</span><span>{fmtBytes(s.bytes)}</span></div>
            <div class="ca">
              <Btn sm kind="primary" icon="play" disabled={!!busy} title="Replace the site's data with this snapshot" onClick={() => switchSnapshot(s.id)}>Switch</Btn>
              <Btn sm icon="compare" on={comparing && (compare.a === s.id || compare.b === s.id)} onClick={() => runCompare(s.id, compare.a === s.id ? compare.b : 'current')}>Compare</Btn>
            </div>
          </div>
        );
      })}
    </div>
  );

  const panel = comparing && (
    <div class="grow" style={{ display: 'flex', flexDirection: 'column', minHeight: '0' }}>
      <div class="toolbar wrap">
        <span class="crumbs">
          <select class="select" aria-label="Compare from" value={compare.a} onChange={(e) => runCompare(e.currentTarget.value, compare.b)}>
            <option value="current">Current state</option>
            {snapshots.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
          </select>
          <IconBtn sm kind="ghost" icon="compare" title="Swap sides" onClick={() => runCompare(compare.b, compare.a)} />
          <select class="select" aria-label="Compare to" value={compare.b} onChange={(e) => runCompare(compare.a, e.currentTarget.value)}>
            <option value="current">Current state</option>
            {snapshots.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
          </select>
        </span>
        <Btn sm icon="copy" disabled={!compare.diff} onClick={() => copyText(diffToText(compare.diff, { titleA: nameOf(compare.a), titleB: nameOf(compare.b) }), 'Copied diff')}>Copy diff</Btn>
        <IconBtn sm kind="ghost" icon="close" title="Close comparison" onClick={() => update('compare', { a: null, b: 'current', diff: null, status: 'idle' })} />
      </div>
      <div class="center" style={{ display: 'block' }}>
        {compare.status === 'loading' ? <Skeleton /> : compare.status === 'error' ? <Empty icon="warning" title="Could not compare">{compare.error}</Empty>
          : compare.a === compare.b ? <Empty icon="compare" title="Pick two different states">Both sides are {nameOf(compare.a)}.</Empty>
            : compare.diff && totals.added + totals.changed + totals.removed === 0 ? <Empty icon="check" title="No differences">{nameOf(compare.a)} and {nameOf(compare.b)} hold the same data ({fmtCount(totals.same)} items compared).</Empty>
              : compare.diff ? <DiffView diff={compare.diff} /> : null}
      </div>
    </div>
  );

  return (
    <main class="stage" data-view="snapshots">
      <div class="toolbar">
        {comparing && layout !== 'wide' ? <Btn icon="chevronRight" onClick={() => update('compare', { a: null, b: 'current', diff: null, status: 'idle' })}>All snapshots</Btn> : <span class="grow dim trunc">States of {site.host} you can return to.</span>}
        {comparing && layout !== 'wide' && <span class="grow" />}
        <Btn icon="import" title="Open a Larder file and keep it as a snapshot" onClick={() => openDialog('import', { asSnapshot: true })}><span class="only-wide">From file</span></Btn>
        <Btn kind="primary" icon="camera" disabled={!!busy} title="Save the current state (N)" onClick={save}>Save state</Btn>
      </div>
      {!snapshots.length ? (
        <Empty icon="camera" title="No snapshots yet" actions={<Btn kind="primary" icon="camera" onClick={save}>Save current state</Btn>}>
          Save the site as it is now, for example “Logged in” or “Admin”. One click brings that state back later, and any two states can be compared.
        </Empty>
      ) : comparing && layout !== 'wide' ? panel : <div class="split">{list}{panel}</div>}
      <StatusBar>{plural(snapshots.length, 'snapshot')}{comparing && compare.diff ? `, comparing ${nameOf(compare.a)} with ${nameOf(compare.b)}` : ''}</StatusBar>
    </main>
  );
}
