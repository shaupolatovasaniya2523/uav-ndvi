'use client';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useState, useEffect } from 'react';
import { SECTIONS, SITE } from '@/lib/sitemap';

// Буквенные метки для страниц без номера этапа
const MENU_MARKS = { '/': 'О', '/program': 'П', '/ndvi': 'N' };

function MenuItem({ p, active, onClick }) {
  return (
    <Link href={p.href} className={'menu-item' + (active ? ' current' : '')} onClick={onClick}>
      <span className="menu-idx">{p.num ?? MENU_MARKS[p.href]}</span>
      <span className="menu-text">{p.short}</span>
      {p.fig && <span className="menu-note">{p.fig}</span>}
    </Link>
  );
}

export default function SideMenu() {
  const path = usePathname();
  const [open, setOpen] = useState(false);
  useEffect(() => setOpen(false), [path]);
  const idx = Math.max(0, SECTIONS.findIndex((p) => p.href === path));
  const close = () => setOpen(false);
  const groups = [
    ['Обзор', SECTIONS.slice(0, 1)],
    ['Этапы системы', SECTIONS.filter((p) => p.num)],
    ['Программа и анализ', SECTIONS.slice(8)],
  ];
  return (
    <>
      <div className="mobile-bar">
        <button className="menu-btn" onClick={() => setOpen(true)}>Меню</button>
        <b>ИСУ БПЛА</b>
        <span className="dim fs-sm" style={{ marginLeft: 'auto' }}>{SECTIONS[idx].short}</span>
      </div>
      {open && <div className="shade" onClick={close} />}
      <aside className={'side' + (open ? ' shown' : '')}>
        <Link href="/" className="logo" onClick={close}>
          <span className="logo-mark">БПЛА</span>
          <span>
            <span className="logo-name">Интеллектуальная система управления</span>
            <span className="logo-hint">лабораторный проект</span>
          </span>
        </Link>
        <nav className="menu">
          {groups.map(([caption, items]) => (
            <div key={caption} className="menu-group">
              <div className="menu-caption">{caption}</div>
              {items.map((p) => (
                <MenuItem key={p.href} p={p} active={path === p.href} onClick={close} />
              ))}
            </div>
          ))}
        </nav>
        <div className="side-bottom">
          <div className="meter" title="Просмотрено разделов">
            {SECTIONS.map((s, i) => <span key={s.href} className={i <= idx ? 'done' : ''} />)}
          </div>
          <div>Участок: {SITE.short}</div>
          <div className="dim">{SITE.lat0}° с.ш., {SITE.lon0}° в.д.</div>
        </div>
      </aside>
    </>
  );
}
