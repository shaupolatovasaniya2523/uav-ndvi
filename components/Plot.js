'use client';
// Графики на SVG без сторонних библиотек: линии/точки и столбцы.

export const SERIES_COLORS = ['#4a9a62', '#c98f24', '#3f7fa6', '#be5a40', '#7d68ad', '#8aa63c'];
const GRID = '#e8efe4', AXIS = '#c3d9b8', TICK = '#809684', TITLE = '#4b6654';

// «Круглые» значения делений оси: шаг 1, 2 или 5 x 10^k
function axisTicks(lo, hi, want = 5) {
  if (!(isFinite(lo) && isFinite(hi))) return [0, 1];
  if (hi - lo < 1e-12) { lo -= 1; hi += 1; }
  const raw = (hi - lo) / want;
  const p10 = Math.pow(10, Math.floor(Math.log10(raw)));
  const unit = raw / p10 < 1.5 ? 1 : raw / p10 < 3.5 ? 2 : raw / p10 < 7.5 ? 5 : 10;
  const step = unit * p10;
  const ticks = [];
  for (let k = Math.ceil(lo / step); k * step <= hi + step * 1e-6; k++) ticks.push(Number((k * step).toPrecision(12)));
  return ticks;
}
const tickLabel = (v) => {
  const a = Math.abs(v);
  if (a >= 1000) return String(Math.round(v));
  if (a >= 10) return String(Math.round(v * 10) / 10);
  return String(Math.round(v * 1000) / 1000);
};

function toPoints(lines) {
  return lines.map((s, idx) => {
    const pts = [];
    (s.pts || []).forEach((d, i) => {
      const p = Array.isArray(d) ? d : [i, d];
      if (p[1] !== null && p[1] !== undefined && Number.isFinite(p[1])) pts.push(p);
    });
    return { ...s, pts, tint: s.tint || SERIES_COLORS[idx % SERIES_COLORS.length] };
  });
}

export function LinePlot({ lines, h: height = 260, xTitle: xLabel, yTitle: yLabel, yLo: yMin, yHi: yMax, xLo: xMin, xHi: xMax, marks = [], shade = [], showKey = true, dots = false, w: width = 640 }) {
  const pad = { l: 50, r: 12, t: 12, b: xLabel ? 40 : 26 };
  const sets = toPoints(lines);
  const allX = [], allY = marks.map((m) => m.at);
  sets.forEach((s) => s.pts.forEach(([x, y]) => { allX.push(x); allY.push(y); }));
  let x0 = xMin ?? Math.min(...allX), x1 = xMax ?? Math.max(...allX);
  let y0 = yMin ?? Math.min(...allY), y1 = yMax ?? Math.max(...allY);
  if (yMin === undefined && yMax === undefined) { const m = (y1 - y0) * 0.05 || 1; y0 -= m; y1 += m; }
  const innerW = width - pad.l - pad.r, innerH = height - pad.t - pad.b;
  const px = (x) => pad.l + ((x - x0) / ((x1 - x0) || 1)) * innerW;
  const py = (y) => pad.t + innerH - ((y - y0) / ((y1 - y0) || 1)) * innerH;
  const pathOf = (s) => {
    let d = '';
    s.pts.forEach(([x, y], j) => {
      const jump = j === 0 || (s.gapOver && x - s.pts[j - 1][0] > s.gapOver);
      d += (jump ? 'M' : 'L') + px(x).toFixed(1) + ' ' + py(y).toFixed(1);
    });
    return d;
  };
  return (
    <div>
      <svg viewBox={`0 0 ${width} ${height}`} className="surface" style={{ background: '#fff' }}>
        {shade.map((b, i) => (
          <rect key={'b' + i} x={px(b.x0)} y={pad.t} width={Math.max(0, px(b.x1) - px(b.x0))} height={innerH} fill={b.tint || '#fbf0d9'} />
        ))}
        {axisTicks(y0, y1, 5).map((v) => (
          <g key={'gy' + v}>
            <line x1={pad.l} x2={width - pad.r} y1={py(v)} y2={py(v)} stroke={GRID} />
            <text x={pad.l - 6} y={py(v) + 3.5} fontSize="10.5" textAnchor="end" fill={TICK}>{tickLabel(v)}</text>
          </g>
        ))}
        {axisTicks(x0, x1, 7).map((v) => (
          <text key={'gx' + v} x={px(v)} y={height - pad.b + 14} fontSize="10.5" textAnchor="middle" fill={TICK}>{tickLabel(v)}</text>
        ))}
        <line x1={pad.l} x2={width - pad.r} y1={pad.t + innerH} y2={pad.t + innerH} stroke={AXIS} />
        <line x1={pad.l} x2={pad.l} y1={pad.t} y2={pad.t + innerH} stroke={AXIS} />
        {marks.map((m, i) => {
          const c = m.tint || '#be5a40', yy = py(m.at);
          return (
            <g key={'m' + i} stroke={c}>
              <line x1={pad.l} x2={width - pad.r} y1={yy} y2={yy} strokeDasharray="6 4" />
              {m.text && <text x={width - pad.r - 4} y={yy - 4} fontSize="10.5" textAnchor="end" fill={c} stroke="none">{m.text}</text>}
            </g>
          );
        })}
        {sets.map((s, i) =>
          dots || s.dots ? (
            <g key={'s' + i} fill={s.tint} opacity={s.alpha ?? 0.75}>
              {s.pts.map(([x, y], j) => <circle key={j} cx={px(x)} cy={py(y)} r={s.size || 2.4} />)}
            </g>
          ) : (
            <path key={'s' + i} d={pathOf(s)} fill="none" stroke={s.tint} strokeWidth={s.lw || 2} strokeDasharray={s.pattern} opacity={s.alpha ?? 1} strokeLinejoin="round" />
          ),
        )}
        {xLabel && <text x={pad.l + innerW / 2} y={height - 5} fontSize="11.5" textAnchor="middle" fill={TITLE}>{xLabel}</text>}
        {yLabel && <text transform={`translate(12 ${pad.t + innerH / 2}) rotate(-90)`} fontSize="11.5" textAnchor="middle" fill={TITLE}>{yLabel}</text>}
      </svg>
      {showKey && (
        <ul className="key">
          {sets.filter((s) => s.title).map((s) => (
            <li key={s.title}><i style={{ background: s.tint }} />{s.title}</li>
          ))}
        </ul>
      )}
    </div>
  );
}

