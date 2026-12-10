// Классификационные деревья (критерий Джини) и ансамбль «случайный лес».
// Дерево строится по индексам объектов, без копирования обучающей выборки.
import { seeded } from './numeric';

function countLabels(labels, idx) {
  const counts = new Map();
  for (const i of idx) counts.set(labels[i], (counts.get(labels[i]) || 0) + 1);
  return counts;
}
function impurity(counts, total) {
  let sq = 0;
  counts.forEach((c) => { sq += (c / total) * (c / total); });
  return 1 - sq;
}
function topLabel(counts) {
  let best = null, bestCount = -1;
  counts.forEach((c, lab) => { if (c > bestCount) { best = lab; bestCount = c; } });
  return best;
}

// Кандидаты порогов: до 24 квантилей значений признака
function candidateCuts(X, idx, f) {
  const vals = idx.map((i) => X[i][f]).sort((a, b) => a - b);
  const cuts = new Set();
  const parts = Math.min(24, vals.length - 1);
  for (let q = 1; q <= parts; q++) {
    const k = Math.floor((q * (vals.length - 1)) / (parts + 1));
    if (vals[k] !== vals[k + 1]) cuts.add((vals[k] + vals[k + 1]) / 2);
  }
  return [...cuts];
}

function buildNode(X, y, idx, depth, cfg) {
  const counts = countLabels(y, idx);
  const node = { n: idx.length, pred: topLabel(counts), gini: impurity(counts, idx.length) };
  if (depth >= cfg.maxDepth || idx.length < 2 * cfg.minLeaf || node.gini === 0) return node;

  let features = [...Array(X[0].length).keys()];
  if (cfg.featSubset) {
    // перемешивание Фишера-Йетса и выбор части признаков
    for (let i = features.length - 1; i > 0; i--) {
      const j = Math.floor(cfg.rand() * (i + 1));
      [features[i], features[j]] = [features[j], features[i]];
    }
    features = features.slice(0, cfg.featSubset);
  }

  let split = null;
  for (const f of features) {
    for (const cut of candidateCuts(X, idx, f)) {
      const left = [], right = [];
      for (const i of idx) (X[i][f] <= cut ? left : right).push(i);
      if (left.length < cfg.minLeaf || right.length < cfg.minLeaf) continue;
      const score = (left.length * impurity(countLabels(y, left), left.length) + right.length * impurity(countLabels(y, right), right.length)) / idx.length;
      if (split === null || score < split.score) split = { f, cut, score, left, right };
    }
  }
  if (!split || split.score >= node.gini) return node;
  node.f = split.f;
  node.thr = split.cut;
  node.left = buildNode(X, y, split.left, depth + 1, cfg);
  node.right = buildNode(X, y, split.right, depth + 1, cfg);
  return node;
}

export function growTree(X, y, { maxDepth = 4, minLeaf = 3, featSubset = 0, rand = Math.random } = {}) {
  return buildNode(X, y, X.map((_, i) => i), 0, { maxDepth, minLeaf, featSubset, rand });
}

export function classifyTree(node, x) {
  let cur = node;
  while (cur.left) cur = x[cur.f] <= cur.thr ? cur.left : cur.right;
  return cur.pred;
}

// Текстовое представление дерева для отчёта
export function describeTree(root, names, fmtThr = (v) => v.toFixed(2)) {
  const lines = [];
  const walk = (node, pad) => {
    if (!node.left) { lines.push(`${pad}итог: ${node.pred}  (n=${node.n})`); return; }
    lines.push(`${pad}если ${names[node.f]} <= ${fmtThr(node.thr, node.f)}:`);
    walk(node.left, pad + '   ');
    lines.push(`${pad}иначе:`);
    walk(node.right, pad + '   ');
  };
  walk(root, '');
  return lines;
}

// Случайный лес: бутстрэп-выборки и случайное подмножество признаков в каждом узле
export function growForest(X, y, { trees = 25, maxDepth = 5, seed = 3 } = {}) {
  const rand = seeded(seed);
  const featSubset = Math.max(1, Math.round(Math.sqrt(X[0].length)));
  const forest = [];
  while (forest.length < trees) {
    const sample = X.map(() => Math.floor(rand() * X.length));
    const root = buildNode(X, y, sample, 0, { maxDepth, minLeaf: 2, featSubset, rand });
    forest.push(root);
  }
  const predict = (x) => {
    const ballot = new Map();
    for (const t of forest) { const v = classifyTree(t, x); ballot.set(v, (ballot.get(v) || 0) + 1); }
    return topLabel(ballot);
  };
  return { forest, predict };
}

export function shareCorrect(truth, guess) {
  let hit = 0;
  truth.forEach((v, i) => { if (v === guess[i]) hit++; });
  return hit / truth.length;
}

export function errorMatrix(truth, guess, classes) {
  const pos = new Map(classes.map((c, i) => [c, i]));
  const m = classes.map(() => new Array(classes.length).fill(0));
  truth.forEach((v, i) => { m[pos.get(v)][pos.get(guess[i])]++; });
  return m;
}
