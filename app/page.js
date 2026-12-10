'use client';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { PageHead, Section, StepNav, Picture } from '@/components/Kit';
import { SITE } from '@/lib/sitemap';

const BOXES = [
  { id: 'cam', x: 30, y: 22, w: 200, h: 58, kind: 'in', text: ['Вход: поток', 'данных с камеры'] },
  { id: 's1', x: 268, y: 30, w: 170, h: 74, kind: 'stage', n: 1, text: ['Подготовка', 'данных и ПО'] },
  { id: 's4', x: 478, y: 22, w: 170, h: 74, kind: 'stage', n: 4, text: ['Обнаружение', 'объектов'] },
  { id: 'lmap', x: 790, y: 16, w: 180, h: 58, kind: 'out', text: ['Создание', 'локальной карты'] },
  { id: 's5', x: 600, y: 128, w: 160, h: 70, kind: 'stage', n: 5, text: ['Построение', 'карты'] },
  { id: 's6', x: 800, y: 128, w: 170, h: 70, kind: 'stage', n: 6, text: ['Изменение', 'координат'] },
  { id: 'iis', x: 30, y: 236, w: 940, h: 50, kind: 'core', text: ['Интеллектуальная информационная система'] },
  { id: 'map', x: 30, y: 336, w: 170, h: 76, kind: 'in', text: ['Вход: карта,', 'позиция, цель'] },
  { id: 's2', x: 240, y: 336, w: 170, h: 76, kind: 'stage', n: 2, text: ['Генерация', 'траектории'] },
  { id: 's3', x: 470, y: 336, w: 170, h: 76, kind: 'stage', n: 3, text: ['Управление', 'полётом'] },
  { id: 's7', x: 700, y: 336, w: 170, h: 76, kind: 'stage', n: 7, text: ['Принятие', 'решений'] },
  { id: 'ctl', x: 180, y: 470, w: 480, h: 50, kind: 'core2', text: ['Интеллектуальное управление'] },
  { id: 'gps', x: 720, y: 452, w: 250, h: 78, kind: 'out', text: ['Вход: GPS, препятствия', 'Выход: прогноз, обучение'] },
];
const STAGE_HREF = { s1: '/stage-1', s2: '/stage-2', s3: '/stage-3', s4: '/stage-4', s5: '/stage-5', s6: '/stage-6', s7: '/stage-7', gps: '/ndvi', ctl: '/program' };
const STYLE = {
  in: { fill: '#e6f1f8', stroke: '#7fb0d0', ink: '#22506e' },
  out: { fill: '#fbf1dc', stroke: '#e0b45c', ink: '#7a5310' },
  stage: { fill: '#ffffff', stroke: '#5fae74', ink: '#1d3325' },
  core: { fill: '#3d9a5b', stroke: '#2f7d48', ink: '#ffffff' },
  core2: { fill: '#dff0dc', stroke: '#5fae74', ink: '#1d3325' },
};
// стрелки: [откуда x,y] -> [куда x,y], подписи
const LINKS = [
  { d: 'M230,51 L268,60', c: '#c8553d', label: 'Desired functionality', lx: 240, ly: 18 },
  { d: 'M230,40 C 450,8 640,8 790,40', c: '#c8553d', label: 'Progress reports', lx: 660, ly: 12 },
  { d: 'M335,104 L335,236', c: '#c8553d', both: true, label: 'Documentation', lx: 340, ly: 175 },
  { d: 'M563,96 L563,236', c: '#e08a3c', both: true, label: 'Existing documentation', lx: 450, ly: 165 },
  { d: 'M680,128 L680,96 L860,96 L860,74', c: '#e08a3c', label: 'Отчёты', lx: 770, ly: 90 },
  { d: 'M680,236 L680,198', c: '#e08a3c', both: true, label: 'Existing Models', lx: 690, ly: 222 },
  { d: 'M885,236 L885,198', c: '#3a7ca5', label: 'System', lx: 890, ly: 222 },
  { d: 'M930,128 L930,74', c: '#c8553d', label: 'Progress reports', lx: 868, ly: 112 },
  { d: 'M200,374 L240,374', c: '#3d9a5b', both: true, label: 'Библиотеки', lx: 190, ly: 330 },
  { d: 'M325,286 L325,336', c: '#3d9a5b', both: true, label: 'Version specs', lx: 330, ly: 316 },
  { d: 'M555,286 L555,336', c: '#e08a3c', both: true, label: 'Design specs', lx: 560, ly: 316 },
  { d: 'M785,286 L785,336', c: '#c8553d', both: true, label: 'Advantages / ограничения', lx: 792, ly: 316 },
  { d: 'M410,374 L470,374', c: '#e08a3c' },
  { d: 'M640,374 L700,374', c: '#e08a3c' },
  { d: 'M325,412 L325,470', c: '#3d9a5b', label: 'Библиотеки, системные характеристики', lx: 120, ly: 448 },
  { d: 'M555,412 L555,470', c: '#e08a3c', label: 'Манёвры в реальном времени', lx: 562, ly: 446 },
  { d: 'M690,286 L690,300 L700,300 L700,495 L660,495', c: '#3a7ca5' },
  { d: 'M820,412 L820,452', c: '#c8553d', label: 'Аппаратные характеристики', lx: 828, ly: 436 },
];

