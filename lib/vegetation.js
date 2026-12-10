// Расчёт NDVI, синтетический мультиспектральный снимок, признаки фитостресса.
import { seeded, bound, meanOf, stdev } from './numeric';

// Нормализованный разностный вегетационный индекс по отражению в каналах NIR и Red
export function ndviValue(nir, red) {
  const sum = nir + red;
  return sum > 0 || sum < 0 ? (nir - red) / sum : 0;
}

// Синтетический снимок мультиспектральной камеры (каналы NIR и Red, коэффициенты отражения 0..1)
export function simulateBands(W = 240, H = 160, { seed = 11, stress = 0.5 } = {}) {
  const rnd = seeded(seed);
  const size = W * H;
  const nir = new Float32Array(size), red = new Float32Array(size);
  // очаги угнетения посевов: центр, радиус влияния, сила
  const spots = [];
  const spotCount = 2 + Math.round(stress * 5);
  while (spots.length < spotCount) {
    spots.push({ cx: W * rnd.range(0.1, 0.9), cy: H * rnd.range(0.15, 0.9), rad: rnd.range(10, 26) * (0.6 + stress), power: rnd.range(0.5, 1) });
  }
  const ditch = Math.round(H * 0.08);
  for (let i = 0; i < size; i++) {
    const x = i % W, y = (i - x) / W;
    const fromDitch = Math.abs(y - ditch);
    if (fromDitch < 3) { // вода в канаве: отражение в NIR ниже, чем в Red, индекс отрицательный
      nir[i] = 0.03 + 0.01 * rnd(); red[i] = 0.06 + 0.01 * rnd();
    } else if (fromDitch < 6 || x % 80 < 3) { // межи и полевые дороги (открытая почва)
      nir[i] = 0.24 + 0.03 * rnd(); red[i] = 0.18 + 0.02 * rnd();
    } else {
      const rows = 0.5 + 0.5 * Math.sin(0.9 * x + 0.135 * y); // рядки посева
      let vigor = 0.82 + 0.1 * rows + 0.05 * rnd.gauss();
      for (const sp of spots) {
        const d2 = (x - sp.cx) * (x - sp.cx) + (y - sp.cy) * (y - sp.cy);
        vigor -= 0.7 * sp.power * Math.exp(-d2 / (2 * sp.rad * sp.rad));
      }
      vigor = bound(vigor, 0.05, 1);
      nir[i] = bound(0.2 + 0.3 * vigor + 0.015 * rnd.gauss(), 0.01, 1);
      red[i] = bound(0.16 - 0.1 * vigor + 0.008 * rnd.gauss(), 0.01, 1);
    }
  }
  return { W, H, nir, red };
}

export function bandsToNdvi({ W, H, nir, red }) {
  const out = new Float32Array(W * H);
  for (let i = 0; i < out.length; i++) out[i] = ndviValue(nir[i], red[i]);
  return out;
}

// Оценка NDVI по обычному RGB-снимку (нет канала NIR):
// нормированный индекс избыточной зелени ExG = (2G - R - B)/(R + G + B),
// линейно приведённый к шкале NDVI. Это приближение, а не измерение.
export const EXG_CALIB = { a: 0.12, b: 2.0 };
export function rgbToNdvi(data, W, H) {
  const out = new Float32Array(W * H);
  for (let i = 0; i < W * H; i++) {
    const R = data[4 * i], G = data[4 * i + 1], B = data[4 * i + 2];
    const s = R + G + B || 1;
    const exg = (2 * G - R - B) / s;
    out[i] = bound(EXG_CALIB.a + EXG_CALIB.b * exg, -1, 1);
  }
  return out;
}

// Описательная статистика за один проход (алгоритм Уэлфорда)
export function summarize(values) {
  let n = 0, avg = 0, m2 = 0, min = values[0], max = values[0];
  for (const v of values) {
    n += 1;
    const delta = v - avg;
    avg += delta / n;
    m2 += delta * (v - avg);
    min = Math.min(min, v);
    max = Math.max(max, v);
  }
  return { min, max, mean: avg, std: Math.sqrt(m2 / (n || 1)) };
}

