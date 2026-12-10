'use client';
import { useState, useRef, useMemo, useEffect } from 'react';
import { PageHead, Section, Checklist, Stat, Range, Switcher, Listing, StepNav } from '@/components/Kit';
import { LinePlot } from '@/components/Plot';
import { fx, bound, seeded } from '@/lib/numeric';
import { paintTerrain, paintDrone, MAP_W, MAP_H } from '@/lib/terrain';

// ---------- Высота: ПИД-регулятор тяги ----------
const M = 1.6, G = 9.81;
function hoverSim({ kp, ki, kd, gust }) {
  const dt = 0.02, T = 24;
  let z = 0, vz = 0, integ = 0, prevE = 0;
  const out = [];
  for (let t = 0; t <= T; t += dt) {
    const ref = t < 1 ? 0 : 20;
    const e = ref - z;
    if (Math.abs(e) < 3) integ = bound(integ + e * dt, -40, 40); // анти-windup: интегрируем только вблизи уставки
    const de = (e - prevE) / dt;
    prevE = e;
    // оценка тяги висения занижена на 10 % (масса с камерой больше паспортной)
    const u = bound(0.9 * M * G + kp * e + ki * integ + kd * de, 0, 2.2 * M * G);
    const dist = t > 13 && t < 15 ? -gust : 0; // нисходящий порыв, Н
    const az = (u + dist - M * G) / M - 0.35 * vz;
    vz += az * dt;
    z = Math.max(0, z + vz * dt);
    out.push({ t, z, ref, u });
  }
  // показатели качества
  const step = out.filter((p) => p.t >= 1 && p.t < 13);
  const peak = Math.max(...step.map((p) => p.z));
  const rise = step.find((p) => p.z >= 18)?.t;
  let settle = null;
  for (let i = step.length - 1; i >= 0; i--) if (Math.abs(step[i].z - 20) > 0.4) { settle = step[i].t; break; }
  const ess = Math.abs(20 - step[step.length - 1].z);
  const iae = out.reduce((s, p) => s + Math.abs(p.ref - p.z) * dt, 0);
  const sag = 20 - Math.min(...out.filter((p) => p.t > 13 && p.t < 18).map((p) => p.z));
  return { out, overshoot: Math.max(0, ((peak - 20) / 20) * 100), rise: rise ? rise - 1 : null, settle: settle != null ? settle - 1 : 0, ess, iae, sag };
}

const TUNINGS = {
  p: { kp: 1.2, ki: 0, kd: 0, label: 'Только P' },
  pd: { kp: 3, ki: 0, kd: 3.4, label: 'PD' },
  pid: { kp: 4, ki: 1.2, kd: 4, label: 'PID (настроен)' },
  agr: { kp: 9, ki: 2.5, kd: 1.0, label: 'Агрессивный' },
};

function HoverDemo() {
  const [kp, setKp] = useState(4);
  const [ki, setKi] = useState(1.2);
  const [kd, setKd] = useState(4);
  const [gust, setGust] = useState(6);
  const apply = (k) => { setKp(TUNINGS[k].kp); setKi(TUNINGS[k].ki); setKd(TUNINGS[k].kd); };
  const r = useMemo(() => hoverSim({ kp, ki, kd, gust }), [kp, ki, kd, gust]);
  const base = useMemo(() => hoverSim({ ...TUNINGS.p, gust }), [gust]);
  return (
    <>
      <div className="toolbar">
        <div className="inp">Пресет<div className="switch">{Object.entries(TUNINGS).map(([k, p]) => <button key={k} onClick={() => apply(k)}>{p.label}</button>)}</div></div>
      </div>
      <div className="toolbar">
        <Range label="Kp" value={kp} set={setKp} min={0} max={12} step={0.1} digits={1} />
        <Range label="Ki" value={ki} set={setKi} min={0} max={3} step={0.05} digits={2} />
        <Range label="Kd" value={kd} set={setKd} min={0} max={6} step={0.1} digits={1} />
        <Range label="Порыв ветра (t = 13-15 с)" value={gust} set={setGust} min={0} max={12} unit=" Н" />
      </div>
      <LinePlot
        h={260}
        xTitle="время, с"
        yTitle="высота, м"
        shade={gust ? [{ x0: 13, x1: 15 }] : []}
        lines={[
          { title: 'Заданная высота', pts: r.out.map((p) => [p.t, p.ref]), tint: '#1d3325', pattern: '6 4', lw: 1.4 },
          { title: 'Только P (для сравнения)', pts: base.out.map((p) => [p.t, p.z]), tint: '#c8553d', lw: 1.4, alpha: 0.6 },
          { title: 'Текущий регулятор', pts: r.out.map((p) => [p.t, p.z]), tint: '#3d9a5b', lw: 2.6 },
        ]}
      />
      <div className="cols-4" style={{ marginTop: 12 }}>
        <Stat k="Перерегулирование" v={`${fx(r.overshoot, 1)} %`} tone={r.overshoot < 10 ? 'good' : 'warn'} />
        <Stat k="Время нарастания" v={r.rise != null ? `${fx(r.rise, 2)} с` : '-'} d="до 90 % уставки" />
        <Stat k="Время регулирования" v={`${fx(r.settle, 2)} с`} d="коридор ±2 %" />
        <Stat k="Статическая ошибка" v={`${fx(r.ess, 2)} м`} tone={r.ess < 0.2 ? 'good' : 'bad'} d={`просадка от порыва ${fx(r.sag, 2)} м`} />
      </div>
    </>
  );
}

