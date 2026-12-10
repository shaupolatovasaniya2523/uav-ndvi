// Модульные тесты, которые выполняются прямо в браузере на странице «Программа».
import { ndviValue, simulateBands, bandsToNdvi, summarize, expertZones } from './vegetation';
import { llhToLocal, localToLlh, llhToXyz, xyzToLlh, sphereDistance, utmFromLatLon } from './geodesy';
import { gridSearch } from './planner';
import { inferRisk, chooseAction } from './fuzzyRisk';
import { growTree, classifyTree, shareCorrect } from './trees';
import { kfConstVel, seeded, rms, fitPoly } from './numeric';
import { cameraFrames, executeChart, flightTrack, fuseTrack, trackRms, pixelToGeo } from './flowchart';

const near = (a, b, eps) => Math.abs(a - b) <= eps;

export const CHECKS = [
  {
    name: 'NDVI: формула (NIR - Red)/(NIR + Red)',
    run: () => {
      const v = ndviValue(0.5, 0.08);
      return { ok: near(v, 0.42 / 0.58, 1e-9) && ndviValue(0.03, 0.06) < 0, info: `NDVI(0.50, 0.08) = ${v.toFixed(4)}; вода < 0` };
    },
  },
  {
    name: 'NDVI: значения в диапазоне [-1; 1]',
    run: () => {
      const s = summarize(bandsToNdvi(simulateBands()));
      return { ok: s.min >= -1 && s.max <= 1, info: `min ${s.min.toFixed(3)}, max ${s.max.toFixed(3)}, среднее ${s.mean.toFixed(3)}` };
    },
  },
  {
    name: 'Геодезия: прямой и обратный пересчёт WGS-84 и ECEF',
    run: () => {
      const e = llhToXyz(54.8421, 69.2847, 138);
      const g = xyzToLlh(e.x, e.y, e.z);
      return { ok: near(g.lat, 54.8421, 1e-8) && near(g.lon, 69.2847, 1e-8) && near(g.h, 138, 1e-3), info: `Δh = ${(g.h - 138).toExponential(2)} м` };
    },
  },
  {
    name: 'Геодезия: пересчёт ENU и WGS-84, сравнение с гаверсинусом',
    run: () => {
      const ref = { lat: 54.8421, lon: 69.2847, h: 138 };
      const p = localToLlh(300, 400, 0, ref);
      const back = llhToLocal(p.lat, p.lon, p.h, ref);
      const d = sphereDistance(ref.lat, ref.lon, p.lat, p.lon);
      return { ok: near(back.e, 300, 1e-4) && near(back.n, 400, 1e-4) && near(d, 500, 1.5), info: `гаверсинус: ${d.toFixed(2)} м (ожидалось 500)` };
    },
  },
  {
    name: 'UTM: зона и порядок координат',
    run: () => {
      const u = utmFromLatLon(54.8421, 69.2847);
      return { ok: u.zone === 42 && u.easting > 160000 && u.easting < 840000 && u.northing > 6.0e6 && u.northing < 6.15e6, info: `зона ${u.zone}${u.hemi}: E ${u.easting.toFixed(1)}, N ${u.northing.toFixed(1)}` };
    },
  },
  {
    name: 'A*: путь существует и обходит препятствие',
    run: () => {
      const g = Array.from({ length: 10 }, (_, y) => Array.from({ length: 10 }, (_, x) => (x === 5 && y < 8 ? 1 : 0)));
      const r = gridSearch(g, [0, 0], [9, 0]);
      const okPath = r.path.length > 0 && r.path.every(([x, y]) => !g[y][x]);
      return { ok: okPath, info: `длина ${r.cost.toFixed(2)} клеток, раскрыто ${r.expanded} узлов` };
    },
  },
  {
    name: 'A* против Дейкстры: одинаковая стоимость, меньше раскрытых узлов',
    run: () => {
      const g = Array.from({ length: 30 }, () => new Array(30).fill(0));
      const a = gridSearch(g, [0, 0], [29, 20]), d = gridSearch(g, [0, 0], [29, 20], { heuristic: 'zero' });
      return { ok: near(a.cost, d.cost, 1e-9) && a.expanded < d.expanded, info: `A*: ${a.expanded} узлов, Дейкстра: ${d.expanded}` };
    },
  },
  {
    name: 'Фильтр Калмана снижает ошибку GPS',
    run: () => {
      const r = seeded(4);
      const truth = Array.from({ length: 200 }, (_, i) => 2 * i * 0.1 + 5 * Math.sin(i / 20));
      const z = truth.map((v) => v + 3 * r.gauss());
      const f = kfConstVel(z, 0.1, 2, 9);
      const a = rms(z, truth), b = rms(f, truth);
      return { ok: b < a, info: `RMSE: измерения ${a.toFixed(2)} м, после фильтра ${b.toFixed(2)} м` };
    },
  },
  {
    name: 'Полиномиальная регрессия восстанавливает коэффициенты',
    run: () => {
      const x = Array.from({ length: 30 }, (_, i) => i / 3);
      const c = fitPoly(x, x.map((v) => 2 - 0.5 * v + 0.25 * v * v), 2);
      return { ok: near(c[0], 2, 1e-6) && near(c[1], -0.5, 1e-6) && near(c[2], 0.25, 1e-6), info: `c = [${c.map((v) => v.toFixed(3)).join(', ')}]` };
    },
  },
  {
    name: 'Нечёткая логика Мамдани: в опасной ситуации выбирается RTL или облёт',
    run: () => {
      const safe = inferRisk({ battery: 90, obstacle: 55, wind: 2 }).crisp;
      const bad = inferRisk({ battery: 15, obstacle: 4, wind: 15 }).crisp;
      return { ok: safe < 30 && bad > 75 && chooseAction(bad).code === 'RTL', info: `риск: ${safe.toFixed(1)} (низкий) / ${bad.toFixed(1)} (${chooseAction(bad).code})` };
    },
  },
  {
    name: 'Дерево решений классифицирует фитостресс (точность > 85 %)',
    run: () => {
      const tr = expertZones(360, 5), te = expertZones(150, 77);
      const t = growTree(tr.X, tr.y, { maxDepth: 4 });
      const acc = shareCorrect(te.y, te.X.map((x) => classifyTree(t, x)));
      return { ok: acc > 0.85, info: `точность на тестовой выборке ${(acc * 100).toFixed(1)} %` };
    },
  },
  {
    name: 'Блок-схема: пропущенный кадр даёт continue, объект запускает контур управления',
    run: () => {
      const res = executeChart(cameraFrames());
      const c = res.counters;
      const conts = res.trace.filter((s) => s.b === 'cont').length;
      return { ok: conts === c.dropped && c.objects > 0 && c.controlIters > 0, info: `кадров ${c.frames}, пропущено ${c.dropped}, объектов ${c.objects}, аномалий ${c.anomalies}` };
    },
  },
  {
    name: 'Пиксель центра кадра совпадает с координатами БПЛА',
    run: () => {
      const d = { x: 100, y: 50, alt: 60 };
      const g = pixelToGeo([320, 240], d);
      return { ok: near(g.local[0], 100, 1e-9) && near(g.local[1], 50, 1e-9), info: `GSD = ${(g.gsd * 100).toFixed(1)} см/пикс при H = 60 м` };
    },
  },
  {
    name: 'Гибрид CNN-LSTM + EKF точнее «сырого» GPS',
    run: () => {
      const tr = flightTrack();
      const h = fuseTrack(tr, { hybrid: true });
      const mask = tr.gps.map(Boolean);
      const e1 = trackRms(tr.truth, tr.gps), e2 = trackRms(tr.truth, h.est, mask);
      return { ok: e2.rmse < e1.rmse, info: `RMSE: GPS ${e1.rmse.toFixed(2)} м, у гибрида ${e2.rmse.toFixed(2)} м` };
    },
  },
];

export function runChecks() {
  return CHECKS.map((t) => {
    const t0 = typeof performance !== 'undefined' ? performance.now() : Date.now();
    let res;
    try {
      res = t.run();
    } catch (e) {
      res = { ok: false, info: 'Исключение: ' + e.message };
    }
    const t1 = typeof performance !== 'undefined' ? performance.now() : Date.now();
    return { name: t.name, ...res, ms: t1 - t0 };
  });
}
