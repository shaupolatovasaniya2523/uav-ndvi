// Модель участка: поля пшеницы, водоотводная канава, препятствия - общая для этапов 2, 3, 5.
export const CELL_M = 16; // м на клетку
export const COLS = 40, ROWS = 28; // 640 x 448 м
export const MAP_W = COLS * CELL_M, MAP_H = ROWS * CELL_M;
export const TAKEOFF = [2, 25]; // точка взлёта (клетка)

// Препятствия в метрах (x - восток, y - вниз по экрану = на юг)
export const HAZARDS = [
  { type: 'rect', name: 'Постройки фермы', x: 96, y: 64, w: 80, h: 64, color: '#b98b6a' },
  { type: 'rect', name: 'Лесополоса (высота 22 м)', x: 272, y: 176, w: 24, h: 208, color: '#5f8f4e' },
  { type: 'circle', name: 'Бесполётная зона (зерноток)', x: 520, y: 120, r: 56, color: '#e9a48f' },
  { type: 'line', name: 'ЛЭП 35 кВ (опоры и провода)', x1: 360, y1: 0, x2: 452, y2: 340, w: 14, color: '#7c6bb0' },
  { type: 'circle', name: 'Вышка связи', x: 176, y: 336, r: 20, color: '#c8553d' },
];

// Расстояние от точки до отрезка (проекция с ограничением параметра)
function distToSegment(px, py, ax, ay, bx, by) {
  const vx = bx - ax, vy = by - ay;
  const len2 = vx * vx + vy * vy || 1;
  let u = ((px - ax) * vx + (py - ay) * vy) / len2;
  u = u < 0 ? 0 : u > 1 ? 1 : u;
  const qx = ax + u * vx - px, qy = ay + u * vy - py;
  return Math.sqrt(qx * qx + qy * qy);
}

// Проверка попадания точки в препятствие каждого вида
const INSIDE = {
  rect: (o, x, y, m) => x > o.x - m && x < o.x + o.w + m && y > o.y - m && y < o.y + o.h + m,
  circle: (o, x, y, m) => (x - o.x) ** 2 + (y - o.y) ** 2 < (o.r + m) ** 2,
  line: (o, x, y, m) => distToSegment(x, y, o.x1, o.y1, o.x2, o.y2) < o.w / 2 + m,
};

export function hazardAt(x, y, margin = 0) {
  return HAZARDS.find((o) => INSIDE[o.type](o, x, y, margin)) || null;
}

// Сетка занятости: клетка занята, если её центр ближе margin метров к препятствию
export function occupancy(margin = 8) {
  const grid = [];
  for (let r = 0; r < ROWS; r++) {
    const row = new Array(COLS);
    for (let c = 0; c < COLS; c++) row[c] = hazardAt((c + 0.5) * CELL_M, (r + 0.5) * CELL_M, margin) ? 1 : 0;
    grid.push(row);
  }
  return grid;
}

const PLOT_TONES = ['#cfe6b8', '#c4e0a8', '#d7ebc3', '#bfdc9f', '#cbe4b0'];

// Отрисовка каждого вида препятствия
const PAINT = {
  rect(ctx, o) {
    ctx.globalAlpha = 0.85;
    ctx.fillRect(o.x, o.y, o.w, o.h);
  },
  circle(ctx, o) {
    ctx.globalAlpha = 0.45;
    ctx.beginPath();
    ctx.arc(o.x, o.y, o.r, 0, Math.PI * 2);
    ctx.fill();
    ctx.globalAlpha = 1;
    ctx.setLineDash([5, 4]);
    ctx.lineWidth = 1.5;
    ctx.stroke();
    ctx.setLineDash([]);
  },
  line(ctx, o) {
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(o.x1, o.y1);
    ctx.lineTo(o.x2, o.y2);
    ctx.stroke();
    const poles = 6;
    for (let k = 0; k < poles; k++) {
      const t = (k + 0.3) / poles;
      ctx.fillRect(o.x1 + (o.x2 - o.x1) * t - 5, o.y1 + (o.y2 - o.y1) * t - 5, 10, 10);
    }
  },
};

export function paintTerrain(ctx, { showGrid = false, labels = true, obstacles = true } = {}) {
  ctx.save();
  ctx.fillStyle = '#dcebc9';
  ctx.fillRect(0, 0, MAP_W, MAP_H);
  // поля пшеницы разного срока посева
  let n = 0;
  for (let top = 40; top < MAP_H; top += 68)
    for (let left = 0; left < MAP_W; left += 80, n++) {
      ctx.fillStyle = PLOT_TONES[(n * 3 + Math.floor(top / 68)) % PLOT_TONES.length];
      ctx.fillRect(left + 3, top + 3, 74, 62);
    }
  // водоотводная канава вдоль северной границы
  ctx.fillStyle = '#a9cfe3';
  ctx.fillRect(0, 24, MAP_W, 10);
  if (labels) {
    ctx.fillStyle = '#6f9fbe';
    ctx.font = '600 11px Golos Text, sans-serif';
    ctx.fillText('водоотводная канава', 8, 20);
  }
  if (obstacles)
    HAZARDS.forEach((o) => {
      ctx.fillStyle = o.color;
      ctx.strokeStyle = o.color;
      PAINT[o.type](ctx, o);
      ctx.globalAlpha = 1;
    });
  if (showGrid) {
    ctx.strokeStyle = 'rgba(29,51,37,0.08)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    for (let c = 0; c <= COLS; c++) { ctx.moveTo(c * CELL_M, 0); ctx.lineTo(c * CELL_M, MAP_H); }
    for (let r = 0; r <= ROWS; r++) { ctx.moveTo(0, r * CELL_M); ctx.lineTo(MAP_W, r * CELL_M); }
    ctx.stroke();
  }
  // площадка взлёта: квадрат с буквой Н
  const px = (TAKEOFF[0] + 0.5) * CELL_M, py = (TAKEOFF[1] + 0.5) * CELL_M;
  ctx.fillStyle = '#22382a';
  ctx.fillRect(px - 9, py - 9, 18, 18);
  ctx.fillStyle = '#ffffff';
  ctx.font = '700 11px Golos Text, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText('Н', px, py + 0.5);
  ctx.restore();
}

// Квадрокоптер: корпус, четыре луча с роторами и стрелка курса
export function paintDrone(ctx, x, y, heading = 0, color = '#22382a') {
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(heading);
  ctx.strokeStyle = color;
  ctx.lineWidth = 2;
  for (let k = 0; k < 4; k++) {
    const ang = Math.PI / 4 + (k * Math.PI) / 2;
    const ex = 10 * Math.cos(ang), ey = 10 * Math.sin(ang);
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.lineTo(ex, ey);
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(ex, ey, 3.5, 0, Math.PI * 2);
    ctx.stroke();
  }
  ctx.fillStyle = '#4a9a62';
  ctx.beginPath();
  ctx.arc(0, 0, 3.5, 0, Math.PI * 2);
  ctx.fill();
  ctx.beginPath();
  ctx.moveTo(14, 0);
  ctx.lineTo(7, -3.5);
  ctx.lineTo(7, 3.5);
  ctx.closePath();
  ctx.fill();
  ctx.restore();
}