// ---------- 2D: следование по траектории ----------
function eightCurve() {
  return Array.from({ length: 400 }, (_, i) => {
    const t = (i / 400) * 2 * Math.PI, d = 1 + Math.sin(t) ** 2;
    return [320 + (250 * Math.cos(t)) / d, 225 + (250 * Math.sin(t) * Math.cos(t)) / d];
  });
}
function pathSim({ wind, adaptive, kpsi }) {
  const P = eightCurve(), dt = 0.1, r = seeded(5);
  let x = P[0][0], y = P[0][1], psi = Math.PI / 2 + 0.6, v = 0, idx = 0, ie = 0;
  const out = [];
  for (let k = 0; k < 1100; k++) {
    // ближайшая точка + упреждение (pure pursuit, 18 м)
    let best = idx, bd = Infinity;
    for (let j = idx; j < Math.min(P.length, idx + 40); j++) {
      const d = Math.hypot(P[j][0] - x, P[j][1] - y);
      if (d < bd) { bd = d; best = j; }
    }
    idx = best;
    if (idx >= P.length - 3) break;
    const la = P[Math.min(P.length - 1, idx + 6)];
    // кривизна впереди -> адаптивная скорость (манёвр)
    const a = P[Math.min(P.length - 1, idx + 4)], b = P[Math.min(P.length - 1, idx + 14)];
    const h1 = Math.atan2(a[1] - P[idx][1], a[0] - P[idx][0]), h2 = Math.atan2(b[1] - a[1], b[0] - a[0]);
    const curv = Math.abs(Math.atan2(Math.sin(h2 - h1), Math.cos(h2 - h1)));
    const vRef = adaptive ? bound(10 - 14 * curv, 4, 10) : 10;
    // ПИД по курсу
    const psiRef = Math.atan2(la[1] - y, la[0] - x);
    const eps = Math.atan2(Math.sin(psiRef - psi), Math.cos(psiRef - psi));
    ie = bound(ie + eps * dt, -2, 2);
    const yawRate = bound(kpsi * eps + 0.2 * ie, -1.2, 1.2);
    psi += yawRate * dt;
    // П-регулятор скорости с ограничением ускорения
    v += bound(1.5 * (vRef - v), -3, 3) * dt;
    // ветер + турбулентность
    const wx = wind * 0.8 + 0.4 * r.gauss(), wy = wind * 0.3 + 0.4 * r.gauss();
    x += (v * Math.cos(psi) + wx * 0.35) * dt;
    y += (v * Math.sin(psi) + wy * 0.35) * dt;
    out.push({ t: k * dt, x, y, psi, v, vRef, cte: bd });
  }
  return { P, out };
}

