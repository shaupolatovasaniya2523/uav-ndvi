'use client';
import { useState, useRef, useMemo, useEffect } from 'react';
import { PageHead, Section, Stat, Range, Switcher, Listing, StepNav, Picture } from '@/components/Kit';
import { LinePlot, ColumnPlot } from '@/components/Plot';
import { simulateBands, bandsToNdvi, rgbToNdvi, summarize, binCounts, ndviPalette, zoneStats, expertZones, STRESS_LABELS, leafSpectrum, ndviValue as ndviFn, EXG_CALIB } from '@/lib/vegetation';
import { growTree, classifyTree, describeTree, shareCorrect } from '@/lib/trees';
import { fx, spanValues, bound } from '@/lib/numeric';
import { offsetToLatLon } from '@/lib/geodesy';
import { SITE } from '@/lib/sitemap';

const PHOTOS = [
  { id: 'field_healthy', label: 'Сбор данных (рис. 3)' },
  { id: 'field_stress', label: 'Фитостресс (рис. 3)' },
  { id: 'field_suspect', label: 'Подозрение на стресс (рис. 3)' },
];
const ZONE_COLS = 8, ZONE_ROWS = 6, LOW_NDVI = 0.35;
const ZONE_FILL = { 'не посев': 'rgba(58,124,165,0.25)', 'здоров': 'rgba(61,154,91,0.0)', 'умеренный стресс': 'rgba(217,154,43,0.45)', 'сильный стресс': 'rgba(200,85,61,0.55)' };

function readImage(src) {
  return new Promise((res, rej) => {
    const im = new Image();
    im.onload = () => res(im);
    im.onerror = rej;
    im.src = src;
  });
}
function imagePixels(im, maxW = 360) {
  const s = Math.min(1, maxW / im.width);
  const W = Math.max(8, Math.round(im.width * s)), H = Math.max(8, Math.round(im.height * s));
  const c = document.createElement('canvas');
  c.width = W; c.height = H;
  const ctx = c.getContext('2d');
  ctx.drawImage(im, 0, 0, W, H);
  return { W, H, data: ctx.getImageData(0, 0, W, H).data };
}

function FlowRow({ step, decision }) {
  const items = [
    ['Мультиспектральная камера', 'каналы Red и NIR'],
    ['Сбор данных', 'кадр участка поля'],
    ['Расчёт NDVI', '(NIR - Red) / (NIR + Red)'],
    ['Классификация фитостресса', 'дерево решений по зонам'],
    ['Принятие решения', 'NDVI ниже порога или признаки стресса'],
    [decision ? 'Сделать снимок' : 'Продолжить облёт', decision ? 'детальная съёмка зоны' : 'стресс не выявлен'],
  ];
  return (
    <ol className="flow-row">
      {items.map(([t, d], i) => (
        <li key={i} className={(i <= step ? 'passed' : '') + (i === 5 ? (decision ? ' final-shot' : ' final-go') : '')}>
          <span className="flow-n">{i + 1}</span>
          <b>{t}</b>
          <span className="dim fs-sm">{d}</span>
        </li>
      ))}
    </ol>
  );
}

