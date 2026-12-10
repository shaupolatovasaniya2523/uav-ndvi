// Упрощённый 2D SLAM: лидарные сканы + корреляционное сопоставление скана с картой
// (подход Hector/Karto SLAM) и сетка занятости в логарифмических шансах (log-odds).
import { seeded } from './numeric';
import { hazardAt, MAP_W, MAP_H } from './terrain';

export const CELL_SIZE = 2; // м на клетку карты
export const GRID_W = MAP_W / CELL_SIZE, GRID_H = MAP_H / CELL_SIZE;
const RAYS = 90, RANGE = 120;
const L_OCC = 0.9, L_FREE = -0.35, L_MAX = 6;

export const SURVEY_LOOP = [[40, 410], [40, 44], [330, 44], [330, 150], [318, 420], [40, 412], [40, 230]];

function route(step = 3) {
  const pts = [];
  for (let i = 1; i < SURVEY_LOOP.length; i++) {
    const [x1, y1] = SURVEY_LOOP[i - 1], [x2, y2] = SURVEY_LOOP[i];
    const n = Math.ceil(Math.hypot(x2 - x1, y2 - y1) / step);
    for (let k = 0; k < n; k++) pts.push([x1 + ((x2 - x1) * k) / n, y1 + ((y2 - y1) * k) / n]);
  }
  pts.push(SURVEY_LOOP[SURVEY_LOOP.length - 1]);
  return pts.map((p, i) => {
    const q = pts[Math.min(pts.length - 1, i + 1)], o = pts[Math.max(0, i - 1)];
    return [p[0], p[1], Math.atan2(q[1] - o[1], q[0] - o[0])];
  });
}

function scan(pose, r) {
  const out = [];
  for (let k = 0; k < RAYS; k++) {
    const a = pose[2] + (k / RAYS) * 2 * Math.PI;
    let d = 1, hit = false;
    for (; d <= RANGE; d += 1) {
      const x = pose[0] + d * Math.cos(a), y = pose[1] + d * Math.sin(a);
      // границы участка - лесополосы по периметру, они тоже видны лидару
      if (x < 0 || y < 0 || x >= MAP_W || y >= MAP_H || hazardAt(x, y)) { hit = true; break; }
    }
    // измерение в системе дрона: угол относительно курса, дальность
    out.push({ a: (k / RAYS) * 2 * Math.PI, d: hit ? d + 0.3 * r.gauss() : RANGE, hit });
  }
  return out;
}

export function updateCells(map, pose, sc) {
  for (const ray of sc) {
    const a = pose[2] + ray.a;
    const n = Math.floor(ray.d / CELL_SIZE);
    for (let s = 0; s < n; s++) {
      const x = Math.floor((pose[0] + s * CELL_SIZE * Math.cos(a)) / CELL_SIZE), y = Math.floor((pose[1] + s * CELL_SIZE * Math.sin(a)) / CELL_SIZE);
      if (x < 0 || y < 0 || x >= GRID_W || y >= GRID_H) break;
      const i = y * GRID_W + x;
      map[i] = Math.max(-L_MAX, map[i] + L_FREE);
    }
    if (ray.hit) {
      const x = Math.floor((pose[0] + ray.d * Math.cos(a)) / CELL_SIZE), y = Math.floor((pose[1] + ray.d * Math.sin(a)) / CELL_SIZE);
      if (x >= 0 && y >= 0 && x < GRID_W && y < GRID_H) map[y * GRID_W + x] = Math.min(L_MAX, map[y * GRID_W + x] + L_OCC * 2.5);
    }
  }
}

function score(map, pose, sc) {
  let s = 0;
  for (const ray of sc) {
    if (!ray.hit) continue;
    const a = pose[2] + ray.a;
    const x = Math.floor((pose[0] + ray.d * Math.cos(a)) / CELL_SIZE), y = Math.floor((pose[1] + ray.d * Math.sin(a)) / CELL_SIZE);
    if (x >= 0 && y >= 0 && x < GRID_W && y < GRID_H) s += map[y * GRID_W + x];
  }
  return s;
}

export function runMapping({ drift = 1, seed = 2 } = {}) {
  const r = seeded(seed);
  const truth = route();
  const scans = truth.map((p) => scan(p, r));
  // одометрия: приращения с шумом, смещением курса и ошибкой масштаба
  const odom = [truth[0].slice()];
  const slam = [truth[0].slice()];
  const map = new Float32Array(GRID_W * GRID_H);
  updateCells(map, slam[0], scans[0]);
  let matched = 0;
  for (let i = 1; i < truth.length; i++) {
    const dx = truth[i][0] - truth[i - 1][0], dy = truth[i][1] - truth[i - 1][1];
    const dth = Math.atan2(Math.sin(truth[i][2] - truth[i - 1][2]), Math.cos(truth[i][2] - truth[i - 1][2]));
    const dist = Math.hypot(dx, dy) * (1 + 0.03 * drift) + 0.15 * r.gauss();
    const turn = dth + drift * (0.0008 + 0.003 * r.gauss());
    const rel = Math.atan2(dy, dx) - truth[i - 1][2];
    const step = (p) => [p[0] + dist * Math.cos(p[2] + rel), p[1] + dist * Math.sin(p[2] + rel), p[2] + turn];
    odom.push(step(odom[i - 1]));
    // SLAM: прогноз по одометрии + уточнение позы сопоставлением скана с картой
    const guess = step(slam[i - 1]);
    let best = guess, bs = -Infinity;
    const hits = scans[i].filter((s) => s.hit).length;
    if (hits >= 4) {
      for (const da of [-0.026, -0.013, -0.0065, 0, 0.0065, 0.013, 0.026])
        for (let ox = -2; ox <= 2; ox += 0.5)
          for (let oy = -2; oy <= 2; oy += 0.5) {
            const cand = [guess[0] + ox, guess[1] + oy, guess[2] + da];
            const sc = score(map, cand, scans[i]) - 0.02 * (ox * ox + oy * oy);
            if (sc > bs) { bs = sc; best = cand; }
          }
      matched++;
    }
    slam.push(best);
    updateCells(map, best, scans[i]);
  }
  const ate = (est) => Math.sqrt(est.reduce((s, p, i) => s + (p[0] - truth[i][0]) ** 2 + (p[1] - truth[i][1]) ** 2, 0) / est.length);
  return { truth, odom, slam, scans, map, matched, ateOdom: ate(odom), ateSlam: ate(slam) };
}

export function replayMap(poses, scans, upto) {
  const map = new Float32Array(GRID_W * GRID_H);
  for (let i = 0; i <= upto && i < poses.length; i++) updateCells(map, poses[i], scans[i]);
  return map;
}