function PathDemo() {
  const [wind, setWind] = useState(4);
  const [adaptive, setAdaptive] = useState(true);
  const [kpsi, setKpsi] = useState(1.6);
  const [frame, setFrame] = useState(0);
  const [play, setPlay] = useState(true);
  const sim = useMemo(() => pathSim({ wind, adaptive, kpsi }), [wind, adaptive, kpsi]);
  const cv = useRef(null);
  useEffect(() => setFrame(0), [sim]);
  useEffect(() => {
    if (!play) return;
    let id;
    const step = () => { setFrame((f) => (f + 3 >= sim.out.length ? 0 : f + 3)); id = requestAnimationFrame(step); };
    id = requestAnimationFrame(step);
    return () => cancelAnimationFrame(id);
  }, [play, sim]);
  useEffect(() => {
    const c = cv.current;
    if (!c) return;
    const ctx = c.getContext('2d');
    paintTerrain(ctx, { labels: false, obstacles: false });
    ctx.strokeStyle = 'rgba(29,51,37,0.5)'; ctx.setLineDash([6, 5]); ctx.lineWidth = 1.6;
    ctx.beginPath(); sim.P.forEach((p, i) => (i ? ctx.lineTo(...p) : ctx.moveTo(...p))); ctx.stroke(); ctx.setLineDash([]);
    const upto = sim.out.slice(0, frame + 1);
    ctx.lineWidth = 3; ctx.strokeStyle = '#3d9a5b';
    ctx.beginPath(); upto.forEach((p, i) => (i ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y))); ctx.stroke();
    const cur = sim.out[Math.min(frame, sim.out.length - 1)];
    if (cur) paintDrone(ctx, cur.x, cur.y, cur.psi);
    // вектор ветра
    ctx.strokeStyle = '#3a7ca5'; ctx.fillStyle = '#3a7ca5'; ctx.lineWidth = 2.5;
    ctx.beginPath(); ctx.moveTo(560, 410); ctx.lineTo(560 + wind * 8, 410 + wind * 3); ctx.stroke();
    ctx.font = '700 12px Golos Text, sans-serif'; ctx.fillText(`ветер ${wind} м/с`, 545, 400);
  }, [sim, frame, wind]);
  const cte = sim.out.map((p) => p.cte);
  const rms = Math.sqrt(cte.reduce((s, v) => s + v * v, 0) / cte.length);
  const cur = sim.out[Math.min(frame, sim.out.length - 1)] || {};
  return (
    <>
      <div className="toolbar">
        <Range label="Ветер" value={wind} set={setWind} min={0} max={10} unit=" м/с" />
        <Range label="Kп курса" value={kpsi} set={setKpsi} min={0.3} max={4} step={0.1} digits={1} />
        <label className="inline fs-sm" style={{ fontWeight: 700 }}><input type="checkbox" checked={adaptive} onChange={(e) => setAdaptive(e.target.checked)} /> снижать скорость в поворотах</label>
        <button className="button" onClick={() => setPlay((p) => !p)}>{play ? 'Пауза' : 'Пуск'}</button>
      </div>
      <div className="cols-wide">
        <canvas ref={cv} width={MAP_W} height={MAP_H} className="surface" />
        <div>
          <div className="cols-2" style={{ gap: 10 }}>
            <Stat k="Скорость" v={`${fx(cur.v, 1)} м/с`} d={`задание ${fx(cur.vRef, 1)} м/с`} />
            <Stat k="Курс" v={`${fx((((cur.psi ?? 0) * 180) / Math.PI + 450) % 360, 0)}°`} />
            <Stat k="Боковое отклонение" v={`${fx(cur.cte, 1)} м`} />
            <Stat k="СКО отклонения" v={`${fx(rms, 2)} м`} tone={rms < 4 ? 'good' : 'warn'} d={`полёт ${fx(sim.out.length * 0.1, 0)} с`} />
          </div>
          <LinePlot
            h={190}
            w={420}
            xTitle="время, с"
            yTitle="отклонение, м"
            showKey={false}
            lines={[{ pts: sim.out.map((p) => [p.t, p.cte]), tint: '#d99a2b', lw: 1.6 }]}
          />
        </div>
      </div>
    </>
  );
}

