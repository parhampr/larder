// Small presentational pieces shared by every view.
import { expiryInfo, SAME_SITE_LABEL } from '../../shared/cookies.js';
import { cx, fmtDuration } from '../../shared/util.js';
import { iconBody } from '../icons.js';

export function Icon({ name, size = 16, class: cls }) {
  return <svg class={cls} width={size} height={size} viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" dangerouslySetInnerHTML={{ __html: iconBody(name) }} />;
}

export function Brand({ size = 22 }) {
  return (
    <svg width={size} height={size} viewBox="0 0 20 20" aria-hidden="true">
      <rect width="20" height="20" rx="5" fill="var(--accent)" />
      <circle cx="6.3" cy="4.9" r="1.7" fill="#E9B93A" />
      <rect x="3.5" y="7" width="13" height="2.2" rx="1.1" fill="var(--accent-ink)" />
      <rect x="3.5" y="11" width="13" height="2.2" rx="1.1" fill="var(--accent-ink)" opacity=".72" />
      <rect x="3.5" y="15" width="13" height="2.2" rx="1.1" fill="var(--accent-ink)" opacity=".45" />
    </svg>
  );
}

export function Btn({ icon, kind, sm, k, on, class: cls, children, iconSize, ...rest }) {
  return (
    <button type="button" class={cx('btn', kind, sm && 'sm', !children && 'icon', on && 'on', cls)} {...rest}>
      {icon && <Icon name={icon} size={iconSize || (sm ? 14 : 16)} />}
      {children}
      {k && <span class="k">{k}</span>}
    </button>
  );
}
/** Icon-only button; `title` is required and doubles as the accessible name. */
export const IconBtn = ({ title, ...rest }) => <Btn title={title} aria-label={title} {...rest} />;

export function Seg({ value, onChange, options, label, class: cls, style }) {
  return (
    <span class={cx('seg', cls)} role="group" aria-label={label} style={style}>
      {options.map((o) => (
        <button type="button" key={o.value} aria-pressed={String(o.value === value)} title={o.title} onClick={() => onChange(o.value)}>{o.label}</button>
      ))}
    </span>
  );
}

export function Switch({ checked, onChange, children, plain, disabled, title }) {
  return (
    <button type="button" class={cx('switch', plain && 'plain')} role="switch" aria-checked={String(!!checked)} disabled={disabled} title={title} onClick={() => onChange(!checked)}>
      <i />{children}
    </button>
  );
}

export const CheckMark = ({ on }) => <span class={cx('cb', on && 'on')}><Icon name="check" size={11} /></span>;

export function Chip({ pressed, n, children, class: cls, ...rest }) {
  return <button type="button" class={cx('chip', cls)} aria-pressed={pressed == null ? undefined : String(!!pressed)} {...rest}>{children}{n != null && <span class="n">{n}</span>}</button>;
}

const TAG_CLS = { JWT: '', JSON: 'json', Time: 'time', URL: 'url', B64: 'bin' };
export const Tag = ({ kind, children }) => <span class={cx('tag', TAG_CLS[kind] ?? kind)}>{children || kind}</span>;
export const Kbd = ({ children }) => <span class="kbd">{children}</span>;

export function Field({ label, hint, error, warn, extra, children, for: htmlFor }) {
  return (
    <div class="field">
      {label && <label for={htmlFor}>{label}{extra && <span class="grow" />}{extra}</label>}
      {children}
      {error && <span class="err" role="alert">{error}</span>}
      {!error && warn && <span class="warn">{warn}</span>}
      {!error && !warn && hint && <span class="hint">{hint}</span>}
    </div>
  );
}

export function Note({ kind, icon, children, ...rest }) {
  const ic = icon || (kind === 'ok' ? 'check' : kind === 'warn' ? 'warning' : kind === 'bad' ? 'warning' : 'info');
  return <div class={cx('note', kind)} role={kind === 'bad' ? 'alert' : undefined} {...rest}><Icon name={ic} size={14} /><span>{children}</span></div>;
}

export function Empty({ icon, brand, title, children, actions }) {
  return (
    <div class="center">
      <div class="empty">
        <div class="art">{brand ? <Brand size={44} /> : <Icon name={icon || 'info'} size={44} />}</div>
        <h3>{title}</h3>
        {children && <p>{children}</p>}
        {actions && <div class="acts">{actions}</div>}
      </div>
    </div>
  );
}

export const Skeleton = ({ rows = 9 }) => <div class="skel" aria-busy="true" aria-label="Loading">{Array.from({ length: rows }, (_, i) => <i key={i} />)}</div>;

/** Fixed flag slots: Secure, HttpOnly, Partitioned — lit or ghosted, always in the same place. */
export function Flags({ c }) {
  return (
    <span class="flags">
      <span class={cx('flag s', c.secure && 'on')} title={c.secure ? 'Secure' : 'Not Secure'}>S</span>
      <span class={cx('flag h', c.httpOnly && 'on')} title={c.httpOnly ? 'HttpOnly' : 'Readable by scripts'}>H</span>
      <span class={cx('flag p', c.partitionKey && 'on')} title={c.partitionKey ? `Partitioned under ${c.partitionKey.topLevelSite}` : 'Not partitioned'}>P</span>
    </span>
  );
}
export const sameSiteShort = (c) => (c.sameSite === 'unspecified' ? '–' : SAME_SITE_LABEL[c.sameSite]);

/** Expiry stamp: "Session", "6 days", "12 hours" (mustard), "Expired" (red). */
export function Stamp({ c, now }) {
  const e = expiryInfo(c, now);
  const text = e.kind === 'session' ? 'Session' : e.kind === 'expired' ? 'Expired' : fmtDuration(e.left * 1000);
  return <span class={cx('stamp', e.kind)} title={c.expires == null ? 'Deleted when the browser session ends' : new Date(c.expires * 1000).toLocaleString()}>{text}</span>;
}

export const TypeDot = ({ color }) => <span class="tdot" style={{ '--c': color }} />;