function SchemeView() {
  const router = useRouter();
  const [hover, setHover] = useState(null);
  return (
    <svg viewBox="0 0 1000 545" className="surface" style={{ background: 'linear-gradient(180deg,#fbfdf9,#f1f8ee)' }}>
      <defs>
        {['#c8553d', '#e08a3c', '#3d9a5b', '#3a7ca5'].map((c) => (
          <marker key={c} id={'m' + c.slice(1)} viewBox="0 0 8 8" refX="7.5" refY="4" markerWidth="8" markerHeight="8" orient="auto-start-reverse">
            <path d="M0 0 L8 4 L0 8 Z" fill={c} />
          </marker>
        ))}
      </defs>
      {LINKS.map((e, i) => (
        <g key={i}>
          <path d={e.d} fill="none" stroke={e.c} strokeWidth="2.2" markerEnd={`url(#m${e.c.slice(1)})`} markerStart={e.both ? `url(#m${e.c.slice(1)})` : undefined} opacity="0.85" />
          {e.label && <text x={e.lx} y={e.ly} fontSize="11" fill="#5b7563">{e.label}</text>}
        </g>
      ))}
      {BOXES.map((n) => {
        const s = STYLE[n.kind];
        const href = STAGE_HREF[n.id];
        const on = hover === n.id;
        return (
          <g
            key={n.id}
            onClick={() => href && router.push(href)}
            onMouseEnter={() => setHover(n.id)}
            onMouseLeave={() => setHover(null)}
            style={{ cursor: href ? 'pointer' : 'default' }}
          >
            <rect x={n.x} y={n.y} width={n.w} height={n.h} rx="12" fill={s.fill} stroke={s.stroke} strokeWidth={on && href ? 3 : 1.6} style={{ filter: on && href ? 'drop-shadow(0 4px 10px rgba(61,154,91,.35))' : 'none' }} />
            {n.n && (
              <>
                <rect x={n.x + 10} y={n.y + 10} width="54" height="20" rx="6" fill="#3d9a5b" />
                <text x={n.x + 37} y={n.y + 24} fontSize="11.5" fontWeight="800" fill="#fff" textAnchor="middle">Этап {n.n}</text>
              </>
            )}
            {n.text.map((t, i) => (
              <text key={i} x={n.x + n.w / 2} y={n.y + (n.n ? 48 : n.h / 2 + 5 - ((n.text.length - 1) * 9)) + i * 17} fontSize={n.kind === 'core' ? 17 : 14} fontWeight={n.kind.startsWith('core') ? 800 : 700} textAnchor="middle" fill={s.ink}>
                {t}
              </text>
            ))}
          </g>
        );
      })}
    </svg>
  );
}

