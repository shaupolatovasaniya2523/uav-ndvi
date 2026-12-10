'use client';
import { useState, useRef, useMemo, useEffect } from 'react';
import { PageHead, Section, Checklist, Stat, Range, Switcher, Listing, StepNav } from '@/components/Kit';
import { gridSearch, prunePath, polylineLength } from '@/lib/planner';
import { CELL_M, COLS, ROWS, MAP_W, MAP_H, TAKEOFF, HAZARDS, occupancy, paintTerrain, hazardAt } from '@/lib/terrain';
import { fx } from '@/lib/numeric';
import { SITE } from '@/lib/sitemap';

const toCell = ([x, y]) => [Math.min(COLS - 1, Math.max(0, Math.floor(x / CELL_M))), Math.min(ROWS - 1, Math.max(0, Math.floor(y / CELL_M)))];
const toM = ([gx, gy]) => [gx * CELL_M + CELL_M / 2, gy * CELL_M + CELL_M / 2];

function freeCell(grid, c) {
  if (!grid[c[1]][c[0]]) return c;
  for (let r = 1; r < 10; r++)
    for (let dy = -r; dy <= r; dy++)
      for (let dx = -r; dx <= r; dx++) {
        const x = c[0] + dx, y = c[1] + dy;
        if (grid[y]?.[x] === 0) return [x, y];
      }
  return c;
}

function plannedRoute(grid, pts, { heuristic, smooth }) {
  let path = [], expanded = 0;
  const closedAll = new Uint8Array(COLS * ROWS);
  for (let i = 1; i < pts.length; i++) {
    const a = freeCell(grid, toCell(pts[i - 1])), b = freeCell(grid, toCell(pts[i]));
    const r = gridSearch(grid, a, b, { heuristic });
    expanded += r.expanded;
    r.closed.forEach((v, k) => v && (closedAll[k] = 1));
    let seg = r.path;
    if (smooth) seg = prunePath(grid, seg);
    path = path.concat(i > 1 ? seg.slice(1) : seg);
  }
  return { path: path.map(toM), expanded, closed: closedAll };
}

// Параметрические траектории
function ringPoints(cx, cy, R) {
  return Array.from({ length: 181 }, (_, i) => {
    const t = (i / 180) * 2 * Math.PI;
    return [cx + R * Math.cos(t), cy + R * Math.sin(t)];
  });
}
function lemniscatePoints(cx, cy, a) {
  return Array.from({ length: 241 }, (_, i) => {
    const t = (i / 240) * 2 * Math.PI, d = 1 + Math.sin(t) ** 2;
    return [cx + (a * Math.cos(t)) / d, cy + (a * Math.sin(t) * Math.cos(t)) / d];
  });
}
// Галсовая съёмка («змейка») прямоугольной области; шаг галсов по ширине полосы обзора камеры
function lawnmower(x0, y0, w, h, spacing) {
  const pts = [];
  let k = 0;
  for (let x = x0; x <= x0 + w + 0.1; x += spacing, k++) pts.push(...(k % 2 ? [[x, y0 + h], [x, y0]] : [[x, y0], [x, y0 + h]]));
  return pts;
}

// Обход препятствий: участки кривой внутри препятствий заменяются путём A*
function detour(grid, pts, heuristic) {
  const out = [];
  let i = 0, expanded = 0, fixes = 0;
  while (i < pts.length) {
    if (!hazardAt(pts[i][0], pts[i][1], 6)) { out.push(pts[i]); i++; continue; }
    let j = i;
    while (j < pts.length && hazardAt(pts[j][0], pts[j][1], 6)) j++;
    if (!out.length || j >= pts.length) { i = j; continue; }
    const r = plannedRoute(grid, [out[out.length - 1], pts[j]], { heuristic, smooth: true });
    expanded += r.expanded;
    fixes++;
    out.push(...r.path.slice(1, -1));
    i = j;
  }
  return { pts: out, expanded, fixes };
}

const headingChange = (p) => {
  let s = 0;
  for (let i = 2; i < p.length; i++) {
    const a1 = Math.atan2(p[i - 1][1] - p[i - 2][1], p[i - 1][0] - p[i - 2][0]);
    const a2 = Math.atan2(p[i][1] - p[i - 1][1], p[i][0] - p[i - 1][0]);
    s += Math.abs(Math.atan2(Math.sin(a2 - a1), Math.cos(a2 - a1)));
  }
  return (s * 180) / Math.PI;
};

