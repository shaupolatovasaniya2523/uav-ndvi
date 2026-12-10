// Планировщик маршрута на карте занятости.
// Поиск A* с приоритетной очередью (двоичная куча) и упрощение пути «натягиванием нити».

class MinHeap {
  constructor() { this.items = []; }
  get size() { return this.items.length; }
  push(prio, id) {
    const a = this.items;
    a.push({ prio, id });
    let i = a.length - 1;
    while (i > 0) {
      const up = (i - 1) >> 1;
      if (a[up].prio <= a[i].prio) break;
      [a[up], a[i]] = [a[i], a[up]];
      i = up;
    }
  }
  pop() {
    const a = this.items, top = a[0], last = a.pop();
    if (a.length) {
      a[0] = last;
      let i = 0;
      for (;;) {
        const l = 2 * i + 1, r = l + 1;
        let m = i;
        if (l < a.length && a[l].prio < a[m].prio) m = l;
        if (r < a.length && a[r].prio < a[m].prio) m = r;
        if (m === i) break;
        [a[m], a[i]] = [a[i], a[m]];
        i = m;
      }
    }
    return top;
  }
}

// Эвристики расстояния до цели: октильная (8 направлений), манхэттенская, нулевая (= Дейкстра)
const HEURISTICS = {
  octile: (dx, dy) => Math.max(dx, dy) + (Math.SQRT2 - 1) * Math.min(dx, dy),
  manhattan: (dx, dy) => dx + dy,
  zero: () => 0,
};

const MOVES8 = [];
for (let mx = -1; mx <= 1; mx++)
  for (let my = -1; my <= 1; my++) if (mx || my) MOVES8.push({ mx, my, cost: mx && my ? Math.SQRT2 : 1 });

/**
 * grid[y][x] = 1 - клетка занята. start, goal - [x, y].
 * Возвращает путь (массив клеток), стоимость, число раскрытых узлов и маску просмотренных клеток.
 */
export function gridSearch(grid, start, goal, { heuristic = 'octile' } = {}) {
  const rows = grid.length, cols = grid[0].length;
  const idOf = (x, y) => x + y * cols;
  const est = HEURISTICS[heuristic] || HEURISTICS.octile;
  const dist = new Float64Array(rows * cols).fill(Infinity);
  const parent = new Int32Array(rows * cols).fill(-1);
  const visited = new Uint8Array(rows * cols);
  const queue = new MinHeap();
  const startId = idOf(start[0], start[1]), goalId = idOf(goal[0], goal[1]);
  dist[startId] = 0;
  queue.push(0, startId);
  let expanded = 0;
  const blocked = (x, y) => x < 0 || y < 0 || x >= cols || y >= rows || grid[y][x] === 1;

  while (queue.size) {
    const { id } = queue.pop();
    if (visited[id]) continue;
    visited[id] = 1;
    expanded += 1;
    if (id === goalId) break;
    const cx = id % cols, cy = (id - cx) / cols;
    for (const { mx, my, cost } of MOVES8) {
      const nx = cx + mx, ny = cy + my;
      if (blocked(nx, ny)) continue;
      if (mx && my && (blocked(cx + mx, cy) || blocked(cx, cy + my))) continue; // запрет среза угла
      const nid = idOf(nx, ny);
      const cand = dist[id] + cost;
      if (cand >= dist[nid]) continue;
      dist[nid] = cand;
      parent[nid] = id;
      queue.push(cand + est(Math.abs(nx - goal[0]), Math.abs(ny - goal[1])), nid);
    }
  }

  if (!visited[goalId]) return { path: [], expanded, cost: Infinity, closed: visited };
  const path = [];
  for (let id = goalId; id !== -1; id = parent[id]) path.unshift([id % cols, Math.floor(id / cols)]);
  return { path, expanded, cost: dist[goalId], closed: visited };
}

// Свободен ли отрезок между центрами двух клеток (проверка с шагом 1/4 клетки и запасом по ширине)
export function clearLine(grid, from, to) {
  const len = Math.hypot(to[0] - from[0], to[1] - from[1]);
  const steps = Math.max(1, Math.ceil(len * 4));
  const nx = -(to[1] - from[1]) / (len || 1), ny = (to[0] - from[0]) / (len || 1);
  for (let s = 0; s <= steps; s++) {
    const px = from[0] + ((to[0] - from[0]) * s) / steps, py = from[1] + ((to[1] - from[1]) * s) / steps;
    for (const side of [-0.4, 0, 0.4]) {
      const gx = Math.round(px + nx * side), gy = Math.round(py + ny * side);
      if (grid[gy] && grid[gy][gx] === 1) return false;
    }
  }
  return true;
}

// Натягивание нити: из каждой опорной точки прыгаем к самой дальней видимой точке пути
export function prunePath(grid, path) {
  if (path.length <= 2) return path.slice();
  const kept = [path[0]];
  let anchor = 0;
  while (anchor < path.length - 1) {
    let far = anchor + 1;
    for (let j = path.length - 1; j > anchor + 1; j--) {
      if (clearLine(grid, path[anchor], path[j])) { far = j; break; }
    }
    kept.push(path[far]);
    anchor = far;
  }
  return kept;
}

export function polylineLength(points) {
  let total = 0;
  for (let i = 1; i < points.length; i++) total += Math.hypot(points[i][0] - points[i - 1][0], points[i][1] - points[i - 1][1]);
  return total;
}
