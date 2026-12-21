// SVG charts for the desktop dashboard. No chart library: each chart is a small component with a
// hover layer (crosshair and tooltip), and clicking a day picks it for the day detail panel.
import React, { useLayoutEffect, useMemo, useRef, useState } from 'react';

export function useWidth(min = 200) {
  const ref = useRef(null);
  const [w, setW] = useState(600);
  useLayoutEffect(() => {
    if (!ref.current) return;
    const ro = new ResizeObserver(([e]) => setW(Math.max(min, Math.floor(e.contentRect.width))));
    ro.observe(ref.current);
    return () => ro.disconnect();
  }, [min]);
  return [ref, w];
}

const PAD = { l: 44, r: 14, t: 12, b: 26 };
const shortDate = (d) => { const [, m, day] = d.split('-').map(Number); return `${['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'][m - 1]} ${day}`; };
export const longDate = (d) => { const dt = new Date(`${d}T12:00:00`); return dt.toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' }); };

function niceTicks(lo, hi, n = 4) {
  if (!(hi > lo)) { hi = lo + 1; }
  const raw = (hi - lo) / n;
  const p = Math.pow(10, Math.floor(Math.log10(raw)));
  const step = [1, 2, 2.5, 5, 10].map((k) => k * p).find((s) => s >= raw) || raw;
  const out = [];
  for (let v = Math.ceil(lo / step) * step; v <= hi + 1e-9; v += step) out.push(Math.round(v * 1000) / 1000);
  return out;
}
function domain(vals, { min, max, pad = 0.08, zero } = {}) {
  const v = vals.filter((x) => x != null && Number.isFinite(x));
  let lo = min ?? (v.length ? Math.min(...v) : 0);
  let hi = max ?? (v.length ? Math.max(...v) : 1);
  if (zero) lo = Math.min(0, lo);
  if (hi === lo) { hi += 1; lo -= min == null ? 1 : 0; }
  const span = hi - lo;
  if (min == null && !zero) lo -= span * pad;
  if (max == null) hi += span * pad;
  return [lo, hi];
}

// Tooltip box placed beside the hovered point, kept inside the chart.
function Tip({ x, w, children }) {
  const left = x > w * 0.62;
  return <div className="dz-tip" style={left ? { right: w - x + 12 } : { left: x + 12 }}>{children}</div>;
}
function TipRow({ color, label, value }) {
  return <div className="dz-tip-row"><i style={{ background: color }} /><span>{label}</span><b>{value}</b></div>;
}

function XAxis({ dates, xAt, h, w, xFmt = shortDate }) {
  const every = Math.max(1, Math.ceil(dates.length / Math.max(2, Math.floor((w - PAD.l - PAD.r) / 64))));
  return (
    <g className="dz-axis">
      {dates.map((d, i) => ((dates.length - 1 - i) % every === 0 ? <text key={d} x={xAt(i)} y={h - 6} textAnchor="middle">{xFmt(d)}</text> : null))}
    </g>
  );
}
function YAxis({ ticks, yAt, w, fmt }) {
  return (
    <g className="dz-axis">
      {ticks.map((t) => (
        <g key={t}>
          <line x1={PAD.l} x2={w - PAD.r} y1={yAt(t)} y2={yAt(t)} className="dz-gridline" />
          <text x={PAD.l - 8} y={yAt(t) + 4} textAnchor="end">{fmt ? fmt(t) : t}</text>
        </g>
      ))}
    </g>
  );
}

// Hover + click layer shared by the day-based charts.
function useHover(n, xAt) {
  const [hi, setHi] = useState(null);
  const onMove = (e) => {
    const r = e.currentTarget.getBoundingClientRect();
    const px = e.clientX - r.left;
    let best = 0, bd = Infinity;
    for (let i = 0; i < n; i++) { const d = Math.abs(xAt(i) - px); if (d < bd) { bd = d; best = i; } }
    setHi(best);
  };
  return { hi, onMove, onLeave: () => setHi(null) };
}

/**
 * Line chart over days. series: [{ key, label, color, get(row), dashed }]
 * band: { lo, hi, label } shaded normal range. refs: [{ v, label }] dashed reference lines.
 */
export function LineChart({ rows, series, height = 220, min, max, zero, band, refs = [], fmt = (v) => v, yFmt, onPick, picked, area, xFmt = shortDate, tipFmt = longDate }) {
  const [ref, w] = useWidth();
  const dates = rows.map((r) => r.date);
  const n = rows.length;
  const xAt = (i) => PAD.l + (n <= 1 ? 0 : (i * (w - PAD.l - PAD.r)) / (n - 1));
  const all = series.flatMap((s) => rows.map((r) => s.get(r)));
  if (band) all.push(band.lo, band.hi);
  for (const r of refs) all.push(r.v);
  const [lo, hi] = domain(all, { min, max, zero });
  const yAt = (v) => PAD.t + (1 - (v - lo) / (hi - lo)) * (height - PAD.t - PAD.b);
  const ticks = niceTicks(lo, hi);
  const hov = useHover(n, xAt);
  const paths = series.map((s) => {
    let d = '', open = false;
    rows.forEach((r, i) => { const v = s.get(r); if (v == null || !Number.isFinite(v)) { open = false; return; } d += `${open ? 'L' : 'M'}${xAt(i).toFixed(1)},${yAt(v).toFixed(1)}`; open = true; });
    let a = null;
    if (area && series.length === 1) {
      const pts = rows.map((r, i) => [i, s.get(r)]).filter(([, v]) => v != null);
      if (pts.length > 1) a = `M${xAt(pts[0][0])},${yAt(Math.max(lo, 0))}` + pts.map(([i, v]) => `L${xAt(i)},${yAt(v)}`).join('') + `L${xAt(pts[pts.length - 1][0])},${yAt(Math.max(lo, 0))}Z`;
    }
    return { s, d, a };
  });
  const pi = picked ? dates.indexOf(picked) : -1;
  return (
    <div ref={ref} className="dz-chart" style={{ height }}>
      <svg width={w} height={height} onMouseMove={hov.onMove} onMouseLeave={hov.onLeave} onClick={() => hov.hi != null && onPick?.(dates[hov.hi])} style={{ cursor: onPick ? 'pointer' : 'default' }}>
        <defs>{paths.map(({ s }) => <linearGradient key={s.key} id={`g-${s.key}`} x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor={s.color} stopOpacity=".32" /><stop offset="1" stopColor={s.color} stopOpacity="0" /></linearGradient>)}</defs>
        <YAxis ticks={ticks} yAt={yAt} w={w} fmt={yFmt || fmt} />
        {band && <g><rect x={PAD.l} width={w - PAD.l - PAD.r} y={yAt(band.hi)} height={Math.max(1, yAt(band.lo) - yAt(band.hi))} className="dz-band" /><text x={w - PAD.r - 4} y={yAt(band.hi) - 4} textAnchor="end" className="dz-band-label">{band.label}</text></g>}
        {refs.map((r) => <g key={r.label}><line x1={PAD.l} x2={w - PAD.r} y1={yAt(r.v)} y2={yAt(r.v)} className="dz-ref" /><text x={w - PAD.r - 4} y={yAt(r.v) - 4} textAnchor="end" className="dz-band-label">{r.label}</text></g>)}
        {pi >= 0 && <line x1={xAt(pi)} x2={xAt(pi)} y1={PAD.t} y2={height - PAD.b} className="dz-picked" />}
        {paths.map(({ s, a }) => a && <path key={`a${s.key}`} d={a} fill={`url(#g-${s.key})`} />)}
        {paths.map(({ s, d }) => (s.dots
          ? <g key={s.key}>{rows.map((r, i) => { const v = s.get(r); return v == null ? null : <circle key={i} cx={xAt(i)} cy={yAt(v)} r="4" fill={s.color} stroke="var(--dz-card-solid)" strokeWidth="2" />; })}</g>
          : <path key={s.key} d={d} fill="none" stroke={s.color} strokeWidth="2" strokeDasharray={s.dashed ? '5 5' : undefined} strokeLinejoin="round" strokeLinecap="round" />))}
        {hov.hi != null && <line x1={xAt(hov.hi)} x2={xAt(hov.hi)} y1={PAD.t} y2={height - PAD.b} className="dz-cross" />}
        {hov.hi != null && series.map((s) => { const v = s.get(rows[hov.hi]); return v == null ? null : <circle key={s.key} cx={xAt(hov.hi)} cy={yAt(v)} r="4.5" fill={s.color} stroke="var(--dz-card-solid)" strokeWidth="2" />; })}
        <XAxis dates={dates} xAt={xAt} h={height} w={w} xFmt={xFmt} />
      </svg>
      {hov.hi != null && (
        <Tip x={xAt(hov.hi)} w={w}>
          <div className="dz-tip-head">{tipFmt(dates[hov.hi])}</div>
          {series.map((s) => { const v = s.get(rows[hov.hi]); return <TipRow key={s.key} color={s.color} label={s.label} value={v == null ? 'No data' : fmt(v, s)} />; })}
        </Tip>
      )}
    </div>
  );
}

/** Bars over days, optionally stacked. series: [{ key, label, color, get(row) }]. target: { v, label } */
export function BarChart({ rows, series, height = 220, target, fmt = (v) => v, yFmt, onPick, picked, max }) {
  const [ref, w] = useWidth();
  const dates = rows.map((r) => r.date);
  const n = rows.length;
  const step = (w - PAD.l - PAD.r) / Math.max(1, n);
  const xAt = (i) => PAD.l + step * (i + 0.5);
  const totals = rows.map((r) => series.reduce((a, s) => a + (s.get(r) || 0), 0));
  const [, hiD] = domain([...totals, target?.v], { min: 0, max, zero: true });
  const yAt = (v) => PAD.t + (1 - v / hiD) * (height - PAD.t - PAD.b);
  const ticks = niceTicks(0, hiD);
  const hov = useHover(n, xAt);
  const bw = Math.max(3, Math.min(28, step * 0.62));
  const pi = picked ? dates.indexOf(picked) : -1;
  return (
    <div ref={ref} className="dz-chart" style={{ height }}>
      <svg width={w} height={height} onMouseMove={hov.onMove} onMouseLeave={hov.onLeave} onClick={() => hov.hi != null && onPick?.(dates[hov.hi])} style={{ cursor: onPick ? 'pointer' : 'default' }}>
        <YAxis ticks={ticks} yAt={yAt} w={w} fmt={yFmt || fmt} />
        {pi >= 0 && <rect x={xAt(pi) - step / 2} width={step} y={PAD.t} height={height - PAD.t - PAD.b} className="dz-picked-col" />}
        {hov.hi != null && <rect x={xAt(hov.hi) - step / 2} width={step} y={PAD.t} height={height - PAD.t - PAD.b} className="dz-hover-col" />}
        {rows.map((r, i) => {
          let acc = 0;
          const segs = series.map((s) => ({ s, v: s.get(r) || 0 })).filter((x) => x.v > 0);
          return (
            <g key={r.date}>
              {segs.map(({ s, v }, k) => {
                const y0 = yAt(acc), y1 = yAt(acc + v);
                acc += v;
                const top = k === segs.length - 1;
                const hgt = Math.max(1, y0 - y1 - (k > 0 ? 2 : 0));
                const x = xAt(i) - bw / 2, y = y1;
                const rr = top ? Math.min(4, bw / 2, hgt) : 0;
                const d = `M${x},${y + hgt}V${y + rr}Q${x},${y} ${x + rr},${y}H${x + bw - rr}Q${x + bw},${y} ${x + bw},${y + rr}V${y + hgt}Z`;
                return <path key={s.key} d={d} fill={s.color} opacity={hov.hi == null || hov.hi === i ? 1 : 0.55} />;
              })}
            </g>
          );
        })}
        {target?.v != null && <g><line x1={PAD.l} x2={w - PAD.r} y1={yAt(target.v)} y2={yAt(target.v)} className="dz-ref" /><text x={w - PAD.r - 4} y={yAt(target.v) - 4} textAnchor="end" className="dz-band-label">{target.label}</text></g>}
        <XAxis dates={dates} xAt={xAt} h={height} w={w} />
      </svg>
      {hov.hi != null && (
        <Tip x={xAt(hov.hi)} w={w}>
          <div className="dz-tip-head">{longDate(dates[hov.hi])}</div>
          {series.map((s) => { const v = s.get(rows[hov.hi]); return <TipRow key={s.key} color={s.color} label={s.label} value={v == null ? 'No data' : fmt(v, s)} />; })}
          {series.length > 1 && <TipRow color="transparent" label="Total" value={fmt(totals[hov.hi])} />}
        </Tip>
      )}
    </div>
  );
}

/** Sleep timing: one vertical bar per night from bedtime to wake time, on a 6 PM to 2 PM clock. */
export function TimingChart({ rows, height = 240, color, onPick, picked, usualBed, usualWake, clock }) {
  const [ref, w] = useWidth();
  const dates = rows.map((r) => r.date);
  const n = rows.length;
  const step = (w - PAD.l - PAD.r) / Math.max(1, n);
  const xAt = (i) => PAD.l + step * (i + 0.5);
  // minutes after 6 PM of the evening before
  const rel = (m) => (m == null ? null : (m - 18 * 60 + 1440) % 1440);
  const lo = 0, hi = 20 * 60;
  const yAt = (v) => PAD.t + (v - lo) / (hi - lo) * (height - PAD.t - PAD.b);
  const ticks = [0, 180, 360, 540, 720, 900, 1080, 1200];
  const hov = useHover(n, xAt);
  const bw = Math.max(3, Math.min(18, step * 0.5));
  const pi = picked ? dates.indexOf(picked) : -1;
  return (
    <div ref={ref} className="dz-chart" style={{ height }}>
      <svg width={w} height={height} onMouseMove={hov.onMove} onMouseLeave={hov.onLeave} onClick={() => hov.hi != null && onPick?.(dates[hov.hi])} style={{ cursor: onPick ? 'pointer' : 'default' }}>
        <YAxis ticks={ticks} yAt={yAt} w={w} fmt={(t) => clock(t + 18 * 60).replace(':00', '')} />
        {usualBed != null && <g><line x1={PAD.l} x2={w - PAD.r} y1={yAt(rel(usualBed))} y2={yAt(rel(usualBed))} className="dz-ref" /><text x={w - PAD.r - 4} y={yAt(rel(usualBed)) - 4} textAnchor="end" className="dz-band-label">Usual bedtime</text></g>}
        {usualWake != null && <g><line x1={PAD.l} x2={w - PAD.r} y1={yAt(rel(usualWake))} y2={yAt(rel(usualWake))} className="dz-ref" /><text x={w - PAD.r - 4} y={yAt(rel(usualWake)) + 14} textAnchor="end" className="dz-band-label">Usual wake</text></g>}
        {pi >= 0 && <rect x={xAt(pi) - step / 2} width={step} y={PAD.t} height={height - PAD.t - PAD.b} className="dz-picked-col" />}
        {hov.hi != null && <rect x={xAt(hov.hi) - step / 2} width={step} y={PAD.t} height={height - PAD.t - PAD.b} className="dz-hover-col" />}
        {rows.map((r, i) => {
          const s = r.sleep;
          if (!s || s.bed == null || s.wake == null) return null;
          const a = rel(s.bed), b = rel(s.wake);
          const y1 = yAt(a), y2 = yAt(b < a ? b + 1440 : b);
          return <rect key={r.date} x={xAt(i) - bw / 2} width={bw} y={y1} height={Math.max(2, y2 - y1)} rx={Math.min(4, bw / 2)} fill={color} opacity={hov.hi == null || hov.hi === i ? 1 : 0.55} />;
        })}
        <XAxis dates={dates} xAt={xAt} h={height} w={w} />
      </svg>
      {hov.hi != null && (
        <Tip x={xAt(hov.hi)} w={w}>
          <div className="dz-tip-head">Night before {longDate(dates[hov.hi])}</div>
          {rows[hov.hi].sleep?.bed != null ? <>
            <TipRow color={color} label="Asleep" value={clock(rows[hov.hi].sleep.bed)} />
            <TipRow color={color} label="Woke" value={clock(rows[hov.hi].sleep.wake)} />
          </> : <TipRow color="transparent" label="No sleep timing" value="" />}
        </Tip>
      )}
    </div>
  );
}

/** Calendar heatmap of one 0 to 100 score, one hue light to dark. Columns are weeks, rows Monday to Sunday. */
export function Heatmap({ rows, get, color = '#4FD8CF', label = 'Score', onPick, picked }) {
  const cells = useMemo(() => {
    const out = [];
    if (!rows.length) return out;
    const first = new Date(`${rows[0].date}T12:00:00`);
    const offset = (first.getDay() + 6) % 7;
    rows.forEach((r, i) => { const k = i + offset; out.push({ r, col: Math.floor(k / 7), row: k % 7 }); });
    return out;
  }, [rows]);
  const [hi, setHi] = useState(null);
  const cols = cells.length ? cells[cells.length - 1].col + 1 : 0;
  const size = 18, gap = 4;
  return (
    <div className="dz-heat">
      <div className="dz-heat-days">{['Mon', '', 'Wed', '', 'Fri', '', 'Sun'].map((d, i) => <span key={i}>{d}</span>)}</div>
      <svg width={cols * (size + gap)} height={7 * (size + gap)}>
        {cells.map(({ r, col, row }) => {
          const v = get(r);
          const op = v == null ? 0 : 0.18 + 0.82 * Math.max(0, Math.min(1, (v - 30) / 70));
          return (
            <rect key={r.date} x={col * (size + gap)} y={row * (size + gap)} width={size} height={size} rx="4"
              fill={v == null ? 'transparent' : color} fillOpacity={op} stroke={picked === r.date ? '#fff' : v == null ? 'var(--dz-line)' : 'none'} strokeWidth={picked === r.date ? 2 : 1}
              onMouseEnter={() => setHi(r)} onMouseLeave={() => setHi(null)} onClick={() => onPick?.(r.date)} style={{ cursor: 'pointer' }} />
          );
        })}
      </svg>
      <div className="dz-heat-info">{hi ? <><b>{longDate(hi.date)}</b> · {label} {get(hi) ?? 'no data'}</> : <span className="dz-muted">Hover a day, click to open it</span>}</div>
    </div>
  );
}

/** One horizontal stacked bar (for a single day's breakdown), with a legend underneath. */
export function SplitBar({ parts, fmt = (v) => v }) {
  const total = parts.reduce((a, p) => a + (p.v || 0), 0) || 1;
  return (
    <div>
      <div className="dz-split">{parts.filter((p) => p.v > 0).map((p) => <i key={p.label} style={{ width: `${(100 * p.v) / total}%`, background: p.color }} title={`${p.label}: ${fmt(p.v)}`} />)}</div>
      <div className="dz-legend">{parts.map((p) => <span key={p.label}><i style={{ background: p.color }} />{p.label} <b>{p.v == null ? '--' : fmt(p.v)}</b></span>)}</div>
    </div>
  );
}

/** Small ring gauge for a 0 to 100 score. */
export function Gauge({ value, color, size = 92, stroke = 9, children }) {
  const r = (size - stroke) / 2, C = 2 * Math.PI * r;
  const v = value == null ? 0 : Math.max(0, Math.min(100, value)) / 100;
  return (
    <div className="dz-gauge" style={{ width: size, height: size }}>
      <svg width={size} height={size} style={{ transform: 'rotate(-90deg)' }}>
        <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke="var(--dz-track)" strokeWidth={stroke} />
        <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke={color} strokeWidth={stroke} strokeLinecap="round" strokeDasharray={C} strokeDashoffset={C * (1 - v)} style={{ transition: 'stroke-dashoffset .8s ease' }} />
      </svg>
      <div className="dz-gauge-in">{children}</div>
    </div>
  );
}

/** Tiny trend line for a KPI tile (no axes, no hover: the full chart is one click away). */
export function Spark({ values, color, height = 34, width = 120 }) {
  const v = values.map((x, i) => [i, x]).filter(([, x]) => x != null);
  if (v.length < 2) return <svg width={width} height={height} />;
  const lo = Math.min(...v.map((p) => p[1])), hi = Math.max(...v.map((p) => p[1]));
  const xAt = (i) => (i / (values.length - 1)) * (width - 4) + 2;
  const yAt = (x) => height - 3 - ((x - lo) / (hi - lo || 1)) * (height - 6);
  const d = v.map(([i, x], k) => `${k ? 'L' : 'M'}${xAt(i).toFixed(1)},${yAt(x).toFixed(1)}`).join('');
  return <svg width={width} height={height} aria-hidden="true"><path d={d} fill="none" stroke={color} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" /><circle cx={xAt(v[v.length - 1][0])} cy={yAt(v[v.length - 1][1])} r="3" fill={color} /></svg>;
}

/** Intraday still-heart-rate stretches (5 minutes each) for one day, morning and afternoon readings. */
export function IntradayHR({ hr, colors, height = 180 }) {
  const [ref, w] = useWidth();
  const pts = [...(hr?.am || []).map((x) => ({ ...x, part: 'am' })), ...(hr?.pm || []).map((x) => ({ ...x, part: 'pm' }))];
  const [hi, setHi] = useState(null);
  if (!pts.length) return <div className="dz-empty">No daytime heart rate for this day.</div>;
  const n = pts.length;
  const step = (w - PAD.l - PAD.r) / n;
  const vals = pts.map((p) => p.hr);
  const [lo, hiV] = domain(vals, { pad: 0.15 });
  const yAt = (v) => PAD.t + (1 - (v - lo) / (hiV - lo)) * (height - PAD.t - PAD.b);
  const ticks = niceTicks(lo, hiV, 3);
  const amN = (hr.am || []).length;
  return (
    <div ref={ref} className="dz-chart" style={{ height }}>
      <svg width={w} height={height}>
        <YAxis ticks={ticks} yAt={yAt} w={w} />
        {pts.map((p, i) => {
          const x = PAD.l + i * step + step * 0.2, bw = Math.max(2, step * 0.6);
          const y = yAt(p.hr);
          return <g key={i} onMouseEnter={() => setHi(i)} onMouseLeave={() => setHi(null)}>
            <rect x={PAD.l + i * step} width={step} y={PAD.t} height={height - PAD.t - PAD.b} fill="transparent" />
            <rect x={x} width={bw} y={y} height={Math.max(2, height - PAD.b - y)} rx={Math.min(3, bw / 2)} fill={p.part === 'am' ? colors[0] : colors[1]} opacity={hi == null || hi === i ? 1 : 0.5} />
            {p.hrv && <circle cx={x + bw / 2} cy={y - 7} r="3" fill="var(--dz-text)" />}
          </g>;
        })}
        {amN > 0 && amN < n && <line x1={PAD.l + amN * step} x2={PAD.l + amN * step} y1={PAD.t} y2={height - PAD.b} className="dz-ref" />}
        <g className="dz-axis">
          {amN > 0 && <text x={PAD.l + (amN * step) / 2} y={height - 6} textAnchor="middle">Morning reading ({amN} stretches)</text>}
          {n > amN && <text x={PAD.l + amN * step + ((n - amN) * step) / 2} y={height - 6} textAnchor="middle">Afternoon reading ({n - amN} stretches)</text>}
        </g>
      </svg>
      {hi != null && <Tip x={PAD.l + hi * step} w={w}><div className="dz-tip-head">{pts[hi].part === 'am' ? 'Morning' : 'Afternoon'} stretch {pts[hi].part === 'am' ? hi + 1 : hi - amN + 1}</div><TipRow color={pts[hi].part === 'am' ? colors[0] : colors[1]} label="Heart rate" value={`${pts[hi].hr} bpm`} />{pts[hi].hrv && <TipRow color="var(--dz-text)" label="HRV" value={`${pts[hi].hrv} ms`} />}</Tip>}
    </div>
  );
}

/** Bars above and below zero over days (a daily difference). pos and neg are the two diverging hues. */
export function DivBars({ rows, get, pos, neg, height = 200, fmt = (v) => v, yFmt, onPick, picked, label = 'Difference' }) {
  const [ref, w] = useWidth();
  const dates = rows.map((r) => r.date);
  const n = rows.length;
  const step = (w - PAD.l - PAD.r) / Math.max(1, n);
  const xAt = (i) => PAD.l + step * (i + 0.5);
  const vals = rows.map(get).filter((v) => v != null);
  const m = Math.max(1e-6, ...vals.map(Math.abs)) * 1.1;
  const yAt = (v) => PAD.t + (1 - (v + m) / (2 * m)) * (height - PAD.t - PAD.b);
  const ticks = niceTicks(-m, m, 4);
  const hov = useHover(n, xAt);
  const bw = Math.max(3, Math.min(24, step * 0.6));
  const pi = picked ? dates.indexOf(picked) : -1;
  return (
    <div ref={ref} className="dz-chart" style={{ height }}>
      <svg width={w} height={height} onMouseMove={hov.onMove} onMouseLeave={hov.onLeave} onClick={() => hov.hi != null && onPick?.(dates[hov.hi])} style={{ cursor: onPick ? 'pointer' : 'default' }}>
        <YAxis ticks={ticks} yAt={yAt} w={w} fmt={yFmt || fmt} />
        {pi >= 0 && <rect x={xAt(pi) - step / 2} width={step} y={PAD.t} height={height - PAD.t - PAD.b} className="dz-picked-col" />}
        {hov.hi != null && <rect x={xAt(hov.hi) - step / 2} width={step} y={PAD.t} height={height - PAD.t - PAD.b} className="dz-hover-col" />}
        <line x1={PAD.l} x2={w - PAD.r} y1={yAt(0)} y2={yAt(0)} stroke="rgba(238,242,255,.5)" />
        {rows.map((r, i) => {
          const v = get(r);
          if (v == null || v === 0) return null;
          const y0 = yAt(0), y1 = yAt(v);
          const top = Math.min(y0, y1), h = Math.max(1, Math.abs(y1 - y0));
          return <rect key={r.date} x={xAt(i) - bw / 2} width={bw} y={top} height={h} rx={Math.min(3, bw / 2)} fill={v > 0 ? pos : neg} opacity={hov.hi == null || hov.hi === i ? 1 : 0.55} />;
        })}
        <XAxis dates={dates} xAt={xAt} h={height} w={w} />
      </svg>
      {hov.hi != null && (
        <Tip x={xAt(hov.hi)} w={w}>
          <div className="dz-tip-head">{longDate(dates[hov.hi])}</div>
          <TipRow color={get(rows[hov.hi]) > 0 ? pos : neg} label={label} value={get(rows[hov.hi]) == null ? 'Not in both' : fmt(get(rows[hov.hi]))} />
        </Tip>
      )}
    </div>
  );
}
