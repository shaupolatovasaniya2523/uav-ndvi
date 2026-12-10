'use client';
import { useState, useMemo, useEffect } from 'react';
import { PageHead, Section, Checklist, Stat, Range, Listing, StepNav } from '@/components/Kit';
import { LinePlot, ColumnPlot, SERIES_COLORS } from '@/components/Plot';
import { RISK_MODEL, inferRisk, chooseAction } from '@/lib/fuzzyRisk';
import { growTree, classifyTree, describeTree, growForest, shareCorrect, errorMatrix } from '@/lib/trees';
import { seeded, fx, spanValues } from '@/lib/numeric';

const MOVES = { CONTINUE: 'продолжить', SURVEY: 'доп. съёмка', SLOW: 'снизить скорость', AVOID: 'облёт', RTL: 'возврат' };
const FEATURE_NAMES = ['заряд, %', 'препятствие, м', 'ветер, м/с', 'NDVI', 'HDOP'];

function expertLabel(x) {
  const [battery, obstacle, wind, nd, hdop] = x;
  let a = chooseAction(inferRisk({ battery, obstacle, wind }, RISK_MODEL, 101).crisp).code;
  if (a === 'CONTINUE' && hdop > 2.5) a = 'SLOW';
  if (a === 'CONTINUE' && nd < 0.45) a = 'SURVEY';
  return a;
}
function situations(n, seed) {
  const r = seeded(seed), X = [], y = [];
  for (let i = 0; i < n; i++) {
    const x = [r.range(5, 100), r.range(1, 60), r.range(0, 18), r.range(0.15, 0.8), r.range(0.6, 4)];
    X.push(x.map((v) => +v.toFixed(2)));
    let l = expertLabel(x);
    if (r() < 0.03) l = Object.keys(MOVES)[Math.floor(r() * 5)]; // шум разметки
    y.push(l);
  }
  return { X, y };
}

function MembershipPlot({ name, value }) {
  const inp = RISK_MODEL.inputs[name];
  const xs = spanValues(inp.min, inp.max, 121);
  return (
    <div>
      <h3 style={{ fontSize: 14 }}>{inp.label}: <span style={{ color: '#2f7d48' }}>{value} {inp.unit}</span></h3>
      <LinePlot h={150} w={360} yLo={0} yHi={1.05} showKey
        lines={[
          ...Object.entries(inp.sets).map(([s, f], i) => ({ title: `${s} (${fx(f(value), 2)})`, pts: xs.map((x) => [x, f(x)]), tint: SERIES_COLORS[i], lw: 2 })),
          { pts: [[value, 0], [value, 1.05]], tint: '#1d3325', pattern: '4 3', lw: 1.5 },
        ]}
      />
    </div>
  );
}

export default function Stage7() {
  const [ml, setMl] = useState(null);
  useEffect(() => setMl(fitModels()), []);
  if (!ml) return <Section title="Обучение моделей..." />;
  return <Workspace ml={ml} />;
}

function fitModels() {
  {
    const tr = situations(900, 1), te = situations(300, 2);
    const tree = growTree(tr.X, tr.y, { maxDepth: 5, minLeaf: 4 });
    const rf = growForest(tr.X, tr.y, { trees: 30, maxDepth: 7 });
    const pT = te.X.map((x) => classifyTree(tree, x)), pF = te.X.map((x) => rf.predict(x));
    const classes = Object.keys(MOVES);
    // важность признаков: число разбиений по признаку во всех деревьях леса
    const imp = new Array(5).fill(0);
    const walk = (n) => { if (n.left) { imp[n.f]++; walk(n.left); walk(n.right); } };
    rf.forest.forEach(walk);
    const s = imp.reduce((a, b) => a + b, 0);
    return { tree, rf, accT: shareCorrect(te.y, pT), accF: shareCorrect(te.y, pF), cm: errorMatrix(te.y, pF, classes), classes, imp: imp.map((v) => v / s), nTr: tr.X.length, nTe: te.X.length };
  }
}

