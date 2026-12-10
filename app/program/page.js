'use client';
import { useState, useRef, useMemo, useEffect } from 'react';
import { PageHead, Section, Stat, Range, Switcher, Listing, StepNav, Picture } from '@/components/Kit';
import { LinePlot } from '@/components/Plot';
import { STEP_TEXT, cameraFrames, executeChart, flightTrack, fuseTrack, trackRms } from '@/lib/flowchart';
import { runChecks } from '@/lib/selfcheck';
import { fx } from '@/lib/numeric';

// ---------- Блок-схема (рис. 2) ----------
const BW = 230, BH = 40;
const BOXES = {
  start: { x: 150, y: 14, t: 'box' },
  grab: { x: 150, y: 76, t: 'box' },
  check: { x: 150, y: 136, t: 'dia' },
  cont: { x: 8, y: 214, t: 'box', w: 110 },
  detect: { x: 150, y: 222, t: 'box' },
  texture: { x: 150, y: 282, t: 'box' },
  gps: { x: 150, y: 342, t: 'box' },
  found: { x: 150, y: 404, t: 'dia' },
  msg: { x: 150, y: 490, t: 'box' },
  send: { x: 40, y: 572, t: 'box', w: 190 },
  control: { x: 262, y: 572, t: 'box', w: 190 },
  analysis: { x: 610, y: 70, t: 'dia', w: 270 },
  decide: { x: 630, y: 186, t: 'box' },
  adaptive: { x: 630, y: 256, t: 'box' },
  feedback: { x: 630, y: 326, t: 'box' },
  adapt2: { x: 630, y: 396, t: 'box' },
};
const CAPTIONS = { ...STEP_TEXT, check: 'Кадр не получен?', found: 'Объекты или аномалии?', analysis: 'Анализ CNN-LSTM-EKF', gps: 'Координаты GPS (get_gps_coords)', detect: 'Обнаружение объектов (detect)' };
const center = (k) => { const n = BOXES[k]; const w = n.w || BW; return [n.x + w / 2, n.y + (n.t === 'dia' ? 32 : BH / 2)]; };

function ChartView({ active, visits }) {
  const A = (d, label, lx, ly, color = '#5f7d68') => (
    <g>
      <path d={d} fill="none" stroke={color} strokeWidth="1.8" markerEnd="url(#arr)" />
      {label && <text x={lx} y={ly} fontSize="11.5" fontWeight="700" fill="#456352">{label}</text>}
    </g>
  );
  return (
    <svg viewBox="0 0 920 630" className="surface" style={{ background: '#fbfdf9' }}>
      <defs>
        <marker id="arr" viewBox="0 0 8 8" refX="7.5" refY="4" markerWidth="8" markerHeight="8" orient="auto-start-reverse"><path d="M0 0 L8 4 L0 8 Z" fill="#5f7d68" /></marker>
      </defs>
      {A('M265,54 L265,76')}
      {A('M265,116 L265,136')}
      {A('M200,186 L63,214', 'Да', 110, 196)}
      {A('M63,214 L63,96 L150,96')}
      {A('M330,186 L265,222', 'Нет', 300, 210)}
      {A('M265,262 L265,282')}
      {A('M265,322 L265,342')}
      {A('M265,382 L265,404')}
      {A('M380,436 L470,436 L470,96 L380,96', 'Нет', 476, 260)}
      {A('M265,468 L265,490', 'Да', 272, 484)}
      {A('M220,530 L135,572', 'нет объекта', 120, 556)}
      {A('M310,530 L357,572', 'есть объект', 330, 556)}
      {A('M452,592 L560,592 L560,40 L745,40 L745,70', null, 0, 0, '#3a7ca5')}
      {A('M745,134 L745,186', 'Да', 752, 162)}
      {A('M745,226 L745,256')}
      {A('M745,296 L745,326')}
      {A('M745,366 L745,396')}
      {A('M630,416 L590,416 L590,102 L610,102')}
      {A('M860,416 L895,416 L895,346 L860,346')}
      {Object.entries(BOXES).map(([k, n]) => {
        const w = n.w || BW, on = active === k, cnt = visits[k] || 0;
        const fill = on ? '#3d9a5b' : cnt ? '#e6f4e3' : '#ffffff';
        const ink = on ? '#fff' : '#1d3325';
        return (
          <g key={k}>
            {n.t === 'dia' ? (
              <polygon points={`${n.x + w / 2},${n.y} ${n.x + w},${n.y + 32} ${n.x + w / 2},${n.y + 64} ${n.x},${n.y + 32}`} fill={on ? '#d99a2b' : cnt ? '#fbefd6' : '#fff'} stroke={on ? '#b07a14' : '#c7a45a'} strokeWidth="1.8" />
            ) : (
              <rect x={n.x} y={n.y} width={w} height={BH} rx="8" fill={fill} stroke={on ? '#2f7d48' : '#7fb98d'} strokeWidth={on ? 2.5 : 1.5} />
            )}
            <text x={n.x + w / 2} y={n.y + (n.t === 'dia' ? 36 : 25)} fontSize="12.5" fontWeight="700" textAnchor="middle" fill={n.t === 'dia' && on ? '#fff' : ink}>{CAPTIONS[k]}</text>
            {cnt > 0 && (
              <g>
                <circle cx={n.x + w - 2} cy={n.y + 2} r="11" fill="#1d3325" />
                <text x={n.x + w - 2} y={n.y + 6} fontSize="10" fontWeight="800" textAnchor="middle" fill="#fff">{cnt > 99 ? '99+' : cnt}</text>
              </g>
            )}
          </g>
        );
      })}
    </svg>
  );
}

