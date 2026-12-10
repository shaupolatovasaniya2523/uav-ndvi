// Нечёткая система Мамдани: треугольные/трапециевидные функции принадлежности,
// min-импликация, max-агрегация, дефаззификация методом центра тяжести.
export const triMf = (a, b, c) => (x) => Math.max(0, Math.min((x - a) / (b - a || 1e-9), (c - x) / (c - b || 1e-9)));
export const trapMf = (a, b, c, d) => (x) =>
  Math.max(0, Math.min(a === b ? 1 : (x - a) / (b - a), 1, c === d ? 1 : (d - x) / (d - c)));

// Лингвистические переменные системы оценки риска полёта
const battery = {
  label: 'Заряд АКБ', unit: '%', min: 0, max: 100,
  sets: { 'малый': trapMf(0, 0, 18, 38), 'половинный': triMf(28, 52, 74), 'полный': trapMf(62, 82, 100, 100) },
};
const obstacle = {
  label: 'Расстояние до препятствия', unit: 'м', min: 0, max: 60,
  sets: { 'вплотную': trapMf(0, 0, 6, 14), 'рядом': triMf(9, 21, 34), 'далеко': trapMf(26, 42, 60, 60) },
};
const wind = {
  label: 'Скорость ветра', unit: 'м/с', min: 0, max: 20,
  sets: { 'штиль': trapMf(0, 0, 2.5, 6.5), 'умеренный': triMf(4.5, 8.5, 12.5), 'порывистый': trapMf(10.5, 14.5, 20, 20) },
};
const risk = {
  label: 'Уровень риска', min: 0, max: 100,
  sets: { 'низкий': trapMf(0, 0, 14, 34), 'повышенный': triMf(24, 44, 64), 'высокий': triMf(54, 71, 87), 'предельный': trapMf(77, 89, 100, 100) },
};

// База правил: [условия, следствие]
const RULES = [
  [{ battery: 'полный', obstacle: 'далеко', wind: 'штиль' }, 'низкий'],
  [{ battery: 'полный', obstacle: 'далеко', wind: 'умеренный' }, 'низкий'],
  [{ battery: 'половинный', obstacle: 'далеко', wind: 'штиль' }, 'низкий'],
  [{ battery: 'половинный', obstacle: 'далеко', wind: 'умеренный' }, 'повышенный'],
  [{ obstacle: 'рядом' }, 'повышенный'],
  [{ wind: 'порывистый' }, 'высокий'],
  [{ obstacle: 'вплотную' }, 'высокий'],
  [{ obstacle: 'вплотную', wind: 'порывистый' }, 'предельный'],
  [{ battery: 'малый' }, 'предельный'],
  [{ battery: 'половинный', wind: 'порывистый' }, 'предельный'],
];

export const RISK_MODEL = { inputs: { battery, obstacle, wind }, output: risk, rules: RULES };

export function inferRisk(values, sys = RISK_MODEL, steps = 201) {
  const fired = sys.rules.map(([ante, cons]) => {
    const degs = Object.entries(ante).map(([k, s]) => sys.inputs[k].sets[s](values[k]));
    return { ante, cons, w: Math.min(...degs) };
  });
  const { min, max } = sys.output;
  const xs = Array.from({ length: steps }, (_, i) => min + ((max - min) * i) / (steps - 1));
  const agg = xs.map((x) => Math.max(0, ...fired.map((r) => Math.min(r.w, sys.output.sets[r.cons](x)))));
  const num = xs.reduce((s, x, i) => s + x * agg[i], 0);
  const den = agg.reduce((s, v) => s + v, 0);
  const crisp = den > 0 ? num / den : 0;
  return { fired, xs, agg, crisp };
}

export function chooseAction(r) {
  if (r < 30) return { code: 'CONTINUE', text: 'Продолжить миссию по плану', tone: 'ok' };
  if (r < 55) return { code: 'SLOW', text: 'Снизить скорость и повысить частоту съёмки датчиков', tone: 'warn' };
  if (r < 75) return { code: 'AVOID', text: 'Манёвр облёта / набор высоты, перепланировать маршрут (A*)', tone: 'warn' };
  return { code: 'RTL', text: 'Возврат в точку взлёта (Return-To-Launch)', tone: 'bad' };
}