export default function Stage3() {
  return (
    <>
      <PageHead
        href="/stage-3"
        lead="Управление движением дрона в реальном времени: каскад ПИД-регуляторов удерживает высоту, корректирует скорость и курс, выполняет манёвры по траектории этапа 2 с учётом ветра. Альтернатива - политика обучения с подкреплением PPO."
        chips={[{ text: 'PID', tone: 'green' }, { text: 'PPO (RL)', tone: 'amber' }, 'Pure Pursuit', 'Анти-windup']}
      />
      <Section title="Выполняемые задачи">
        <Checklist items={['Применение алгоритмов PID (реализован) и PPO (обучение с подкреплением, код ниже)', 'Коррекция скорости и направления: регулятор курса + регулятор скорости', 'Маневрирование: снижение скорости на поворотах, компенсация ветра и порывов']} />
      </Section>
      <Section title="Удержание высоты: ПИД-регулятор тяги" sub="Модель: m·z̈ = u - m·g - k·ż + F_ветра, m = 1,6 кг. Набор высоты с 0 до 20 м, нисходящий порыв на 13-15 с (жёлтая полоса).">
        <p className="fs-sm"><code>u(t) = û + Kp·e(t) + Ki·∫e(t)dt + Kd·de/dt</code>, где û - оценка тяги висения (занижена на 10 %: масса с камерой больше паспортной) - пропорциональная часть реагирует на текущую ошибку, интегральная устраняет статическую ошибку после порыва, дифференциальная гасит колебания.</p>
        <HoverDemo />
      </Section>
      <Section title="Движение дрона по траектории «восьмёрка» в реальном времени" sub="Отработка манёвров над свободным участком поля (полигон без препятствий): регулятор курса (ПИ) + упреждающая точка + адаптивная скорость по кривизне маршрута.">
        <PathDemo />
      </Section>
      <div className="cols-2">
        <Section title="PID или PPO?">
          <div className="tbl">
            <table className="data-tbl">
              <thead><tr><th>Критерий</th><th>PID</th><th>PPO</th></tr></thead>
              <tbody>
                <tr><td>Модель объекта</td><td>не нужна, настройка коэффициентов</td><td>обучение в симуляторе</td></tr>
                <tr><td>Нелинейности, ветер</td><td>требует подстройки</td><td>учитываются в обучении</td></tr>
                <tr><td>Вычисления на борту</td><td>минимальные</td><td>инференс нейросети</td></tr>
                <tr><td>Предсказуемость</td><td>высокая, легко сертифицировать</td><td>ниже, нужна валидация</td></tr>
              </tbody>
            </table>
          </div>
          <p className="fs-sm" style={{ marginTop: 10 }}>В проекте ПИД используется как базовый контур, а PPO - как надстройка, выбирающая манёвр (облёт, снижение скорости) на верхнем уровне.</p>
        </Section>
        <Section title="Обучение PPO (Python)">
          <Listing file="ppo_agent.py" maxHeight={300} code={`
"""Обучение верхнего уровня управления методом PPO (Stable-Baselines3)"""
import numpy as np
import gymnasium as gym
from gymnasium import spaces
from stable_baselines3 import PPO
from stable_baselines3.common.env_util import make_vec_env

class FieldTrackingEnv(gym.Env):
    """Состояние: боковое отклонение, ошибка курса, скорость, ветер (4 числа).
    Действие: изменение скорости рысканья и продольное ускорение."""
    def __init__(self, sim):
        self.sim = sim
        self.observation_space = spaces.Box(-np.inf, np.inf, shape=(4,), dtype=np.float32)
        self.action_space = spaces.Box(-1.0, 1.0, shape=(2,), dtype=np.float32)

    def reset(self, seed=None, options=None):
        return self.sim.restart(seed), {}

    def step(self, action):
        obs, cte, heading_err, crashed = self.sim.advance(action)
        penalty = 0.5 * cte ** 2 + 0.2 * heading_err ** 2 + 0.01 * float(np.sum(np.abs(action)))
        reward = -penalty - (100.0 if crashed else 0.0)
        return obs, reward, crashed or self.sim.done, False, {}

env = make_vec_env(lambda: FieldTrackingEnv(Simulator("field_map.npy")), n_envs=8)
agent = PPO("MlpPolicy", env, n_steps=1024, batch_size=256, learning_rate=2.5e-4, ent_coef=0.005)
agent.learn(total_timesteps=400_000)
agent.save("ppo_field_tracking")
`} />
        </Section>
      </div>
      <Section title="ПИД-регулятор (Python, для PX4/MAVSDK)">
        <Listing file="stage3_pid.py" code={`
class PID:
    def __init__(self, kp, ki, kd, out_min, out_max, i_lim=40):
        self.kp, self.ki, self.kd = kp, ki, kd
        self.lo, self.hi, self.i_lim = out_min, out_max, i_lim
        self.i = 0.0; self.prev = None

    def __call__(self, err, dt):
        if abs(err) < 3.0:                                               # анти-windup
            self.i = max(-self.i_lim, min(self.i_lim, self.i + err * dt))
        d = 0.0 if self.prev is None else (err - self.prev) / dt
        self.prev = err
        u = self.kp * err + self.ki * self.i + self.kd * d
        return max(self.lo, min(self.hi, u))

alt_pid = PID(4.0, 1.2, 4.0, -15.7, 18.8)       # тяга относительно m*g, Н
yaw_pid = PID(1.6, 0.2, 0.0, -1.2, 1.2)         # скорость рысканья, рад/с

while mission.active:
    thrust = M * G + alt_pid(target_alt - telemetry.alt, DT)
    yaw    = yaw_pid(wrap(bearing_to(lookahead) - telemetry.yaw), DT)
    v_ref  = clip(10 - 14 * curvature_ahead(), 4, 10)          # манёвр на поворотах
    drone.set_attitude_rate(yaw_rate=yaw, thrust=thrust, speed=v_ref)
`} />
      </Section>
      <Section soft title="Анализ результатов">
        <p>Только П-регулятор даёт перерегулирование около 40 %, длительные колебания и статическую ошибку из-за неточной оценки тяги висения. PD-регулятор гасит колебания, но ошибка около 0,5 м остаётся. Настроенный ПИД (Kp = 4, Ki = 1,2, Kd = 4) с условным интегрированием (анти-windup) обеспечивает перерегулирование менее 1 %, нулевую статическую ошибку, время регулирования около 4 с и быстро компенсирует просадку от порыва ветра. Агрессивные коэффициенты снова вызывают перерегулирование около 40 % и насыщение тяги. При следовании по «восьмёрке» адаптивное снижение скорости на поворотах уменьшает боковое отклонение, а интегральная составляющая курса компенсирует постоянный снос ветром.</p>
      </Section>
      <StepNav href="/stage-3" />
    </>
  );
}
