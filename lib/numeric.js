// Базовая математика: генератор случайных чисел, статистика, регрессия, фильтры.

// Воспроизводимый генератор псевдослучайных чисел (алгоритм SFC32).
// Начальное состояние получаем из номера seed, чтобы каждый запуск давал те же данные.
export function seeded(seed = 1) {
  let s0 = 0x9e3779b9 ^ seed, s1 = 0x243f6a88 + seed * 31, s2 = 0xb7e15162 - seed, s3 = seed | 0;
  const draw = () => {
    s0 >>>= 0; s1 >>>= 0; s2 >>>= 0; s3 >>>= 0;
    let t = (s0 + s1) | 0;
    s0 = s1 ^ (s1 >>> 9);
    s1 = (s2 + (s2 << 3)) | 0;
    s2 = (s2 << 21) | (s2 >>> 11);
    s3 = (s3 + 1) | 0;
    t = (t + s3) | 0;
    s2 = (s2 + t) | 0;
    return (t >>> 0) / 4294967296;
  };
  for (let i = 0; i < 12; i++) draw(); // «прогрев» генератора
  // нормальное распределение: полярный метод Марсальи с запасным значением
  let spare = null;
  draw.gauss = () => {
    if (spare !== null) { const v = spare; spare = null; return v; }
    let x, y, q;
    do { x = 2 * draw() - 1; y = 2 * draw() - 1; q = x * x + y * y; } while (q === 0 || q >= 1);
    const k = Math.sqrt((-2 * Math.log(q)) / q);
    spare = y * k;
    return x * k;
  };
  draw.range = (lo, hi) => lo + (hi - lo) * draw();
  return draw;
}

export const bound = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);

export function meanOf(values) {
  if (!values.length) return 0;
  let acc = 0;
  for (const v of values) acc += v;
  return acc / values.length;
}
export function stdev(values) {
  const m = meanOf(values);
  let acc = 0;
  for (const v of values) acc += (v - m) * (v - m);
  return Math.sqrt(acc / (values.length || 1));
}
// среднеквадратическое расхождение двух рядов
export function rms(est, ref) {
  let acc = 0;
  for (let i = 0; i < est.length; i++) acc += (est[i] - ref[i]) * (est[i] - ref[i]);
  return Math.sqrt(acc / (est.length || 1));
}
export const fx = (v, digits = 2) => (Number.isFinite(v) ? v.toFixed(digits) : '-');
export function spanValues(from, to, count) {
  const out = new Array(count);
  for (let i = 0; i < count; i++) out[i] = from + ((to - from) * i) / (count - 1);
  return out;
}

export function rSquared(obs, fit) {
  const m = meanOf(obs);
  let resid = 0, total = 0;
  obs.forEach((v, i) => { resid += (v - fit[i]) ** 2; total += (v - m) ** 2; });
  return total ? 1 - resid / total : 1;
}

// Решение системы с симметричной положительно определённой матрицей разложением Холецкого
function choleskySolve(A, rhs) {
  const n = rhs.length;
  const L = Array.from({ length: n }, () => new Float64Array(n));
  for (let i = 0; i < n; i++) {
    for (let j = 0; j <= i; j++) {
      let sum = A[i][j];
      for (let k = 0; k < j; k++) sum -= L[i][k] * L[j][k];
      L[i][j] = i === j ? Math.sqrt(Math.max(sum, 1e-18)) : sum / L[j][j];
    }
  }
  const z = new Float64Array(n);
  for (let i = 0; i < n; i++) { let s = rhs[i]; for (let k = 0; k < i; k++) s -= L[i][k] * z[k]; z[i] = s / L[i][i]; }
  const sol = new Array(n).fill(0);
  for (let i = n - 1; i >= 0; i--) { let s = z[i]; for (let k = i + 1; k < n; k++) s -= L[k][i] * sol[k]; sol[i] = s / L[i][i]; }
  return sol;
}

// МНК-аппроксимация полиномом степени deg; возвращает коэффициенты c0..c_deg
export function fitPoly(xs, ys, deg) {
  const m = deg + 1;
  const gram = Array.from({ length: m }, () => new Array(m).fill(0));
  const rhs = new Array(m).fill(0);
  xs.forEach((x, i) => {
    const row = [1];
    for (let k = 1; k < m; k++) row.push(row[k - 1] * x);
    for (let r = 0; r < m; r++) {
      rhs[r] += row[r] * ys[i];
      for (let c = 0; c < m; c++) gram[r][c] += row[r] * row[c];
    }
  });
  return choleskySolve(gram, rhs);
}
// значение полинома по схеме Горнера
export function evalPoly(coef, x) {
  let acc = 0;
  for (let k = coef.length - 1; k >= 0; k--) acc = acc * x + coef[k];
  return acc;
}