export default function NdviPage() {
  const [source, setSource] = useState('ms');
  const [sample, setSample] = useState('field_stress');
  const [stress, setStress] = useState(0.8);
  const [seed, setSeed] = useState(11);
  const [thr, setThr] = useState(0.45);
  const [zoneThr, setZoneThr] = useState(30);
  const [palette, setPalette] = useState('gray');
  const [showMask, setShowMask] = useState(true);
  const [upload, setUpload] = useState(null);
  const [cir, setCir] = useState(false);
  const [img, setImg] = useState(null); // {W,H,data} для фото
  const cIn = useRef(null), cNd = useRef(null);

  // загрузка фото
  useEffect(() => {
    if (source === 'ms') return;
    const src = source === 'upload' ? upload : `/samples/${sample}.jpg`;
    if (!src) { setImg(null); return; }
    let alive = true;
    readImage(src).then((im) => alive && setImg(imagePixels(im))).catch(() => setImg(null));
    return () => { alive = false; };
  }, [source, sample, upload]);

  const field = useMemo(() => (source === 'ms' ? simulateBands(240, 160, { seed, stress }) : null), [source, seed, stress]);
  const res = useMemo(() => {
    let W, H, nd;
    if (source === 'ms') { W = field.W; H = field.H; nd = bandsToNdvi(field); }
    else if (img) {
      W = img.W; H = img.H;
      if (source === 'upload' && cir) {
        nd = new Float32Array(W * H);
        for (let i = 0; i < W * H; i++) nd[i] = ndviFn(img.data[4 * i] / 255, img.data[4 * i + 1] / 255); // CIR: NIR в R, Red в G
      } else nd = rgbToNdvi(img.data, W, H);
    } else return null;
    return { W, H, nd, st: summarize(nd), hist: binCounts(nd, 30, -0.2, 1) };
  }, [source, field, img, cir]);

  const model = useMemo(() => {
    const tr = expertZones(360, 5), te = expertZones(150, 77);
    const tree = growTree(tr.X, tr.y, { maxDepth: 4, minLeaf: 4 });
    return { tree, acc: shareCorrect(te.y, te.X.map((x) => classifyTree(tree, x))) };
  }, []);

  const zones = useMemo(() => {
    if (!res) return [];
    const out = [];
    for (let y = 0; y < ZONE_ROWS; y++)
      for (let x = 0; x < ZONE_COLS; x++) {
        const f = zoneStats(res.nd, res.W, res.H, ZONE_COLS, ZONE_ROWS, x, y, LOW_NDVI);
        out.push({ x, y, f, cls: f ? classifyTree(model.tree, f) : 'не посев' });
      }
    return out;
  }, [res, model]);

  const cropZones = zones.filter((z) => z.cls !== 'не посев');
  const stressedZones = cropZones.filter((z) => z.cls !== 'здоров').length;
  const share = cropZones.length ? (stressedZones / cropZones.length) * 100 : 0;
  const lowPix = res ? res.nd.filter((v) => v < thr).length / res.nd.length : 0;
  const decision = res ? res.st.mean < thr || share >= zoneThr : false;
  const reason = !res ? '' : res.st.mean < thr ? `средний NDVI ${fx(res.st.mean, 3)} < порога ${thr}` : share >= zoneThr ? `признаки стресса в ${fx(share, 0)} % зон (>= ${zoneThr} %)` : `NDVI ${fx(res.st.mean, 3)} >= ${thr}, зон со стрессом ${fx(share, 0)} % < ${zoneThr} %`;

  // отрисовка
  useEffect(() => {
    if (!res) return;
    const { W, H, nd } = res;
    const ci = cIn.current, cn = cNd.current;
    if (ci) {
      ci.width = W; ci.height = H;
      const ctx = ci.getContext('2d');
      const id = ctx.createImageData(W, H);
      for (let i = 0; i < W * H; i++) {
        if (source === 'ms') {
          // псевдоцвет «ложные цвета» (CIR): R <- NIR, G <- Red, B <- Red·0.6
          id.data[4 * i] = bound(field.nir[i] * 420, 0, 255); id.data[4 * i + 1] = bound(field.red[i] * 900, 0, 255); id.data[4 * i + 2] = bound(field.red[i] * 500, 0, 255);
        } else { id.data[4 * i] = img.data[4 * i]; id.data[4 * i + 1] = img.data[4 * i + 1]; id.data[4 * i + 2] = img.data[4 * i + 2]; }
        id.data[4 * i + 3] = 255;
      }
      ctx.putImageData(id, 0, 0);
    }
    if (cn) {
      cn.width = W; cn.height = H;
      const ctx = cn.getContext('2d');
      const id = ctx.createImageData(W, H);
      for (let i = 0; i < W * H; i++) {
        const v = nd[i];
        let c;
        if (palette === 'gray') { const g = bound((v - 0.1) / 0.5, 0, 1) * 255; c = [g, g, g]; }
        else c = ndviPalette(v);
        if (showMask && v < thr && v > 0.02) c = [c[0] * 0.4 + 200 * 0.6, c[1] * 0.4 + 60 * 0.6, c[2] * 0.4 + 50 * 0.6];
        id.data.set([c[0], c[1], c[2], 255], 4 * i);
      }
      ctx.putImageData(id, 0, 0);
      const zw = Math.floor(W / ZONE_COLS), zh = Math.floor(H / ZONE_ROWS);
      ctx.lineWidth = 1;
      zones.forEach((z) => {
        ctx.fillStyle = ZONE_FILL[z.cls];
        ctx.fillRect(z.x * zw, z.y * zh, zw, zh);
        ctx.strokeStyle = z.cls === 'здоров' || z.cls === 'не посев' ? 'rgba(255,255,255,0.35)' : z.cls === 'сильный стресс' ? '#c8553d' : '#d99a2b';
        ctx.strokeRect(z.x * zw + 0.5, z.y * zh + 0.5, zw - 1, zh - 1);
      });
    }
  }, [res, zones, palette, showMask, thr, source, field, img]);

  const wl = spanValues(450, 900, 91);
  // координаты зон для снимка (кадр 120 x 80 м с центром в точке съёмки)
  const shot = cropZones.filter((z) => z.cls !== 'здоров').slice(0, 6).map((z) => {
    const e = 430 + ((z.x + 0.5) / ZONE_COLS - 0.5) * 120, n = 255 - ((z.y + 0.5) / ZONE_ROWS - 0.5) * 80;
    return { ...z, g: offsetToLatLon(e, n, SITE) };
  });

  return (
    <>
      <PageHead
        href="/ndvi"
        kicker="Рисунок 3, анализ NDVI"
        title="Интеллектуальное управление моментом съёмки на основе NDVI и признаков фитостресса"
        lead="Мультиспектральная камера даёт каналы Red и NIR, по ним считается индекс NDVI = (NIR - Red)/(NIR + Red). Поле делится на зоны, дерево решений классифицирует фитостресс, и система решает: если NDVI ниже порога или есть признаки стресса - сделать детальный снимок, иначе продолжить облёт."
        chips={[{ text: 'NDVI', tone: 'green' }, { text: 'Decision Tree', tone: 'amber' }, 'Пшеница, Северо-Казахстанская обл.', 'Расчёт по картинке']}
      />
      <Section title="Схема обработки (рис. 3)">
        <FlowRow step={res ? 5 : 1} decision={decision} />
      </Section>

      <Section title="Исходные данные и расчёт NDVI">
        <div className="toolbar">
          <div className="inp">Источник<Switcher options={[['ms', 'Мультиспектральный снимок'], ['photo', 'Картинки из рис. 3'], ['upload', 'Своё изображение']]} value={source} set={setSource} /></div>
          {source === 'photo' && <div className="inp">Фрагмент<Switcher options={PHOTOS.map((s) => [s.id, s.label])} value={sample} set={setSample} /></div>}
          {source === 'ms' && (
            <>
              <Range label="Степень угнетения посевов" value={stress} set={setStress} min={0} max={1} step={0.05} digits={2} />
              <button className="button" onClick={() => setSeed((s) => s + 1)}>Новый участок</button>
            </>
          )}
          {source === 'upload' && (
            <>
              <label className="button">Выбрать файл<input type="file" accept="image/*" hidden onChange={(e) => { const f = e.target.files?.[0]; if (f) setUpload(URL.createObjectURL(f)); }} /></label>
              <label className="inline fs-sm" style={{ fontWeight: 700 }}><input type="checkbox" checked={cir} onChange={(e) => setCir(e.target.checked)} /> снимок в ложных цветах CIR (NIR в красном канале)</label>
            </>
          )}
        </div>
        {source !== 'ms' && (
          <div className="remark warm fs-sm">
            У обычной RGB-фотографии нет канала NIR, поэтому NDVI здесь <b>оценивается</b> по видимому диапазону: индекс избыточной зелени ExG = (2G - R - B)/(R + G + B) линейно приводится к шкале NDVI: NDVI* = {EXG_CALIB.a} + {EXG_CALIB.b}·ExG. Для точного NDVI нужен снимок мультиспектральной камеры (первый режим) или CIR-снимок (галочка при загрузке).
          </div>
        )}
        {source === 'upload' && !upload && <p className="dim">Загрузите снимок поля (JPG/PNG) - расчёт выполнится в браузере, файл никуда не отправляется.</p>}
        {res && (
          <>
            <div className="cols-2">
              <div>
                <canvas ref={cIn} className="surface" style={{ imageRendering: 'auto' }} />
                <div className="fs-sm dim">{source === 'ms' ? 'Синтез каналов в ложных цветах (R = NIR, G = Red): красное - здоровая растительность, зеленоватые пятна - угнетение, полосы - канава, межи и полевые дороги' : 'Исходное изображение'}</div>
              </div>
              <div>
                <canvas ref={cNd} className="surface" style={{ imageRendering: 'pixelated' }} />
                <div className="inline fs-sm" style={{ marginTop: 4, justifyContent: 'space-between' }}>
                  <span className="dim">Карта NDVI, рамки - зоны со стрессом, голубые - не посев</span>
                  <span className="inline">
                    <Switcher options={[['gray', 'шкала 0,1-0,6'], ['color', 'цветная']]} value={palette} set={setPalette} />
                    <label className="inline" style={{ fontWeight: 700 }}><input type="checkbox" checked={showMask} onChange={(e) => setShowMask(e.target.checked)} /> маска NDVI &lt; порога</label>
                  </span>
                </div>
                <div style={{ height: 12, borderRadius: 6, marginTop: 6, background: palette === 'gray' ? 'linear-gradient(90deg,#000,#fff)' : 'linear-gradient(90deg,rgb(150,110,70),rgb(205,160,80),rgb(235,215,100),rgb(150,200,90),rgb(60,150,70),rgb(20,95,50))' }} />
                <div className="inline fs-sm dim" style={{ justifyContent: 'space-between' }}>{palette === 'gray' ? <><span>0,1</span><span>0,35</span><span>0,6</span></> : <><span>0,05</span><span>0,35</span><span>0,65</span><span>0,85</span></>}</div>
              </div>
            </div>
            <div className="cols-4" style={{ marginTop: 14 }}>
              <Stat k="Средний NDVI" v={fx(res.st.mean, 3)} tone={res.st.mean < thr ? 'bad' : 'good'} d={`СКО ${fx(res.st.std, 3)}`} />
              <Stat k="Мин / макс" v={`${fx(res.st.min, 2)} / ${fx(res.st.max, 2)}`} />
              <Stat k="Пикселей ниже порога" v={`${fx(lowPix * 100, 1)} %`} tone={lowPix > 0.2 ? 'warn' : ''} />
              <Stat k="Зон со стрессом" v={`${stressedZones} из ${cropZones.length}`} tone={share >= zoneThr ? 'bad' : 'good'} d={`${fx(share, 0)} %`} />
            </div>
          </>
        )}
      </Section>

      {res && (
        <div className="cols-2">
          <Section title="Принятие решения о съёмке">
            <div className="toolbar">
              <Range label="Порог NDVI" value={thr} set={setThr} min={0.2} max={0.7} step={0.01} digits={2} />
              <Range label="Порог доли зон со стрессом" value={zoneThr} set={setZoneThr} min={5} max={80} step={5} unit=" %" />
            </div>
            <svg viewBox="0 0 520 210" className="surface" style={{ border: 0 }}>
              <defs><marker id="ar3" viewBox="0 0 8 8" refX="7.5" refY="4" markerWidth="8" markerHeight="8" orient="auto"><path d="M0 0 L8 4 L0 8 Z" fill="#5f7d68" /></marker></defs>
              <polygon points="260,10 390,70 260,130 130,70" fill={decision ? '#fbefd6' : '#e6f4e3'} stroke="#c7a45a" strokeWidth="2" />
              <text x="260" y="64" textAnchor="middle" fontSize="14" fontWeight="800" fill="#1d3325">NDVI &lt; {thr.toFixed(2)}</text>
              <text x="260" y="84" textAnchor="middle" fontSize="12" fill="#456352">или есть признаки стресса?</text>
              <path d="M130,70 L60,70 L60,150" stroke="#5f7d68" strokeWidth="2" fill="none" markerEnd="url(#ar3)" />
              <path d="M390,70 L460,70 L460,150" stroke="#5f7d68" strokeWidth="2" fill="none" markerEnd="url(#ar3)" />
              <text x="90" y="62" fontSize="13" fontWeight="800" fill="#2f7d48">Да</text>
              <text x="410" y="62" fontSize="13" fontWeight="800" fill="#2f7d48">Нет</text>
              <rect x="0" y="152" width="140" height="48" rx="10" fill={decision ? '#d99a2b' : '#fff'} stroke="#d99a2b" strokeWidth="2" />
              <text x="70" y="182" textAnchor="middle" fontSize="13.5" fontWeight="800" fill={decision ? '#fff' : '#1d3325'}> Сделать снимок</text>
              <rect x="380" y="152" width="140" height="48" rx="10" fill={!decision ? '#3d9a5b' : '#fff'} stroke="#3d9a5b" strokeWidth="2" />
              <text x="450" y="182" textAnchor="middle" fontSize="13.5" fontWeight="800" fill={!decision ? '#fff' : '#1d3325'}>Продолжить облёт</text>
            </svg>
            <div className={'remark ' + (decision ? 'warm' : '')}>
              <b>Решение: {decision ? 'СДЕЛАТЬ СНИМОК' : 'ПРОДОЛЖИТЬ ОБЛЁТ'}</b> - {reason}.
            </div>
            {decision && shot.length > 0 && (
              <div className="tbl">
                <table className="data-tbl">
                  <thead><tr><th>Зона</th><th>Класс</th><th className="rnum">NDVI</th><th>Координаты снимка</th></tr></thead>
                  <tbody>
                    {shot.map((z) => (
                      <tr key={`${z.x}-${z.y}`}><td>{String.fromCharCode(65 + z.y)}{z.x + 1}</td><td><span className={'label ' + (z.cls === 'сильный стресс' ? 'alert' : 'caution')}>{z.cls}</span></td><td className="rnum">{fx(z.f[0], 3)}</td><td className="fs-sm">{z.g.lat.toFixed(6)}, {z.g.lon.toFixed(6)}</td></tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Section>
          <Section title="Гистограмма NDVI">
            <ColumnPlot w={480} h={230} rows={res.hist.map((h) => ({ label: h.x.toFixed(1), value: h.c }))} tintOf={(d, i) => { const c = ndviPalette(res.hist[i].x); return res.hist[i].x < thr ? '#c8553d' : `rgb(${c.join(',')})`; }} captionStep={5} captionOf={(d, i) => res.hist[i].x.toFixed(1)} cut={(thr + 0.2) / 1.2} xTitle="NDVI" yTitle="пикселей" />
            <p className="fs-sm" style={{ marginTop: 8 }}>Красным - пиксели ниже порога. Типичные значения: вода и мокрая почва &lt; 0, открытая почва 0,05-0,2, угнетённые посевы 0,2-0,4, здоровая пшеница в фазе кущения-колошения 0,5-0,8.</p>
          </Section>
        </div>
      )}

      <div className="cols-2">
        <Section title="Почему NDVI работает: спектры отражения">
          <LinePlot h={220} w={480} xTitle="длина волны, нм" yTitle="коэфф. отражения" yLo={0} yHi={0.55} shade={[{ x0: 630, x1: 690, tint: '#f8e0da' }, { x0: 780, x1: 900, tint: '#dcebf4' }]} lines={[
            { title: 'здоровое растение', pts: wl.map((w) => [w, leafSpectrum(w)]), tint: '#3d9a5b', lw: 2.6 },
            { title: 'фитостресс', pts: wl.map((w) => [w, leafSpectrum(w, true)]), tint: '#d99a2b', lw: 2.6 },
          ]} />
          <p className="fs-sm">Хлорофилл поглощает красный свет (полоса Red, 630-690 нм), а клеточная структура листа сильно отражает ближний ИК (NIR, 780-900 нм). При стрессе отражение в Red растёт, в NIR падает, «красный край» смещается - NDVI снижается (иллюстративная модель кривых).</p>
        </Section>
        <Section title="Классификатор фитостресса (дерево решений)">
          <p className="fs-sm">Признаки зоны (по пикселям растительности, NDVI не ниже 0,2): средний NDVI, СКО NDVI, доля пикселей с NDVI &lt; {LOW_NDVI}. Обучение на экспертной разметке зон (синтетическая выборка 360 зон, 3 класса). Точность на тестовой выборке: <b>{fx(model.acc * 100, 1)} %</b>.</p>
          <pre className="listing" style={{ maxHeight: 220, fontSize: 12 }}>{describeTree(model.tree, ['NDVI_ср', 'NDVI_ско', 'доля_низких'], (v) => v.toFixed(3)).join('\n')}</pre>
          <div className="key"><span><i style={{ background: '#d99a2b' }} />умеренный стресс</span><span><i style={{ background: '#c8553d' }} />сильный стресс</span><span><i style={{ background: '#e6f4e3', border: '1px solid #9c9' }} />здоров</span><span><i style={{ background: '#bcd6e8' }} />не посев (вода, межи)</span></div>
        </Section>
      </div>

      <Section title="Программная реализация (Python)">
        <Listing file="ndvi_trigger.py" code={`
import numpy as np, rasterio
from sklearn.tree import DecisionTreeClassifier
import joblib

clf: DecisionTreeClassifier = joblib.load("stress_tree.pkl")     # признаки: mean_of, stdev, low_share
NDVI_THR, ZONE_THR, LOW_NDVI = ${thr.toFixed(2)}, ${(zoneThr / 100).toFixed(2)}, ${LOW_NDVI}

def ndvi_index(nir, red):
    nir, red = nir.astype("float32"), red.astype("float32")
    return np.where(nir + red == 0, 0, (nir - red) / (nir + red))

def zone_features(nd, gx=${ZONE_COLS}, gy=${ZONE_ROWS}):
    h, w = nd.shape; zh, zw = h // gy, w // gx
    for y in range(gy):
        for x in range(gx):
            z = nd[y*zh:(y+1)*zh, x*zw:(x+1)*zw]
            yield (x, y), [z.mean(), z.std(), (z < LOW_NDVI).mean()]

with rasterio.open("frame_multispectral.tif") as src:   # каналы: 3 = Red, 4 = NIR
    red, nir = src.read(3), src.read(4)

nd = ndvi_index(nir, red)
zones = {xy: clf.predict([f])[0] for xy, f in zone_features(nd)}
share = np.mean([c != "healthy" for c in zones.values()])

if nd.mean() < NDVI_THR or share >= ZONE_THR:            # NDVI < порог / есть признаки стресса
    camera.trigger(high_res=True)                        # Да -> сделать снимок
    for (x, y), c in zones.items():
        if c != "healthy":
            gis.add_stress_zone(zone_to_latlon(x, y), c, ndvi_value=float(nd.mean()))
else:
    mission.continue_route()                             # Нет -> продолжить облёт
`} />
      </Section>

      <div className="cols-2">
        <Section soft title="Анализ результатов">
          <p>На мультиспектральном снимке NDVI чётко разделяет воду в канаве (&lt; 0), межи и полевые дороги (около 0,15), здоровую пшеницу (0,6-0,8) и очаги угнетения (0,2-0,4). При росте степени угнетения средний NDVI падает, доля зон со стрессом растёт, и при превышении порога система переключает камеру в режим детальной съёмки, передавая координаты проблемных зон в ГИС.</p>
          <p style={{ marginBottom: 0 }}>Для фрагментов фото рис. 3 оценка NDVI по RGB показывает тот же порядок: «сбор данных» - самый высокий индекс (около 0,57), «фитостресс» - самый низкий (около 0,50) с бурыми пятнами, «подозрение на стресс» - промежуточный (около 0,53). Если поднять порог NDVI до 0,55, этот фрагмент тоже получит решение «сделать снимок», а здоровое поле по-прежнему нет. Такое управление моментом съёмки экономит память и энергию: детальные кадры делаются только там, где они нужны агроному.</p>
        </Section>
        <Picture src="/figures/fig3.png" caption="Рисунок 3 - исходная схема из задания" />
      </div>
      <StepNav href="/ndvi" />
    </>
  );
}