export function ColumnPlot({ rows: data, h: height = 220, tint: color = '#4a9a62', tintOf: colorFn, xTitle: xLabel, yTitle: yLabel, captionOf: labelFn = (d) => d.label, valueText: valueFmt = (v) => v, w: width = 640, cut: threshold, captionStep: every }) {
  const pad = { l: 44, r: 10, t: 14, b: xLabel ? 42 : 28 };
  const innerW = width - pad.l - pad.r, innerH = height - pad.t - pad.b;
  const peak = data.reduce((m, d) => Math.max(m, d.value), 1e-9);
  const ticks = axisTicks(0, peak, 4);
  const top = ticks[ticks.length - 1] || peak;
  const slot = innerW / data.length;
  const py = (v) => pad.t + innerH * (1 - v / top);
  const labelEvery = every || Math.max(1, Math.ceil(data.length / 12));
  return (
    <svg viewBox={`0 0 ${width} ${height}`} className="surface" style={{ background: '#fff' }}>
      {ticks.map((v) => (
        <g key={v}>
          <line x1={pad.l} x2={width - pad.r} y1={py(v)} y2={py(v)} stroke={GRID} />
          <text x={pad.l - 6} y={py(v) + 3.5} fontSize="10.5" textAnchor="end" fill={TICK}>{tickLabel(v)}</text>
        </g>
      ))}
      {data.map((d, i) => {
        const x = pad.l + i * slot;
        return (
          <g key={i}>
            <rect x={x + slot * 0.1} y={py(d.value)} width={slot * 0.8} height={Math.max(0, pad.t + innerH - py(d.value))} fill={colorFn ? colorFn(d, i) : color} />
            {i % labelEvery === 0 && <text x={x + slot / 2} y={height - pad.b + 14} fontSize="10" textAnchor="middle" fill={TICK}>{labelFn(d, i)}</text>}
            {data.length <= 10 && <text x={x + slot / 2} y={py(d.value) - 4} fontSize="10.5" textAnchor="middle" fill={TITLE}>{valueFmt(d.value)}</text>}
          </g>
        );
      })}
      {threshold !== undefined && (
        <line x1={pad.l + threshold * innerW} x2={pad.l + threshold * innerW} y1={pad.t} y2={pad.t + innerH} stroke="#be5a40" strokeDasharray="6 4" strokeWidth="1.5" />
      )}
      <line x1={pad.l} x2={width - pad.r} y1={pad.t + innerH} y2={pad.t + innerH} stroke={AXIS} />
      {xLabel && <text x={pad.l + innerW / 2} y={height - 5} fontSize="11.5" textAnchor="middle" fill={TITLE}>{xLabel}</text>}
      {yLabel && <text transform={`translate(12 ${pad.t + innerH / 2}) rotate(-90)`} fontSize="11.5" textAnchor="middle" fill={TITLE}>{yLabel}</text>}
    </svg>
  );
}
