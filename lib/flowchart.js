// Программа по блок-схеме (рис. 2): цикл обработки кадров + контур CNN-LSTM-EKF.
import { seeded, meanOf, stdev, fitPoly, mMul, mT, mAdd, mSub, mInv, identity, rms } from './numeric';
import { offsetToLatLon } from './geodesy';
import { SITE } from './sitemap';

export const STEP_TEXT = {
  start: 'Запуск потока с камеры',
  grab: 'Получение кадра с камеры',
  check: 'Кадр не получен?',
  cont: 'continue',
  detect: 'Обнаружение объектов (detect)',
  texture: 'Проверка аномалий текстуры',
  gps: 'Получение координат GPS (get_gps_coords)',
  found: 'Обнаружены объекты или аномалии?',
  msg: 'Формирование сообщения',
  send: 'Отправка сообщения',
  control: 'Управление объектом',
  analysis: 'Анализ нейросетью CNN-LSTM-EKF',
  decide: 'Принятие решений на основе ИИ',
  adaptive: 'Адаптивное управление БПЛА',
  feedback: 'Обратная связь',
  adapt2: 'Адаптивное управление',
};

const CLASSES = ['автомобиль', 'человек', 'скот', 'опора ЛЭП', 'техника'];

// Генерация потока кадров (имитация камеры БПЛА над полем)
export function cameraFrames(n = 36, seed = 21) {
  const r = seeded(seed);
  const frames = [];
  for (let k = 0; k < n; k++) {
    const t = k * 0.5;
    const drone = { x: 60 + 14 * t, y: 120 + 70 * Math.sin(t / 5), alt: 60 };
    const dropped = k > 0 && r() < 0.08;
    const objs = [];
    if (!dropped && r() < 0.28) {
      objs.push({ cls: CLASSES[Math.floor(r() * CLASSES.length)], conf: 0.55 + 0.4 * r(), px: [Math.round(r.range(80, 560)), Math.round(r.range(60, 420))] });
    }
    // текстурные признаки кадра (энтропия, контраст GLCM) - аномалия при резком отклонении
    const anomaly = !dropped && r() < 0.18;
    const entropy = anomaly ? 6.1 + r.gauss() * 0.15 - 1.4 : 6.1 + r.gauss() * 0.15;
    const contrast = anomaly ? 42 + 25 + r.gauss() * 4 : 42 + r.gauss() * 4;
    frames.push({ id: k, t, drone, dropped, objs, entropy, contrast });
  }
  return frames;
}

// Пересчёт пикселя кадра в GPS (камера надир, FOV 84°, кадр 640x480)
export function pixelToGeo(px, drone, { W = 640, H = 480, fov = 84 } = {}) {
  const gsd = (2 * drone.alt * Math.tan(((fov / 2) * Math.PI) / 180)) / W; // м/пиксель
  const dx = (px[0] - W / 2) * gsd, dy = -(px[1] - H / 2) * gsd;
  return { ...offsetToLatLon(drone.x + dx, drone.y + dy, SITE), gsd, local: [drone.x + dx, drone.y + dy] };
}

