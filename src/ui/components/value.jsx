// Looking inside stored values: JSON trees (plain and typed), JWT, URL-encoded, Base64, timestamps.
import { useMemo, useState } from 'preact/hooks';
import { asTime, detect } from '../../shared/detect.js';
import { isTagged, typedChildren, typedDetail, typedLabel } from '../../shared/typed.js';
import { cx, fmtDateTime, relTime } from '../../shared/util.js';
import { copyText } from '../actions.js';
import { Btn, Field, Note, Tag } from './base.jsx';

const short = (s, n = 600) => (s.length > n ? `${s.slice(0, n)}… (${s.length.toLocaleString('en-US')} characters)` : s);

function Leaf({ v, hintTimes }) {
  if (v === null) return <span class="jl">null</span>;
  const t = typeof v;
  if (t === 'string') return <span class="js">{JSON.stringify(short(v))}</span>;
  if (t === 'number') {
    const time = hintTimes ? asTime(String(v)) : undefined;
    return <><span class="jn">{String(v)}</span>{time !== undefined && <span class="jc">{'  '}{fmtDateTime(time)}</span>}</>;
  }
  if (t === 'boolean') return <span class="jl">{String(v)}</span>;
  if (isTagged(v)) {
    if (v.$t === 'undefined') return <span class="jl">undefined</span>;
    if (v.$t === 'number') return <span class="jn">{v.v}</span>;
    const d = typedDetail(v);
    return <><span class="jt">{typedLabel(v)}</span>{d && <span class={v.$t === 'date' || v.$t === 'bigint' ? 'jl' : 'jc'}> {d}</span>}</>;
  }
  return <span class="jc">{String(v)}</span>;
}

const containerLabel = (v, n) => {
  if (Array.isArray(v)) return <span class="jc">[{n}]</span>;
  if (isTagged(v)) return <span class="jt">{typedLabel(v)}</span>;
  return <span class="jc">{`{${n}}`}</span>;
};

function Node({ k, kv, v, depth, hintTimes }) {
  const inner = isTagged(v) && v.$t === 'def' ? v.v : v;
  const kids = typedChildren(inner);
  const [open, setOpen] = useState(depth < 2 && (!kids || kids.length <= 40));
  const [limit, setLimit] = useState(100);
  const keyEl = kv !== undefined ? <><Leaf v={kv} /><span class="jc"> → </span></> : k != null ? <><span class="jk">{k}</span><span class="jc">: </span></> : null;
  if (!kids) return <div class="jrow">{keyEl}<Leaf v={inner} hintTimes={hintTimes} /></div>;
  return (
    <>
      <div class="jrow">
        <button type="button" aria-expanded={String(open)} aria-label={open ? 'Collapse' : 'Expand'} onClick={() => setOpen(!open)}>{open ? '▾' : '▸'}</button>
        {keyEl}{containerLabel(inner, kids.length)}
      </div>
      {open && (
        <div class="kids">
          {kids.slice(0, limit).map((c, i) => <Node key={c.k ?? i} k={c.k} kv={c.kv} v={c.v} depth={depth + 1} hintTimes={hintTimes} />)}
          {kids.length > limit && <button type="button" class="linkbtn" onClick={() => setLimit(limit + 500)}>Show {Math.min(500, kids.length - limit)} more of {kids.length - limit}</button>}
        </div>
      )}
    </>
  );
}

/** Collapsible tree for plain JSON or typed JSON. */
export function JsonTree({ value, hintTimes = false, class: cls }) {
  const kids = typedChildren(isTagged(value) && value.$t === 'def' ? value.v : value);
  return (
    <div class={cx('inspect', !kids && 'flat', cls)}>
      <div class="jtree">
        {kids && !isTagged(value) ? kids.map((c, i) => <Node key={c.k ?? i} k={c.k} kv={c.kv} v={c.v} depth={1} hintTimes={hintTimes} />) : <Node v={value} depth={0} hintTimes={hintTimes} />}
      </div>
    </div>
  );
}

/** What a string holds, decoded. Renders nothing for plain strings. */
export function Inspector({ value, d }) {
  const info = d || detect(value);
  if (!info.kind || info.kind === 'num' || info.kind === 'bool') return null;
  if (info.kind === 'jwt') {
    const { header, payload, signature, status } = info.jwt;
    return (
      <>
        <div class="inspect">
          <div class="jtree">
            <div class="jrow"><span class="jc">header</span></div>
            <div class="kids">{Object.keys(header).map((k) => <Node key={k} k={k} v={header[k]} depth={2} />)}</div>
            <div class="jrow"><span class="jc">payload</span></div>
            <div class="kids">{Object.keys(payload).map((k) => <Node key={k} k={k} v={payload[k]} depth={2} hintTimes />)}</div>
            <div class="jrow"><span class="jc">signature </span><span class="jl">{signature ? short(signature, 44) : '(none)'}</span></div>
          </div>
        </div>
        <Note kind={status.kind === 'info' ? undefined : status.kind} icon="clock"><b>{status.text}</b> The signature is not verified.</Note>
      </>
    );
  }
  if (info.kind === 'json') return <JsonTree value={info.json} hintTimes />;
  if (info.kind === 'time') return <Note icon="clock"><b>{info.text}</b> ({relTime(info.time)})</Note>;
  return (
    <>
      <div class="code" aria-label={info.kind === 'url' ? 'URL-decoded value' : 'Base64-decoded value'}>{short(info.text, 4000)}</div>
      {info.json !== undefined && <JsonTree value={info.json} hintTimes />}
    </>
  );
}

const KIND_LABEL = { jwt: 'JWT', json: 'JSON', url: 'URL-encoded', b64: 'Base64', time: 'Timestamp' };

/** Editable string value with tools and a live inspector underneath. */
export function ValueField({ label = 'Value', value, onChange, error, id, autoFocus, readOnly }) {
  const d = useMemo(() => detect(value), [value]);
  const rows = Math.min(9, Math.max(2, Math.ceil(value.length / 44), value.split('\n').length));
  const fmt = (space) => { try { onChange(JSON.stringify(JSON.parse(value), null, space)); } catch { /* not JSON any more */ } };
  const tools = (
    <>
      {d.kind && KIND_LABEL[d.kind] && <Tag kind={d.tag}>{KIND_LABEL[d.kind]}</Tag>}
      {d.kind === 'json' && !readOnly && (value.includes('\n') ? <Btn sm onClick={() => fmt(0)}>Minify</Btn> : <Btn sm onClick={() => fmt(2)}>Format</Btn>)}
      {d.kind === 'url' && !readOnly && <Btn sm onClick={() => onChange(d.text)}>Decode</Btn>}
      <Btn sm icon="copy" onClick={() => copyText(value, 'Copied value')}>Copy</Btn>
    </>
  );
  return (
    <Field label={label} for={id} extra={tools} error={error}>
      <textarea id={id} class={cx('textarea mono', error && 'bad')} rows={rows} value={value} spellcheck={false} readOnly={readOnly} data-autofocus={autoFocus ? '' : undefined} onInput={(e) => onChange(e.currentTarget.value)} />
      <Inspector value={value} d={d} />
    </Field>
  );
}

/** Coloured one-line preview of a typed value, from typedSegments(). */
const SEG_CLS = { p: '', k: 'jk', s: 'js', n: 'jn', l: 'jl', t: 'jt', d: 'jc' };
export const Segments = ({ segs }) => segs.map((s, i) => (SEG_CLS[s.c] ? <span key={i} class={SEG_CLS[s.c]}>{s.s}</span> : s.s));
