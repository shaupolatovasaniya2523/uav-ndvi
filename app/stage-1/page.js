'use client';
import { useState, useRef, useMemo, useEffect } from 'react';
import { PageHead, Section, Checklist, Stat, Range, Switcher, Listing, StepNav } from '@/components/Kit';
import { LinePlot } from '@/components/Plot';
import { seeded, kfConstVel, rms, fitPoly, evalPoly, rSquared, pegasosSvm, meanOf, stdev, fx, bound } from '@/lib/numeric';

// ---------- A. Обработка изображений (аналоги функций OpenCV) ----------
const IW = 260, IH = 170;
function testFrame() {
  const r = seeded(3), img = new Float32Array(IW * IH);
  for (let y = 0; y < IH; y++)
    for (let x = 0; x < IW; x++) {
      const rows = 0.55 + 0.18 * Math.sin(x * 0.55 + y * 0.08);
      const patch = Math.exp(-((x - 180) ** 2 + (y - 60) ** 2) / 900) * 0.3;
      const road = Math.abs(y - 0.35 * x - 95) < 5 ? 0.35 : 0;
      img[y * IW + x] = bound(rows - patch + road + 0.03 * r.gauss(), 0, 1);
    }
  return img;
}
function corrupt(src, kind, level, seed = 8) {
  const r = seeded(seed);
  return src.map((v) => {
    if (kind === 'gauss') return bound(v + level * r.gauss(), 0, 1);
    const u = r();
    return u < level / 2 ? 0 : u < level ? 1 : v;
  });
}
const at = (img, x, y) => img[bound(y, 0, IH - 1) * IW + bound(x, 0, IW - 1)];

// Усреднение в окне 3x3 (аналог cv2.blur) через интегральное изображение
function boxBlur(src) {
  const S = new Float64Array((IW + 1) * (IH + 1));
  for (let y = 1; y <= IH; y++) {
    let rowSum = 0;
    for (let x = 1; x <= IW; x++) {
      rowSum += src[(y - 1) * IW + (x - 1)];
      S[y * (IW + 1) + x] = S[(y - 1) * (IW + 1) + x] + rowSum;
    }
  }
  const out = new Float32Array(src.length);
  for (let y = 0; y < IH; y++)
    for (let x = 0; x < IW; x++) {
      const x0 = Math.max(0, x - 1), x1 = Math.min(IW, x + 2), y0 = Math.max(0, y - 1), y1 = Math.min(IH, y + 2);
      const sum = S[y1 * (IW + 1) + x1] - S[y0 * (IW + 1) + x1] - S[y1 * (IW + 1) + x0] + S[y0 * (IW + 1) + x0];
      out[y * IW + x] = sum / ((x1 - x0) * (y1 - y0));
    }
  return out;
}

// Гауссово размытие 5x5 (sigma = 1.05) двумя одномерными проходами
const GAUSS_1D = (() => {
  const w = [-2, -1, 0, 1, 2].map((d) => Math.exp(-(d * d) / 2.2));
  const total = w.reduce((p, q) => p + q, 0);
  return w.map((v) => v / total);
})();
function gaussianBlur(src) {
  const tmp = new Float32Array(src.length), out = new Float32Array(src.length);
  for (let y = 0; y < IH; y++)
    for (let x = 0; x < IW; x++) tmp[y * IW + x] = GAUSS_1D.reduce((acc, w, k) => acc + w * at(src, x + k - 2, y), 0);
  for (let y = 0; y < IH; y++)
    for (let x = 0; x < IW; x++) out[y * IW + x] = GAUSS_1D.reduce((acc, w, k) => acc + w * at(tmp, x, y + k - 2), 0);
  return out;
}

// Медианный фильтр 3x3 (аналог cv2.medianBlur)
function medianBlur(src) {
  const out = new Float32Array(src.length);
  const win = [];
  for (let y = 0; y < IH; y++)
    for (let x = 0; x < IW; x++) {
      win.length = 0;
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) win.push(at(src, x + dx, y + dy));
      win.sort((p, q) => p - q);
      out[y * IW + x] = win[4];
    }
  return out;
}

