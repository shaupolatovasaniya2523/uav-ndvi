'use client';
import { useState, useMemo } from 'react';
import { PageHead, Section, Checklist, Stat, Range, Listing, StepNav } from '@/components/Kit';
import { LinePlot } from '@/components/Plot';
import { llhToXyz, llhToLocal, localToLlh, sphereDistance, initialAzimuth, utmFromLatLon, toDms } from '@/lib/geodesy';
import { seeded, fx, meanOf } from '@/lib/numeric';
import { SITE } from '@/lib/sitemap';

function NumberInput({ label, value, set, step }) {
  return (
    <label className="inp">
      {label}
      <input type="number" value={value} step={step} onChange={(e) => set(parseFloat(e.target.value) || 0)} />
    </label>
  );
}

const ROUTE_POINTS = [['H (взлёт)', 0, 0, 0], ['WP1', 120, 380, 20], ['WP2', 520, 410, 20], ['WP3', 600, 60, 20], ['WP4 (объект)', 430, 255, 20]];

export default function Stage6() {
  const [lat0, setLat0] = useState(SITE.lat0);
  const [lon0, setLon0] = useState(SITE.lon0);
  const [h0, setH0] = useState(SITE.h0);
  const [lat1, setLat1] = useState(54.84447);
  const [lon1, setLon1] = useState(69.29136);
  const [h1, setH1] = useState(158);
  const ref = { lat: lat0, lon: lon0, h: h0 };
  const e0 = llhToXyz(lat0, lon0, h0), e1 = llhToXyz(lat1, lon1, h1);
  const enu = llhToLocal(lat1, lon1, h1, ref);
  const hav = sphereDistance(lat0, lon0, lat1, lon1);
  const az = initialAzimuth(lat0, lon0, lat1, lon1);
  const u0 = utmFromLatLon(lat0, lon0), u1 = utmFromLatLon(lat1, lon1);
  const slant = Math.hypot(enu.e, enu.n, enu.u);
  const elev = (Math.atan2(enu.u, Math.hypot(enu.e, enu.n)) * 180) / Math.PI;

  const [nAvg, setNAvg] = useState(20);
  const acc = useMemo(() => {
    const r = seeded(42), n = 300;
    // общая (коррелированная) ошибка атмосферы и эфемерид + шум приёмника
    let ce = 0, cn = 0;
    const raw = [], dgps = [], smooth = [];
    const buf = [];
    for (let i = 0; i < n; i++) {
      ce = 0.97 * ce + 0.6 * r.gauss(); cn = 0.97 * cn + 0.6 * r.gauss();
      const re = 0.7 * r.gauss(), rn = 0.7 * r.gauss();
      const be = 0.5 * r.gauss(), bn = 0.5 * r.gauss(); // шум базовой станции
      raw.push(Math.hypot(ce + re, cn + rn));
      dgps.push(Math.hypot(re - be, rn - bn)); // поправка базовой станции убирает общую часть
      buf.push([ce + re, cn + rn]);
      if (buf.length > nAvg) buf.shift();
      smooth.push(Math.hypot(meanOf(buf.map((b) => b[0])), meanOf(buf.map((b) => b[1]))));
    }
    const rms = (a) => Math.sqrt(meanOf(a.map((v) => v * v)));
    return { raw, dgps, smooth, rRaw: rms(raw), rD: rms(dgps), rA: rms(smooth) };
  }, [nAvg]);

  return (
    <>
      <PageHead
        href="/stage-6"
        lead="Преобразование GPS-координат (WGS-84) в локальную прямоугольную систему ENU с началом в точке взлёта и в проекцию UTM. Локальные метры нужны регуляторам и SLAM, географические координаты - ГИС и отчётам."
        chips={[{ text: 'WGS-84, ECEF, ENU', tone: 'green' }, { text: 'UTM зона 42N', tone: 'blue' }, 'Гаверсинус', 'DGPS / RTK']}
      />
      <Section title="Выполняемые задачи">
        <Checklist items={['Геодезические расчёты: эллипсоид WGS-84 (a = 6 378 137 м, f = 1/298,257223563), расстояние и азимут', 'Преобразование координат между геодезической системой, ECEF и ENU, проекция UTM (ряды Крюгера)', 'Повышение точности: усреднение измерений, дифференциальные поправки (DGPS/RTK)']} />
      </Section>
      <Section title="Калькулятор преобразования координат">
        <div className="cols-2">
          <div className="panel flat box" style={{ marginBottom: 0 }}>
            <h3>Начало локальной системы (точка взлёта)</h3>
            <div className="cols-3"><NumberInput label="Широта φ₀, °" value={lat0} set={setLat0} step={0.0001} /><NumberInput label="Долгота λ₀, °" value={lon0} set={setLon0} step={0.0001} /><NumberInput label="Высота h₀, м" value={h0} set={setH0} step={1} /></div>
            <p className="fs-sm dim" style={{ marginTop: 8 }}>{toDms(lat0)}, {toDms(lon0, 'E', 'W')}</p>
          </div>
          <div className="panel flat box" style={{ marginBottom: 0 }}>
            <h3>Точка (объект, найденный на этапе 4)</h3>
            <div className="cols-3"><NumberInput label="Широта φ, °" value={lat1} set={setLat1} step={0.0001} /><NumberInput label="Долгота λ, °" value={lon1} set={setLon1} step={0.0001} /><NumberInput label="Высота h, м" value={h1} set={setH1} step={1} /></div>
            <p className="fs-sm dim" style={{ marginTop: 8 }}>{toDms(lat1)}, {toDms(lon1, 'E', 'W')}</p>
          </div>
        </div>
        <div className="cols-4" style={{ marginTop: 14 }}>
          <Stat k="East (E)" v={`${fx(enu.e, 2)} м`} tone="good" />
          <Stat k="North (N)" v={`${fx(enu.n, 2)} м`} tone="good" />
          <Stat k="Up (U)" v={`${fx(enu.u, 2)} м`} tone="good" />
          <Stat k="Наклонная дальность" v={`${fx(slant, 2)} м`} d={`угол места ${fx(elev, 2)}°`} />
          <Stat k="Гаверсинус (сфера)" v={`${fx(hav, 2)} м`} d={`ENU по горизонтали: ${fx(Math.hypot(enu.e, enu.n), 2)} м`} />
          <Stat k="Азимут" v={`${fx(az, 2)}°`} d="от севера по часовой" />
          <Stat k="UTM точки взлёта" v={`${u0.zone}${u0.hemi}`} d={`E ${fx(u0.easting, 1)}, N ${fx(u0.northing, 1)}`} />
          <Stat k="UTM точки" v={`ΔE ${fx(u1.easting - u0.easting, 2)}`} d={`ΔN ${fx(u1.northing - u0.northing, 2)} м (масштаб UTM)`} />
        </div>
        <div className="tbl" style={{ marginTop: 14 }}>
          <table className="data-tbl">
            <thead><tr><th>Система</th><th className="rnum">X</th><th className="rnum">Y</th><th className="rnum">Z</th></tr></thead>
            <tbody>
              <tr><td>ECEF точки взлёта, м</td><td className="rnum">{fx(e0.x, 3)}</td><td className="rnum">{fx(e0.y, 3)}</td><td className="rnum">{fx(e0.z, 3)}</td></tr>
              <tr><td>ECEF точки, м</td><td className="rnum">{fx(e1.x, 3)}</td><td className="rnum">{fx(e1.y, 3)}</td><td className="rnum">{fx(e1.z, 3)}</td></tr>
              <tr><td>Разность ΔECEF, м</td><td className="rnum">{fx(e1.x - e0.x, 3)}</td><td className="rnum">{fx(e1.y - e0.y, 3)}</td><td className="rnum">{fx(e1.z - e0.z, 3)}</td></tr>
            </tbody>
          </table>
        </div>
      </Section>
      <div className="cols-2">
        <Section title="Формулы преобразования">
          <p className="fs-sm"><b>1. Из геодезических координат в ECEF:</b><br /><code>N = a / √(1 - e²·sin²φ)</code><br /><code>X = (N + h)·cos φ·cos λ;  Y = (N + h)·cos φ·sin λ;  Z = (N(1 - e²) + h)·sin φ</code></p>
          <p className="fs-sm"><b>2. Из ECEF в ENU</b> (поворот на λ₀, φ₀):<br /><code>E = -sin λ₀·ΔX + cos λ₀·ΔY</code><br /><code>N = -sin φ₀ cos λ₀·ΔX - sin φ₀ sin λ₀·ΔY + cos φ₀·ΔZ</code><br /><code>U = cos φ₀ cos λ₀·ΔX + cos φ₀ sin λ₀·ΔY + sin φ₀·ΔZ</code></p>
          <p className="fs-sm"><b>3. Гаверсинус:</b> <code>d = 2R·arcsin√(sin²(Δφ/2) + cos φ₁ cos φ₂ sin²(Δλ/2))</code></p>
        </Section>
        <Section title="Точки маршрута в локальной системе и в WGS-84">
          <div className="tbl">
            <table className="data-tbl">
              <thead><tr><th>Точка</th><th className="rnum">E, N, м</th><th>Широта</th><th>Долгота</th></tr></thead>
              <tbody>
                {ROUTE_POINTS.map(([n, e, s, u]) => {
                  const gg = localToLlh(e, s, u, ref);
                  return (
                    <tr key={n}><td><b>{n}</b></td><td className="rnum">{e}, {s}</td><td className="fs-sm">{gg.lat.toFixed(6)}°</td><td className="fs-sm">{gg.lon.toFixed(6)}°</td></tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </Section>
      </div>
      <Section title="Повышение точности позиционирования" sub="Модель: коррелированная ошибка атмосферы/эфемерид (общая для близких приёмников) + шум приёмника.">
        <div className="toolbar"><Range label="Окно усреднения" value={nAvg} set={setNAvg} min={1} max={100} unit=" измер." /></div>
        <LinePlot h={240} xTitle="измерение (1 Гц)" yTitle="горизонтальная ошибка, м" lines={[
          { title: 'Автономный GPS', pts: acc.raw, tint: '#c8553d', lw: 1.4 },
          { title: `Скользящее усреднение (${nAvg})`, pts: acc.smooth, tint: '#d99a2b', lw: 1.8 },
          { title: 'DGPS (поправки базовой станции)', pts: acc.dgps, tint: '#3d9a5b', lw: 1.8 },
        ]} />
        <div className="cols-3" style={{ marginTop: 12 }}>
          <Stat k="Автономный GPS, СКО" v={`${fx(acc.rRaw, 2)} м`} tone="bad" />
          <Stat k="Усреднение, СКО" v={`${fx(acc.rA, 2)} м`} tone="warn" d="подавляет шум, но не медленную ошибку" />
          <Stat k="DGPS, СКО" v={`${fx(acc.rD, 2)} м`} tone="good" d="RTK по фазе несущей: 1-3 см" />
        </div>
      </Section>
      <Section title="Программная реализация (Python, pyproj)">
        <Listing file="geo_transform.py" code={`
"""Переход WGS-84 -> ECEF -> ENU и проекция UTM средствами pyproj"""
import numpy as np
from pyproj import Transformer

TAKEOFF = (54.8421, 69.2847, 138.0)                  # широта, долгота, высота точки взлёта
to_ecef = Transformer.from_crs("EPSG:4979", "EPSG:4978", always_xy=True)   # геодезические -> ECEF
to_utm = Transformer.from_crs("EPSG:4326", "EPSG:32642", always_xy=True)   # UTM, зона 42N

def rotation_enu(lat_deg, lon_deg):
    b, l = np.deg2rad(lat_deg), np.deg2rad(lon_deg)
    return np.array([
        [-np.sin(l),              np.cos(l),             0.0],
        [-np.sin(b) * np.cos(l), -np.sin(b) * np.sin(l), np.cos(b)],
        [ np.cos(b) * np.cos(l),  np.cos(b) * np.sin(l), np.sin(b)],
    ])

def to_local(lat, lon, h, origin=TAKEOFF):
    p = np.array(to_ecef.transform(lon, lat, h))
    o = np.array(to_ecef.transform(origin[1], origin[0], origin[2]))
    return rotation_enu(origin[0], origin[1]) @ (p - o)

east, north, up = to_local(54.84447, 69.29136, 158.0)
print(f"E = {east:.2f} м, N = {north:.2f} м, U = {up:.2f} м")
print("UTM 42N:", to_utm.transform(TAKEOFF[1], TAKEOFF[0]))
`} />
      </Section>
      <Section soft title="Анализ результатов">
        <p>Переход из WGS-84 в ECEF и затем в ENU обратим с точностью до миллиметров (проверено тестом на странице «Программа»). На расстояниях до 1 км расхождение формулы гаверсинусов (сфера) и точного расчёта на эллипсоиде составляет около 0,2 % (около 1 м на 500 м) - поэтому внутри участка навигация ведётся в ENU. В модели автономный GPS ошибается примерно на 5 м; усреднение убирает только быстрый шум, а дифференциальные поправки устраняют общую атмосферную ошибку и повышают точность в несколько раз, что критично для точной привязки очагов фитостресса.</p>
      </Section>
      <StepNav href="/stage-6" />
    </>
  );
}