const SRC_MAIN = `
"""Программа по блок-схеме (рис. 2): обработка видеопотока БПЛА"""
import cv2, time, numpy as np
from ultralytics import YOLO
from skimage.feature import graycomatrix, graycoprops
from cnn_lstm_ekf import HybridEstimator
from telemetry import get_gps_coords, send_message, Controller

model     = YOLO("yolov8s_visdrone_rice.pt")
estimator = HybridEstimator("cnn_lstm.pt")
ctrl      = Controller(kp=0.45)
history   = {"entropy": [], "contrast": []}

def texture_features(gray):
    glcm = graycomatrix(gray // 8, [1], [0, np.pi/2], levels=32, normed=True)
    p = glcm.mean(axis=3)[:, :, 0]
    entropy = -np.sum(p * np.log2(p + 1e-12))
    return entropy, graycoprops(glcm, "contrast").mean()

def texture_anomaly(gray, z_thr=3.0):
    e, c = texture_features(gray)
    if len(history["entropy"]) >= 5:
        ze = abs(e - np.mean(history["entropy"])) / (np.std(history["entropy"]) + 1e-6)
        zc = abs(c - np.mean(history["contrast"])) / (np.std(history["contrast"]) + 1e-6)
        if max(ze, zc) > z_thr:
            return True, (e, c)
    history["entropy"].append(e); history["contrast"].append(c)
    return False, (e, c)

cap = cv2.VideoCapture(0)                           # Запуск потока с камеры
while True:
    ret, frame = cap.read()                         # Получение кадра с камеры
    if not ret:                                     # Кадр не получен?
        continue                                    #   Да -> continue
    objects = model.predict(frame, conf=0.35, verbose=False)[0].boxes   # detect
    gray = cv2.cvtColor(frame, cv2.COLOR_BGR2GRAY)
    anomaly, tex = texture_anomaly(gray)            # Проверка аномалий текстуры
    lat, lon, alt = get_gps_coords()                # get_gps_coords

    if len(objects) == 0 and not anomaly:           # Обнаружены объекты или аномалии?
        continue                                    #   Нет -> следующий кадр
    msg = {"time": time.time(), "lat": lat, "lon": lon,      # Формирование сообщения
           "objects": [model.names[int(b.cls)] for b in objects], "texture": tex}
    if len(objects) == 0:
        send_message(msg)                           # Отправка сообщения
        continue

    target = ctrl.object_position(objects[0], lat, lon, alt)  # Управление объектом
    err = ctrl.distance_to(target)
    while err > 1.0:                                # контур адаптивного управления
        state = estimator.step(get_gps_coords())    # Анализ CNN-LSTM-EKF
        cmd   = ctrl.decide(state, target)          # Принятие решений на основе ИИ
        ctrl.apply(cmd)                             # Адаптивное управление БПЛА
        new_err = ctrl.distance_to(target)          # Обратная связь
        ctrl.kp = min(0.85, ctrl.kp + 0.08 * new_err / err)   # Адаптивное управление
        err = new_err
    send_message(msg | {"status": "object reached"})
`;