const FILTERS = {
  raw: { title: 'исходный кадр', run: (img) => img },
  box: { title: 'cv2.blur 3x3', run: boxBlur },
  gaussian: { title: 'cv2.GaussianBlur 5x5', run: gaussianBlur },
  median: { title: 'cv2.medianBlur 3', run: medianBlur },
};

function histEq(src) {
  const q = Array.from(src, (v) => Math.round(bound(v, 0, 1) * 255));
  const h = new Array(256).fill(0);
  q.forEach((v) => h[v]++);
  let c = 0;
  const cdf = h.map((v) => (c += v));
  const c0 = cdf.find((v) => v > 0);
  return Float32Array.from(q, (v) => (cdf[v] - c0) / (src.length - c0 || 1));
}
const peakSnr = (a, b) => {
  let s = 0;
  for (let i = 0; i < a.length; i++) s += (a[i] - b[i]) ** 2;
  return 10 * Math.log10(1 / (s / a.length || 1e-12));
};
function paintGray(canvas, img) {
  if (!canvas) return;
  const ctx = canvas.getContext('2d');
  const id = ctx.createImageData(IW, IH);
  for (let i = 0; i < img.length; i++) {
    const v = bound(img[i], 0, 1);
    id.data[4 * i] = 40 + 170 * v; id.data[4 * i + 1] = 60 + 190 * v; id.data[4 * i + 2] = 35 + 130 * v; id.data[4 * i + 3] = 255;
  }
  ctx.putImageData(id, 0, 0);
}

function FilterDemo() {
  const clean = useMemo(testFrame, []);
  const [noise, setNoise] = useState('sp');
  const [level, setLevel] = useState(0.12);
  const [filter, setFilter] = useState('median');
  const [eq, setEq] = useState(false);
  const noisy = useMemo(() => corrupt(clean, noise, level), [clean, noise, level]);
  const out = useMemo(() => {
    const filtered = FILTERS[filter].run(noisy);
    return eq ? histEq(filtered) : filtered;
  }, [noisy, filter, eq]);
  const refNoisy = useRef(null), refResult = useRef(null);
  useEffect(() => {
    paintGray(refNoisy.current, noisy);
    paintGray(refResult.current, out);
  }, [noisy, out]);
  const scores = useMemo(() => Object.fromEntries(Object.entries(FILTERS).map(([key, f]) => [key, peakSnr(f.run(noisy), clean)])), [noisy, clean]);
  const best = Object.keys(scores).reduce((p, q) => (scores[q] > scores[p] ? q : p));
  return (
    <>
      <div className="toolbar">
        <div className="inp">Тип шума<Switcher options={[['sp', 'Импульсный («соль-перец»)'], ['gauss', 'Гауссов']]} value={noise} set={setNoise} /></div>
        <Range label="Уровень шума" value={level} set={setLevel} min={0.02} max={0.3} step={0.01} digits={2} />
      </div>
      <div className="toolbar">
        <div className="inp">Фильтр<Switcher options={Object.entries(FILTERS).map(([key, f]) => [key, f.title.replace('cv2.', '')])} value={filter} set={setFilter} /></div>
        <label className="inline fs-sm" style={{ fontWeight: 700 }}><input type="checkbox" checked={eq} onChange={(e) => setEq(e.target.checked)} /> выравнивание гистограммы (cv2.equalizeHist)</label>
      </div>
      <div className="cols-2">
        <div><canvas ref={refNoisy} width={IW} height={IH} className="surface" /><div className="fs-sm dim">Кадр с шумом (PSNR {fx(scores.raw, 1)} дБ)</div></div>
        <div><canvas ref={refResult} width={IW} height={IH} className="surface" /><div className="fs-sm dim">После обработки {!eq && `(PSNR ${fx(peakSnr(out, clean), 1)} дБ)`}</div></div>
      </div>
      <div className="cols-4" style={{ marginTop: 12 }}>
        {Object.entries(scores).map(([k, v]) => <Stat key={k} k={FILTERS[k].title} v={`${fx(v, 1)} дБ`} tone={k === best ? 'good' : ''} d={k === best ? 'лучший результат' : null} />)}
      </div>
      <p className="fs-sm" style={{ marginTop: 10 }}>
        <b>Вывод:</b> для импульсного шума (битые пиксели при передаче видео) лучше всего работает медианный фильтр - он удаляет выбросы и сохраняет границы полей; для гауссова шума сенсора выигрывают сглаживающие фильтры. PSNR (пиковое отношение сигнал/шум) считается относительно чистого кадра.
      </p>
    </>
  );
}