// ---------- матрицы малой размерности ----------
export function mMul(A, B) {
  const out = [];
  for (let i = 0; i < A.length; i++) {
    out.push(new Array(B[0].length).fill(0));
    for (let k = 0; k < B.length; k++) for (let j = 0; j < B[0].length; j++) out[i][j] += A[i][k] * B[k][j];
  }
  return out;
}
export function mT(A) {
  const out = [];
  for (let j = 0; j < A[0].length; j++) out.push(A.map((row) => row[j]));
  return out;
}
export const mAdd = (A, B) => A.map((row, i) => row.map((v, j) => v + B[i][j]));
export const mSub = (A, B) => A.map((row, i) => row.map((v, j) => v - B[i][j]));
export function identity(n) {
  const out = [];
  for (let i = 0; i < n; i++) { const row = new Array(n).fill(0); row[i] = 1; out.push(row); }
  return out;
}
// обратная матрица через LU-разложение с перестановкой строк
export function mInv(A) {
  const n = A.length;
  const LU = A.map((row) => row.slice());
  const perm = [...Array(n).keys()];
  for (let k = 0; k < n; k++) {
    let piv = k;
    for (let i = k + 1; i < n; i++) if (Math.abs(LU[i][k]) > Math.abs(LU[piv][k])) piv = i;
    if (piv !== k) { [LU[k], LU[piv]] = [LU[piv], LU[k]]; [perm[k], perm[piv]] = [perm[piv], perm[k]]; }
    const d = LU[k][k] || 1e-12;
    for (let i = k + 1; i < n; i++) {
      LU[i][k] /= d;
      for (let j = k + 1; j < n; j++) LU[i][j] -= LU[i][k] * LU[k][j];
    }
  }
  const inv = Array.from({ length: n }, () => new Array(n).fill(0));
  for (let col = 0; col < n; col++) {
    const y = new Array(n);
    for (let i = 0; i < n; i++) {
      let s = perm[i] === col ? 1 : 0;
      for (let k = 0; k < i; k++) s -= LU[i][k] * y[k];
      y[i] = s;
    }
    for (let i = n - 1; i >= 0; i--) {
      let s = y[i];
      for (let k = i + 1; k < n; k++) s -= LU[i][k] * inv[k][col];
      inv[i][col] = s / (LU[i][i] || 1e-12);
    }
  }
  return inv;
}

// Фильтр Калмана для одной координаты, состояние [положение, скорость], матричная форма
export function kfConstVel(z, dt = 0.1, q = 0.5, r = 9) {
  const F = [[1, dt], [0, 1]];
  const Q = [[(q * dt ** 4) / 4, (q * dt ** 3) / 2], [(q * dt ** 3) / 2, q * dt * dt]];
  let state = [[z[0]], [0]];
  let cov = [[r, 0], [0, 10]];
  return z.map((meas) => {
    state = mMul(F, state);
    cov = mAdd(mMul(mMul(F, cov), mT(F)), Q);
    const innovVar = cov[0][0] + r;
    const gain = [cov[0][0] / innovVar, cov[1][0] / innovVar];
    const innov = meas - state[0][0];
    state = [[state[0][0] + gain[0] * innov], [state[1][0] + gain[1] * innov]];
    cov = mSub(cov, [[gain[0] * cov[0][0], gain[0] * cov[0][1]], [gain[1] * cov[0][0], gain[1] * cov[0][1]]]);
    return state[0][0];
  });
}

// Линейный SVM: стохастический субградиентный спуск по hinge-loss (алгоритм Pegasos)
export function pegasosSvm(samples, labels, { reg = 0.01, passes = 60, seed = 7 } = {}) {
  const pick = seeded(seed);
  const dim = samples[0].length;
  const w = new Array(dim).fill(0);
  let bias = 0, step = 0;
  const score = (x) => { let s = bias; for (let j = 0; j < dim; j++) s += w[j] * x[j]; return s; };
  for (let pass = 0; pass < passes; pass++) {
    for (let n = 0; n < samples.length; n++) {
      const i = Math.floor(pick() * samples.length);
      step += 1;
      const lr = 1 / (reg * step);
      const margin = labels[i] * score(samples[i]);
      for (let j = 0; j < dim; j++) w[j] *= 1 - lr * reg;
      if (margin < 1) {
        for (let j = 0; j < dim; j++) w[j] += lr * labels[i] * samples[i][j];
        bias += 0.1 * lr * labels[i];
      }
    }
  }
  return { w, b: bias, predict: (x) => (score(x) >= 0 ? 1 : -1) };
}