const INPUT_STREAMS = [
  {
    title: 'Поток данных с камеры',
    rows: [['Источник', 'RGB-камера 1920x1080, 30 к/с + мультиспектральная камера (каналы Red 650 нм, NIR 840 нм)'], ['Интерфейс', 'RTSP / MAVLink-видео, OpenCV cv2.VideoCapture'], ['Использование', 'обнаружение объектов (YOLOv8), текстурные аномалии, расчёт NDVI, визуальная одометрия SLAM'], ['Особенности', 'пропуски кадров, смаз изображения, блики от воды в чеках, зависимость от освещённости']],
  },
  {
    title: 'Карта, положение, цель',
    rows: [['Источник', 'ГИС-слой участка (GeoJSON / GeoTIFF), стартовая точка, целевые точки облёта'], ['Формат', 'полигоны полей, межи, лесополосы, опоры ЛЭП, запретные зоны; всё это переводится в сетку занятости 16 x 16 м'], ['Использование', 'генерация траектории (A*, круг, восьмёрка), учёт препятствий, планирование миссии'], ['Особенности', 'карта может устаревать - уточняется на этапе 5 (SLAM)']],
  },
  {
    title: 'Данные GPS',
    rows: [['Источник', 'GNSS-приёмник (GPS/ГЛОНАСС), 10 Гц, NMEA-0183 ($GPGGA, $GPRMC)'], ['Поля', 'широта, долгота, высота, HDOP, число спутников, время UTC'], ['Использование', 'привязка объектов, перевод в локальную систему ENU, контур управления'], ['Особенности', 'шум 2-5 м, выбросы, пропадание сигнала у ЛЭП - нужны фильтрация (Калман) и отбраковка (SVM)']],
  },
];

const DATA_SOURCES = [
  ['VisDrone2019-DET', 'Снимки с БПЛА, 10 209 изображений, 10 классов (пешеходы, автомобили, техника ...)', 'Дообучение YOLOv8 - этап 4'],
  ['DOTA', 'Аэрофотоснимки с ориентированными рамками объектов', 'Обнаружение техники и построек - этап 4'],
  ['EuroSAT (Sentinel-2)', '27 000 фрагментов, 13 спектральных каналов, 10 классов землепользования', 'Классификация ДЗЗ/ГИС, дерево решений - этапы 7, NDVI'],
  ['Собственный полётный лог', 'GPS + IMU + кадры камеры над полями пшеницы (синтетически смоделирован в приложении)', 'Фильтрация, регрессия, EKF - этапы 1, 3, программа'],
];

const AI_TABLE = [
  ['1', 'Машинное обучение (ML)', 'Линейная / полиномиальная регрессия, SVM', 'Прогноз разряда АКБ, отбраковка GPS-фиксов', '/stage-1'],
  ['2', 'Глубокое обучение (DL)', 'CNN-LSTM', 'Прогноз динамики БПЛА по временному ряду', '/program'],
  ['3', 'Деревья решений', 'Decision Tree, Random Forest (XGBoost в Python)', 'Классификация фитостресса, выбор действия миссии', '/ndvi'],
  ['4', 'Нечёткая логика', 'Система Мамдани', 'Оценка риска при неопределённости, экспертные правила', '/stage-7'],
  ['5', 'Гибридный подход', 'CNN-LSTM + EKF', 'Устойчивая оценка траектории при потере GPS', '/program'],
];

