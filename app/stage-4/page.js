'use client';
import { useState, useRef, useMemo, useEffect } from 'react';
import { PageHead, Section, Checklist, Stat, Range, Listing, StepNav } from '@/components/Kit';
import { LinePlot } from '@/components/Plot';
import { seeded, fx } from '@/lib/numeric';
import { offsetToLatLon, toDms } from '@/lib/geodesy';
import { SITE } from '@/lib/sitemap';

const W = 640, H = 480, FOV = 84;
const DRONE = { x: 420, y: 260, yaw: 0 }; // локальные координаты БПЛА, м (x - восток, y - север)
const KINDS = {
  car: { name: 'автомобиль', color: '#3a7ca5', h: 1.5 },
  person: { name: 'человек', color: '#c8553d', h: 1.8 },
  cow: { name: 'корова', color: '#8a5a3b', h: 1.5 },
  tractor: { name: 'трактор', color: '#d99a2b', h: 3.2, obstacle: true },
  tree: { name: 'дерево', color: '#2f7d48', h: 12, obstacle: true },
  pole: { name: 'опора ЛЭП', color: '#7c6bb0', h: 26, obstacle: true },
};
// Объекты сцены в метрах относительно надира (x вправо, y вниз по кадру)
const SCENE_ITEMS = [
  { c: 'car', x: -18, y: -6, w: 4.6, h: 1.9 }, { c: 'car', x: -12.5, y: 9, w: 4.4, h: 1.8 },
  { c: 'tractor', x: 14, y: -14, w: 5.2, h: 2.6 },
  { c: 'person', x: 6, y: 4, w: 0.7, h: 0.7 }, { c: 'person', x: 7.4, y: 5.1, w: 0.7, h: 0.7 }, { c: 'person', x: -4, y: -17, w: 0.7, h: 0.7 },
  { c: 'cow', x: 22, y: 12, w: 2.3, h: 1.0 }, { c: 'cow', x: 25, y: 14.5, w: 2.2, h: 1.0 }, { c: 'cow', x: 20.5, y: 16, w: 2.3, h: 1.0 },
  { c: 'tree', x: -26, y: -19, w: 6.5, h: 6.5 }, { c: 'tree', x: -30, y: 16, w: 5.5, h: 5.5 },
  { c: 'pole', x: 30, y: -20, w: 1.4, h: 1.4 },
];

const overlap = (a, b) => {
  const x1 = Math.max(a[0], b[0]), y1 = Math.max(a[1], b[1]), x2 = Math.min(a[0] + a[2], b[0] + b[2]), y2 = Math.min(a[1] + a[3], b[1] + b[3]);
  const inter = Math.max(0, x2 - x1) * Math.max(0, y2 - y1);
  return inter / (a[2] * a[3] + b[2] * b[3] - inter || 1);
};

function buildScene(alt) {
  const gsd = (2 * alt * Math.tan((FOV / 2) * Math.PI / 180)) / W; // м/пиксель
  const gt = SCENE_ITEMS.map((o, i) => {
    const w = Math.max(1, o.w / gsd), h = Math.max(1, o.h / gsd);
    return { id: i, c: o.c, box: [W / 2 + o.x / gsd - w / 2, H / 2 + o.y / gsd - h / 2, w, h], m: o };
  }).filter((g) => g.box[0] > -g.box[2] / 2 && g.box[0] < W && g.box[1] > -g.box[3] / 2 && g.box[1] < H);
  return { gsd, gt };
}

// Имитация выхода YOLOv8: уверенность зависит от размера объекта в пикселях
function detectorOutput(gt, alt) {
  const r = seeded(100 + Math.round(alt));
  const raw = [];
  for (const g of gt) {
    const side = Math.min(g.box[2], g.box[3]);
    const base = 0.96 / (1 + Math.exp(-(side - 7) / 2.2));
    const conf = Math.min(0.99, Math.max(0.01, base + 0.05 * r.gauss()));
    const j = () => 1 + 0.06 * r.gauss();
    raw.push({ c: g.c, conf, box: [g.box[0] + g.box[2] * 0.05 * r.gauss(), g.box[1] + g.box[3] * 0.05 * r.gauss(), g.box[2] * j(), g.box[3] * j()], gt: g.id });
    if (r() < 0.4) raw.push({ c: g.c, conf: conf * r.range(0.5, 0.85), box: [g.box[0] + g.box[2] * 0.15, g.box[1] - g.box[3] * 0.1, g.box[2] * 0.95, g.box[3] * 1.05], gt: g.id, dup: true });
  }
  const fpCls = ['person', 'cow', 'car'];
  for (let k = 0; k < 4; k++) {
    const s = r.range(10, 30);
    raw.push({ c: fpCls[k % 3], conf: r.range(0.08, 0.42), box: [r.range(20, W - 60), r.range(20, H - 60), s, s * r.range(0.6, 1.4)], gt: -1 });
  }
  return raw;
}