// ---------- B. Фильтрация и коррекция GPS ----------
// В реальном времени доступны только прошлые измерения, поэтому окна фильтров - «скользящие назад»
const trailAvg = (a, w) => a.map((_, i) => meanOf(a.slice(Math.max(0, i - w + 1), i + 1)));
const trailMed = (a, w) => a.map((_, i) => {
  const s = a.slice(Math.max(0, i - w + 1), i + 1).sort((p, q) => p - q);
  return s[Math.floor(s.length / 2)];
});
function GnssDemo() {
  const [sigma, setSigma] = useState(3);
  const [outl, setOutl] = useState(4);
  const [win, setWin] = useState(5);
  const data = useMemo(() => {
    const r = seeded(17), n = 300, dt = 0.1;
    const t = Array.from({ length: n }, (_, i) => i * dt);
    const truth = t.map((s) => 6 * s + 12 * Math.sin(s / 3));
    const meas = truth.map((v) => v + sigma * r.gauss() + (r() < outl / 100 ? (r() < 0.5 ? -1 : 1) * r.range(15, 30) : 0));
    // коррекция ошибок: правило 3σ относительно медианного тренда (замена выбросов)
    const med = trailMed(meas, 9);
    const res = meas.map((v, i) => v - med[i]);
    const s = 1.4826 * [...res].map(Math.abs).sort((a, b) => a - b)[Math.floor(n / 2)];
    const corrected = meas.map((v, i) => (Math.abs(res[i]) > 3 * s ? med[i] : v));
    const nOut = meas.filter((v, i) => Math.abs(res[i]) > 3 * s).length;
    const ma = trailAvg(corrected, win), md = trailMed(meas, win), kf = kfConstVel(corrected, dt, 20, sigma * sigma);
    return { t, truth, meas, ma, md, kf, nOut, err: { meas: rms(meas, truth), ma: rms(ma, truth), md: rms(md, truth), kf: rms(kf, truth) } };
  }, [sigma, outl, win]);
  const z = (a) => a.map((v, i) => [data.t[i], v]);
  return (
    <>
      <div className="toolbar">
        <Range label="Шум GPS, σ" value={sigma} set={setSigma} min={0.5} max={8} step={0.5} unit=" м" />
        <Range label="Доля выбросов" value={outl} set={setOutl} min={0} max={12} unit=" %" />
        <Range label="Окно фильтра" value={win} set={setWin} min={3} max={25} step={2} unit=" отсч." />
      </div>
      <LinePlot
        h={270}
        xTitle="время, с"
        yTitle="координата East, м"
        lines={[
          { title: 'Измерения GPS', pts: z(data.meas), dots: true, tint: '#c8553d', size: 1.8, alpha: 0.5 },
          { title: 'Истинная траектория', pts: z(data.truth), tint: '#1d3325', lw: 1.5, pattern: '5 4' },
          { title: 'Скользящее среднее', pts: z(data.ma), tint: '#d99a2b', lw: 1.6 },
          { title: 'Фильтр Калмана', pts: z(data.kf), tint: '#3d9a5b', lw: 2.4 },
        ]}
      />
      <div className="cols-4" style={{ marginTop: 12 }}>
        <Stat k="RMSE «сырой» GPS" v={`${fx(data.err.meas)} м`} tone="bad" />
        <Stat k="Скользящее среднее" v={`${fx(data.err.ma)} м`} tone="warn" />
        <Stat k="Медианный фильтр" v={`${fx(data.err.md)} м`} tone="warn" />
        <Stat k="Калман + 3σ-коррекция" v={`${fx(data.err.kf)} м`} tone="good" d={`исправлено выбросов: ${data.nOut}`} />
      </div>
    </>
  );
}