export default function Home() {
  return (
    <>
      <PageHead
        href="/"
        kicker="Рисунок 1, обзор системы"
        title="Интеллектуальная система управления БПЛА для мониторинга посевов"
        lead="Веб-приложение повторяет 7-этапную схему интеллектуальной информационной системы: от сбора данных до принятия решений и управления съёмкой по индексу NDVI. Нажмите на любой этап схемы или используйте меню слева - каждая страница описывает выполняемую работу и содержит интерактивную демонстрацию."
        chips={[{ text: SITE.name, tone: 'green' }, { text: `${SITE.lat0}° с.ш., ${SITE.lon0}° в.д.`, tone: 'blue' }, 'Next.js, React']}
      />

      <Section title="Схема системы (рис. 1) - интерактивная" sub="Блоки этапов кликабельны: зелёная рамка - этап, голубые - входные данные, жёлтые - выходные результаты.">
        <SchemeView />
      </Section>

      <Section title="Сбор входных данных" sub="Три входных потока системы, их назначение и особенности применения.">
        <div className="cols-3">
          {INPUT_STREAMS.map((b) => (
            <div key={b.title} className="panel flat box" style={{ marginBottom: 0 }}>
              <h3>{b.title}</h3>
              {b.rows.map(([k, v]) => (
                <p key={k} className="fs-sm" style={{ marginBottom: 6 }}><b>{k}:</b> {v}</p>
              ))}
            </div>
          ))}
        </div>
      </Section>

      <Section title="Датасеты и их применение">
        <div className="tbl">
          <table className="data-tbl">
            <thead><tr><th>Датасет</th><th>Содержание</th><th>Где применяется</th></tr></thead>
            <tbody>{DATA_SOURCES.map((d) => <tr key={d[0]}><td><b>{d[0]}</b></td><td>{d[1]}</td><td>{d[2]}</td></tr>)}</tbody>
          </table>
        </div>
      </Section>

      <Section title="Методы искусственного интеллекта в проекте" sub="Каждый класс методов из задания продемонстрирован на конкретном примере - ссылка ведёт на страницу с расчётом.">
        <div className="tbl">
          <table className="data-tbl">
            <thead><tr><th>№</th><th>Класс методов ИИ</th><th>Алгоритм</th><th>Задача в проекте</th><th>Страница</th></tr></thead>
            <tbody>
              {AI_TABLE.map((m) => (
                <tr key={m[0]}><td>{m[0]}</td><td><b>{m[1]}</b></td><td>{m[2]}</td><td>{m[3]}</td><td><Link href={m[4]}>открыть</Link></td></tr>
              ))}
            </tbody>
          </table>
        </div>
      </Section>

      <div className="cols-2">
        <Section title="Что делает система">
          <ol style={{ margin: 0, paddingLeft: 20 }}>
            <li>Собирает данные, описывает набор данных и его использование - <Link href="/stage-1">этап 1</Link></li>
            <li>Обрабатывает: фильтрация, нормализация, OpenCV - <Link href="/stage-1">этап 1</Link></li>
            <li>Анализирует: обнаружение объектов, карта - <Link href="/stage-4">этапы 4</Link>, <Link href="/stage-5">5</Link></li>
            <li>Использует алгоритмы ИИ - <Link href="/stage-2">A*</Link>, <Link href="/stage-4">YOLOv8</Link>, <Link href="/program">CNN-LSTM-EKF</Link></li>
            <li>Принимает решения - <Link href="/stage-7">этап 7</Link></li>
            <li>Управляет дроном - <Link href="/stage-3">этап 3</Link></li>
            <li>Рассчитывает NDVI - <Link href="/ndvi">анализ NDVI</Link></li>
          </ol>
        </Section>
        <Section title="Результаты работы системы">
          <div className="cols-2" style={{ gap: 10 }}>
            <Link className="button" href="/program"> Прогнозирование</Link>
            <Link className="button" href="/stage-7"> Результаты обучения</Link>
            <Link className="button" href="/stage-5"> Завершённая карта</Link>
            <Link className="button" href="/stage-3"> Движение дрона</Link>
          </div>
          <p className="fs-sm dim" style={{ marginTop: 12, marginBottom: 0 }}>Все расчёты выполняются прямо в браузере на JavaScript; для каждого этапа приведён эквивалентный код на Python (OpenCV, Ultralytics, PyTorch, scikit-learn).</p>
        </Section>
      </div>

      <details className="fold">
        <summary>Исходный рисунок 1 из задания</summary>
        <Picture src="/figures/fig1.png" caption="Рисунок 1 - схема интеллектуальной информационной системы" />
      </details>

      <StepNav href="/" />
    </>
  );
}