function suppress(dets, thr) {
  const out = [];
  for (const c of Object.keys(KINDS)) {
    const list = dets.filter((d) => d.c === c).sort((a, b) => b.conf - a.conf);
    while (list.length) {
      const d = list.shift();
      out.push(d);
      for (let i = list.length - 1; i >= 0; i--) if (overlap(d.box, list[i].box) > thr) list.splice(i, 1);
    }
  }
  return out.sort((a, b) => b.conf - a.conf);
}

function matchToTruth(dets, gt) {
  // сопоставление при IoU >= 0.5
  const used = new Set();
  const tp = dets.map((d) => {
    let best = -1, bi = 0;
    gt.forEach((g) => {
      if (g.c !== d.c || used.has(g.id)) return;
      const v = overlap(d.box, g.box);
      if (v > bi) { bi = v; best = g.id; }
    });
    if (bi >= 0.5) { used.add(best); return 1; }
    return 0;
  });
  return { tp, matched: used };
}

function averagePrecision(dets, gt) {
  const aps = [];
  const curve = [];
  for (const c of Object.keys(KINDS)) {
    const g = gt.filter((x) => x.c === c);
    if (!g.length) continue;
    const d = dets.filter((x) => x.c === c).sort((a, b) => b.conf - a.conf);
    const { tp } = matchToTruth(d, g);
    let ctp = 0;
    const pr = tp.map((t, i) => { ctp += t; return [ctp / g.length, ctp / (i + 1)]; });
    let ap = 0;
    for (let k = 0; k <= 10; k++) {
      const rr = k / 10;
      ap += Math.max(0, ...pr.filter((p) => p[0] >= rr).map((p) => p[1])) / 11;
    }
    aps.push({ c, ap, n: g.length });
    if (c === 'car' || c === 'person') curve.push({ c, pr });
  }
  return { aps, map: aps.reduce((s, a) => s + a.ap, 0) / (aps.length || 1), curve };
}