function Workspace({ ml }) {
  const [battery, setBattery] = useState(48);
  const [obstacle, setObstacle] = useState(18);
  const [wind, setWind] = useState(9);
  const [nd, setNd] = useState(0.41);
  const [hdop, setHdop] = useState(1.1);
  const fz = useMemo(() => inferRisk({ battery, obstacle, wind }), [battery, obstacle, wind]);
  const act = chooseAction(fz.crisp);
  const x = [battery, obstacle, wind, nd, hdop];
  const rfPred = ml.rf.predict(x), dtPred = classifyTree(ml.tree, x);
  const expert = expertLabel(x);

  return (
    <>
      <PageHead
        href="/stage-7"
        lead="Интеллектуальное принятие решений: нечёткая система Мамдани оценивает риск при неопределённости данных, а модели «дерево решений» и «случайный лес», обученные на экспертной разметке, выбирают действие миссии с учётом состояния посевов (NDVI) и качества навигации."
        chips={[{ text: 'Fuzzy Logic (Мамдани)', tone: 'green' }, { text: 'Decision Tree / Random Forest', tone: 'amber' }, '5 действий миссии', 'Результаты обучения']}
      />
      <Section title="Выполняемые задачи">
        <Checklist items={['Фаззификация входов: заряд АКБ, расстояние до препятствия, ветер', 'База из 10 нечётких правил «ЕСЛИ ... ТО ...», импликация min, агрегация max', 'Дефаззификация методом центра тяжести, на выходе уровень риска 0-100', 'Обучение дерева решений и случайного леса, сравнение точности, выбор действия']} />
      </Section>
      <Section title="Текущая ситуация в полёте">
        <div className="toolbar">
          <Range expertLabel="Заряд АКБ" value={battery} set={setBattery} min={0} max={100} unit=" %" />
          <Range expertLabel="До препятствия" value={obstacle} set={setObstacle} min={0} max={60} unit=" м" />
          <Range expertLabel="Ветер" value={wind} set={setWind} min={0} max={20} step={0.5} unit=" м/с" digits={1} />
          <Range expertLabel="NDVI участка" value={nd} set={setNd} min={0.1} max={0.8} step={0.01} digits={2} />
          <Range expertLabel="HDOP" value={hdop} set={setHdop} min={0.6} max={4} step={0.1} digits={1} />
        </div>
        <div className="cols-4">
          <Stat k="Риск (Мамдани)" v={fx(fz.crisp, 1)} tone={act.tone === 'ok' ? 'good' : act.tone === 'bad' ? 'bad' : 'warn'} d={act.text} />
          <Stat k="Решение эксперта" v={MOVES[expert]} d="правила + NDVI + HDOP" />
          <Stat k="Дерево решений" v={MOVES[dtPred]} tone={dtPred === expert ? 'good' : 'warn'} />
          <Stat k="Случайный лес" v={MOVES[rfPred]} tone={rfPred === expert ? 'good' : 'warn'} />
        </div>
      </Section>
      <Section title="Нечёткая логика: функции принадлежности и вывод">
        <div className="cols-3">
          <MembershipPlot name="battery" value={battery} />
          <MembershipPlot name="obstacle" value={obstacle} />
          <MembershipPlot name="wind" value={wind} />
        </div>
        <div className="cols-wide" style={{ marginTop: 14 }}>
          <div>
            <h3>Агрегированный выход и центр тяжести</h3>
            <LinePlot h={210} yLo={0} yHi={1.05} xTitle="уровень риска" lines={[
              ...Object.entries(RISK_MODEL.output.sets).map(([s, f], i) => ({ title: s, pts: fz.xs.map((v) => [v, f(v)]), tint: SERIES_COLORS[i], lw: 1.2, alpha: 0.6, pattern: '4 3' })),
              { title: 'агрегированная функция', pts: fz.xs.map((v, i) => [v, fz.agg[i]]), tint: '#1d3325', lw: 2.6 },
              { title: `центр тяжести = ${fx(fz.crisp, 1)}`, pts: [[fz.crisp, 0], [fz.crisp, 1.05]], tint: '#c8553d', lw: 2 },
            ]} />
          </div>
          <div className="tbl">
            <table className="data-tbl">
              <thead><tr><th>Правило</th><th className="rnum">μ</th></tr></thead>
              <tbody>
                {fz.fired.map((r, i) => (
                  <tr key={i} style={{ opacity: r.w > 0 ? 1 : 0.45 }}>
                    <td className="fs-sm">ЕСЛИ {Object.entries(r.ante).map(([k, v]) => `${RISK_MODEL.inputs[k].label.toLowerCase()} = ${v}`).join(' И ')} ТО <b>{r.cons}</b></td>
                    <td className="rnum"><b style={{ color: r.w > 0 ? '#2f7d48' : undefined }}>{fx(r.w, 2)}</b></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </Section>
      <Section title="Результаты обучения: дерево решений и случайный лес" sub={`Синтетическая выборка ситуаций, размеченная экспертными правилами (3 % шума разметки): обучение - ${ml.nTr}, тест - ${ml.nTe}.`}>
        <div className="cols-4">
          <Stat k="Точность дерева (глубина 5)" v={`${fx(ml.accT * 100, 1)} %`} />
          <Stat k="Точность леса (30 деревьев)" v={`${fx(ml.accF * 100, 1)} %`} tone="good" />
          <Stat k="Признаков" v="5" d={FEATURE_NAMES.join(', ')} />
          <Stat k="Классов" v="5" d={Object.values(MOVES).join(', ')} />
        </div>
        <div className="cols-2" style={{ marginTop: 14 }}>
          <div>
            <h3>Матрица ошибок случайного леса</h3>
            <div className="tbl">
              <table className="data-tbl">
                <thead><tr><th>факт \ прогноз</th>{ml.classes.map((c) => <th key={c} className="rnum">{MOVES[c]}</th>)}</tr></thead>
                <tbody>
                  {ml.cm.map((row, i) => (
                    <tr key={i}><td><b>{MOVES[ml.classes[i]]}</b></td>{row.map((v, j) => <td key={j} className="rnum" style={{ background: i === j ? '#d9efd9' : v ? '#fbefd6' : undefined }}>{v}</td>)}</tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
          <div>
            <h3>Важность признаков (доля разбиений)</h3>
            <ColumnPlot w={480} h={210} rows={FEATURE_NAMES.map((f, i) => ({ label: f, value: +(ml.imp[i] * 100).toFixed(1) }))} valueText={(v) => v + ' %'} />
          </div>
        </div>
        <details className="fold" style={{ marginTop: 10 }}>
          <summary>Структура обученного дерева решений</summary>
          <pre className="listing" style={{ maxHeight: 360 }}>{describeTree(ml.tree, FEATURE_NAMES, (v) => v.toFixed(2)).join('\n').replace(/итог: (\w+)/g, (_, c) => 'итог: ' + (MOVES[c] || c))}</pre>
        </details>
      </Section>
      <Section title="Программная реализация (Python: NumPy, scikit-learn, XGBoost)">
        <Listing file="risk_and_models.py" code={`
"""Оценка риска нечёткой системой Мамдани (NumPy) и обучение классификаторов действий"""
import numpy as np
from sklearn.tree import DecisionTreeClassifier
from sklearn.ensemble import RandomForestClassifier
from xgboost import XGBClassifier

def trap(x, a, b, c, d):
    left = np.where(b > a, (x - a) / (b - a + 1e-12), 1.0)
    right = np.where(d > c, (d - x) / (d - c + 1e-12), 1.0)
    return np.clip(np.minimum(np.minimum(left, right), 1.0), 0.0, 1.0)

def tri(x, a, b, c):
    return trap(x, a, b, b, c)

TERMS = {
    "battery":  {"малый": (0, 0, 18, 38), "половинный": (28, 52, 52, 74), "полный": (62, 82, 100, 100)},
    "obstacle": {"вплотную": (0, 0, 6, 14), "рядом": (9, 21, 21, 34), "далеко": (26, 42, 60, 60)},
    "wind":     {"штиль": (0, 0, 2.5, 6.5), "умеренный": (4.5, 8.5, 8.5, 12.5), "порывистый": (10.5, 14.5, 20, 20)},
}
RISK = {"низкий": (0, 0, 14, 34), "повышенный": (24, 44, 44, 64), "высокий": (54, 71, 71, 87), "предельный": (77, 89, 100, 100)}
RULES = [({"obstacle": "рядом"}, "повышенный"), ({"wind": "порывистый"}, "высокий"),
         ({"obstacle": "вплотную"}, "высокий"), ({"battery": "малый"}, "предельный")]   # + ещё 6 правил

def risk_level(**inputs):
    axis = np.linspace(0, 100, 201)
    output = np.zeros_like(axis)
    for cond, result in RULES:
        strength = min(trap(inputs[k], *TERMS[k][v]) for k, v in cond.items())
        output = np.maximum(output, np.minimum(strength, trap(axis, *RISK[result])))
    return float((axis * output).sum() / (output.sum() + 1e-12))     # центр тяжести

print("риск:", round(risk_level(battery=48, obstacle=18, wind=9), 1))

X_train, X_test, y_train, y_test = load_flight_situations()   # заряд, препятствие, ветер, NDVI, HDOP
models = {
    "дерево": DecisionTreeClassifier(max_depth=5),
    "лес": RandomForestClassifier(n_estimators=30, max_depth=7, random_state=3),
    "XGBoost": XGBClassifier(n_estimators=200, max_depth=4, learning_rate=0.1),
}
for name, model in models.items():
    print(name, model.fit(X_train, y_train).score(X_test, y_test))
`} />
      </Section>
      <Section soft title="Анализ результатов">
        <p>Нечёткая система плавно переводит неопределённые показания датчиков в уровень риска: при заряде 48 %, препятствии в 18 м и ветре 9 м/с срабатывает правило с выходом «повышенный» (степень 0,75), центр тяжести даёт риск около 44, и дрон снижает скорость. Если препятствие приблизится до 10 м, добавляется правило «высокий», риск растёт примерно до 65 и решение меняется на облёт. Случайный лес превосходит одиночное дерево по точности ({fx(ml.accF * 100, 1)} % против {fx(ml.accT * 100, 1)} %) за счёт усреднения ансамбля; наибольший вклад дают расстояние до препятствия, ветер и заряд АКБ. Ошибки сосредоточены на границах классов, где и эксперт затруднился бы. Одиночное дерево остаётся полезным как интерпретируемая модель для отчёта.</p>
      </Section>
      <StepNav href="/stage-7" />
    </>
  );
}
