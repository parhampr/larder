// Dialog, menu and toast hosts.
import { useLayoutEffect, useRef, useState } from 'preact/hooks';
import { cx } from '../../shared/util.js';
import { closeMenu, dismissToast } from '../actions.js';
import { useStore } from '../store.js';
import { Btn, Icon, IconBtn } from './base.jsx';

const FOCUSABLE = 'button:not([disabled]),input:not([disabled]):not([type=file]),textarea:not([disabled]),select:not([disabled]),[tabindex]:not([tabindex="-1"])';

export function Dialog({ title, size, onClose, children, footer, label }) {
  const ref = useRef(null);
  useLayoutEffect(() => {
    const prev = document.activeElement;
    const el = ref.current;
    const first = el.querySelector('[data-autofocus]') || el.querySelector('.dbody input:not([type=file]),.dbody textarea') || el.querySelector('footer .btn.primary, footer .btn.solid') || el;
    first.focus();
    return () => { if (prev && prev.isConnected && prev.focus) prev.focus(); };
  }, []);
  const onKeyDown = (e) => {
    if (e.key === 'Escape') { e.stopPropagation(); onClose(); return; }
    if (e.key !== 'Tab') return;
    const list = Array.from(ref.current.querySelectorAll(FOCUSABLE)).filter((x) => x.offsetParent !== null);
    if (!list.length) return;
    const first = list[0];
    const last = list[list.length - 1];
    if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); } else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
  };
  return (
    <div class="scrim" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div class={cx('dialog', size)} role="dialog" aria-modal="true" aria-label={label || (typeof title === 'string' ? title : undefined)} ref={ref} tabIndex={-1} onKeyDown={onKeyDown}>
        <header><h2>{title}</h2><IconBtn icon="close" kind="ghost" title="Close" onClick={onClose} /></header>
        <div class="dbody">{children}</div>
        {footer && <footer>{footer}</footer>}
      </div>
    </div>
  );
}

/** One menu at a time, described in the store: {rect, items, align} */
export function MenuHost() {
  const menu = useStore((s) => s.menu);
  const ref = useRef(null);
  const [pos, setPos] = useState(null);
  const [cur, setCur] = useState(-1);
  const items = menu ? menu.items : [];
  const usable = items.map((it, i) => (it.sep || it.header || it.disabled ? -1 : i)).filter((i) => i >= 0);

  useLayoutEffect(() => {
    if (!menu) { setPos(null); return; }
    const el = ref.current;
    const { width, height } = el.getBoundingClientRect();
    const vw = document.documentElement.clientWidth;
    const vh = document.documentElement.clientHeight;
    let left = menu.align === 'right' ? menu.rect.right - width : menu.rect.left;
    left = Math.max(6, Math.min(left, vw - width - 6));
    let top = menu.rect.bottom + 4;
    if (top + height > vh - 6) top = Math.max(6, menu.rect.top - height - 4);
    setPos({ left, top });
    setCur(-1);
    el.focus();
  }, [menu]);

  if (!menu) return null;
  const pick = (it) => { closeMenu(); if (it.onSelect) it.onSelect(); };
  const onKeyDown = (e) => {
    if (e.key === 'Escape') { e.stopPropagation(); closeMenu(); return; }
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      const at = usable.indexOf(cur);
      const next = e.key === 'ArrowDown' ? (at + 1) % usable.length : (at <= 0 ? usable.length - 1 : at - 1);
      setCur(usable[next]);
    } else if (e.key === 'Enter' && cur >= 0) { e.preventDefault(); pick(items[cur]); } else if (e.key === 'Tab') { e.preventDefault(); closeMenu(); }
  };
  return (
    <>
      <div style={{ position: 'fixed', inset: 0, zIndex: 69 }} onMouseDown={closeMenu} />
      <div class="menu" role="menu" ref={ref} tabIndex={-1} style={{ left: `${pos ? pos.left : -9999}px`, top: `${pos ? pos.top : -9999}px`, visibility: pos ? 'visible' : 'hidden' }} onKeyDown={onKeyDown}>
        {items.map((it, i) => {
          if (it.sep) return <hr key={i} />;
          if (it.header) return <div key={i} class="mh">{it.header}</div>;
          return (
            <button type="button" key={i} role={it.checked != null ? 'menuitemcheckbox' : 'menuitem'} aria-checked={it.checked != null ? String(!!it.checked) : undefined} disabled={it.disabled} class={cx('mi', it.danger && 'danger', i === cur && 'cur')} onMouseEnter={() => setCur(i)} onClick={() => pick(it)}>
              {it.checked != null ? <Icon name="check" size={14} class={it.checked ? '' : 'hide-icon'} /> : it.icon ? <Icon name={it.icon} size={14} /> : it.dot ? <span class="tdot" style={{ '--c': it.dot }} /> : null}
              <span class="trunc">{it.label}{it.sub && <small> {it.sub}</small>}</span>
              {it.k && <span class="k">{it.k}</span>}
            </button>
          );
        })}
      </div>
    </>
  );
}

export function ToastHost() {
  const toasts = useStore((s) => s.toasts);
  if (!toasts.length) return null;
  return (
    <div class="toasts" role="status" aria-live="polite">
      {toasts.map((t) => (
        <div key={t.id} class={cx('toast', t.kind === 'bad' && 'bad')}>
          <Icon name={t.kind === 'bad' || t.kind === 'warn' ? 'warning' : 'check'} class={t.kind === 'ok' ? 'ok' : ''} />
          <span class="tx" title={t.text}>{t.text}</span>
          {t.action && <Btn sm k={t.action.key} onClick={() => { dismissToast(t.id); t.action.run(); }}>{t.action.label}</Btn>}
          <IconBtn sm icon="close" kind="ghost" title="Dismiss" onClick={() => dismissToast(t.id)} />
        </div>
      ))}
    </div>
  );
}