export default function Stage2() {
  const [mode, setMode] = useState('astar');
  const [heur, setHeur] = useState('octile');
  const [smooth, setSmooth] = useState(true);
  const [avoid, setAvoid] = useState(true);
  const [cx, setCx] = useState(330);
  const [cy, setCy] = useState(250);
  const [size, setSize] = useState(150);
  const [alt, setAlt] = useState(20);
  const [speed, setSpeed] = useState(8);
  const [wps, setWps] = useState([[600, 60], [600, 400]]);
  const grid = useMemo(() => occupancy(8), []);
  const cv = useRef(null);
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);

  const res = useMemo(() => {
    const t0 = performance.now();
    const home = toM(TAKEOFF);
    let pts = [], expanded = 0, closed = null, collisions = 0, fixes = 0;
    if (mode === 'astar') {
      const r = plannedRoute(grid, [home, ...wps], { heuristic: heur, smooth });
      pts = r.path; expanded = r.expanded; closed = r.closed;
    } else if (mode === 'survey') {
      const swath = 2 * alt * Math.tan((42 * Math.PI) / 180); // ширина полосы обзора, FOV 84°
      const spacing = swath * 0.7; // перекрытие 30 %
      const area = lawnmower(488, 200, 136, 230, spacing);
      const r = plannedRoute(grid, [home, area[0]], { heuristic: heur, smooth });
      pts = [...r.path, ...area.slice(1)];
      expanded = r.expanded; closed = r.closed;
      fixes = spacing; // для вывода
    } else {
      const raw = mode === 'circle' ? ringPoints(cx, cy, size) : lemniscatePoints(cx, cy, size * 1.6);
      collisions = raw.filter((p) => hazardAt(p[0], p[1], 6)).length;
      if (avoid && collisions) {
        const r = detour(grid, raw, heur);
        pts = r.pts; expanded = r.expanded; fixes = r.fixes;
      } else pts = raw;
    }
    const len = polylineLength(pts);
    const time = len / speed;
    return { pts, expanded, closed, collisions, fixes, len, time, energy: (time / 3600) * 210, turns: headingChange(pts), ms: performance.now() - t0 };
  }, [mode, heur, smooth, avoid, cx, cy, size, alt, speed, wps, grid]);

  useEffect(() => {
    const c = cv.current;
    if (!c) return;
    const ctx = c.getContext('2d');
    paintTerrain(ctx, { showGrid: mode === 'astar' || mode === 'survey' });
    if (res.closed) {
      ctx.fillStyle = 'rgba(58,124,165,0.13)';
      res.closed.forEach((v, k) => v && ctx.fillRect((k % COLS) * CELL_M, Math.floor(k / COLS) * CELL_M, CELL_M, CELL_M));
    }
    if (mode === 'circle' || mode === 'eight') {
      const raw = mode === 'circle' ? ringPoints(cx, cy, size) : lemniscatePoints(cx, cy, size * 1.6);
      ctx.strokeStyle = 'rgba(29,51,37,0.35)'; ctx.setLineDash([4, 4]); ctx.lineWidth = 1.5;
      ctx.beginPath(); raw.forEach((p, i) => (i ? ctx.lineTo(...p) : ctx.moveTo(...p))); ctx.stroke(); ctx.setLineDash([]);
      ctx.fillStyle = '#c8553d';
      raw.forEach((p) => hazardAt(p[0], p[1], 6) && ctx.fillRect(p[0] - 2, p[1] - 2, 4, 4));
    }
    ctx.strokeStyle = '#2f7d48'; ctx.lineWidth = 3.2; ctx.lineJoin = 'round';
    ctx.beginPath(); res.pts.forEach((p, i) => (i ? ctx.lineTo(...p) : ctx.moveTo(...p))); ctx.stroke();
    // стрелки направления
    ctx.fillStyle = '#2f7d48';
    for (let i = 8; i < res.pts.length; i += Math.max(8, Math.floor(res.pts.length / 14))) {
      const [x1, y1] = res.pts[i - 1], [x2, y2] = res.pts[i];
      const a = Math.atan2(y2 - y1, x2 - x1);
      ctx.save(); ctx.translate(x2, y2); ctx.rotate(a);
      ctx.beginPath(); ctx.moveTo(6, 0); ctx.lineTo(-4, -5); ctx.lineTo(-4, 5); ctx.fill(); ctx.restore();
    }
    if (mode === 'astar')
      wps.forEach((p, i) => {
        ctx.fillStyle = '#d99a2b'; ctx.beginPath(); ctx.arc(p[0], p[1], 9, 0, 7); ctx.fill();
        ctx.fillStyle = '#fff'; ctx.font = '800 10px Golos Text, sans-serif'; ctx.textAlign = 'center'; ctx.fillText(String(i + 1), p[0], p[1] + 3.5); ctx.textAlign = 'start';
      });
  }, [res, mode, cx, cy, size, wps]);

  const onClick = (e) => {
    if (mode !== 'astar') return;
    const r = e.currentTarget.getBoundingClientRect();
    const x = ((e.clientX - r.left) / r.width) * MAP_W, y = ((e.clientY - r.top) / r.height) * MAP_H;
    if (hazardAt(x, y, 4)) return;
    setWps((w) => (w.length >= 6 ? [...w.slice(1), [x, y]] : [...w, [x, y]]));
  };

  return (
    <>
      <PageHead
        href="/stage-2"
        lead="Расчёт наиболее эффективного маршрута БПЛА над конкретным участком: поля яровой пшеницы Кызылжарского района Северо-Казахстанской области. Система строит круговую, восьмёрочную и произвольную траектории, учитывает препятствия и находит оптимальный путь алгоритмом A*."
        chips={[{ text: SITE.short, tone: 'green' }, { text: 'Алгоритм A*', tone: 'amber' }, 'Сетка 40 x 28 клеток по 16 м', `Участок ${SITE.widthM} x ${SITE.heightM} м`]}
      />
      <Section title="Выполняемые задачи">
        <Checklist items={['Применение алгоритмов ИИ: эвристический поиск A* (сравнение с алгоритмом Дейкстры)', 'Учёт препятствий: ЛЭП, лесополоса, постройки, вышка, бесполётная зона + запас безопасности 8 м', 'Определение оптимального пути: минимальная длина, сглаживание по прямой видимости', 'Генерация траекторий: круговая, «восьмёрка» (лемниската Бернулли), произвольная, галсовая съёмка']} />
      </Section>
      <Section title="Генератор траектории" sub={mode === 'astar' ? 'Кликните по карте, чтобы добавить точку маршрута (до 6). Голубым показаны клетки, раскрытые поиском.' : 'Красные точки - участки кривой, пересекающие препятствия.'}>
        <div className="toolbar">
          <Switcher options={[['circle', 'Круговая'], ['eight', 'Восьмёрка'], ['astar', 'Произвольная (A*)'], ['survey', 'Съёмка поля (змейка)']]} value={mode} set={setMode} />
          <Switcher options={[['octile', 'A* (октильная)'], ['manhattan', 'A* (манхэттен)'], ['zero', 'Дейкстра']]} value={heur} set={setHeur} />
        </div>
        <div className="toolbar">
          {(mode === 'circle' || mode === 'eight') && (
            <>
              <Range label="Центр X" value={cx} set={setCx} min={120} max={520} unit=" м" />
              <Range label="Центр Y" value={cy} set={setCy} min={120} max={330} unit=" м" />
              <Range label="Радиус / размах" value={size} set={setSize} min={50} max={190} unit=" м" />
              <label className="inline fs-sm" style={{ fontWeight: 700 }}><input type="checkbox" checked={avoid} onChange={(e) => setAvoid(e.target.checked)} /> обход препятствий A*</label>
            </>
          )}
          {mode === 'survey' && <Range label="Высота съёмки" value={alt} set={setAlt} min={10} max={60} unit=" м" />}
          {(mode === 'astar' || mode === 'survey') && <label className="inline fs-sm" style={{ fontWeight: 700 }}><input type="checkbox" checked={smooth} onChange={(e) => setSmooth(e.target.checked)} /> сглаживание пути</label>}
          <Range label="Крейсерская скорость" value={speed} set={setSpeed} min={3} max={15} unit=" м/с" />
          {mode === 'astar' && <button className="button" onClick={() => setWps([])}>Очистить точки</button>}
        </div>
        <div className="cols-wide">
          <canvas ref={cv} width={MAP_W} height={MAP_H} className="surface" onClick={onClick} style={{ cursor: mode === 'astar' ? 'crosshair' : 'default' }} />
          <div>
            <div className="cols-2" style={{ gap: 10 }}>
              <Stat k="Длина маршрута" v={`${fx(res.len, 0)} м`} tone="good" />
              <Stat k="Время полёта" v={`${fx(res.time / 60, 1)} мин`} d={`при ${speed} м/с`} />
              <Stat k="Энергия" v={`${fx(res.energy, 1)} Вт·ч`} d="при средней мощности 210 Вт" />
              <Stat k="Сумма поворотов" v={`${fx(res.turns, 0)}°`} d="меньше - плавнее" />
              <Stat k="Раскрыто узлов" v={res.expanded || '-'} d={mounted ? `${fx(res.ms, 1)} мс расчёта` : 'расчёт...'} />
              {mode === 'survey' ? (
                <Stat k="Шаг галсов" v={`${fx(res.fixes, 1)} м`} d="перекрытие 30 %" />
              ) : (
                <Stat k="Конфликты" v={res.collisions} tone={res.collisions ? (avoid ? 'warn' : 'bad') : 'good'} d={res.collisions ? (avoid ? `обходов A*: ${res.fixes}` : 'маршрут опасен!') : 'нет пересечений'} />
              )}
            </div>
            <div className="key" style={{ marginTop: 12 }}>
              {HAZARDS.map((o) => <span key={o.name}><i style={{ background: o.color }} />{o.name}</span>)}
            </div>
          </div>
        </div>
      </Section>
      <div className="cols-2">
        <Section title="Алгоритм A*">
          <p>Оценка узла: <code>f(n) = g(n) + h(n)</code>, где <code>g</code> - пройденная стоимость (1 по прямой, √2 по диагонали), <code>h</code> - эвристика до цели. Октильная эвристика <code>h = dx + dy + (√2 - 2)·min(dx, dy)</code> допустима для 8-связной сетки, поэтому путь оптимален.</p>
          <p>При <code>h ≡ 0</code> получаем алгоритм Дейкстры: стоимость та же, но узлов раскрывается в 3-5 раз больше - это видно по голубой заливке и счётчику.</p>
          <p className="fs-sm dim">Сглаживание удаляет промежуточные узлы, если между ними есть прямая видимость, - маршрут становится короче и с меньшим числом разворотов.</p>
        </Section>
        <Section title="Параметрические траектории">
          <p><b>Круг:</b> x = x₀ + R·cos t, y = y₀ + R·sin t - облёт объекта, барражирование.</p>
          <p><b>Восьмёрка (лемниската Бернулли):</b> x = a·cos t / (1 + sin²t), y = a·sin t·cos t / (1 + sin²t) - калибровка компаса и IMU, проверка регуляторов.</p>
          <p><b>Съёмка поля:</b> шаг галсов = 2H·tg(FOV/2)·(1 - перекрытие). При H = 20 м и FOV = 84° ширина полосы около 36 м.</p>
        </Section>
      </div>
      <Section title="Программная реализация (Python)">
        <Listing file="route_planner.py" code={`
"""Планирование маршрута: A* через networkx и генерация опорных траекторий"""
import math
import numpy as np
import networkx as nx

CELL = 16.0                                     # размер клетки сетки, м

def build_graph(occupied):
    """Граф свободных клеток, 8 соседей, вес ребра = длина шага в метрах"""
    rows, cols = occupied.shape
    g = nx.Graph()
    for r in range(rows):
        for c in range(cols):
            if occupied[r, c]:
                continue
            for dr, dc in ((0, 1), (1, 0), (1, 1), (1, -1)):
                rr, cc = r + dr, c + dc
                if 0 <= rr < rows and 0 <= cc < cols and not occupied[rr, cc]:
                    if dr and dc and (occupied[r, cc] or occupied[rr, c]):
                        continue                # не срезаем угол препятствия
                    g.add_edge((r, c), (rr, cc), weight=CELL * math.hypot(dr, dc))
    return g

def octile(a, b):
    dr, dc = abs(a[0] - b[0]), abs(a[1] - b[1])
    return CELL * (max(dr, dc) + (math.sqrt(2) - 1) * min(dr, dc))

def plan(occupied, start, waypoints):
    g = build_graph(occupied)
    route, cur = [start], start
    for wp in waypoints:
        route += nx.astar_path(g, cur, wp, heuristic=octile, weight="weight")[1:]
        cur = wp
    return route

def ring(center, radius, step_deg=2):
    t = np.radians(np.arange(0, 360 + step_deg, step_deg))
    return np.column_stack((center[0] + radius * np.cos(t), center[1] + radius * np.sin(t)))

def lemniscate(center, a, n=240):
    t = np.linspace(0, 2 * np.pi, n)
    k = 1 + np.sin(t) ** 2
    return np.column_stack((center[0] + a * np.cos(t) / k, center[1] + a * np.sin(t) * np.cos(t) / k))

def survey_lines(x0, y0, width, height, altitude, fov_deg=84, overlap=0.3):
    swath = 2 * altitude * math.tan(math.radians(fov_deg) / 2)
    xs = np.arange(x0, x0 + width + 1e-6, swath * (1 - overlap))
    pts = []
    for k, x in enumerate(xs):
        ends = [(x, y0), (x, y0 + height)]
        pts.extend(ends if k % 2 == 0 else ends[::-1])
    return np.array(pts)
`} />
      </Section>
      <Section soft title="Анализ результатов">
        <p>Для произвольного маршрута A* с октильной эвристикой находит кратчайший безопасный путь и раскрывает в несколько раз меньше узлов, чем Дейкстра. Круговая траектория и «восьмёрка» с центром у лесополосы и ЛЭП пересекают препятствия - система обнаруживает конфликтные точки и автоматически заменяет опасные участки обходом A*. Для задачи мониторинга посевов наиболее эффективна галсовая съёмка: шаг галсов рассчитывается по высоте и углу обзора камеры, что гарантирует 30 % перекрытие снимков для последующего расчёта NDVI.</p>
      </Section>
      <StepNav href="/stage-2" />
    </>
  );
}
