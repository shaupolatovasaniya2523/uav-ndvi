'use client';
import { useState, useRef, useMemo, useEffect } from 'react';
import { PageHead, Section, Checklist, Stat, Range, Switcher, Listing, StepNav } from '@/components/Kit';
import { LinePlot } from '@/components/Plot';
import { runMapping, replayMap, GRID_W, GRID_H, CELL_SIZE } from '@/lib/mapping';
import { MAP_W, MAP_H, HAZARDS, hazardAt, paintDrone } from '@/lib/terrain';
import { fx } from '@/lib/numeric';

// объекты, найденные на этапе 4 (в локальных координатах участка, м; y - вниз)
const MARKERS = [
  { name: 'Трактор', x: 230, y: 120, color: '#d99a2b' },
  { name: 'Люди (2)', x: 150, y: 250, color: '#c8553d' },
  { name: 'Скот (3)', x: 90, y: 300, color: '#8a5a3b' },
  { name: 'Автомобиль', x: 60, y: 140, color: '#3a7ca5' },
  { name: 'Очаг фитостресса', x: 210, y: 390, color: '#b58b2a' },
];
const HAZARD_HEIGHT = { 'Постройки фермы': 9, 'Лесополоса (высота 22 м)': 22, 'Бесполётная зона (зерноток)': 5, 'ЛЭП 35 кВ (опоры и провода)': 26, 'Вышка связи': 40 };

function paint2d(ctx, map, data, k, show) {
  const S = 1; // 1 пиксель = 1 м
  const img = ctx.createImageData(GRID_W, GRID_H);
  for (let i = 0; i < map.length; i++) {
    const l = map[i];
    let c;
    if (l === 0) c = [232, 238, 228];
    else if (l > 0) { const t = Math.min(1, l / 4); c = [60 - 30 * t, 90 - 40 * t, 60 - 30 * t]; }
    else { const t = Math.min(1, -l / 3); c = [232 + 20 * t, 238 + 14 * t, 228 + 22 * t]; }
    img.data.set([c[0], c[1], c[2], 255], i * 4);
  }
  const off = document.createElement('canvas');
  off.width = GRID_W; off.height = GRID_H;
  off.getContext('2d').putImageData(img, 0, 0);
  ctx.imageSmoothingEnabled = false;
  ctx.drawImage(off, 0, 0, GRID_W * CELL_SIZE * S, GRID_H * CELL_SIZE * S);
  const line = (pts, color, w, dash) => {
    ctx.strokeStyle = color; ctx.lineWidth = w; ctx.setLineDash(dash || []);
    ctx.beginPath(); pts.slice(0, k + 1).forEach((p, i) => (i ? ctx.lineTo(p[0], p[1]) : ctx.moveTo(p[0], p[1]))); ctx.stroke(); ctx.setLineDash([]);
  };
  if (show.truth) line(data.truth, '#1d3325', 1.5, [5, 4]);
  if (show.odom) line(data.odom, '#c8553d', 2);
  line(data.slam, '#3d9a5b', 3);
  if (show.objects)
    MARKERS.forEach((o) => {
      ctx.fillStyle = o.color; ctx.beginPath(); ctx.arc(o.x, o.y, 7, 0, 7); ctx.fill();
      ctx.strokeStyle = '#fff'; ctx.lineWidth = 2; ctx.stroke();
      ctx.fillStyle = '#1d3325'; ctx.font = '700 11px Golos Text, sans-serif'; ctx.fillText(o.name, o.x + 10, o.y + 4);
    });
  // текущий скан
  const p = data.slam[k];
  ctx.strokeStyle = 'rgba(58,124,165,0.35)'; ctx.lineWidth = 1;
  data.scans[k].forEach((r) => {
    if (!r.hit) return;
    const a = p[2] + r.a;
    ctx.beginPath(); ctx.moveTo(p[0], p[1]); ctx.lineTo(p[0] + r.d * Math.cos(a), p[1] + r.d * Math.sin(a)); ctx.stroke();
  });
  paintDrone(ctx, p[0], p[1], p[2]);
}

