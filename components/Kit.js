'use client';
import Link from 'next/link';
import { useState } from 'react';
import { SECTIONS, adjacentSections } from '@/lib/sitemap';

const TAG_TONE = { green: 'tag-fresh', amber: 'tag-warm', blue: 'tag-cool' };
const STAT_TONE = { good: 'is-good', warn: 'is-warn', bad: 'is-bad' };

// Шапка страницы: слева крупный номер раздела, справа заголовок и описание
export function PageHead({ href, kicker, title, lead, chips = [] }) {
  const p = SECTIONS.find((x) => x.href === href);
  const idx = SECTIONS.indexOf(p);
  const mark = String(Math.max(0, idx)).padStart(2, '0');
  return (
    <header className="head">
      <div className="head-mark">{mark}</div>
      <div className="head-body">
        <div className="head-label">{kicker ?? (p?.num ? `Этап ${p.num} из 7` : p?.fig)}<span className="head-count">раздел {idx + 1} из {SECTIONS.length}</span></div>
        <h1>{title ?? p?.title}</h1>
        {lead && <p className="head-text">{lead}</p>}
        {chips.length > 0 && (
          <div className="head-tags">
            {chips.map((c, i) => (
              <span key={i} className={'tag ' + (TAG_TONE[c.tone] || '')}>{c.text ?? c}</span>
            ))}
          </div>
        )}
      </div>
    </header>
  );
}

export function Section({ title, sub, children, soft, style }) {
  return (
    <section className={'panel' + (soft ? ' flat' : '')} style={style}>
      {title && <h2 className="panel-title">{title}</h2>}
      {sub && <div className="panel-note">{sub}</div>}
      <div className="panel-body">{children}</div>
    </section>
  );
}

export function Checklist({ items }) {
  return (
    <ol className="checklist">
      {items.map((t, i) => (
        <li key={i}>{t}</li>
      ))}
    </ol>
  );
}

export function Stat({ k, v, d, tone }) {
  return (
    <div className={'stat ' + (STAT_TONE[tone] || '')}>
      <div className="stat-name">{k}</div>
      <div className="stat-value">{v}</div>
      {d && <div className="stat-note">{d}</div>}
    </div>
  );
}

export function Range({ label, value, set, min, max, step = 1, unit = '', digits }) {
  const shown = digits != null ? Number(value).toFixed(digits) : value;
  return (
    <label className="range">
      <span className="range-top">
        <span>{label}</span>
        <output>{shown}{unit}</output>
      </span>
      <input type="range" min={min} max={max} step={step} value={value} onChange={(e) => set(Number(e.target.value))} />
    </label>
  );
}

export function Switcher({ options, value, set }) {
  return (
    <div className="switch" role="tablist">
      {options.map((o) => {
        const [v, l] = Array.isArray(o) ? o : [o, o];
        return (
          <button key={v} className={value === v ? 'sel' : ''} onClick={() => set(v)}>{l}</button>
        );
      })}
    </div>
  );
}

// Подсветка синтаксиса Python: комментарии, строки, ключевые слова, встроенные имена
const PY_TOKENS = /(#[^\n]*)|("""[\s\S]*?"""|'''[\s\S]*?'''|f?"[^"\n]*"|f?'[^'\n]*')|\b(def|class|return|if|elif|else|for|while|in|not|and|or|import|from|as|with|try|except|finally|raise|None|True|False|lambda|yield|break|continue|pass|is|global|self)\b|\b(print|range|len|int|float|str|list|dict|tuple|min|max|abs|sum|zip|enumerate|np|cv2|torch|nn|math|round|sorted|map|isinstance)\b/g;
const HL = ['hl-c', 'hl-s', 'hl-k', 'hl-b'];
function colorize(code) {
  const parts = [];
  let pos = 0, m, n = 0;
  PY_TOKENS.lastIndex = 0;
  while ((m = PY_TOKENS.exec(code))) {
    if (m.index > pos) parts.push(code.slice(pos, m.index));
    const kind = [1, 2, 3, 4].find((g) => m[g] !== undefined) - 1;
    parts.push(<span key={n++} className={HL[kind]}>{m[0]}</span>);
    pos = m.index + m[0].length;
  }
  parts.push(code.slice(pos));
  return parts;
}

export function Listing({ code, file = 'python', maxHeight }) {
  const [copied, setCopied] = useState(false);
  const text = code.trim();
  const lines = text.split('\n').length;
  const copy = () => {
    navigator.clipboard?.writeText(text).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 1400);
    });
  };
  return (
    <div className="listing-wrap">
      <div className="listing-top">
        <span>{file}<span className="dim"> ({lines} строк)</span></span>
        <button className="copy-btn" onClick={copy}>{copied ? 'скопировано' : 'копировать'}</button>
      </div>
      <pre className="listing" style={maxHeight ? { maxHeight } : null}>{colorize(text)}</pre>
    </div>
  );
}

export function StepNav({ href }) {
  const { prev, next } = adjacentSections(href);
  const name = (p) => (p.num ? `Этап ${p.num}. ${p.short}` : `${p.short}`);
  return (
    <nav className="stepnav">
      {prev ? <Link href={prev.href} className="button">Назад: {name(prev)}</Link> : <span />}
      {next && <Link href={next.href} className="button solid">Далее: {name(next)}</Link>}
    </nav>
  );
}

export function Picture({ src, caption }) {
  return (
    <figure className="picture">
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src={src} alt={caption} />
      <figcaption>{caption}</figcaption>
    </figure>
  );
}