const SRC_HYBRID = `
"""CNN-LSTM + расширенный фильтр Калмана (EKF)"""
import torch, torch.nn as nn, numpy as np

class CNNLSTM(nn.Module):
    """Вход: окно из 20 положений (x, y). Выход: курс и скорость на следующем шаге"""
    def __init__(self, hidden=64):
        super().__init__()
        self.cnn = nn.Sequential(nn.Conv1d(2, 32, 3, padding=1), nn.ReLU(),
                                 nn.Conv1d(32, 32, 3, padding=1), nn.ReLU())
        self.lstm = nn.LSTM(32, hidden, num_layers=2, batch_first=True)
        self.head = nn.Linear(hidden, 3)            # dx, dy, |v|
    def forward(self, w):                           # w: [B, 20, 2]
        h = self.cnn(w.transpose(1, 2)).transpose(1, 2)
        out, _ = self.lstm(h)
        return self.head(out[:, -1])

class HybridEstimator:
    def __init__(self, weights, dt=0.5):
        self.net = CNNLSTM(); self.net.load_state_dict(torch.load(weights)); self.net.eval()
        self.dt, self.x = dt, np.zeros(4)           # [x, y, курс, скорость]
        self.P, self.Q, self.R = np.eye(4)*25, np.diag([1, 1, .05, 4]), np.eye(2)*9
        self.window = []

    def predict(self):
        x, y, th, v = self.x; dt = self.dt
        self.x = np.array([x + v*np.cos(th)*dt, y + v*np.sin(th)*dt, th, v])
        F = np.array([[1, 0, -v*np.sin(th)*dt, np.cos(th)*dt],
                      [0, 1,  v*np.cos(th)*dt, np.sin(th)*dt],
                      [0, 0, 1, 0], [0, 0, 0, 1]])
        self.P = F @ self.P @ F.T + self.Q

    def step(self, z):
        self.predict()
        ok = z is not None and self.gate(z)          # отбраковка выбросов (χ²)
        if not ok and len(self.window) >= 20:        # нет GPS -> прогноз нейросети
            with torch.no_grad():
                dx, dy, v = self.net(torch.tensor([self.window[-20:]], dtype=torch.float32))[0]
            self.x[:2] = self.window[-1] + np.array([dx, dy]); self.x[2] = np.arctan2(dy, dx); self.x[3] = v
        if ok:
            H = np.array([[1, 0, 0, 0], [0, 1, 0, 0]])
            S = H @ self.P @ H.T + self.R
            K = self.P @ H.T @ np.linalg.inv(S)
            self.x += K @ (np.asarray(z) - H @ self.x)
            self.P = (np.eye(4) - K @ H) @ self.P
        self.window.append(self.x[:2].copy())
        return self.x
`;

const SRC_TESTS = `
"""pytest test_pipeline.py - те же проверки, что выполняются в браузере"""
import numpy as np
from vegetation import ndvi_index
from geodesy import geodetic_to_ecef, ecef_to_geodetic, to_utm
from planner import grid_search
from cnn_lstm_ekf import HybridEstimator

def test_ndvi_formula():
    assert abs(ndvi_index(0.50, 0.08) - 0.42/0.58) < 1e-9
    assert ndvi_index(0.03, 0.06) < 0                      # вода

def test_ecef_roundtrip():
    lat, lon, h = ecef_to_geodetic(*geodetic_to_ecef(54.8421, 69.2847, 138))
    assert abs(lat - 54.8421) < 1e-8 and abs(h - 138) < 1e-3

def test_utm_zone():
    assert to_utm(54.8421, 69.2847)[0] == 42

def test_astar_avoids_obstacle():
    g = np.zeros((10, 10), int); g[:8, 5] = 1
    path = grid_search(g, (0, 0), (9, 0))
    assert path and all(g[y, x] == 0 for x, y in path)

def test_hybrid_better_than_gps(track):
    est = HybridEstimator("cnn_lstm.pt")
    rmse_gps = track.rmse(track.gps); rmse_h = track.rmse([est.step(z) for z in track.gps])
    assert rmse_h < rmse_gps
`;