function paint3d(ctx, map, data, k) {
  ctx.fillStyle = '#f4f9f1';
  ctx.fillRect(0, 0, MAP_W, MAP_H);
  const iso = (x, y, z) => [320 + (x - y) * 0.62, 70 + (x + y) * 0.31 - z * 2.2];
  // плоскость участка
  ctx.fillStyle = '#dcebc9';
  ctx.beginPath(); [[0, 0], [MAP_W, 0], [MAP_W, MAP_H], [0, MAP_H]].forEach((q, i) => { const [a, b] = iso(q[0] * 0.62, q[1] * 0.62, 0); i ? ctx.lineTo(a, b) : ctx.moveTo(a, b); }); ctx.fill();
  const cells = [];
  for (let y = 0; y < GRID_H; y += 2)
    for (let x = 0; x < GRID_W; x += 2) {
      if (map[y * GRID_W + x] > 0.8 || map[y * GRID_W + x + 1] > 0.8 || map[(y + 1) * GRID_W + x] > 0.8) {
        const o = hazardAt(x * CELL_SIZE + 2, y * CELL_SIZE + 2, 4);
        cells.push([x * CELL_SIZE, y * CELL_SIZE, o ? HAZARD_HEIGHT[o.name] || 6 : 8, o ? o.color : '#6b7f6e']);
      }
    }
  cells.sort((a, b) => a[0] + a[1] - (b[0] + b[1]));
  for (const [x0, y0, h, col] of cells) {
    const s = 0.62, x = x0 * s, y = y0 * s, w = 4 * s;
    const top = [iso(x, y, h), iso(x + w, y, h), iso(x + w, y + w, h), iso(x, y + w, h)];
    const right = [iso(x + w, y, 0), iso(x + w, y + w, 0), iso(x + w, y + w, h), iso(x + w, y, h)];
    const left = [iso(x, y + w, 0), iso(x + w, y + w, 0), iso(x + w, y + w, h), iso(x, y + w, h)];
    for (const [poly, shade] of [[left, 0.7], [right, 0.85], [top, 1]]) {
      ctx.fillStyle = col; ctx.globalAlpha = shade;
      ctx.beginPath(); poly.forEach((q, i) => (i ? ctx.lineTo(...q) : ctx.moveTo(...q))); ctx.fill();
    }
    ctx.globalAlpha = 1;
  }
  // траектория дрона на высоте 20 м
  ctx.strokeStyle = '#3d9a5b'; ctx.lineWidth = 2.5;
  ctx.beginPath(); data.slam.slice(0, k + 1).forEach((p, i) => { const q = iso(p[0] * 0.62, p[1] * 0.62, 20); i ? ctx.lineTo(...q) : ctx.moveTo(...q); }); ctx.stroke();
  const p = data.slam[k], q = iso(p[0] * 0.62, p[1] * 0.62, 20);
  ctx.strokeStyle = 'rgba(29,51,37,0.4)'; ctx.setLineDash([3, 3]);
  const g = iso(p[0] * 0.62, p[1] * 0.62, 0);
  ctx.beginPath(); ctx.moveTo(...q); ctx.lineTo(...g); ctx.stroke(); ctx.setLineDash([]);
  paintDrone(ctx, q[0], q[1], 0);
  ctx.fillStyle = '#456352'; ctx.font = '700 12px Golos Text, sans-serif';
  ctx.fillText('3D-вид: высота объектов по данным классификации, траектория на H = 20 м', 14, MAP_H - 14);
}