function paintScene(ctx, alt, gsd, gt, dets) {
  ctx.fillStyle = '#c9e1ad';
  ctx.fillRect(0, 0, W, H);
  // рядки пшеницы
  const rowStep = Math.max(2, 0.9 / gsd);
  ctx.strokeStyle = 'rgba(80,130,60,0.25)';
  ctx.lineWidth = Math.max(1, 0.35 / gsd);
  for (let x = -H; x < W + H; x += rowStep) { ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x + H * 0.25, H); ctx.stroke(); }
  // полевая дорога и межа
  ctx.fillStyle = '#d8c39a';
  ctx.fillRect(W / 2 - 22 / gsd, 0, 7 / gsd, H);
  ctx.fillStyle = '#b8d39a';
  ctx.fillRect(0, H / 2 + 8 / gsd, W, 2 / gsd);
  // участок угнетения посевов
  ctx.fillStyle = 'rgba(200,170,90,0.45)';
  ctx.beginPath(); ctx.ellipse(W / 2 + 8 / gsd, H / 2 - 10 / gsd, 7 / gsd, 4 / gsd, 0.4, 0, 7); ctx.fill();
  for (const g of gt) {
    const [x, y, w, h] = g.box, col = KINDS[g.c].color;
    ctx.fillStyle = col;
    if (g.c === 'tree') { ctx.beginPath(); ctx.arc(x + w / 2, y + h / 2, w / 2, 0, 7); ctx.fill(); ctx.fillStyle = 'rgba(0,0,0,0.15)'; ctx.beginPath(); ctx.arc(x + w / 2 + w * 0.25, y + h / 2 + h * 0.2, w / 2, 0, 7); ctx.fill(); }
    else if (g.c === 'person') { ctx.beginPath(); ctx.arc(x + w / 2, y + h / 2, Math.max(1.2, w / 2), 0, 7); ctx.fill(); }
    else if (g.c === 'pole') { ctx.fillRect(x, y, w, h); ctx.strokeStyle = 'rgba(0,0,0,0.25)'; ctx.lineWidth = Math.max(1, w / 3); ctx.beginPath(); ctx.moveTo(x + w / 2, y + h / 2); ctx.lineTo(x + w / 2 + 14 / gsd, y + h / 2 + 5 / gsd); ctx.stroke(); }
    else { ctx.fillRect(x, y, w, h); ctx.fillStyle = 'rgba(255,255,255,0.35)'; ctx.fillRect(x + w * 0.15, y + h * 0.15, w * 0.3, h * 0.7); }
  }
  // перекрестие надира
  ctx.strokeStyle = 'rgba(29,51,37,0.4)'; ctx.lineWidth = 1;
  ctx.beginPath(); ctx.moveTo(W / 2 - 10, H / 2); ctx.lineTo(W / 2 + 10, H / 2); ctx.moveTo(W / 2, H / 2 - 10); ctx.lineTo(W / 2, H / 2 + 10); ctx.stroke();
  for (const d of dets) {
    const [x, y, w, h] = d.box, col = KINDS[d.c].color;
    ctx.strokeStyle = col; ctx.lineWidth = 2;
    ctx.strokeRect(x, y, w, h);
    const label = `${KINDS[d.c].name} ${d.conf.toFixed(2)}`;
    ctx.font = '700 11px Golos Text, sans-serif';
    const tw = ctx.measureText(label).width + 8;
    ctx.fillStyle = col; ctx.fillRect(x, y - 15, tw, 15);
    ctx.fillStyle = '#fff'; ctx.fillText(label, x + 4, y - 4);
  }
  ctx.fillStyle = 'rgba(16,32,26,0.7)'; ctx.fillRect(8, H - 26, 250, 20);
  ctx.fillStyle = '#fff'; ctx.font = '600 11px IBM Plex Mono, monospace';
  ctx.fillText(`H=${alt} м  GSD=${(gsd * 100).toFixed(1)} см/px  640x480`, 14, H - 12);
}