export default function ProgramPage() {
  const [seed, setSeed] = useState(21);
  const frames = useMemo(() => cameraFrames(36, seed), [seed]);
  const run = useMemo(() => executeChart(frames), [frames]);
  const [idx, setIdx] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [speed, setSpeed] = useState(8);
  const consoleRef = useRef(null);
  const [tests, setTests] = useState(null);
  const [tab, setTab] = useState('main');

  useEffect(() => { setIdx(0); setPlaying(false); }, [run]);
  useEffect(() => {
    if (!playing) return;
    const id = setInterval(() => setIdx((i) => (i + 1 >= run.trace.length ? (setPlaying(false), run.trace.length - 1) : i + 1)), 1000 / speed);
    return () => clearInterval(id);
  }, [playing, speed, run]);
  useEffect(() => { setTests(runChecks()); }, []);

  const cur = run.trace[idx];
  const visits = useMemo(() => {
    const v = {};
    run.trace.slice(0, idx + 1).forEach((s) => (v[s.b] = (v[s.b] || 0) + 1));
    return v;
  }, [run, idx]);
  const curFrame = cur.frame ?? -1;
  const logs = run.log.filter((l) => l.frame <= curFrame);
  useEffect(() => { if (consoleRef.current) consoleRef.current.scrollTop = consoleRef.current.scrollHeight; }, [logs.length]);
  const counters = useMemo(() => {
    const c = { frames: 0, dropped: 0, objects: 0, anomalies: 0, messages: 0 };
    run.trace.slice(0, idx + 1).forEach((s) => {
      if (s.b === 'grab') c.frames++;
      if (s.b === 'cont') c.dropped++;
      if (s.b === 'control') c.objects++;
      if (s.b === 'send') c.messages++;
    });
    c.anomalies = run.log.filter((l) => l.lvl === 'anom' && l.frame <= curFrame).length;
    return c;
  }, [run, idx, curFrame]);
  const fr = frames[curFrame];

  const track = useMemo(() => {
    const tr = flightTrack();
    const ekf = fuseTrack(tr, { hybrid: false }), hyb = fuseTrack(tr, { hybrid: true });
    const mask = tr.gps.map(Boolean), out = tr.gps.map((g) => !g);
    return {
      tr, ekf, hyb,
      e: { gps: trackRms(tr.truth, tr.gps).rmse, ekf: trackRms(tr.truth, ekf.est, mask).rmse, hyb: trackRms(tr.truth, hyb.est, mask).rmse, ekfOut: trackRms(tr.truth, ekf.est, out).rmse, hybOut: trackRms(tr.truth, hyb.est, out).rmse, ekfAll: trackRms(tr.truth, ekf.est).rmse, hybAll: trackRms(tr.truth, hyb.est).rmse },
    };
  }, []);
  const passed = tests ? tests.filter((t) => t.ok).length : 0;

  return (
    <>
      <PageHead
        href="/program"
        kicker="Рисунок 2, программа, результат, тест"
        title="Программа по блок-схеме: обработка видеопотока и адаптивное управление"
        lead="Программа реализует блок-схему рис. 2: цикл получения кадров, обнаружение объектов, проверку аномалий текстуры, привязку к GPS и формирование сообщений; при обнаружении объекта включается контур из четырёх шагов: анализ CNN-LSTM-EKF, решение ИИ, адаптивное управление и обратная связь. Ниже - пошаговое выполнение, результаты и автоматические тесты."
        chips={[{ text: 'Python: OpenCV, YOLOv8, PyTorch', tone: 'green' }, { text: 'CNN-LSTM + EKF', tone: 'amber' }, { text: tests ? `Тесты: ${passed}/${tests.length}` : 'Тесты...', tone: tests && passed === tests.length ? 'green' : 'blue' }]}
      />

      <Section title="Выполнение программы по блок-схеме" sub="Активный блок подсвечен, в кружках - сколько раз блок выполнен. Поток из 36 кадров (2 Гц) над полями пшеницы.">
        <div className="toolbar">
          <button className="button solid" onClick={() => { if (idx >= run.trace.length - 1) setIdx(0); setPlaying((p) => !p); }}>{playing ? 'Пауза' : 'Запуск'}</button>
          <button className="button" onClick={() => { setPlaying(false); setIdx((i) => Math.min(run.trace.length - 1, i + 1)); }}>Следующий шаг</button>
          <button className="button" onClick={() => { setPlaying(false); setIdx(run.trace.length - 1); }}>До конца</button>
          <button className="button" onClick={() => { setPlaying(false); setIdx(0); }}>Сброс</button>
          <Range label="Скорость" value={speed} set={setSpeed} min={1} max={40} unit=" шаг/с" />
          <div className="inp">Поток кадров<Switcher options={[[21, 'поток A'], [13, 'поток B'], [5, 'поток C']]} value={seed} set={setSeed} /></div>
        </div>
        <div className="cols-wide">
          <ChartView active={cur.b} visits={visits} />
          <div>
            <div className="cols-2" style={{ gap: 10, marginBottom: 10 }}>
              <Stat k="Кадр" v={curFrame >= 0 ? `#${curFrame}` : '-'} d={fr ? (fr.dropped ? 'не получен' : fr.objs.length ? `объект: ${fr.objs[0].cls}` : 'обычный') : 'запуск'} />
              <Stat k="Шаг трассы" v={`${idx + 1}/${run.trace.length}`} />
              <div style={{ gridColumn: '1 / -1' }}><Stat k="Текущий блок" v={<span style={{ fontSize: 15 }}>{CAPTIONS[cur.b]}</span>} /></div>
            </div>
            <div className="logbox" ref={consoleRef}>
              {logs.map((l, i) => (
                <div key={i} className={'lv-' + l.lvl}>[{l.t.toFixed(1).padStart(5, ' ')} c] {l.text}</div>
              ))}
              {playing && <div className="neutral">▌</div>}
            </div>
          </div>
        </div>
        <div className="cols-4" style={{ marginTop: 14 }}>
          <Stat k="Кадров обработано" v={counters.frames} d={`пропущено (continue): ${counters.dropped}`} />
          <Stat k="Аномалий текстуры" v={counters.anomalies} tone="warn" />
          <Stat k="Сообщений отправлено" v={counters.messages} />
          <Stat k="Объектов под управлением" v={counters.objects} tone="good" d={`итераций контура: ${run.counters.controlIters}`} />
        </div>
      </Section>

      <Section title="Контур адаптивного управления: сходимость к объекту" sub="Для каждого обнаруженного объекта: расстояние от БПЛА до точки над объектом на каждой итерации цикла (анализ, решение, управление, обратная связь).">
        <LinePlot h={230} xTitle="итерация контура" yTitle="расстояние, м" lines={run.control.map((c, i) => ({ title: `кадр #${c.frame}: ${c.cls}`, pts: c.errs.map((e, k) => [k, e]), lw: 2 }))} marks={[{ at: 1, text: 'порог 1 м', tint: '#3d9a5b' }]} />
      </Section>

      <Section title="Прогнозирование: гибрид CNN-LSTM + EKF" sub="Траектория БПЛА (восьмёрка), GPS с шумом σ = 3 м, редкие выбросы и пропадание сигнала на 6 с (жёлтая полоса).">
        <div className="cols-2">
          <LinePlot h={280} w={520} xTitle="East, м" yTitle="North, м" lines={[
            { title: 'истинная траектория', pts: track.tr.truth, tint: '#1d3325', pattern: '5 4', lw: 1.4 },
            { title: 'GPS', pts: track.tr.gps.filter(Boolean), dots: true, tint: '#c8553d', size: 1.8, alpha: 0.5 },
            { title: 'EKF', pts: track.ekf.est, tint: '#d99a2b', lw: 1.6 },
            { title: 'CNN-LSTM + EKF', pts: track.hyb.est, tint: '#3d9a5b', lw: 2.4 },
          ]} />
          <LinePlot h={280} w={520} xTitle="время, с" yTitle="ошибка положения, м" shade={[{ x0: 61 * 0.5, x1: 71 * 0.5 }]} lines={[
            { title: 'GPS', pts: track.tr.gps.map((g, i) => (g ? [i * 0.5, Math.hypot(g[0] - track.tr.truth[i][0], g[1] - track.tr.truth[i][1])] : [i * 0.5, null])), tint: '#c8553d', lw: 1, alpha: 0.6, gapOver: 0.6 },
            { title: 'EKF', pts: track.ekf.est.map((p, i) => [i * 0.5, Math.hypot(p[0] - track.tr.truth[i][0], p[1] - track.tr.truth[i][1])]), tint: '#d99a2b', lw: 1.6 },
            { title: 'CNN-LSTM + EKF', pts: track.hyb.est.map((p, i) => [i * 0.5, Math.hypot(p[0] - track.tr.truth[i][0], p[1] - track.tr.truth[i][1])]), tint: '#3d9a5b', lw: 2.2 },
          ]} />
        </div>
        <div className="cols-4" style={{ marginTop: 12 }}>
          <Stat k="RMSE «сырого» GPS" v={`${fx(track.e.gps, 2)} м`} tone="bad" />
          <Stat k="EKF (при наличии GPS)" v={`${fx(track.e.ekf, 2)} м`} tone="good" d={`гибрид: ${fx(track.e.hyb, 2)} м`} />
          <Stat k="Потеря GPS: EKF" v={`${fx(track.e.ekfOut, 1)} м`} tone="bad" d="модель «постоянная скорость»" />
          <Stat k="Потеря GPS: гибрид" v={`${fx(track.e.hybOut, 1)} м`} tone="good" d={`в ${fx(track.e.ekfOut / track.e.hybOut, 1)} раза точнее`} />
        </div>
        <p className="fs-sm dim" style={{ marginTop: 10 }}>В браузере роль CNN-LSTM выполняет облегчённая модель-заменитель (аппроксимация окна из 20 оценок положения полиномом 2-й степени), чтобы страница работала без серверного GPU; в Python-версии используется обученная сеть CNN-LSTM (вкладка «cnn_lstm_ekf.py»).</p>
      </Section>

      <Section title="Тестирование" sub="Модульные тесты всех алгоритмов проекта выполняются прямо в браузере при открытии страницы.">
        <div className="toolbar">
          <button className="button solid" onClick={() => setTests(runChecks())}>Запустить тесты заново</button>
          {tests && <span className={'label ' + (passed === tests.length ? 'pos' : 'alert')} style={{ fontSize: 13 }}>Пройдено {passed} из {tests.length}</span>}
        </div>
        <div className="tbl">
          <table className="data-tbl">
            <thead><tr><th>№</th><th>Тест</th><th>Результат</th><th>Детали</th><th className="rnum">Время</th></tr></thead>
            <tbody>
              {(tests || []).map((t, i) => (
                <tr key={i}>
                  <td>{i + 1}</td>
                  <td>{t.name}</td>
                  <td><span className={'label ' + (t.ok ? 'pos' : 'alert')}>{t.ok ? 'PASS' : 'FAIL'}</span></td>
                  <td className="fs-sm">{t.info}</td>
                  <td className="rnum fs-sm">{fx(t.ms, 1)} мс</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Section>

      <Section title="Код программы">
        <div className="toolbar"><Switcher options={[['main', 'main.py - блок-схема'], ['hyb', 'cnn_lstm_ekf.py'], ['test', 'test_pipeline.py']]} value={tab} set={setTab} /></div>
        {tab === 'main' && <Listing file="main.py" code={SRC_MAIN} />}
        {tab === 'hyb' && <Listing file="cnn_lstm_ekf.py" code={SRC_HYBRID} />}
        {tab === 'test' && <Listing file="test_pipeline.py" code={SRC_TESTS} />}
      </Section>

      <div className="cols-2">
        <Section soft title="Анализ решения">
          <p>Программа корректно проходит все ветви блок-схемы: пропущенные кадры возвращают цикл через <code>continue</code>, кадры без событий не создают сообщений, аномалии текстуры (z-оценка энтропии и контраста GLCM &gt; 3) отправляются оператору, а обнаруженные объекты запускают контур адаптивного управления, который за 3-6 итераций выводит БПЛА в точку над объектом с ошибкой менее 1 м.</p>
          <p style={{ marginBottom: 0 }}>EKF снижает ошибку «сырого» GPS и отбраковывает выбросы, а нейросетевой прогноз движения делает оценку устойчивой при потере сигнала - именно в этом преимущество гибридного подхода (метод ИИ № 5).</p>
        </Section>
        <Picture src="/figures/fig2.png" caption="Рисунок 2 - исходная блок-схема из задания" />
      </div>
      <StepNav href="/program" />
    </>
  );
}
