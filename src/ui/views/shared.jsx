// Pieces every list view uses: detail pane/sheet, per-section UI state, selection bar.
import { useEffect, useState } from 'preact/hooks';
import { MOD } from '../../shared/api.js';
import { cx, fmtCount, plural } from '../../shared/util.js';
import { setUi, useStore } from '../store.js';
import { Btn, Icon, IconBtn } from '../components/base.jsx';

/** Handlers the global keyboard layer calls for the visible view. */
export const viewKeys = { add: null };

export function useUi(section) {
  const ui = useStore((s) => s.ui[section]);
  return [ui, (patch) => setUi(section, patch)];
}

export function useNow(ms = 30000) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => { const t = setInterval(() => setNow(Date.now()), ms); return () => clearInterval(t); }, [ms]);
  return now;
}

export function useViewKeys(add) {
  useEffect(() => { viewKeys.add = add; return () => { if (viewKeys.add === add) viewKeys.add = null; }; });
}

/** Detail editor: a third column when wide, a sheet over the list when compact. */
export function Detail({ title, titleMono, tag, onClose, onSave, actions, footer, children }) {
  const layout = useStore((s) => s.layout);
  const onKeyDown = (e) => {
    if (e.key === 'Escape' && !e.defaultPrevented) { e.stopPropagation(); onClose(); }
    if (onSave && (e.metaKey || e.ctrlKey) && (e.key === 'Enter' || e.key === 's')) { e.preventDefault(); e.stopPropagation(); onSave(); }
  };
  const pane = (
    <aside class="detail" aria-label="Details" onKeyDown={onKeyDown}>
      <header>
        <h2 class={titleMono ? 'mono' : undefined} title={typeof title === 'string' ? title : undefined}>{title}</h2>
        {tag}{actions}
        <IconBtn sm kind="ghost" icon="close" title="Close (Esc)" onClick={onClose} />
      </header>
      <div class="dbody">{children}</div>
      {footer && <footer>{footer}</footer>}
    </aside>
  );
  if (layout === 'wide') return pane;
  return <div class="sheetwrap" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>{pane}</div>;
}

/**
 * Selection mode. Rendered inside the view's toolbar, which it covers exactly: the toolbar keeps
 * its size, so ticking the first row does not move the list under the pointer.
 *   total   rows the list is showing (after search and filters)
 *   all     every one of them is ticked
 *   actions [{id, label, icon, title, danger, onClick}] — labels collapse to icons when the bar is narrow
 */
export function SelBar({ n, noun = 'item', total = 0, all = false, onAll, onClear, actions = [] }) {
  return (
    <div class="selbar" role="toolbar" aria-label={`${plural(n, noun)} selected`}>
      <button type="button" class="selx" title="Clear selection (Esc)" aria-label="Clear selection" onClick={onClear}><Icon name="close" /></button>
      <span class="selcount" aria-live="polite">
        {all && total > 1 ? <>All <b>{fmtCount(total)}</b></> : <><b>{fmtCount(n)}</b>{total > n && <> of {fmtCount(total)}</>}</>}
        <span class="word"> selected</span>
      </span>
      {onAll && !all && total > n && <button type="button" class="selallbtn" data-action="select-all" title={`Select all ${fmtCount(total)} (${MOD}A)`} onClick={onAll}>Select all</button>}
      <span class="grow" />
      {actions.filter(Boolean).map((a) => (
        <button type="button" key={a.id} class={cx('sact', a.danger && 'danger')} data-action={a.id} title={a.title || a.label} aria-label={a.title || a.label} onClick={a.onClick}>
          <Icon name={a.icon} /><span class="lbl">{a.label}</span>
        </button>
      ))}
    </div>
  );
}

export const SaveBtn = ({ onClick, disabled, label = 'Save' }) => <Btn kind="primary" k="⌘↵" disabled={disabled} onClick={onClick}>{label}</Btn>;
