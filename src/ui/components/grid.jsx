// Virtualised, keyboard-driven list. Shows columns when wide, two-line rows when narrow.
import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';
import { clamp, cx } from '../../shared/util.js';
import { CheckMark, Icon } from './base.jsx';

const ROW = 31;
const ROW2 = 50;
const TWO_BELOW = 620;

/**
 * columns: [{id, label, cls, sortable, render(item, two), title(item)}]
 * cols:    CSS grid template for the wide layout (including the 30px check column when checkable)
 * sel:     Set of selected ids; cur: id under the cursor
 */
export function Grid({ name, label, items, getId, columns, cols, sort, onSort, sel, cur, onCur, onSel, onOpen, onKey, actions, flash, checkable = true, footer, empty }) {
  const body = useRef(null);
  const [dim, setDim] = useState({ w: 900, h: 480 });
  const [top, setTop] = useState(0);
  const anchor = useRef(null);

  useLayoutEffect(() => {
    const el = body.current;
    const measure = () => setDim((d) => (d.w === el.clientWidth && d.h === el.clientHeight ? d : { w: el.clientWidth, h: el.clientHeight }));
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const two = dim.w < TWO_BELOW;
  const rh = two ? ROW2 : ROW;
  const n = items.length;
  const start = Math.max(0, Math.floor(top / rh) - 8);
  const end = Math.min(n, Math.ceil((top + dim.h) / rh) + 8);
  const curIdx = cur == null ? -1 : items.findIndex((x) => getId(x) === cur);

  // keep the cursor row in view
  useEffect(() => {
    const el = body.current;
    if (curIdx < 0 || !el) return;
    const y = curIdx * rh;
    if (y < el.scrollTop) el.scrollTop = y;
    else if (y + rh > el.scrollTop + el.clientHeight) el.scrollTop = y + rh - el.clientHeight;
  }, [curIdx, rh]);

  const toggle = (id, range) => {
    const next = new Set(sel);
    if (range && anchor.current != null) {
      const a = items.findIndex((x) => getId(x) === anchor.current);
      const b = items.findIndex((x) => getId(x) === id);
      if (a >= 0 && b >= 0) for (let i = Math.min(a, b); i <= Math.max(a, b); i++) next.add(getId(items[i]));
    } else if (next.has(id)) next.delete(id); else next.add(id);
    anchor.current = id;
    onSel(next);
  };
  const all = n > 0 && sel.size >= n && items.every((x) => sel.has(getId(x)));

  const onKeyDown = (e) => {
    if (e.target !== body.current) return;
    const mod = e.metaKey || e.ctrlKey;
    const go = (to) => {
      e.preventDefault();
      if (!n) return;
      const it = items[clamp(to, 0, n - 1)];
      if (e.shiftKey) toggle(getId(it), true);
      onCur(getId(it), it);
    };
    const page = Math.max(1, Math.floor(dim.h / rh) - 1);
    if (e.key === 'ArrowDown' || (e.key === 'j' && !mod)) return go(curIdx + 1);
    if (e.key === 'ArrowUp' || (e.key === 'k' && !mod)) return go(curIdx < 0 ? 0 : curIdx - 1);
    if (e.key === 'Home') return go(0);
    if (e.key === 'End') return go(n - 1);
    if (e.key === 'PageDown') return go(Math.max(curIdx, 0) + page);
    if (e.key === 'PageUp') return go(Math.max(curIdx, 0) - page);
    if (e.key === ' ' && curIdx >= 0 && checkable) { e.preventDefault(); return toggle(cur, false); }
    if (e.key === 'Enter' && curIdx >= 0) { e.preventDefault(); return onOpen && onOpen(items[curIdx]); }
    if (e.key === 'a' && mod && checkable) { e.preventDefault(); return onSel(new Set(items.map(getId))); }
    if (e.key === 'Escape' && sel.size) { e.stopPropagation(); return onSel(new Set()); }
    return onKey && onKey(e, curIdx >= 0 ? items[curIdx] : null);
  };

  const flashing = flash && Date.now() - flash.at < 1600 ? flash.ids : null;
  const rows = [];
  for (let i = start; i < end; i++) {
    const item = items[i];
    const id = getId(item);
    const selected = sel.has(id);
    rows.push(
      <div key={id} role="row" class={cx('row', id === cur && 'cur', !checkable && 'nocheck', flashing && flashing.has(`${name}:${id}`) && 'flash')} aria-selected={String(selected)} style={{ top: `${i * rh}px`, '--cols': cols }}
        onClick={(e) => { if (e.shiftKey && checkable) { toggle(id, true); return; } anchor.current = id; onCur(id, item); if (onOpen) onOpen(item); }}>
        {checkable && (
          <span class="cell c-check" role="checkbox" aria-checked={String(selected)} aria-label="Select row" onClick={(e) => { e.stopPropagation(); toggle(id, e.shiftKey); }}><CheckMark on={selected} /></span>
        )}
        {columns.map((col) => <span key={col.id} role="cell" class={cx('cell', col.cls)} title={col.title ? col.title(item) : undefined}>{col.render(item, two)}</span>)}
        {actions && <span class="row-actions" onClick={(e) => e.stopPropagation()}>{actions(item)}</span>}
      </div>,
    );
  }

  return (
    <div class={cx('grid', two && 'two')} role="table" aria-label={label} aria-rowcount={n}>
      <div class="ghead" role="row" style={{ '--cols': cols }}>
        {checkable && (
          <span class="gh" style={{ padding: '0 0 0 9px' }} role="checkbox" aria-checked={all ? 'true' : sel.size ? 'mixed' : 'false'} aria-label="Select all" tabIndex={-1} onClick={() => onSel(all ? new Set() : new Set(items.map(getId)))}><CheckMark on={all} /></span>
        )}
        {columns.map((col) => {
          const active = sort && sort.col === col.id;
          return col.sortable && onSort
            ? <button type="button" key={col.id} class="gh" role="columnheader" aria-sort={active ? (sort.dir > 0 ? 'ascending' : 'descending') : 'none'} onClick={() => onSort({ col: col.id, dir: active ? -sort.dir : 1 })}>{col.label}{active && <Icon name={sort.dir > 0 ? 'up' : 'down'} size={12} />}</button>
            : <span key={col.id} class="gh" role="columnheader">{col.label}</span>;
        })}
      </div>
      <div class="gbody" ref={body} tabIndex={0} role="rowgroup" aria-label={`${label}. Arrow keys move, Enter opens, Space selects.`} onScroll={(e) => setTop(e.currentTarget.scrollTop)} onKeyDown={onKeyDown}>
        {n === 0 ? empty : (
          <div class="gspace" style={{ height: `${n * rh + (footer ? 46 : 0)}px` }}>
            {rows}
            {footer && <div class="gmore" style={{ top: `${n * rh}px` }}>{footer}</div>}
          </div>
        )}
      </div>
    </div>
  );
}