// Полный прогон блок-схемы; возвращает трассу блоков и журнал
export function executeChart(frames, { zThr = 3 } = {}) {
  const trace = [{ b: 'start', frame: null }];
  const log = [{ frame: -1, t: 0, lvl: 'info', text: 'cv2.VideoCapture(0) - поток камеры запущен, 640x480 @ 2 Гц' }];
  // калибровка по эталонному участку поля (5 кадров до начала миссии)
  const hist = { e: [5.9, 6.3, 6.0, 6.25, 6.05], c: [37, 47, 40, 45, 41] };
  const counters = { frames: 0, dropped: 0, objects: 0, anomalies: 0, messages: 0, controlIters: 0 };
  const control = [];
  for (const f of frames) {
    trace.push({ b: 'grab', frame: f.id }, { b: 'check', frame: f.id });
    counters.frames++;
    if (f.dropped) {
      counters.dropped++;
      trace.push({ b: 'cont', frame: f.id });
      log.push({ frame: f.id, t: f.t, lvl: 'warn', text: `кадр #${f.id}: ret == False, continue` });
      continue;
    }
    trace.push({ b: 'detect', frame: f.id }, { b: 'texture', frame: f.id }, { b: 'gps', frame: f.id });
    // z-оценка текстуры относительно скользящей статистики
    let anomaly = false;
    {
      const ze = Math.abs(f.entropy - meanOf(hist.e)) / (stdev(hist.e) || 1);
      const zc = Math.abs(f.contrast - meanOf(hist.c)) / (stdev(hist.c) || 1);
      anomaly = Math.max(ze, zc) > zThr;
    }
    if (!anomaly) { hist.e.push(f.entropy); hist.c.push(f.contrast); }
    const gps = offsetToLatLon(f.drone.x, f.drone.y, SITE);
    trace.push({ b: 'found', frame: f.id });
    if (!f.objs.length && !anomaly) continue;
    trace.push({ b: 'msg', frame: f.id });
    if (anomaly) counters.anomalies++;
    if (!f.objs.length) {
      counters.messages++;
      trace.push({ b: 'send', frame: f.id });
      log.push({ frame: f.id, t: f.t, lvl: 'anom', text: `кадр #${f.id}: аномалия текстуры (энтропия ${f.entropy.toFixed(2)}, контраст ${f.contrast.toFixed(1)}) в точке ${gps.lat.toFixed(6)}, ${gps.lon.toFixed(6)}, сообщение отправлено` });
      continue;
    }
    counters.objects += f.objs.length;
    const o = f.objs[0];
    const g = pixelToGeo(o.px, f.drone);
    log.push({ frame: f.id, t: f.t, lvl: 'obj', text: `кадр #${f.id}: ${o.cls} (conf ${o.conf.toFixed(2)}) в точке ${g.lat.toFixed(6)}, ${g.lon.toFixed(6)}, управление объектом` });
    trace.push({ b: 'control', frame: f.id });
    // контур адаптивного управления: БПЛА выходит в точку над объектом
    let err = Math.hypot(g.local[0] - f.drone.x, g.local[1] - f.drone.y);
    let kp = 0.45;
    const errs = [err];
    for (let it = 0; it < 8 && err > 1; it++) {
      trace.push({ b: 'analysis', frame: f.id }, { b: 'decide', frame: f.id }, { b: 'adaptive', frame: f.id }, { b: 'feedback', frame: f.id }, { b: 'adapt2', frame: f.id });
      counters.controlIters++;
      const prev = err;
      err = err * (1 - kp) + 0.15;
      kp = Math.min(0.85, kp + 0.08 * (err / prev)); // адаптация коэффициента по обратной связи
      errs.push(err);
    }
    control.push({ frame: f.id, cls: o.cls, errs });
    log.push({ frame: f.id, t: f.t, lvl: 'ok', text: `  контур CNN-LSTM-EKF: ${errs.length - 1} итер., ошибка уменьшена с ${errs[0].toFixed(1)} до ${err.toFixed(2)} м` });
  }
  return { trace, log, counters, control };
}

// ---------- Гибрид CNN-LSTM + EKF для оценки траектории ----------
export function flightTrack(n = 160, dt = 0.5, seed = 3) {
  const r = seeded(seed);
  const truth = [], gps = [];
  for (let k = 0; k < n; k++) {
    const t = k * dt;
    const x = 200 + 150 * Math.sin(t / 12), y = 140 + 90 * Math.sin(t / 6);
    truth.push([x, y]);
    const lost = k > 60 && k < 72; // зона пропадания GPS (помехи от ЛЭП)
    const spike = r() < 0.04 ? 14 : 0;
    gps.push(lost ? null : [x + 3 * r.gauss() + spike * r.gauss(), y + 3 * r.gauss() + spike * r.gauss()]);
  }
  return { truth, gps, dt };
}

// «CNN-LSTM» в браузере: облегчённая модель-заменитель - оценивает курс и скорость
// по окну из последних w оценок положения (полиномиальная аппроксимация 2-й степени).
// В Python-версии вместо неё используется обученная сеть CNN-LSTM (см. код).
export function surrogateForecast(history, dt, w = 20) {
  const h = history.slice(-w);
  if (h.length < 4) return null;
  const ts = h.map((_, i) => i * dt);
  const cx = fitPoly(ts, h.map((p) => p[0]), 2), cy = fitPoly(ts, h.map((p) => p[1]), 2);
  const T = ts[ts.length - 1];
  const vx = cx[1] + 2 * cx[2] * T, vy = cy[1] + 2 * cy[2] * T;
  return { theta: Math.atan2(vy, vx), v: Math.hypot(vx, vy), next: [cx[0] + cx[1] * (T + dt) + cx[2] * (T + dt) ** 2, cy[0] + cy[1] * (T + dt) + cy[2] * (T + dt) ** 2] };
}