// ---------- C. Нормализация ----------
const SAMPLE_ROWS = [
  ['Высота, м', [58.2, 61.0, 60.4, 59.1, 62.7, 57.9]],
  ['Скорость, м/с', [7.8, 8.4, 9.1, 6.9, 8.0, 7.5]],
  ['HDOP', [0.9, 1.1, 2.8, 0.8, 1.4, 1.0]],
  ['Напряжение АКБ, В', [16.4, 16.1, 15.9, 15.6, 15.4, 15.1]],
  ['Отражение NIR', [0.46, 0.44, 0.31, 0.47, 0.39, 0.45]],
];
function ScaleDemo() {
  const [mode, setMode] = useState('minmax');
  const rows = SAMPLE_ROWS.map(([name, v]) => {
    const lo = Math.min(...v), hi = Math.max(...v), m = meanOf(v), s = stdev(v);
    return [name, v, v.map((x) => (mode === 'minmax' ? (x - lo) / (hi - lo) : (x - m) / s))];
  });
  return (
    <>
      <div className="toolbar"><Switcher options={[['minmax', 'Min-Max: (x - min)/(max - min)'], ['z', 'Z-score: (x - μ)/σ']]} value={mode} set={setMode} /></div>
      <div className="tbl">
        <table className="data-tbl">
          <thead><tr><th>Признак</th>{[1, 2, 3, 4, 5, 6].map((i) => <th key={i} className="rnum">#{i}</th>)}</tr></thead>
          <tbody>
            {rows.map(([name, raw, nv]) => (
              <tr key={name}>
                <td><b>{name}</b></td>
                {raw.map((x, i) => (
                  <td key={i} className="rnum">
                    <span className="dim">{x}</span><br /><b style={{ color: nv[i] < (mode === 'minmax' ? 0.2 : -1) ? '#c8553d' : '#2f7d48' }}>{fx(nv[i], 2)}</b>
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="fs-sm" style={{ marginTop: 10 }}>Признаки разной природы (метры, вольты, безразмерные коэффициенты) приводятся к общей шкале - без этого SVM и нейросеть «перевешивают» признаки с большими числами. Min-Max используется для входов CNN, Z-score - для SVM и регрессии.</p>
    </>
  );
}

// ---------- D. ML: SVM + полиномиальная регрессия ----------
function LearnDemo() {
  const svm = useMemo(() => {
    const r = seeded(12), X = [], y = [];
    for (let i = 0; i < 160; i++) {
      const good = r() < 0.6;
      const hdop = good ? r.range(0.6, 1.8) + 0.2 * r.gauss() : r.range(1.6, 4.5);
      const sats = good ? Math.round(r.range(9, 16)) : Math.round(r.range(4, 10));
      X.push([hdop, sats]);
      y.push(good ? 1 : -1);
    }
    const mu = [meanOf(X.map((x) => x[0])), meanOf(X.map((x) => x[1]))], sd = [stdev(X.map((x) => x[0])), stdev(X.map((x) => x[1]))];
    const Xn = X.map((x) => [(x[0] - mu[0]) / sd[0], (x[1] - mu[1]) / sd[1]]);
    const model = pegasosSvm(Xn, y, { reg: 0.02, passes: 80 });
    const acc = Xn.filter((x, i) => model.predict(x) === y[i]).length / X.length;
    // граница w0*(h-mu0)/sd0 + w1*(s-mu1)/sd1 + b = 0 -> s(h)
    const line = [0.4, 4.8].map((h) => [h, mu[1] - (sd[1] / model.w[1]) * (model.w[0] * (h - mu[0]) / sd[0] + model.b)]);
    return { X, y, acc, line };
  }, []);
  const [deg, setDeg] = useState(2);
  const bat = useMemo(() => {
    const r = seeded(31);
    const t = Array.from({ length: 40 }, (_, i) => i * 0.5); // минуты полёта
    const v = t.map((m) => 16.8 - 0.035 * m - 0.0016 * m * m + 0.05 * r.gauss());
    const c = fitPoly(t, v, deg);
    const fit = t.map((m) => evalPoly(c, m));
    let tEnd = null;
    for (let m = 0; m < 60; m += 0.1) if (evalPoly(c, m) < 14.0) { tEnd = m; break; }
    return { t, v, c, fit, score: rSquared(v, fit), tEnd };
  }, [deg]);
  return (
    <div className="cols-2">
      <div>
        <h3>SVM: отбраковка недостоверных GPS-фиксов</h3>
        <LinePlot
          h={250}
          xTitle="HDOP"
          yTitle="число спутников"
          yLo={3}
          yHi={17}
          xLo={0.4}
          xHi={4.8}
          lines={[
            { title: 'надёжный фикс', pts: svm.X.filter((_, i) => svm.y[i] === 1), dots: true, tint: '#3d9a5b' },
            { title: 'недостоверный', pts: svm.X.filter((_, i) => svm.y[i] === -1), dots: true, tint: '#c8553d' },
            { title: 'граница SVM', pts: svm.line, tint: '#1d3325', pattern: '6 4' },
          ]}
        />
        <p className="fs-sm">Линейный SVM (обучение методом Pegasos) по признакам HDOP и числу спутников. Точность на выборке: <b>{fx(svm.acc * 100, 1)} %</b>. Фиксы ниже границы не подаются в фильтр Калмана.</p>
      </div>
      <div>
        <h3>Регрессия: прогноз разряда аккумулятора</h3>
        <div className="toolbar"><Range label="Степень полинома" value={deg} set={setDeg} min={1} max={4} /></div>
        <LinePlot
          h={210}
          xTitle="время полёта, мин"
          yTitle="напряжение, В"
          lines={[
            { title: 'телеметрия', pts: bat.t.map((m, i) => [m, bat.v[i]]), dots: true, tint: '#3a7ca5' },
            { title: `полином ${deg}-й степени`, pts: bat.t.map((m, i) => [m, bat.fit[i]]), tint: '#d99a2b', lw: 2.4 },
          ]}
        />
        <p className="fs-sm">R² = <b>{fx(bat.score, 4)}</b>. Прогноз достижения порога 14,0 В (резерв на посадку): <b>{bat.tEnd ? `${fx(bat.tEnd, 1)} мин` : 'за пределами 60 мин'}</b>. Линейная модель (1-я степень) недооценивает ускорение разряда к концу полёта, 2-я степень - оптимальна, 4-я начинает подстраиваться под шум.</p>
      </div>
    </div>
  );
}

const SRC = `
import cv2, numpy as np, pandas as pd
from sklearn.svm import SVC
from sklearn.preprocessing import MinMaxScaler, StandardScaler
from filterpy.kalman import KalmanFilter

# 1. Сбор: видеопоток и телеметрия
cap = cv2.VideoCapture("rtsp://192.168.0.10:8554/cam")
log = pd.read_csv("flight_log.csv")          # t, lat, lon, alt, hdop, sats, vbat

# 2. Обработка изображений
ok, frame = cap.read()
gray  = cv2.cvtColor(frame, cv2.COLOR_BGR2GRAY)
clean = cv2.medianBlur(gray, 3)              # импульсный шум
clean = cv2.GaussianBlur(clean, (5, 5), 1.1)  # шум сенсора
clean = cv2.equalizeHist(clean)              # контраст

# 3. Коррекция ошибок GPS: SVM-отбраковка + правило 3σ
svm = SVC(kernel="linear").fit(StandardScaler().fit_transform(train[["hdop", "sats"]]), train["ok"])
log = log[svm.predict(StandardScaler().fit_transform(log[["hdop", "sats"]])) == 1]
med = log["east"].rolling(9, center=True).median()
bad = (log["east"] - med).abs() > 3 * 1.4826 * (log["east"] - med).abs().median()
log.loc[bad, "east"] = med[bad]

# 4. Фильтр Калмана (модель «постоянная скорость»)
kf = KalmanFilter(dim_x=2, dim_z=1)
kf.F = np.array([[1, 0.1], [0, 1]]); kf.H = np.array([[1, 0]]); kf.R *= 9
east_f = []
for z in log["east"]:
    kf.predict(); kf.update(z); east_f.append(kf.x[0, 0])

# 5. Нормализация признаков
X = MinMaxScaler().fit_transform(log[["alt", "speed", "hdop", "vbat"]])
`;

export default function Stage1() {
  return (
    <>
      <PageHead
        href="/stage-1"
        lead="Первый этап формирует надёжную основу для всех алгоритмов ИИ: данные с камер и датчиков собираются, очищаются от шума, корректируются и приводятся к единой шкале. Здесь же выбран программный стек проекта."
        chips={[{ text: 'OpenCV', tone: 'green' }, { text: 'Фильтр Калмана', tone: 'green' }, { text: 'ML: регрессия, SVM', tone: 'amber' }, 'Датасеты VisDrone, EuroSAT']}
      />
      <div className="cols-wide">
        <Section title="Выполняемые задачи">
          <Checklist items={['Сбор данных с камер и датчиков (видеопоток, GPS 10 Гц, IMU, АКБ)', 'Применение датасетов: VisDrone, DOTA, EuroSAT, полётный лог', 'Удаление шума (фильтрация): медианный, гауссов, Калман', 'Нормализация данных: Min-Max и Z-score', 'Обработка изображений (OpenCV)', 'Коррекция данных GPS и ошибок (SVM + правило 3σ)']} />
        </Section>
        <Section title="Программное обеспечение">
          <div className="tbl">
            <table className="data-tbl">
              <tbody>
                {[['Python 3.11', 'основной язык обработки'], ['OpenCV 4.x', 'кадры, фильтры, гистограммы'], ['NumPy / Pandas', 'массивы и телеметрия'], ['scikit-learn', 'SVM, регрессия, деревья'], ['PyTorch + Ultralytics', 'CNN-LSTM, YOLOv8'], ['filterpy / pyproj', 'Калман, геодезия'], ['PX4 SITL + Gazebo', 'симуляция полёта'], ['Next.js (React)', 'это веб-приложение']].map(([a, b]) => (
                  <tr key={a}><td><b>{a}</b></td><td className="dim">{b}</td></tr>
                ))}
              </tbody>
            </table>
          </div>
        </Section>
      </div>
      <Section title="Обработка изображений (OpenCV)" sub="Синтетический кадр пшеничного поля с дорогой и участком угнетения; сравнение фильтров по PSNR.">
        <FilterDemo />
      </Section>
      <Section title="Коррекция данных GPS и удаление шума" sub="Сравнение фильтров реального времени на координате East полётного лога (10 Гц, 30 с).">
        <GnssDemo />
      </Section>
      <Section title="Нормализация данных">
        <ScaleDemo />
      </Section>
      <Section title="Машинное обучение (метод ИИ №1): регрессия и SVM" sub="Прогнозирование параметров и трендов + классификация качества измерений.">
        <LearnDemo />
      </Section>
      <Section title="Программная реализация этапа (Python)">
        <Listing code={SRC} file="stage1_prepare.py" />
      </Section>
      <Section soft title="Анализ результатов">
        <p>Комбинация «отбраковка SVM, правило 3σ и фильтр Калмана» снижает среднеквадратическую ошибку координат примерно в 3-4 раза по сравнению с «сырым» GPS и работает лучше скользящего среднего и медианы: в реальном времени эти фильтры видят только прошлые отсчёты и запаздывают на поворотах, а фильтр Калмана прогнозирует движение по модели скорости. Медианный фильтр - лучший выбор для импульсных помех видеоканала. Полиномиальная регрессия 2-й степени точно описывает разряд АКБ (R² около 0,98) и даёт системе принятия решений (этап 7) прогноз оставшегося времени полёта.</p>
      </Section>
      <StepNav href="/stage-1" />
    </>
  );
}