export default function Stage4() {
  const [alt, setAlt] = useState(40);
  const [conf, setConf] = useState(0.35);
  const [iouThr, setIouThr] = useState(0.45);
  const cv = useRef(null);
  const { gsd, gt } = useMemo(() => buildScene(alt), [alt]);
  const raw = useMemo(() => detectorOutput(gt, alt), [gt, alt]);
  const afterNms = useMemo(() => suppress(raw, iouThr), [raw, iouThr]);
  const dets = afterNms.filter((d) => d.conf >= conf);
  const ev = matchToTruth(dets, gt);
  const tp = ev.tp.reduce((s, v) => s + v, 0);
  const P = dets.length ? tp / dets.length : 0, R = gt.length ? tp / gt.length : 0, F1 = P + R ? (2 * P * R) / (P + R) : 0;
  const ap = useMemo(() => averagePrecision(afterNms, gt), [afterNms, gt]);
  const altCurve = useMemo(() => [20, 30, 40, 50, 60, 80, 100, 120].map((a) => {
    const s = buildScene(a), d = suppress(detectorOutput(s.gt, a), 0.45);
    return [a, averagePrecision(d, s.gt).map];
  }), []);

  useEffect(() => { const c = cv.current; if (c) paintScene(c.getContext('2d'), alt, gsd, gt, dets); });

  const rows = dets.map((d, i) => {
    const cx = d.box[0] + d.box[2] / 2, cy = d.box[1] + d.box[3] / 2;
    const dx = (cx - W / 2) * gsd, dy = (cy - H / 2) * gsd; // м: вправо, вниз
    const east = DRONE.x + dx, north = DRONE.y - dy;
    const g = offsetToLatLon(east, north, SITE);
    return { ...d, tpHit: ev.tp[i], cx, cy, east, north, g, ground: Math.hypot(dx, dy), bear: ((Math.atan2(dx, -dy) * 180) / Math.PI + 360) % 360 };
  });

  return (
    <>
      <PageHead
        href="/stage-4"
        lead="Распознавание объектов на кадрах камеры БПЛА нейронной сетью YOLOv8 и привязка каждого объекта к географическим координатам для ГИС. Высокие объекты (опоры, деревья, техника) автоматически помечаются как препятствия."
        chips={[{ text: 'YOLOv8 (CNN)', tone: 'green' }, { text: 'NMS, IoU, mAP@0.5', tone: 'amber' }, 'Пиксель в координаты GPS', 'Датасет VisDrone']}
      />
      <Section title="Выполняемые задачи">
        <Checklist items={['Распознавание объектов с помощью камеры (кадр 640x480, надир)', 'Применение нейронной сети YOLOv8: порог уверенности + подавление немаксимумов (NMS)', 'Определение координат объекта: перевод пикселя в метры (GSD), а затем в широту и долготу', 'Препятствия и их обнаружение: высотные объекты, расстояние и азимут от БПЛА']} />
      </Section>
      <Section title="Детектор на кадре с БПЛА" sub="Сцена синтезирована; выход детектора смоделирован с учётом размера объекта в пикселях, дубликатов и ложных срабатываний - как у реальной модели.">
        <div className="toolbar">
          <Range label="Высота полёта" value={alt} set={setAlt} min={20} max={120} step={5} unit=" м" />
          <Range label="Порог уверенности (conf)" value={conf} set={setConf} min={0.05} max={0.9} step={0.05} digits={2} />
          <Range label="Порог IoU для NMS" value={iouThr} set={setIouThr} min={0.2} max={0.9} step={0.05} digits={2} />
        </div>
        <div className="cols-wide">
          <canvas ref={cv} width={W} height={H} className="surface" />
          <div>
            <div className="cols-2" style={{ gap: 10 }}>
              <Stat k="Precision" v={fx(P, 2)} tone={P > 0.8 ? 'good' : 'warn'} d={`${tp} верных из ${dets.length}`} />
              <Stat k="Recall" v={fx(R, 2)} tone={R > 0.8 ? 'good' : 'warn'} d={`найдено ${tp} из ${gt.length}`} />
              <Stat k="F1-мера" v={fx(F1, 2)} />
              <Stat k="mAP@0.5" v={fx(ap.map, 2)} tone={ap.map > 0.7 ? 'good' : 'warn'} d="по всем классам" />
              <Stat k="До NMS / после" v={`${raw.length} / ${afterNms.length}`} d="рамок" />
              <Stat k="GSD" v={`${fx(gsd * 100, 1)} см`} d="на пиксель" />
            </div>
            <div className="key" style={{ marginTop: 10 }}>
              {Object.values(KINDS).map((c) => <span key={c.name}><i style={{ background: c.color }} />{c.name}</span>)}
            </div>
          </div>
        </div>
      </Section>
      <Section title="Координаты обнаруженных объектов и препятствия" sub={`Положение БПЛА: E ${DRONE.x} м, N ${DRONE.y} м от точки взлёта; курс 0° (север вверху кадра).`}>
        <div className="tbl">
          <table className="data-tbl">
            <thead><tr><th>Класс</th><th className="rnum">conf</th><th className="rnum">пиксель (x, y)</th><th className="rnum">E / N, м</th><th>Широта / долгота</th><th className="rnum">до надира</th><th>Статус</th></tr></thead>
            <tbody>
              {rows.map((d, i) => (
                <tr key={i}>
                  <td><span className="label" style={{ background: KINDS[d.c].color, color: '#fff' }}>{KINDS[d.c].name}</span></td>
                  <td className="rnum">{fx(d.conf, 2)}</td>
                  <td className="rnum">{fx(d.cx, 0)}, {fx(d.cy, 0)}</td>
                  <td className="rnum">{fx(d.east, 1)} / {fx(d.north, 1)}</td>
                  <td className="fs-sm">{toDms(d.g.lat)}<br />{toDms(d.g.lon, 'E', 'W')}</td>
                  <td className="rnum">{fx(d.ground, 1)} м, {fx(d.bear, 0)}°</td>
                  <td>{KINDS[d.c].obstacle ? <span className="label alert">препятствие, высота {KINDS[d.c].h} м</span> : d.tpHit ? <span className="label pos">объект</span> : <span className="label caution">ложное?</span>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Section>
      <div className="cols-2">
        <Section title="Точность в зависимости от высоты">
          <LinePlot h={220} w={480} xTitle="высота полёта, м" yTitle="mAP@0.5" yLo={0} yHi={1} showKey={false} lines={[{ pts: altCurve, tint: '#3d9a5b', lw: 2.6 }, { pts: altCurve, dots: true, tint: '#2f7d48', size: 4 }]} />
          <p className="fs-sm">С ростом высоты объекты занимают меньше пикселей: люди (0,7 м) пропадают уже на 60-80 м. Для мониторинга людей и скота высота съёмки - не более 40-50 м.</p>
        </Section>
        <Section title="Как считаются координаты">
          <p className="fs-sm"><b>1. GSD</b> (размер пикселя на земле): GSD = 2·H·tg(FOV/2) / W = 2·{alt}·tg 42° / 640 = <b>{fx(gsd * 100, 2)} см</b>.</p>
          <p className="fs-sm"><b>2. Смещение</b> от надира: Δx = (u - 320)·GSD, Δy = (v - 240)·GSD, с учётом курса БПЛА ψ поворачиваем в систему ENU.</p>
          <p className="fs-sm"><b>3. Перевод в WGS-84:</b> φ = φ₀ + N / M(φ₀), λ = λ₀ + E / (N(φ₀)·cos φ₀) - подробно на <a href="/stage-6">этапе 6</a>.</p>
          <p className="fs-sm"><b>4. Препятствие</b>, если высота класса больше высоты пролёта по маршруту минус запас 5 м.</p>
        </Section>
      </div>
      <Section title="Программная реализация (Python, Ultralytics YOLOv8)">
        <Listing file="stage4_detect.py" code={`
from ultralytics import YOLO
import cv2, math

model = YOLO("yolov8s.pt")
# дообучение на снимках с БПЛА (VisDrone) + собственные классы «опора ЛЭП», «скот»
model.train(data="visdrone_rice.yaml", epochs=80, imgsz=640, batch=16)

FOV, W, H = 84, 640, 480

def pixel_to_gps(u, v, lat0, lon0, alt, yaw_deg):
    gsd = 2 * alt * math.tan(math.radians(FOV / 2)) / W
    dx, dy = (u - W / 2) * gsd, -(v - H / 2) * gsd          # вправо, вперёд
    yaw = math.radians(yaw_deg)
    east  = dx * math.cos(yaw) + dy * math.sin(yaw)
    north = -dx * math.sin(yaw) + dy * math.cos(yaw)
    lat = lat0 + north / 111_132.9
    lon = lon0 + east / (111_412.8 * math.cos(math.radians(lat0)))
    return lat, lon

OBSTACLE_CLASSES = {"pole": 26, "tree": 12, "tractor": 3.2}

frame = cv2.imread("frame_0412.jpg")
res = model.predict(frame, conf=0.35, overlap=0.45)[0]
for box in res.boxes:
    cls = model.names[int(box.cls)]
    u, v = box.xywh[0][:2].tolist()
    lat, lon = pixel_to_gps(u, v, telem.lat, telem.lon, telem.alt, telem.yaw)
    is_obstacle = OBSTACLE_CLASSES.get(cls, 0) > telem.alt - 5
    gis.add_point(cls, float(box.conf), lat, lon, obstacle=is_obstacle)
`} />
      </Section>
      <Section soft title="Анализ результатов">
        <p>На высоте 40 м детектор находит практически все объекты (mAP@0.5 близок к 1), NMS убирает дублирующиеся рамки, а порог уверенности 0,3-0,4 отсекает ложные срабатывания на текстуре посевов. Понижение порога повышает recall, но снижает precision - это компромисс, который выбирается по задаче (для безопасности полёта важнее recall для класса «препятствие»). Каждому объекту присвоены координаты WGS-84 - они передаются на этап 5 (карта) и в ГИС.</p>
      </Section>
      <StepNav href="/stage-4" />
    </>
  );
}