export default function Stage5() {
  const [drift, setDrift] = useState(1);
  const [data, setData] = useState(null);
  const [k, setK] = useState(0);
  const [play, setPlay] = useState(false);
  const [view, setView] = useState('2d');
  const [show, setShow] = useState({ truth: true, odom: true, objects: true });
  const cv = useRef(null);

  useEffect(() => {
    setData(null);
    const id = setTimeout(() => {
      const d = runMapping({ drift });
      setData(d);
      setK(d.truth.length - 1);
    }, 30);
    return () => clearTimeout(id);
  }, [drift]);

  useEffect(() => {
    if (!play || !data) return;
    const id = setInterval(() => setK((v) => (v + 6 >= data.truth.length ? (setPlay(false), data.truth.length - 1) : v + 6)), 60);
    return () => clearInterval(id);
  }, [play, data]);

  const map = useMemo(() => (data ? replayMap(data.slam, data.scans, k) : null), [data, k]);
  useEffect(() => {
    const c = cv.current;
    if (!c || !data || !map) return;
    const ctx = c.getContext('2d');
    if (view === '2d') paint2d(ctx, map, data, k, show); else paint3d(ctx, map, data, k);
  }, [map, data, k, view, show]);

  const err = data ? data.truth.map((t, i) => [i, Math.hypot(data.odom[i][0] - t[0], data.odom[i][1] - t[1]), Math.hypot(data.slam[i][0] - t[0], data.slam[i][1] - t[1])]) : [];
  const known = map ? map.filter((v) => v !== 0).length / map.length : 0;
  const occ = map ? map.filter((v) => v > 0.8).length : 0;

  return (
    <>
      <PageHead
        href="/stage-5"
        lead="Картирование окружающей среды: дрон облетает участок, лидар/стереокамера даёт 90 лучей дальности за оборот, а алгоритм SLAM одновременно строит карту занятости и уточняет собственное положение. На карту наносятся объекты этапа 4 и траектория дрона."
        chips={[{ text: 'SLAM (scan matching)', tone: 'green' }, { text: 'Сетка занятости log-odds', tone: 'amber' }, '2D / 3D карта', `Разрешение ${CELL_SIZE} м`]}
      />
      <Section title="Выполняемые задачи">
        <Checklist items={['Применение алгоритма SLAM: прогноз по одометрии + корреляционное сопоставление скана с картой', 'Создание 2D-карты занятости и 3D-вида (высоты объектов по классам)', 'Вставка объектов на карту: найденные объекты и дрон с траекторией']} />
      </Section>
      <Section title="Построение карты" sub="Тёмные клетки - занято (препятствие), светлые - свободно, серые - не исследовано. Пунктир - истинный путь, красный - одометрия без SLAM, зелёный - оценка SLAM.">
        <div className="toolbar">
          <Switcher options={[['2d', '2D-карта'], ['3d', '3D-вид']]} value={view} set={setView} />
          <Range label="Дрейф одометрии (IMU)" value={drift} set={setDrift} min={1} max={2.5} step={0.5} unit="x" digits={1} />
          {data && <Range label="Шаг полёта" value={k} set={(v) => { setPlay(false); setK(v); }} min={0} max={data.truth.length - 1} />}
          <button className="button solid" disabled={!data} onClick={() => { if (k >= (data?.truth.length ?? 1) - 1) setK(0); setPlay((p) => !p); }}>{play ? 'Пауза' : 'Облёт'}</button>
        </div>
        {view === '2d' && (
          <div className="toolbar">
            {[['truth', 'истинный путь'], ['odom', 'одометрия'], ['objects', 'объекты этапа 4']].map(([key, l]) => (
              <label key={key} className="inline fs-sm" style={{ fontWeight: 700 }}><input type="checkbox" checked={show[key]} onChange={(e) => setShow({ ...show, [key]: e.target.checked })} /> {l}</label>
            ))}
          </div>
        )}
        <div className="cols-wide">
          <div style={{ position: 'relative' }}>
            <canvas ref={cv} width={MAP_W} height={MAP_H} className="surface" />
            {!data && <div style={{ position: 'absolute', inset: 0, display: 'grid', placeItems: 'center' }} className="dim">Вычисление SLAM...</div>}
          </div>
          <div>
            <div className="cols-2" style={{ gap: 10 }}>
              <Stat k="Ошибка одометрии (ATE)" v={data ? `${fx(data.ateOdom, 1)} м` : '...'} tone="bad" />
              <Stat k="Ошибка SLAM (ATE)" v={data ? `${fx(data.ateSlam, 1)} м` : '...'} tone="good" d={data ? `в ${fx(data.ateOdom / data.ateSlam, 1)} раза точнее` : null} />
              <Stat k="Исследовано" v={`${fx(known * 100, 0)} %`} d="клеток карты" />
              <Stat k="Занятых клеток" v={occ} d={`${fx((occ * CELL_SIZE * CELL_SIZE) / 1e4, 2)} га препятствий`} />
            </div>
            {data && (
              <LinePlot h={200} w={420} xTitle="шаг (3 м)" yTitle="ошибка, м" lines={[
                { title: 'одометрия', pts: err.map((e) => [e[0], e[1]]), tint: '#c8553d' },
                { title: 'SLAM', pts: err.map((e) => [e[0], e[2]]), tint: '#3d9a5b', lw: 2.4 },
              ]} />
            )}
          </div>
        </div>
      </Section>
      <div className="cols-2">
        <Section title="Как работает SLAM">
          <ol className="fs-sm" style={{ paddingLeft: 18, margin: 0 }}>
            <li><b>Прогноз позы</b> по одометрии (IMU + скорость): x̂ₖ = f(xₖ₋₁, uₖ). Ошибка масштаба 3 % и смещение гироскопа накапливаются.</li>
            <li><b>Сопоставление скана с картой:</b> перебор малых сдвигов (±2 м, ±1,5°), выбирается поза с максимальной суммой log-odds в точках отражений.</li>
            <li><b>Обновление карты</b> по модели датчика: клетки вдоль луча - «свободно» (-0,35), в точке отражения - «занято» (+2,25).</li>
            <li><b>Замыкание петли:</b> при возврате к началу маршрута скан совпадает с ранней, точной частью карты - ошибка резко падает (видно на графике в конце облёта).</li>
          </ol>
        </Section>
        <Section title="Слои итоговой карты">
          <div className="tbl">
            <table className="data-tbl">
              <thead><tr><th>Слой</th><th>Источник</th></tr></thead>
              <tbody>
                <tr><td>Сетка занятости 320 x 224</td><td>лидар + SLAM</td></tr>
                <tr><td>Препятствия с высотой</td><td>SLAM + классы YOLOv8</td></tr>
                {HAZARDS.map((o) => <tr key={o.name}><td className="fs-sm">{o.name}</td><td className="fs-sm">высота {HAZARD_HEIGHT[o.name]} м</td></tr>)}
                <tr><td>Объекты (точки)</td><td>этап 4, координаты WGS-84</td></tr>
                <tr><td>Траектория дрона</td><td>оценка SLAM / EKF</td></tr>
              </tbody>
            </table>
          </div>
        </Section>
      </div>
      <Section title="Программная реализация (Python)">
        <Listing file="stage5_slam.py" code={`
import numpy as np

CELL_SIZE, L_OCC, L_FREE, L_MAX = 2.0, 2.25, -0.35, 6.0
grid = np.zeros((224, 320), np.float32)                 # log-odds

def update_cells(grid, pose, scan):
    x0, y0, th = pose
    for ang, dist, hit in scan:
        a = th + ang
        for s in np.arange(0, dist, CELL_SIZE):               # свободные клетки вдоль луча
            i, j = int((y0 + s*np.sin(a)) / CELL_SIZE), int((x0 + s*np.cos(a)) / CELL_SIZE)
            grid[i, j] = max(-L_MAX, grid[i, j] + L_FREE)
        if hit:                                         # клетка отражения
            i, j = int((y0 + dist*np.sin(a)) / CELL_SIZE), int((x0 + dist*np.cos(a)) / CELL_SIZE)
            grid[i, j] = min(L_MAX, grid[i, j] + L_OCC)

def match(grid, guess, scan):
    """Корреляционное сопоставление скана с картой (Hector/Karto)"""
    best, best_s = guess, -np.inf
    for da in np.radians([-1.5, -0.75, -0.37, 0, 0.37, 0.75, 1.5]):
        for dx in np.arange(-2, 2.5, 0.5):
            for dy in np.arange(-2, 2.5, 0.5):
                cand = guess + np.array([dx, dy, da])
                s = score(grid, cand, scan) - 0.02 * (dx*dx + dy*dy)
                if s > best_s: best, best_s = cand, s
    return best

pose = start_pose
for odom_delta, scan in zip(odometry, lidar_scans):
    pose = match(grid, motion_model(pose, odom_delta), scan)
    update_cells(grid, pose, scan)
    trajectory.append(pose)
# экспорт: GeoTIFF сетки + GeoJSON объектов и траектории
`} />
      </Section>
      <Section soft title="Анализ результатов">
        <p>Без SLAM ошибка одометрии растёт неограниченно (десятки метров за облёт 1,5 км), и карта «размазывается». Сопоставление скана с картой удерживает ошибку в пределах 10-15 м, а при возврате к началу маршрута (замыкание петли) она падает до 1-3 м. Чем больше дрейф IMU, тем заметнее выигрыш SLAM. Полученная карта с объектами этапа 4 используется для перепланирования маршрута (этап 2) и принятия решений (этап 7).</p>
      </Section>
      <StepNav href="/stage-5" />
    </>
  );
}
