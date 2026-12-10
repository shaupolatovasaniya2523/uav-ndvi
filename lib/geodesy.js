// Геодезия на эллипсоиде WGS-84. Обозначения как в отечественных учебниках:
// B - геодезическая широта, L - долгота, H - высота над эллипсоидом.
export const ELLIPSOID = (() => {
  const a = 6378137, f = 1 / 298.257223563;
  return { a, f, b: a * (1 - f), e2: f * (2 - f) };
})();

const toRad = Math.PI / 180;

// радиус кривизны первого вертикала
const primeVertical = (sinB) => ELLIPSOID.a / Math.sqrt(1 - ELLIPSOID.e2 * sinB * sinB);

export function llhToXyz(lat, lon, h) {
  const sB = Math.sin(lat * toRad), cB = Math.cos(lat * toRad);
  const sL = Math.sin(lon * toRad), cL = Math.cos(lon * toRad);
  const N = primeVertical(sB);
  const r = (N + h) * cB;
  return { x: r * cL, y: r * sL, z: (N * (1 - ELLIPSOID.e2) + h) * sB };
}

// Обратная задача: формула Боуринга (одна итерация даёт точность лучше 1 мм)
export function xyzToLlh(x, y, z) {
  const { a, b, e2 } = ELLIPSOID;
  const second = e2 / (1 - e2);
  const p = Math.sqrt(x * x + y * y);
  const u = Math.atan2(z * a, p * b);
  const B = Math.atan2(z + second * b * Math.pow(Math.sin(u), 3), p - e2 * a * Math.pow(Math.cos(u), 3));
  const H = p / Math.cos(B) - primeVertical(Math.sin(B));
  return { lat: B / toRad, lon: Math.atan2(y, x) / toRad, h: H };
}

// Матрица поворота из ECEF в топоцентрическую систему ENU точки (B0, L0)
function enuBasis(lat0, lon0) {
  const sB = Math.sin(lat0 * toRad), cB = Math.cos(lat0 * toRad);
  const sL = Math.sin(lon0 * toRad), cL = Math.cos(lon0 * toRad);
  return [
    [-sL, cL, 0],
    [-sB * cL, -sB * sL, cB],
    [cB * cL, cB * sL, sB],
  ];
}

export function llhToLocal(lat, lon, h, ref) {
  const p = llhToXyz(lat, lon, h), o = llhToXyz(ref.lat, ref.lon, ref.h);
  const d = [p.x - o.x, p.y - o.y, p.z - o.z];
  const [rE, rN, rU] = enuBasis(ref.lat, ref.lon).map((row) => row[0] * d[0] + row[1] * d[1] + row[2] * d[2]);
  return { e: rE, n: rN, u: rU };
}

export function localToLlh(e, n, u, ref) {
  const R = enuBasis(ref.lat, ref.lon), o = llhToXyz(ref.lat, ref.lon, ref.h);
  const v = [e, n, u];
  // обратный поворот = транспонированная матрица
  const d = [0, 1, 2].map((j) => R[0][j] * v[0] + R[1][j] * v[1] + R[2][j] * v[2]);
  return xyzToLlh(o.x + d[0], o.y + d[1], o.z + d[2]);
}

// Расстояние по дуге большого круга (сфера среднего радиуса 6371 км)
export function sphereDistance(lat1, lon1, lat2, lon2) {
  const R = 6371000;
  const B1 = lat1 * toRad, B2 = lat2 * toRad;
  const hav = (x) => (1 - Math.cos(x)) / 2;
  const h = hav(B2 - B1) + Math.cos(B1) * Math.cos(B2) * hav((lon2 - lon1) * toRad);
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(h)));
}

// Начальный азимут направления с точки 1 на точку 2 (от севера по часовой стрелке), градусы
export function initialAzimuth(lat1, lon1, lat2, lon2) {
  const B1 = lat1 * toRad, B2 = lat2 * toRad, dL = (lon2 - lon1) * toRad;
  const east = Math.sin(dL) * Math.cos(B2);
  const north = Math.cos(B1) * Math.sin(B2) - Math.sin(B1) * Math.cos(B2) * Math.cos(dL);
  const az = Math.atan2(east, north) / toRad;
  return az < 0 ? az + 360 : az;
}

// Поперечная проекция Меркатора, зоны UTM по 6 градусов.
// Используются ряды Крюгера до третьего порядка (погрешность внутри зоны порядка миллиметров).
const UTM_K0 = 0.9996, FALSE_EAST = 500000, FALSE_NORTH_S = 1e7;
export function utmFromLatLon(lat, lon) {
  const { a, f, e2 } = ELLIPSOID;
  const zone = Math.floor(lon / 6 + 31);
  const L0 = (zone * 6 - 183) * toRad;
  const n = f / (2 - f), n2 = n * n, n3 = n2 * n;
  const rectRadius = (a / (1 + n)) * (1 + n2 / 4 + (n2 * n2) / 64);
  const coef = [n / 2 - (2 * n2) / 3 + (5 * n3) / 16, (13 * n2) / 48 - (3 * n3) / 5, (61 * n3) / 240];
  const B = lat * toRad, dL = lon * toRad - L0;
  const e = Math.sqrt(e2), sB = Math.sin(B);
  // конформная широта через гиперболические функции
  const tc = Math.sinh(Math.atanh(sB) - e * Math.atanh(e * sB));
  const xi0 = Math.atan2(tc, Math.cos(dL));
  const eta0 = Math.atanh(Math.sin(dL) / Math.hypot(1, tc));
  let xi = xi0, eta = eta0;
  coef.forEach((c, k) => {
    const m = 2 * (k + 1);
    xi += c * Math.sin(m * xi0) * Math.cosh(m * eta0);
    eta += c * Math.cos(m * xi0) * Math.sinh(m * eta0);
  });
  return {
    zone,
    hemi: lat < 0 ? 'S' : 'N',
    easting: FALSE_EAST + UTM_K0 * rectRadius * eta,
    northing: UTM_K0 * rectRadius * xi + (lat < 0 ? FALSE_NORTH_S : 0),
  };
}

// Метры на градус в данной широте (для быстрых пересчётов на малых площадях)
export function degreeLength(lat) {
  const B = lat * toRad;
  return {
    lat: 111132.92 - 559.82 * Math.cos(2 * B) + 1.175 * Math.cos(4 * B),
    lon: 111412.84 * Math.cos(B) - 93.5 * Math.cos(3 * B),
  };
}

// Локальные метры (x - восток, y - север) -> широта/долгота
export function offsetToLatLon(x, y, ref) {
  const m = degreeLength(ref.lat0 ?? ref.lat);
  return { lat: (ref.lat0 ?? ref.lat) + y / m.lat, lon: (ref.lon0 ?? ref.lon) + x / m.lon };
}

export const toDms = (v, pos = 'N', neg = 'S') => {
  const s = v >= 0 ? pos : neg;
  const a = Math.abs(v);
  const d = Math.floor(a), mFull = (a - d) * 60, m = Math.floor(mFull), sec = (mFull - m) * 60;
  return `${d}°${String(m).padStart(2, '0')}′${sec.toFixed(2).padStart(5, '0')}″ ${s}`;
};