export function fuseTrack({ gps, dt }, { hybrid = true, q = 1, rGps = 9, gate = true, w = 20 } = {}) {
  const first = gps.find(Boolean);
  let x = [first[0], first[1], 0, 10];
  let P = [[25, 0, 0, 0], [0, 25, 0, 0], [0, 0, 1, 0], [0, 0, 0, 25]];
  const Q = [[q, 0, 0, 0], [0, q, 0, 0], [0, 0, 0.05 * q, 0], [0, 0, 0, 4 * q]];
  let rejected = 0, streak = 0;
  const est = [], nnOut = [], hist = [];
  for (const z of gps) {
    // прогноз: модель «унициклa» (нелинейная) + якобиан F
    const [px, py, th, v] = x;
    x = [px + v * Math.cos(th) * dt, py + v * Math.sin(th) * dt, th, v];
    const F = [
      [1, 0, -v * Math.sin(th) * dt, Math.cos(th) * dt],
      [0, 1, v * Math.cos(th) * dt, Math.sin(th) * dt],
      [0, 0, 1, 0],
      [0, 0, 0, 1],
    ];
    P = mAdd(mMul(mMul(F, P), mT(F)), Q);
    // коррекция
    const nn = hybrid ? surrogateForecast(hist, dt, w) : null;
    // стробирование выбросов GPS по расстоянию Махаланобиса (χ², 2 ст. свободы, p = 0.999)
    let useGps = !!z;
    if (z && gate) {
      const ix = z[0] - x[0], iy = z[1] - x[1];
      const S2 = mInv([[P[0][0] + rGps, P[0][1]], [P[1][0], P[1][1] + rGps]]);
      const d2 = ix * (S2[0][0] * ix + S2[0][1] * iy) + iy * (S2[1][0] * ix + S2[1][1] * iy);
      if (d2 > 13.8 && streak < 2) { useGps = false; rejected++; streak++; } else streak = 0;
    }
    nnOut.push(nn ? nn.next : null);
    // гибридный режим: при потере / отбраковке GPS прогноз движения даёт нейросеть
    // (обученная модель динамики) вместо модели «постоянная скорость»
    if (nn && !useGps) {
      x = [nn.next[0], nn.next[1], nn.theta, nn.v];
    }
    let Hm = [], zv = [], Rd = [], hx = [];
    if (useGps) { Hm.push([1, 0, 0, 0], [0, 1, 0, 0]); zv.push(z[0], z[1]); Rd.push(rGps, rGps); hx.push(x[0], x[1]); }
    if (Hm.length) {
      const R = Rd.map((v, i) => Rd.map((_, j) => (i === j ? v : 0)));
      const S = mAdd(mMul(mMul(Hm, P), mT(Hm)), R);
      const K = mMul(mMul(P, mT(Hm)), mInv(S));
      const y = zv.map((v, i) => [v - hx[i]]);
      const dx = mMul(K, y).map((r) => r[0]);
      x = x.map((v, i) => v + dx[i]);
      P = mMul(mSub(identity(4), mMul(K, Hm)), P);
    }
    hist.push([x[0], x[1]]); // окно нейросети формируется из отфильтрованных оценок
    est.push([x[0], x[1]]);
  }
  return { est, nnOut, rejected };
}

export function trackRms(truth, arr, mask = null) {
  const idx = arr.map((p, i) => (p && (!mask || mask[i]) ? i : -1)).filter((i) => i >= 0);
  const ex = idx.map((i) => Math.hypot(arr[i][0] - truth[i][0], arr[i][1] - truth[i][1]));
  return { rmse: Math.sqrt(meanOf(ex.map((e) => e * e))), max: Math.max(...ex), n: idx.length };
}

export { rms };