export function binCounts(arr, bins = 24, lo = -0.2, hi = 1) {
  const h = new Array(bins).fill(0);
  for (const v of arr) h[bound(Math.floor(((v - lo) / (hi - lo)) * bins), 0, bins - 1)]++;
  return h.map((c, i) => ({ x: lo + ((i + 0.5) * (hi - lo)) / bins, c }));
}

// Цветовая шкала NDVI: коричневый -> жёлтый -> светло-зелёный -> тёмно-зелёный
const PAL_STOPS = [
  [-0.2, [70, 90, 160]], [0.05, [150, 110, 70]], [0.2, [205, 160, 80]], [0.35, [235, 215, 100]],
  [0.5, [150, 200, 90]], [0.65, [60, 150, 70]], [0.85, [20, 95, 50]],
];
export function ndviPalette(v) {
  if (v <= PAL_STOPS[0][0]) return PAL_STOPS[0][1];
  for (let k = 1; k < PAL_STOPS.length; k++) {
    if (v <= PAL_STOPS[k][0]) {
      const [a, ca] = PAL_STOPS[k - 1], [b, cb] = PAL_STOPS[k];
      const t = (v - a) / (b - a);
      return ca.map((c, j) => Math.round(c + (cb[j] - c) * t));
    }
  }
  return PAL_STOPS[PAL_STOPS.length - 1][1];
}
export const PALETTE_STOPS = PAL_STOPS;

// Признаки зоны: среднее, СКО, доля «низких» пикселей.
// Пиксели с NDVI < 0.2 (вода, почва меж и дорог) в расчёт не берутся; если таких больше 60 % - зона «не посев» (null)
export const BARE_LIMIT = 0.2;
export function zoneStats(nd, W, H, gx, gy, x0, y0, low) {
  const zw = Math.floor(W / gx), zh = Math.floor(H / gy);
  const vals = [];
  let total = 0;
  for (let y = y0 * zh; y < (y0 + 1) * zh; y++)
    for (let x = x0 * zw; x < (x0 + 1) * zw; x++) {
      total++;
      const v = nd[y * W + x];
      if (v >= BARE_LIMIT) vals.push(v);
    }
  if (vals.length < 0.4 * total) return null;
  return [meanOf(vals), stdev(vals), vals.filter((v) => v < low).length / vals.length];
}

// Обучающая выборка экспертной разметки зон поля (синтетическая):
// класс 0 - «здоров», 1 - «умеренный стресс», 2 - «сильный стресс»
export const STRESS_LABELS = ['здоров', 'умеренный стресс', 'сильный стресс'];
export function expertZones(n = 360, seed = 5) {
  const r = seeded(seed);
  const X = [], y = [];
  const prof = [
    { m: 0.6, s: 0.05, sd: 0.05, low: 0.04 },
    { m: 0.47, s: 0.05, sd: 0.08, low: 0.25 },
    { m: 0.3, s: 0.07, sd: 0.1, low: 0.7 },
  ];
  for (let i = 0; i < n; i++) {
    const c = i % 3, p = prof[c];
    X.push([
      bound(p.m + p.s * r.gauss(), -0.1, 0.9),
      bound(p.sd + 0.02 * r.gauss(), 0.005, 0.3),
      bound(p.low + 0.1 * r.gauss(), 0, 1),
    ]);
    y.push(STRESS_LABELS[c]);
  }
  return { X, y };
}

// Типовые спектральные кривые отражения (иллюстративная модель): здоровая и угнетённая растительность
export function leafSpectrum(wl, stressed = false) {
  const bump = (center, width) => Math.exp(-0.5 * ((wl - center) / width) ** 2);
  // «красный край»: логистический переход от видимого диапазона к плато NIR
  const redEdge = 1 / (1 + Math.exp(((stressed ? 705 : 715) - wl) / 14));
  const visible = stressed ? 0.06 + 0.07 * bump(560, 40) + 0.05 * bump(640, 40) : 0.035 + 0.075 * bump(550, 30);
  return visible + ((stressed ? 0.3 : 0.5) - visible) * redEdge;
}
