// Health Track desktop dashboard: every data point a member's phone and wearables have sent,
// laid out for a large screen. Read only. Admins (HT_ADMIN_EMAILS) can switch between members.
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { LineChart, BarChart, DivBars, TimingChart, Heatmap, SplitBar, Gauge, Spark, IntradayHR, longDate } from './charts.jsx';

// Area colours: the app's night-mode tracker tokens (one colour per area, one series per chart).
const C = { status: '#4FD8CF', sleep: '#9AA6FF', recovery: '#FF7A66', activity: '#3DD68C', nutrition: '#F5B851', hydration: '#6CC6F0', mind: '#B1A6FF', cycle: '#F08BBE' };
// Charts with several series use the validated categorical order (blue, orange, aqua, yellow), never cycled.
const S = ['#338ced', '#e76624', '#00a888', '#d28e05'];

const SECTIONS = [
  { id: 'overview', label: 'Overview', color: C.status, icon: '◎' },
  { id: 'sleep', label: 'Sleep', color: C.sleep, icon: '☾' },
  { id: 'heart', label: 'Heart & recovery', color: C.recovery, icon: '♥' },
  { id: 'activity', label: 'Activity & workouts', color: C.activity, icon: '➚' },
  { id: 'nutrition', label: 'Food & water', color: C.nutrition, icon: '◐' },
  { id: 'mind', label: 'Energy & stress', color: C.mind, icon: '≈' },
  { id: 'body', label: 'Body, cycle & labs', color: C.cycle, icon: '◇' },
  { id: 'compare', label: 'Junction vs Open Wearables', color: C.nutrition, icon: '⇄' },
  { id: 'data', label: 'Devices & raw data', color: C.hydration, icon: '▤' },
];
const RANGES = [7, 14, 30, 60];

const clock = (m) => { if (m == null) return '--'; m = ((Math.round(m) % 1440) + 1440) % 1440; const h = Math.floor(m / 60), mm = String(m % 60).padStart(2, '0'); return `${h % 12 || 12}:${mm} ${h < 12 ? 'AM' : 'PM'}`; };
const hrs = (h) => { if (h == null) return '--'; const a = Math.floor(h), b = Math.round((h - a) * 60); return b === 60 ? `${a + 1}h 0m` : `${a}h ${b}m`; };
const n0 = (v) => (v == null ? '--' : Math.round(v).toLocaleString());
const n1 = (v) => (v == null ? '--' : (Math.round(v * 10) / 10).toLocaleString());
const avg = (a) => { const v = a.filter((x) => x != null && Number.isFinite(x)); return v.length ? v.reduce((s, x) => s + x, 0) / v.length : null; };
const sd = (a) => { const v = a.filter((x) => x != null && Number.isFinite(x)); if (v.length < 3) return null; const m = avg(v); return Math.sqrt(avg(v.map((x) => (x - m) ** 2))); };
const ago = (iso) => { if (!iso) return 'never'; const m = Math.round((Date.now() - new Date(iso).getTime()) / 60000); if (m < 1) return 'just now'; if (m < 60) return `${m} min ago`; if (m < 1440) return `${Math.round(m / 60)} h ago`; return `${Math.round(m / 1440)} d ago`; };
const PROVIDER = { simulated: 'Simulated', openwearables: 'Open Wearables', junction: 'Junction' };

function useHashSection() {
  const read = () => { const h = typeof location !== 'undefined' ? location.hash.slice(1) : ''; return SECTIONS.some((s) => s.id === h) ? h : 'overview'; };
  const [sec, setSec] = useState(read);
  useEffect(() => { const f = () => setSec(read()); window.addEventListener('hashchange', f); return () => window.removeEventListener('hashchange', f); }, []);
  return [sec, (id) => { location.hash = id; setSec(id); }];
}

// ---------------------------------------------------------------- sign in
function SignIn({ platform, onDone }) {
  const [email, setEmail] = useState(''), [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false), [err, setErr] = useState(null);
  const go = async (fn) => { setBusy(true); setErr(null); try { await fn(); await onDone(); } catch (e) { setErr(e.message || 'Could not sign in'); } setBusy(false); };
  const server = platform.info?.mode === 'server';
  return (
    <div className="dz-signin">
      <div className="dz-signin-card">
        <img src="/assets/logo.png" alt="" className="dz-logo-lg" />
        <h1>Health Track dashboard</h1>
        <p className="dz-muted">Sign in with the same account you use in the Health Track app on your phone. Everything your phone and wearables sent shows up here.</p>
        <form onSubmit={(e) => { e.preventDefault(); go(() => platform.auth.signIn({ email, password })); }}>
          <label>Email<input type="email" autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} required /></label>
          <label>Password<input type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} required /></label>
          {err && <div className="dz-error" role="alert">{err}</div>}
          <button className="dz-btn primary" disabled={busy}>{busy ? 'Signing in…' : 'Sign in'}</button>
        </form>
        <div className="dz-or"><span>or</span></div>
        <button className="dz-btn" disabled={busy} onClick={() => go(() => platform.auth.demo())}>Explore with the demo member (Maya)</button>
        {!server && <p className="dz-note">This copy has no server database, so only accounts made in this browser can sign in.</p>}
        <p className="dz-note"><a href="/">Open the phone app instead</a></p>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------- building blocks
function Card({ title, sub, color, children, wide, tall, right }) {
  return (
    <section className={`dz-card ${wide ? 'wide' : ''} ${tall ? 'tall' : ''}`} style={{ '--accent': color }}>
      {(title || right) && <header><div><h3>{title}</h3>{sub && <p>{sub}</p>}</div>{right}</header>}
      {children}
    </section>
  );
}
function Kpi({ label, value, unit, sub, color, series, onClick }) {
  return (
    <button className="dz-kpi" style={{ '--accent': color }} onClick={onClick}>
      <span className="dz-kpi-label">{label}</span>
      <span className="dz-kpi-value">{value}<small>{unit}</small></span>
      <span className="dz-kpi-sub">{sub}</span>
      {series && <Spark values={series} color={color} />}
    </button>
  );
}
function Legend({ items }) {
  return <div className="dz-legend">{items.map((i) => <span key={i.label}><i style={{ background: i.color, ...(i.dashed ? { background: 'none', borderTop: `2px dashed ${i.color}`, height: 0 } : {}) }} />{i.label}</span>)}</div>;
}
function vsWord(now, base, unit = '', better = 'up') {
  if (now == null || base == null) return 'No average yet';
  const d = now - base;
  if (Math.abs(d) < Math.max(0.5, Math.abs(base) * 0.03)) return `Usual (avg ${n1(base)}${unit})`;
  const good = better === 'up' ? d > 0 : better === 'down' ? d < 0 : null;
  return `${d > 0 ? '▲' : '▼'} ${n1(Math.abs(d))}${unit} vs avg${good == null ? '' : good ? ' · better' : ' · worse'}`;
}
function Table({ cols, rows, onRow, picked, maxH }) {
  return (
    <div className="dz-table-wrap" style={maxH ? { maxHeight: maxH } : null}>
      <table className="dz-table">
        <thead><tr>{cols.map((c) => <th key={c.key} className={c.num ? 'num' : ''} title={c.title || ''}>{c.label}</th>)}</tr></thead>
        <tbody>{rows.map((r, i) => <tr key={r.key || `${r.date || "row"}-${i}`} className={picked && r.date === picked ? 'on' : ''} onClick={onRow ? () => onRow(r) : undefined}>{cols.map((c) => <td key={c.key} className={c.num ? 'num' : ''}>{c.render ? c.render(r) : (r[c.key] ?? '--')}</td>)}</tr>)}</tbody>
      </table>
    </div>
  );
}

// ---------------------------------------------------------------- day detail
function DayDetail({ row, d }) {
  if (!row) return null;
  const s = row.sleep, h = row.heart;
  return (
    <Card title={`Day detail · ${longDate(row.date)}`} sub="Click any day in a chart or table to open it here" color={C.status} wide>
      <div className="dz-day">
        <div className="dz-day-rings">
          <Gauge value={row.status} color={C.status} size={112} stroke={11}><b>{row.status ?? '--'}</b><span>{row.band || 'Status'}</span></Gauge>
          {[['Sleep', 'sleep'], ['Recovery', 'recovery'], ['Activity', 'activity'], ['Nutrition', 'nutrition']].map(([l, k]) => (
            <Gauge key={k} value={row.scores[k]} color={C[k]} size={78} stroke={8}><b>{row.scores[k] ?? '--'}</b><span>{l}</span></Gauge>
          ))}
        </div>
        <dl className="dz-facts">
          <div><dt>Sleep</dt><dd>{s ? `${hrs(s.hours)} · ${s.eff ?? '--'}% efficient` : 'No night recorded'}</dd></div>
          <div><dt>Asleep → woke</dt><dd>{s ? `${clock(s.bed)} → ${clock(s.wake)}` : '--'}</dd></div>
          <div><dt>HRV · resting HR</dt><dd>{h ? `${n1(h.hrv)} ms · ${n1(h.rhr)} bpm` : '--'}</dd></div>
          <div><dt>Breathing · skin temp</dt><dd>{h ? `${n1(h.resp)} /min · ${h.temp == null ? '--' : `${h.temp > 0 ? '+' : ''}${h.temp} °C`}` : '--'}</dd></div>
          <div><dt>Steps</dt><dd>{n0(row.steps)}{row.activeKcal != null ? ` · ${n0(row.activeKcal)} active kcal` : ''}</dd></div>
          <div><dt>Workouts</dt><dd>{row.workouts.length ? row.workouts.map((w) => `${w.type} ${w.minutes ?? '?'} min`).join(', ') : 'None'}</dd></div>
          <div><dt>Eaten</dt><dd>{row.food.totals ? `${n0(row.food.totals.kcal)} of ${n0(row.food.need)} kcal · ${n0(row.food.totals.protein)} g protein` : 'Nothing logged'}</dd></div>
          <div><dt>Water · caffeine</dt><dd>{`${n1(row.water.ml / 1000)} of ${n1(row.water.target / 1000)} L · ${row.caffeine} mg`}{row.alcohol ? ` · ${row.alcohol} drinks` : ''}</dd></div>
          <div><dt>Stress (9 AM · 3 PM)</dt><dd>{row.stress ? `${row.stress.am ?? '--'} · ${row.stress.pm ?? '--'}` : '--'}</dd></div>
          <div><dt>Energy at waking</dt><dd>{row.energy?.wake ?? '--'}</dd></div>
          <div><dt>Check-in</dt><dd>{row.checkin ? `Energy ${row.checkin.energy ?? '-'} · Mood ${row.checkin.mood ?? '-'} · Stress ${row.checkin.stress ?? '-'} · Soreness ${row.checkin.soreness ?? '-'} (of 5)` : 'Not done'}</dd></div>
          <div><dt>Weight · cycle</dt><dd>{row.weight ? wt(row.weight.kg, d) : '--'}{row.cycle ? ` · Day ${row.cycle.day}, ${String(row.cycle.phase || '').toLowerCase()}` : ''}</dd></div>
        </dl>
      </div>
    </Card>
  );
}
const wt = (kg, d) => (kg == null ? '--' : d?.person?.units === 'imperial' ? `${n1(kg * 2.20462)} lb` : `${n1(kg)} kg`);

// ---------------------------------------------------------------- sections
function Overview({ d, rows, pick, picked, go }) {
  const last = rows[rows.length - 1], prev = rows[rows.length - 2] || {};
  const night = [...rows].reverse().find((r) => r.sleep) || {};
  const sv = (f) => rows.map(f);
  const pr = d.person;
  return (
    <>
      <div className="dz-hero">
        <div className="dz-hero-main">
          <Gauge value={last.status} color={C.status} size={132} stroke={13}><b className="big">{last.status ?? '--'}</b><span>{last.band || 'No status yet'}</span></Gauge>
          <div>
            <h2>{pr.name}</h2>
            <p className="dz-muted">{[pr.age && `${pr.age}`, pr.sex, pr.heightCm && `${pr.heightCm} cm`, pr.weightKg && wt(pr.weightKg, d)].filter(Boolean).join(' · ')}{pr.demo ? ' · Demo member' : ''}</p>
            <div className="dz-chips">{(pr.goals || []).map((g) => <span key={g} className="dz-chip">{g}</span>)}</div>
            <div className="dz-chips">{d.devices.filter((x) => x.connected).map((x) => <span key={x.id} className="dz-chip dev">{x.name} · {PROVIDER[x.provider] || x.provider}{x.phoneSource ? ` (${x.phoneSource})` : ''}</span>)}{!d.devices.some((x) => x.connected) && <span className="dz-chip">Phone only, no wearable</span>}</div>
          </div>
        </div>
        <div className="dz-hero-side">
          <div><span>Confidence</span><b>{d.confidence || '--'}</b></div>
          <div><span>Baseline nights</span><b>{d.baseline?.nights ?? 0}{d.baseline?.active ? ' (active)' : ''}</b></div>
          <div><span>Data</span><b>{d.live ? 'Live from wearables' : 'Simulated'}</b></div>
          <div><span>Engine</span><b>{d.engineVersion}</b></div>
        </div>
      </div>
      <div className="dz-kpis">
        <Kpi label="Wellness status" value={last.status ?? '--'} sub={vsWord(last.status, avg(sv((r) => r.status)))} color={C.status} series={sv((r) => r.status)} onClick={() => go('overview')} />
        <Kpi label="Sleep last night" value={hrs(night.sleep?.hours)} sub={vsWord(night.sleep?.hours, avg(sv((r) => r.sleep?.hours)), ' h')} color={C.sleep} series={sv((r) => r.sleep?.hours)} onClick={() => go('sleep')} />
        <Kpi label="HRV" value={n1(night.heart?.hrv)} unit=" ms" sub={vsWord(night.heart?.hrv, d.baseline?.hrv, ' ms')} color={C.recovery} series={sv((r) => r.heart?.hrv)} onClick={() => go('heart')} />
        <Kpi label="Resting heart rate" value={n1(night.heart?.rhr)} unit=" bpm" sub={vsWord(night.heart?.rhr, d.baseline?.rhr, '', 'down')} color={C.recovery} series={sv((r) => r.heart?.rhr)} onClick={() => go('heart')} />
        <Kpi label="Steps yesterday" value={n0(prev.steps)} sub={`Target ${n0(d.stepTarget)}`} color={C.activity} series={sv((r) => r.steps)} onClick={() => go('activity')} />
        <Kpi label="Eaten today" value={n0(last.food.totals?.kcal ?? 0)} unit=" kcal" sub={`Need about ${n0(last.food.need)}`} color={C.nutrition} series={sv((r) => r.food.totals?.kcal)} onClick={() => go('nutrition')} />
        <Kpi label="Water today" value={n1(last.water.ml / 1000)} unit=" L" sub={`Target ${n1(last.water.target / 1000)} L`} color={C.hydration} series={sv((r) => r.water.ml)} onClick={() => go('nutrition')} />
        <Kpi label="Stress yesterday" value={prev.stress?.day ?? '--'} sub={`Avg ${n0(avg(sv((r) => r.stress?.day)))}`} color={C.mind} series={sv((r) => r.stress?.day)} onClick={() => go('mind')} />
      </div>
      <div className="dz-grid">
        <Card title="Wellness status" sub="Daily 0 to 100 score from sleep, recovery, activity and nutrition. Shaded: Steady band 60 to 79" color={C.status} wide>
          <LineChart rows={rows} series={[{ key: 'ws', label: 'Status', color: C.status, get: (r) => r.status }]} min={0} max={100} band={{ lo: 60, hi: 79, label: 'Steady' }} area onPick={pick} picked={picked} height={240} />
        </Card>
        {[['sleep', 'Sleep score'], ['recovery', 'Recovery score'], ['activity', 'Activity score'], ['nutrition', 'Nutrition score']].map(([k, l]) => (
          <Card key={k} title={l} color={C[k]} sub={`Average ${n0(avg(sv((r) => r.scores[k])))}`}>
            <LineChart rows={rows} series={[{ key: k, label: l, color: C[k], get: (r) => r.scores[k] }]} min={0} max={100} area onPick={pick} picked={picked} height={150} />
          </Card>
        ))}
        <Card title="Status calendar" sub="Brighter is a higher status. Best and worst days in this period on the right" color={C.status} wide>
          <div className="dz-heat-row">
            <Heatmap rows={rows} get={(r) => r.status} color={C.status} label="Status" onPick={pick} picked={picked} />
            {(() => {
              const scored = rows.filter((r) => r.status != null && r.date !== d.today);
              const by = [...scored].sort((a, b) => b.status - a.status);
              const line = (r) => <button key={r.date} className="dz-rank" onClick={() => pick(r.date)}><b>{r.status}</b><span>{longDate(r.date)}</span><small>{r.band} · sleep {hrs(r.sleep?.hours)} · HRV {n1(r.heart?.hrv)} · {n0(r.steps)} steps</small></button>;
              return <><div className="dz-ranks"><div className="dz-side-title">Best days</div>{by.slice(0, 3).map(line)}</div><div className="dz-ranks"><div className="dz-side-title">Hardest days</div>{by.slice(-3).reverse().map(line)}</div></>;
            })()}
          </div>
        </Card>
        <DayDetail row={rows.find((r) => r.date === picked) || last} d={d} />
      </div>
    </>
  );
}

function Sleep({ d, rows, pick, picked }) {
  const need = avg(rows.map((r) => r.sleep?.need));
  const nights = rows.filter((r) => r.sleep);
  return (
    <div className="dz-grid">
      <Card title="Time asleep by stage" sub={`Average ${hrs(avg(rows.map((r) => r.sleep?.hours)))} a night · need about ${hrs(need)}`} color={C.sleep} wide
        right={<Legend items={[{ label: 'Deep', color: S[0] }, { label: 'REM', color: S[1] }, { label: 'Light', color: S[2] }, { label: 'Awake in bed', color: S[3] }, ...(rows.some((r) => r.sleep && r.sleep.deep == null) ? [{ label: 'Asleep, no stages (check-in or phone)', color: '#9aa7c7' }] : [])]} />}>
        <BarChart rows={rows} onPick={pick} picked={picked} height={260} fmt={(v) => hrs(v)} yFmt={(v) => `${v}h`} target={need ? { v: need, label: 'Sleep need' } : null}
          series={[{ key: 'deep', label: 'Deep', color: S[0], get: (r) => r.sleep?.deep }, { key: 'rem', label: 'REM', color: S[1], get: (r) => r.sleep?.rem }, { key: 'light', label: 'Light', color: S[2], get: (r) => r.sleep?.light }, { key: 'awake', label: 'Awake', color: S[3], get: (r) => r.sleep?.awake }, ...(rows.some((r) => r.sleep && r.sleep.deep == null) ? [{ key: 'nostage', label: 'Asleep, no stages', color: '#9aa7c7', get: (r) => (r.sleep && r.sleep.deep == null ? r.sleep.hours : null) }] : [])]} />
      </Card>
      <Card title="Bedtime and wake time" sub="Each bar runs from falling asleep to waking" color={C.sleep}>
        <TimingChart rows={rows} color={C.sleep} onPick={pick} picked={picked} usualBed={d.person.usualBed} usualWake={d.person.usualWake} clock={clock} />
      </Card>
      <Card title="Sleep efficiency" sub="Share of time in bed spent asleep" color={C.sleep}>
        <LineChart rows={rows} series={[{ key: 'eff', label: 'Efficiency', color: C.sleep, get: (r) => r.sleep?.eff }]} fmt={(v) => `${v}%`} band={{ lo: 85, hi: 100, label: 'Good (85%+)' }} max={100} onPick={pick} picked={picked} height={240} />
      </Card>
      <Card title="Sleep score" color={C.sleep}>
        <LineChart rows={rows} series={[{ key: 's', label: 'Sleep score', color: C.sleep, get: (r) => r.scores.sleep }]} min={0} max={100} area onPick={pick} picked={picked} height={200} />
      </Card>
      <Card title="Sleep quality averages" color={C.sleep}>
        <SplitBar fmt={hrs} parts={[{ label: 'Deep', color: S[0], v: avg(nights.map((r) => r.sleep.deep)) }, { label: 'REM', color: S[1], v: avg(nights.map((r) => r.sleep.rem)) }, { label: 'Light', color: S[2], v: avg(nights.map((r) => r.sleep.light)) }, { label: 'Awake', color: S[3], v: avg(nights.map((r) => r.sleep.awake)) }]} />
        <dl className="dz-facts two">
          <div><dt>Nights recorded</dt><dd>{nights.length} of {rows.length}</dd></div>
          <div><dt>Nights under need</dt><dd>{nights.filter((r) => need && r.sleep.hours < need - 0.25).length}</dd></div>
          <div><dt>Avg efficiency</dt><dd>{n0(avg(nights.map((r) => r.sleep.eff)))}%</dd></div>
          <div><dt>Bedtime spread</dt><dd>{(() => { const b = nights.map((r) => r.sleep.bed).filter((x) => x != null).map((m) => (m + 720) % 1440); const s = sd(b); return s == null ? '--' : `± ${Math.round(s)} min`; })()}</dd></div>
        </dl>
      </Card>
      <Card title="Every night" color={C.sleep} wide>
        <Table picked={picked} onRow={(r) => pick(r.date)} maxH={360} rows={[...nights].reverse()} cols={[
          { key: 'date', label: 'Night ending', render: (r) => longDate(r.date) },
          { key: 'h', label: 'Asleep', num: 1, render: (r) => hrs(r.sleep.hours) }, { key: 'bed', label: 'Fell asleep', num: 1, render: (r) => clock(r.sleep.bed) }, { key: 'wake', label: 'Woke', num: 1, render: (r) => clock(r.sleep.wake) },
          { key: 'eff', label: 'Efficiency', num: 1, render: (r) => (r.sleep.eff == null ? '--' : `${r.sleep.eff}%`) }, { key: 'deep', label: 'Deep', num: 1, render: (r) => hrs(r.sleep.deep) }, { key: 'rem', label: 'REM', num: 1, render: (r) => hrs(r.sleep.rem) },
          { key: 'light', label: 'Light', num: 1, render: (r) => hrs(r.sleep.light) }, { key: 'awake', label: 'Awake', num: 1, render: (r) => hrs(r.sleep.awake) }, { key: 'score', label: 'Score', num: 1, render: (r) => r.scores.sleep ?? '--' },
          { key: 'src', label: 'Source', render: (r) => r.sleep.source || '--' },
        ]} />
      </Card>
    </div>
  );
}

function Heart({ d, rows, pick, picked }) {
  const band = (vals, base, label) => { const s = sd(vals); const m = base ?? avg(vals); return m != null && s != null ? { lo: m - s, hi: m + s, label } : null; };
  const hrv = rows.map((r) => r.heart?.hrv), rhr = rows.map((r) => r.heart?.rhr);
  const method = rows.find((r) => r.heart?.hrvMethod)?.heart.hrvMethod;
  return (
    <div className="dz-grid">
      <Card title="Heart rate variability (HRV)" sub={`Overnight${method ? `, ${method.toUpperCase()}` : ''}. Higher than your normal usually means better recovered. Baseline ${n1(d.baseline?.hrv)} ms`} color={C.recovery} wide>
        <LineChart rows={rows} series={[{ key: 'hrv', label: 'HRV', color: C.recovery, get: (r) => r.heart?.hrv }]} band={band(hrv, d.baseline?.hrv, 'Your normal range')} fmt={(v) => `${n1(v)} ms`} yFmt={(v) => v} onPick={pick} picked={picked} height={240} area />
      </Card>
      <Card title="Resting heart rate" sub={`Lower than your normal is usually better. Baseline ${n1(d.baseline?.rhr)} bpm`} color={C.recovery}>
        <LineChart rows={rows} series={[{ key: 'rhr', label: 'Resting HR', color: C.recovery, get: (r) => r.heart?.rhr }]} band={band(rhr, d.baseline?.rhr, 'Your normal range')} fmt={(v) => `${n1(v)} bpm`} yFmt={(v) => v} onPick={pick} picked={picked} height={220} />
      </Card>
      <Card title="Recovery and readiness" color={C.recovery} right={<Legend items={[{ label: 'Recovery', color: S[0] }, { label: 'Readiness', color: S[1] }]} />}>
        <LineChart rows={rows} series={[{ key: 'rec', label: 'Recovery', color: S[0], get: (r) => r.scores.recovery }, { key: 'rdy', label: 'Readiness', color: S[1], get: (r) => r.scores.readiness }]} min={0} max={100} onPick={pick} picked={picked} height={220} />
      </Card>
      <Card title="Breathing rate" sub="Breaths a minute during sleep" color={C.recovery}>
        <LineChart rows={rows} series={[{ key: 'resp', label: 'Breathing', color: C.hydration, get: (r) => r.heart?.resp }]} fmt={(v) => `${n1(v)} /min`} onPick={pick} picked={picked} height={200} />
      </Card>
      <Card title="Skin temperature" sub="Change from your normal, °C" color={C.recovery}>
        <LineChart rows={rows} series={[{ key: 'temp', label: 'Skin temp', color: C.cycle, get: (r) => r.heart?.temp }]} fmt={(v) => `${v > 0 ? '+' : ''}${n1(v)} °C`} refs={[{ v: 0, label: 'Normal' }]} onPick={pick} picked={picked} height={200} />
      </Card>
      {rows.some((r) => r.heart?.vo2) && <Card title="VO₂ max estimate" color={C.recovery}><LineChart rows={rows} series={[{ key: 'vo2', label: 'VO₂ max', color: C.activity, get: (r) => r.heart?.vo2 }]} fmt={(v) => `${n1(v)} ml/kg/min`} onPick={pick} picked={picked} height={200} /></Card>}
    </div>
  );
}

function Activity({ d, rows, pick, picked }) {
  const wos = rows.flatMap((r) => r.workouts.map((w, i) => ({ ...w, date: r.date, key: `${r.date}-${i}` }))).reverse();
  const types = [...new Set(wos.map((w) => w.type))];
  return (
    <div className="dz-grid">
      <Card title="Steps" sub={`Average ${n0(avg(rows.map((r) => r.steps)))} a day · today counts so far`} color={C.activity} wide>
        <BarChart rows={rows} series={[{ key: 'steps', label: 'Steps', color: C.activity, get: (r) => r.steps }]} target={{ v: d.stepTarget, label: `Target ${n0(d.stepTarget)}` }} fmt={n0} yFmt={(v) => (v >= 1000 ? `${v / 1000}k` : v)} onPick={pick} picked={picked} height={240} />
      </Card>
      <Card title="Workout minutes" sub={`${wos.length} workouts · ${n0(wos.reduce((a, w) => a + (w.minutes || 0), 0))} minutes`} color={C.activity}
        right={<Legend items={[{ label: 'Cardio', color: S[0] }, { label: 'Strength', color: S[1] }]} />}>
        <BarChart rows={rows} series={[{ key: 'c', label: 'Cardio', color: S[0], get: (r) => r.workouts.filter((w) => !w.strength).reduce((a, w) => a + (w.minutes || 0), 0) }, { key: 's', label: 'Strength', color: S[1], get: (r) => r.workouts.filter((w) => w.strength).reduce((a, w) => a + (w.minutes || 0), 0) }]} fmt={(v) => `${n0(v)} min`} onPick={pick} picked={picked} height={220} />
      </Card>
      <Card title="Activity score" color={C.activity}>
        <LineChart rows={rows} series={[{ key: 'a', label: 'Activity score', color: C.activity, get: (r) => r.scores.activity }]} min={0} max={100} area onPick={pick} picked={picked} height={220} />
      </Card>
      {rows.some((r) => r.activeKcal != null) && <Card title="Active calories (measured)" color={C.activity}><BarChart rows={rows} series={[{ key: 'k', label: 'Active kcal', color: C.nutrition, get: (r) => r.activeKcal }]} fmt={(v) => `${n0(v)} kcal`} onPick={pick} picked={picked} height={200} /></Card>}
      <Card title="Every workout" sub={types.length ? `Types: ${types.join(', ')}` : 'No workouts in this period'} color={C.activity} wide>
        <Table picked={picked} onRow={(r) => pick(r.date)} maxH={400} rows={wos} cols={[
          { key: 'date', label: 'Day', render: (r) => longDate(r.date) }, { key: 'type', label: 'Type' }, { key: 'start', label: 'Start', num: 1, render: (r) => clock(r.start) },
          { key: 'minutes', label: 'Minutes', num: 1 }, { key: 'distanceKm', label: 'Distance', num: 1, render: (r) => (r.distanceKm == null ? '--' : `${r.distanceKm} km`) },
          { key: 'avgHr', label: 'Avg HR', num: 1 }, { key: 'maxHr', label: 'Max HR', num: 1 },
          { key: 'zones', label: 'Heart rate zones 1 to 5', render: (r) => r.zones ? <div className="dz-zones">{[1, 2, 3, 4, 5].map((z) => <i key={z} style={{ flex: r.zones[z] || 0, background: ['#338ced', '#00a888', '#d28e05', '#e76624', '#ec4647'][z - 1] }} title={`Zone ${z}: ${r.zones[z] || 0} min`} />)}</div> : '--' },
          { key: 'source', label: 'Source' },
        ]} />
      </Card>
    </div>
  );
}

function Nutrition({ d, rows, pick, picked }) {
  const row = rows.find((r) => r.date === picked) || rows[rows.length - 1];
  return (
    <div className="dz-grid">
      <Card title="Calories eaten by macro" sub="Protein and carbs 4 kcal a gram, fat 9. The line is the average daily need" color={C.nutrition} wide
        right={<Legend items={[{ label: 'Protein', color: S[0] }, { label: 'Carbs', color: S[1] }, { label: 'Fat', color: S[2] }]} />}>
        <BarChart rows={rows} onPick={pick} picked={picked} height={260} fmt={(v) => `${n0(v)} kcal`} target={{ v: avg(rows.map((r) => r.food.need)), label: 'Daily need' }}
          series={[{ key: 'p', label: 'Protein', color: S[0], get: (r) => (r.food.totals ? r.food.totals.protein * 4 : null) }, { key: 'c', label: 'Carbs', color: S[1], get: (r) => (r.food.totals ? r.food.totals.carbs * 4 : null) }, { key: 'f', label: 'Fat', color: S[2], get: (r) => (r.food.totals ? r.food.totals.fat * 9 : null) }]} />
      </Card>
      <Card title="Protein" sub="Grams a day" color={C.nutrition}>
        <BarChart rows={rows} series={[{ key: 'p', label: 'Protein', color: C.nutrition, get: (r) => r.food.totals?.protein }]} fmt={(v) => `${n0(v)} g`} target={d.person.weightKg ? { v: Math.round(d.person.weightKg * 1.2), label: '1.2 g/kg' } : null} onPick={pick} picked={picked} height={200} />
      </Card>
      <Card title="Water" sub="Litres a day against the target" color={C.hydration}>
        <BarChart rows={rows} series={[{ key: 'w', label: 'Water', color: C.hydration, get: (r) => r.water.ml / 1000 }]} fmt={(v) => `${n1(v)} L`} target={{ v: avg(rows.map((r) => r.water.target)) / 1000, label: 'Target' }} onPick={pick} picked={picked} height={200} />
      </Card>
      <Card title="Caffeine" sub="Milligrams a day" color={C.nutrition}>
        <BarChart rows={rows} series={[{ key: 'c', label: 'Caffeine', color: '#d28e05', get: (r) => r.caffeine || null }]} fmt={(v) => `${n0(v)} mg`} target={{ v: 400, label: '400 mg limit' }} onPick={pick} picked={picked} height={200} />
      </Card>
      <Card title="Nutrition and hydration scores" color={C.nutrition} right={<Legend items={[{ label: 'Food', color: S[0] }, { label: 'Hydration', color: S[1] }]} />}>
        <LineChart rows={rows} series={[{ key: 'f', label: 'Food', color: S[0], get: (r) => r.scores.fuel }, { key: 'h', label: 'Hydration', color: S[1], get: (r) => r.scores.hydration }]} min={0} max={100} onPick={pick} picked={picked} height={200} />
      </Card>
      <Card title={`Meals · ${longDate(row.date)}`} sub={row.food.totals ? `${n0(row.food.totals.kcal)} kcal · ${n0(row.food.totals.protein)} g protein · ${n0(row.food.totals.carbs)} g carbs · ${n0(row.food.totals.fat)} g fat · ${n0(row.food.totals.fiber)} g fiber` : 'Nothing logged this day'} color={C.nutrition} wide>
        <Table rows={row.food.meals} cols={[
          { key: 'name', label: 'Meal' }, { key: 'minute', label: 'Time', num: 1, render: (r) => clock(r.minute) }, { key: 'kcal', label: 'kcal', num: 1 },
          { key: 'protein', label: 'Protein g', num: 1 }, { key: 'carbs', label: 'Carbs g', num: 1 }, { key: 'fat', label: 'Fat g', num: 1 }, { key: 'source', label: 'Logged by' },
        ]} />
      </Card>
    </div>
  );
}

function Mind({ d, rows, pick, picked }) {
  const ci = (k) => (r) => r.checkin?.[k] ?? null;
  const intr = d.intraday;
  const curve = (intr.energy || []).map((p) => ({ date: String(p.min), v: p.v, projected: p.projected }));
  return (
    <div className="dz-grid">
      <Card title="Stress readings" sub="0 to 100 from still heart rate (and HRV) against your 30-day normal. Above 75 is high" color={C.mind} wide right={<Legend items={[{ label: '9 AM', color: S[0] }, { label: '3 PM', color: S[1] }]} />}>
        <LineChart rows={rows} series={[{ key: 'am', label: '9 AM reading', color: S[0], get: (r) => r.stress?.am }, { key: 'pm', label: '3 PM reading', color: S[1], get: (r) => r.stress?.pm }]} min={0} max={100} refs={[{ v: 75, label: 'High' }]} onPick={pick} picked={picked} height={240} />
      </Card>
      <Card title="Energy at waking" sub="Charged by sleep and morning recovery (5 to 100)" color={C.mind}>
        <LineChart rows={rows} series={[{ key: 'e', label: 'Energy at waking', color: C.mind, get: (r) => r.energy?.wake }]} min={0} max={100} area onPick={pick} picked={picked} height={220} />
      </Card>
      <Card title="Check-in answers" sub="What the member said, 1 to 5" color={C.mind} right={<Legend items={[{ label: 'Energy', color: S[0] }, { label: 'Mood', color: S[1] }, { label: 'Stress', color: S[2] }, { label: 'Soreness', color: S[3] }]} />}>
        <LineChart rows={rows} series={[{ key: 'e', label: 'Energy', color: S[0], get: ci('energy') }, { key: 'm', label: 'Mood', color: S[1], get: ci('mood') }, { key: 's', label: 'Stress', color: S[2], get: ci('stress') }, { key: 'so', label: 'Soreness', color: S[3], get: ci('soreness') }]} min={1} max={5} onPick={pick} picked={picked} height={220} />
      </Card>
      <Card title={`Daytime heart rate · ${longDate(intr.date)}`} sub={`5-minute still stretches used for the stress readings${intr.source ? `, from ${intr.source}` : ''}. White dots carry an HRV reading`} color={C.mind} wide right={<Legend items={[{ label: 'Morning', color: S[0] }, { label: 'Afternoon', color: S[1] }]} />}>
        <IntradayHR hr={intr.hr} colors={[S[0], S[1]]} />
      </Card>
      <Card title={`Energy through the day · ${longDate(intr.date)}`} sub="Hourly, from waking to bedtime. Dashed part is projected" color={C.mind} wide>
        {curve.length ? <LineChart rows={curve} xFmt={(m) => clock(Number(m)).replace(':00', '')} tipFmt={(m) => clock(Number(m))} min={0} max={100} height={220}
          series={[{ key: 'past', label: 'Energy', color: C.mind, get: (r) => (r.projected ? null : r.v) }, { key: 'proj', label: 'Projected', color: C.mind, dashed: true, get: (r) => (r.projected ? r.v : null) }]} /> : <div className="dz-empty">No energy curve for this day.</div>}
      </Card>
    </div>
  );
}

function Body({ d, rows, pick, picked, labs }) {
  const imperial = d.person.units === 'imperial';
  const k = (v) => (v == null ? null : imperial ? v * 2.20462 : v);
  const hasCycle = rows.some((r) => r.cycle);
  return (
    <div className="dz-grid">
      <Card title="Weight" sub="Dots are weigh-ins; the line is the trend weight that smooths water swings" color={C.cycle} wide right={<Legend items={[{ label: 'Weigh-in', color: S[0] }, { label: 'Trend', color: S[1] }]} />}>
        {rows.some((r) => r.weight) ? <LineChart rows={rows} series={[{ key: 'kg', label: 'Weigh-in', color: S[0], dots: true, get: (r) => k(r.weight?.kg) }, { key: 'tr', label: 'Trend', color: S[1], get: (r) => k(r.weight?.trend) }]} fmt={(v) => `${n1(v)} ${imperial ? 'lb' : 'kg'}`} yFmt={(v) => v} onPick={pick} picked={picked} height={240} /> : <div className="dz-empty">No weigh-ins in this period.</div>}
      </Card>
      {hasCycle && <Card title="Cycle day" sub="Day of the menstrual cycle; resets on day 1" color={C.cycle} wide>
        <LineChart rows={rows} series={[{ key: 'cd', label: 'Cycle day', color: C.cycle, get: (r) => r.cycle?.day }]} fmt={(v, s) => `Day ${v}`} zero onPick={pick} picked={picked} height={180} />
        <div className="dz-phases">{rows.map((r) => <i key={r.date} title={`${longDate(r.date)}: ${r.cycle?.phase || 'no data'}`} className={`ph-${String(r.cycle?.phase || 'none').toLowerCase()}`} />)}</div>
        <Legend items={[{ label: 'Menstrual', color: '#ec4647' }, { label: 'Follicular', color: '#338ced' }, { label: 'Luteal', color: '#d28e05' }, { label: 'Late', color: '#9aa7c7' }]} />
      </Card>}
      <Card title="Lab results" sub={labs ? `Foundation score ${labs.score ?? '--'} · ${labs.panelCoverage || ''} markers · tested ${labs.testDate || '--'}` : 'Loading…'} color={C.cycle} wide>
        {labs?.rows?.length ? <Table rows={labs.rows} cols={[
          { key: 'name', label: 'Marker' }, { key: 'value', label: 'Value', num: 1, render: (r) => `${r.value} ${r.unit}` },
          { key: 'ref', label: 'Lab range', num: 1, render: (r) => (r.ref ? `${r.ref[0] ?? ''} to ${r.ref[1] ?? ''}` : '--') },
          { key: 'opt', label: 'Optimal', num: 1, render: (r) => (r.opt ? `${r.opt[0] ?? ''} to ${r.opt[1] ?? ''}` : '--') },
          { key: 'status', label: 'Status', render: (r) => <span className={`dz-pill ${/in range|optimal/i.test(r.status) ? 'ok' : 'warn'}`}>{r.status}</span> },
          { key: 'date', label: 'Date' }, { key: 'source', label: 'Source' },
        ]} /> : <div className="dz-empty">{labs ? 'No lab results uploaded yet.' : 'Loading…'}</div>}
      </Card>
    </div>
  );
}

const CSV_COLS = [
  ['date', (r) => r.date], ['status', (r) => r.status], ['band', (r) => r.band],
  ['sleep_score', (r) => r.scores.sleep], ['recovery_score', (r) => r.scores.recovery], ['activity_score', (r) => r.scores.activity], ['nutrition_score', (r) => r.scores.nutrition], ['readiness', (r) => r.scores.readiness],
  ['sleep_h', (r) => r.sleep?.hours], ['sleep_eff_pct', (r) => r.sleep?.eff], ['deep_h', (r) => r.sleep?.deep], ['rem_h', (r) => r.sleep?.rem], ['light_h', (r) => r.sleep?.light], ['awake_h', (r) => r.sleep?.awake],
  ['asleep', (r) => (r.sleep?.bed != null ? clock(r.sleep.bed) : null)], ['woke', (r) => (r.sleep?.wake != null ? clock(r.sleep.wake) : null)], ['sleep_source', (r) => r.sleep?.source],
  ['hrv_ms', (r) => r.heart?.hrv], ['rhr_bpm', (r) => r.heart?.rhr], ['resp_rate', (r) => r.heart?.resp], ['skin_temp_dev_c', (r) => r.heart?.temp],
  ['steps', (r) => r.steps], ['active_kcal', (r) => r.activeKcal], ['workouts', (r) => r.workouts.length], ['workout_min', (r) => r.workouts.reduce((a, w) => a + (w.minutes || 0), 0)],
  ['kcal', (r) => r.food.totals?.kcal], ['kcal_need', (r) => r.food.need], ['protein_g', (r) => r.food.totals?.protein], ['carbs_g', (r) => r.food.totals?.carbs], ['fat_g', (r) => r.food.totals?.fat], ['fiber_g', (r) => r.food.totals?.fiber], ['meals', (r) => r.food.meals.length],
  ['water_ml', (r) => r.water.ml], ['water_target_ml', (r) => r.water.target], ['caffeine_mg', (r) => r.caffeine], ['alcohol', (r) => r.alcohol],
  ['stress_am', (r) => r.stress?.am], ['stress_pm', (r) => r.stress?.pm], ['stress_day', (r) => r.stress?.day], ['energy_wake', (r) => r.energy?.wake],
  ['checkin_energy', (r) => r.checkin?.energy], ['checkin_mood', (r) => r.checkin?.mood], ['checkin_stress', (r) => r.checkin?.stress], ['checkin_soreness', (r) => r.checkin?.soreness],
  ['weight_kg', (r) => r.weight?.kg], ['weight_trend_kg', (r) => r.weight?.trend], ['cycle_day', (r) => r.cycle?.day], ['cycle_phase', (r) => r.cycle?.phase],
];
function downloadCsv(d) {
  const esc = (v) => (v == null ? '' : /[",\n]/.test(String(v)) ? `"${String(v).replace(/"/g, '""')}"` : String(v));
  const csv = [CSV_COLS.map((c) => c[0]).join(','), ...d.rows.map((r) => CSV_COLS.map((c) => esc(c[1](r))).join(','))].join('\n');
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv' }));
  a.download = `healthtrack-${(d.person.name || 'member').toLowerCase().replace(/[^a-z0-9]+/g, '-')}-${d.from}-to-${d.today}.csv`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}

function Data({ d, rows, pick, picked, report }) {
  const [group, setGroup] = useState('all');
  const groups = { all: null, scores: /score|status|band|readiness/, sleep: /sleep|deep|rem|light|awake|asleep|woke/, heart: /hrv|rhr|resp|temp/, activity: /steps|active|workout/, food: /kcal|protein|carbs|fat|fiber|meals|water|caffeine|alcohol/, mind: /stress|energy|checkin/, body: /weight|cycle/ };
  const cols = CSV_COLS.filter(([k]) => k === 'date' || !groups[group] || groups[group].test(k));
  return (
    <div className="dz-grid">
      <Card title="Connected devices" color={C.hydration} wide>
        <Table rows={d.devices.map((x) => ({ ...x, cov: d.perDevice.find((p) => p.id === x.id), rep: report?.devices?.find((p) => p.id === x.id) }))} cols={[
          { key: 'name', label: 'Device' }, { key: 'connected', label: 'State', render: (r) => <span className={`dz-pill ${r.connected ? (r.pending ? 'warn' : 'ok') : ''}`}>{r.connected ? (r.pending ? 'Waiting for first sync' : 'Connected') : 'Disconnected'}</span> },
          { key: 'provider', label: 'Through', render: (r) => `${PROVIDER[r.provider] || r.provider}${r.phoneSource ? ` · ${r.phoneSource}` : ''}` }, { key: 'connectedAt', label: 'Since' },
          { key: 'nights', label: `Nights (${d.days} d)`, num: 1, render: (r) => r.cov?.nights ?? '--' }, { key: 'days', label: 'Step days', num: 1, render: (r) => r.cov?.days ?? '--' },
          { key: 'wo', label: 'Workouts', num: 1, render: (r) => r.cov?.workouts ?? '--' }, { key: 'dt', label: 'Daytime HR days', num: 1, render: (r) => r.cov?.daytime ?? '--' },
          { key: 'hrv', label: 'HRV method', render: (r) => r.rep?.hrvMethod?.toUpperCase() || '--' }, { key: 'last', label: 'Latest data', render: (r) => r.cov?.lastDate || '--' },
          { key: 'used', label: 'Used for', render: (r) => r.cov?.usedFor?.join(', ') || '--' },
        ]} />
      </Card>
      <Card title="Every data point, every day" sub={`${rows.length} days · ${CSV_COLS.length - 1} measures a day. Click a row to open that day`} color={C.hydration} wide
        right={<div className="dz-row"><div className="dz-seg">{Object.keys(groups).map((g) => <button key={g} className={group === g ? 'on' : ''} onClick={() => setGroup(g)}>{g[0].toUpperCase() + g.slice(1)}</button>)}</div><button className="dz-btn sm" onClick={() => downloadCsv(d)}>Download CSV</button></div>}>
        <Table picked={picked} onRow={(r) => pick(r.date)} maxH={560} rows={[...rows].reverse()} cols={cols.map(([k, f]) => ({ key: k, label: k.replace(/_/g, ' '), num: k !== 'date' && k !== 'band' && k !== 'sleep_source' && k !== 'cycle_phase', render: (r) => { const v = f(r); return v == null ? '--' : typeof v === 'number' ? (Number.isInteger(v) ? v.toLocaleString() : v) : v; } }))} />
      </Card>
    </div>
  );
}

// ---------------------------------------------------------------- Junction vs Open Wearables
const CMP_METRICS = [
  { key: 'sleepH', label: 'Sleep', unit: 'h', fmt: (v) => hrs(v), dfmt: (v) => `${v > 0 ? '+' : v < 0 ? '−' : ''}${Math.round(Math.abs(v) * 60)} min` },
  { key: 'eff', label: 'Sleep efficiency', unit: '%', fmt: (v) => `${n1(v)}%`, dfmt: (v) => `${v > 0 ? '+' : ''}${n1(v)} pts` },
  { key: 'deepH', label: 'Deep sleep', unit: 'h', fmt: (v) => hrs(v), dfmt: (v) => `${v > 0 ? '+' : v < 0 ? '−' : ''}${Math.round(Math.abs(v) * 60)} min` },
  { key: 'remH', label: 'REM sleep', unit: 'h', fmt: (v) => hrs(v), dfmt: (v) => `${v > 0 ? '+' : v < 0 ? '−' : ''}${Math.round(Math.abs(v) * 60)} min` },
  { key: 'hrv', label: 'HRV', unit: 'ms', fmt: (v) => `${n1(v)} ms`, dfmt: (v) => `${v > 0 ? '+' : ''}${n1(v)} ms` },
  { key: 'rhr', label: 'Resting HR', unit: 'bpm', fmt: (v) => `${n1(v)} bpm`, dfmt: (v) => `${v > 0 ? '+' : ''}${n1(v)} bpm` },
  { key: 'steps', label: 'Steps', unit: '', fmt: n0, dfmt: (v) => `${v > 0 ? '+' : ''}${n0(v)}` },
  { key: 'workoutMin', label: 'Workout minutes', unit: 'min', fmt: (v) => `${n0(v)} min`, dfmt: (v) => `${v > 0 ? '+' : ''}${n0(v)} min` },
  { key: 'dayHr', label: 'Daytime heart rate', unit: 'bpm', fmt: (v) => `${n1(v)} bpm`, dfmt: (v) => `${v > 0 ? '+' : ''}${n1(v)} bpm` },
];
// Diverging pair for differences: blue above zero, red below.
const DIV = ['#338ced', '#eb6263'];
const SRC_COLOR = { open_wearables: S[0], junction: S[1], junction_demo: S[2] };

function Compare({ cmp, pick, picked }) {
  const [devId, setDevId] = useState(null);
  const [metric, setMetric] = useState('sleepH');
  if (cmp?.error) return <div className="dz-error big">{cmp.error}</div>;
  if (!cmp) return <div className="dz-loading">Reading every provider for this member…</div>;
  const dev = cmp.devices.find((x) => x.id === devId) || cmp.devices[0];
  const name = (id) => cmp.sources.find((s) => s.id === id)?.name || id;
  const short = (id) => name(id).replace(' (simulated example)', '');
  const m = CMP_METRICS.find((x) => x.key === metric);
  const notLinked = cmp.providers.filter((x) => x.ready && !x.linked);
  const notReady = cmp.providers.filter((x) => !x.ready);
  return (
    <div className="dz-grid">
      {cmp.example && <div className="dz-banner wide">Simulated example. This demo member has no Open Wearables or Junction account, so both feeds below are simulated to show how the comparison works. Real members show their real data here.</div>}
      {!cmp.example && cmp.sources.length < 2 && (
        <div className="dz-banner wide">
          {cmp.sources.length === 0 ? 'This member has no Open Wearables or Junction account yet, so there is nothing to compare.' : `Only ${cmp.sources[0].name} is linked for this member, so there is nothing to compare it with yet.`}
          {notLinked.length > 0 && ` To compare, connect the same device through ${notLinked.map((x) => x.name).join(' and ')} in the phone app (Profile, Devices).`}
          {notReady.length > 0 && ` ${notReady.map((x) => x.name).join(' and ')} ${notReady.length > 1 ? 'are' : 'is'} not set up on the server.`}
        </div>
      )}
      {!cmp.devices.length && <div className="dz-banner wide">No wearable is connected for this member.</div>}
      {dev && <>
        <Card title="Coverage by provider" sub={`What each provider returned for each device, last ${cmp.days} days`} color={C.nutrition} wide
          right={cmp.devices.length > 1 && <div className="dz-seg">{cmp.devices.map((x) => <button key={x.id} className={dev.id === x.id ? 'on' : ''} onClick={() => setDevId(x.id)}>{x.name}</button>)}</div>}>
          <Table rows={cmp.devices.flatMap((x) => x.feeds.map((f) => ({ ...f, dev: x.name, key: `${x.id}-${f.source}` })))} cols={[
            { key: 'dev', label: 'Device' },
            { key: 'source', label: 'Provider', render: (r) => <span className="dz-src"><i style={{ background: SRC_COLOR[r.source] }} />{name(r.source)}</span> },
            { key: 'n', label: 'Nights', num: 1, render: (r) => r.coverage?.nights ?? '--' }, { key: 'st', label: 'With stages', num: 1, render: (r) => r.coverage?.stages ?? '--' },
            { key: 'hrv', label: 'With HRV', num: 1, render: (r) => r.coverage?.hrv ?? '--' }, { key: 'm', label: 'HRV method', render: (r) => r.coverage?.hrvMethod?.toUpperCase() || '--' },
            { key: 'rhr', label: 'With resting HR', num: 1, render: (r) => r.coverage?.rhr ?? '--' }, { key: 'sd', label: 'Step days', num: 1, render: (r) => r.coverage?.stepDays ?? '--' },
            { key: 'w', label: 'Workouts', num: 1, render: (r) => r.coverage?.workouts ?? '--' }, { key: 'dt', label: 'Daytime HR days', num: 1, render: (r) => r.coverage?.daytimeDays ?? '--' },
            { key: 'l', label: 'Latest day', render: (r) => r.coverage?.lastDate || '--' },
            { key: 'e', label: 'Status', render: (r) => (r.error ? <span className="dz-pill warn" title={r.error}>Error: {r.error.slice(0, 40)}</span> : r.coverage?.nights || r.coverage?.stepDays ? <span className="dz-pill ok">Data received</span> : <span className="dz-pill">No data</span>) },
          ]} />
        </Card>
        <Card title={`${m.label} · ${dev.name}`} sub="Each provider's value for the same day. Click a day to open it" color={C.nutrition} wide
          right={<div className="dz-col-right"><Legend items={dev.feeds.map((f) => ({ label: short(f.source), color: SRC_COLOR[f.source] }))} /></div>}>
          <div className="dz-seg wrap" style={{ marginBottom: 10 }}>{CMP_METRICS.map((x) => <button key={x.key} className={metric === x.key ? 'on' : ''} onClick={() => setMetric(x.key)}>{x.label}</button>)}</div>
          <LineChart rows={dev.rows} onPick={pick} picked={picked} height={250} fmt={(v) => m.fmt(v)} yFmt={(v) => (metric === 'steps' && v >= 1000 ? `${v / 1000}k` : v)}
            series={dev.feeds.map((f) => ({ key: f.source, label: short(f.source), color: SRC_COLOR[f.source], get: (r) => r[f.source]?.[metric] ?? null }))} />
        </Card>
        {dev.pair && <Card title={`Daily difference · ${short(dev.pair[1])} minus ${short(dev.pair[0])}`} sub="Above the line: the second provider reads higher. Only days both providers have" color={C.nutrition} wide>
          <Legend items={[{ label: `${short(dev.pair[1])} higher`, color: DIV[0] }, { label: `${short(dev.pair[0])} higher`, color: DIV[1] }]} />
          <DiffBars rows={dev.rows} a={dev.pair[0]} b={dev.pair[1]} metric={metric} fmt={m.dfmt} onPick={pick} picked={picked} />
        </Card>}
        {dev.stats && <Card title={`Agreement · ${dev.name}`} sub={`${short(dev.pair[0])} against ${short(dev.pair[1])}. Typical gap is the average size of the daily difference; match is the correlation of the two lines (1.00 is identical)`} color={C.nutrition} wide>
          <Table rows={CMP_METRICS.map((x) => ({ ...x, s: dev.stats[x.key] }))} onRow={(r) => setMetric(r.key)} cols={[
            { key: 'label', label: 'Measure', render: (r) => <b className={metric === r.key ? 'dz-accent' : ''}>{r.label}</b> },
            { key: 'v', label: 'Verdict', render: (r) => agreeWord(r.s) },
            { key: 'a', label: `Days in ${short(dev.pair[0])}`, num: 1, render: (r) => r.s.a }, { key: 'b', label: `Days in ${short(dev.pair[1])}`, num: 1, render: (r) => r.s.b },
            { key: 'both', label: 'Days in both', num: 1, render: (r) => r.s.both },
            { key: 'ma', label: `Avg ${short(dev.pair[0])}`, num: 1, render: (r) => (r.s.meanA == null ? '--' : r.fmt(r.s.meanA)) }, { key: 'mb', label: `Avg ${short(dev.pair[1])}`, num: 1, render: (r) => (r.s.meanB == null ? '--' : r.fmt(r.s.meanB)) },
            { key: 'md', label: 'Avg difference', num: 1, render: (r) => (r.s.meanDiff == null ? '--' : r.dfmt(r.s.meanDiff)) },
            { key: 'mad', label: 'Typical gap', num: 1, render: (r) => (r.s.mad == null ? '--' : `${r.dfmt(r.s.mad).replace(/^\+/, '')}${r.s.pct != null ? ` (${r.s.pct}%)` : ''}`) },
            { key: 'c', label: 'Match', num: 1, render: (r) => (r.s.corr == null ? '--' : r.s.corr.toFixed(2)) },
          ]} />
        </Card>}
        <Card title={`Day by day · ${dev.name}`} sub="Both providers' readings for every day; a dash means that provider sent nothing" color={C.nutrition} wide>
          <Table picked={picked} onRow={(r) => pick(r.date)} maxH={480} rows={[...dev.rows].reverse()} cols={[
            { key: 'date', label: 'Day', render: (r) => longDate(r.date) },
            ...['sleepH', 'hrv', 'rhr', 'steps', 'workoutMin', 'dayHr'].flatMap((k) => { const mm = CMP_METRICS.find((x) => x.key === k); return dev.feeds.map((f) => ({ key: `${k}-${f.source}`, label: `${mm.label} · ${short(f.source)}`, num: 1, render: (r) => (r[f.source]?.[k] == null ? '--' : mm.fmt(r[f.source][k])) })); }),
          ]} />
        </Card>
      </>}
    </div>
  );
}
function agreeWord(s) {
  if (!s || !s.both) return <span className="dz-pill">Not enough days</span>;
  if (s.pct != null && s.pct <= 3 && (s.corr == null || s.corr >= 0.9)) return <span className="dz-pill ok">Close</span>;
  if (s.pct != null && s.pct <= 10) return <span className="dz-pill warn">Some gap</span>;
  return <span className="dz-pill bad">Large gap</span>;
}
function DiffBars({ rows, a, b, metric, fmt, onPick, picked }) {
  const data = rows.map((r) => ({ date: r.date, v: r[a]?.[metric] != null && r[b]?.[metric] != null ? r[b][metric] - r[a][metric] : null }));
  return <DivBars rows={data} get={(r) => r.v} pos={DIV[0]} neg={DIV[1]} onPick={onPick} picked={picked} fmt={fmt} yFmt={(v) => (v === 0 ? '0' : metric === 'steps' && Math.abs(v) >= 1000 ? `${v / 1000}k` : fmt(v))} />;
}

// ---------------------------------------------------------------- members (admin)
function Members({ members, current, me, onPick, includeAnon, setIncludeAnon, err }) {
  const [q, setQ] = useState('');
  const list = (members || []).filter((m) => !q || `${m.name || ''} ${m.email || ''}`.toLowerCase().includes(q.toLowerCase()));
  return (
    <div className="dz-members">
      <div className="dz-side-title">Members {members ? `(${members.length})` : ''}</div>
      <input className="dz-search" placeholder="Search name or email" value={q} onChange={(e) => setQ(e.target.value)} />
      <label className="dz-check"><input type="checkbox" checked={includeAnon} onChange={(e) => setIncludeAnon(e.target.checked)} /> Include demo sessions</label>
      {err && <div className="dz-error">{err}</div>}
      <div className="dz-member-list">
        {list.map((m) => (
          <button key={m.id} className={`dz-member ${current === m.id ? 'on' : ''}`} onClick={() => onPick(m.id)} disabled={!m.onboarded} title={m.onboarded ? '' : 'Has not finished onboarding'}>
            <span className="dz-avatar" style={{ background: `hsl(${[...m.id].reduce((a, c) => a + c.charCodeAt(0), 0) % 360} 70% 62%)` }}>{(m.name || m.email || '?')[0].toUpperCase()}</span>
            <span className="dz-member-txt"><b>{m.name || (m.anonymous ? 'Demo session' : m.email)}{m.id === me ? ' (you)' : ''}</b><small>{m.devices.length ? m.devices.map((x) => x.name).join(', ') : m.onboarded ? 'Phone only' : 'Not onboarded'} · {ago(m.lastActivity)}</small></span>
            {m.devices.some((x) => x.provider !== 'simulated') && <span className="dz-live" title="Real wearable data">●</span>}
          </button>
        ))}
        {members && !list.length && <div className="dz-muted small">No members match.</div>}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------- page
export default function Dashboard({ platform }) {
  const [phase, setPhase] = useState('loading'); // loading | signin | ready
  const [me, setMe] = useState(null);
  const [isAdmin, setIsAdmin] = useState(false);
  const [members, setMembers] = useState(null), [membersErr, setMembersErr] = useState(null);
  const [includeAnon, setIncludeAnon] = useState(false);
  const [member, setMember] = useState(null); // null = me
  const [days, setDays] = useState(30);
  const [picked, setPicked] = useState(null);
  const [data, setData] = useState(null), [labs, setLabs] = useState(null), [report, setReport] = useState(null), [cmp, setCmp] = useState(null);
  const [err, setErr] = useState(null), [busy, setBusy] = useState(false), [updated, setUpdated] = useState(null);
  const [auto, setAuto] = useState(true);
  const [sec, setSec] = useHashSection();

  const view = useCallback((method, args) => (member && member !== me?.userId ? platform.admin('view', { userId: member, method, args }) : platform.call(method, args)), [platform, member, me]);

  const start = useCallback(async () => {
    const s = await platform.auth.session();
    if (!s) { setPhase('signin'); return; }
    setMe(s);
    if (platform.admin) { try { const w = await platform.admin('whoami'); setIsAdmin(!!w?.admin); } catch (e) { setIsAdmin(false); } }
    setPhase('ready');
  }, [platform]);
  useEffect(() => { start().catch(() => setPhase('signin')); }, [start]);

  useEffect(() => {
    if (!isAdmin) return;
    platform.admin('members', { includeAnonymous: includeAnon }).then(setMembers).catch((e) => setMembersErr(e.message));
  }, [isAdmin, includeAnon, platform]);

  const load = useCallback(async (focus) => {
    setBusy(true); setErr(null);
    try {
      const d = await view('dashboard', { days, date: focus || null });
      setData(d); setUpdated(new Date());
      setPicked((p) => (p && p >= d.from && p <= d.today ? p : d.today));
    } catch (e) { setErr(e.status === 409 || /onboarding/i.test(e.message) ? 'This account has not finished onboarding in the phone app yet, so there is nothing to show.' : e.message); setData(null); }
    setBusy(false);
  }, [view, days]);

  // The provider comparison reads every provider live, so it loads only when its section is open.
  useEffect(() => { if (phase !== 'ready' || sec !== 'compare') return; setCmp(null); view('providerCompare', { days }).then(setCmp).catch((e) => setCmp({ error: e.message })); }, [phase, sec, member, days]);
  useEffect(() => { if (phase === 'ready') { setLabs(null); setReport(null); load(picked); view('labs').then(setLabs).catch(() => setLabs({ rows: [] })); view('wearableReport').then(setReport).catch(() => setReport(null)); } }, [phase, member, days]);
  // The day panels (daytime heart rate, energy curve) need that day's detail from the server.
  useEffect(() => { if (phase === 'ready' && data && picked && data.intraday?.date !== picked) load(picked); }, [picked]);
  useEffect(() => { if (!auto || phase !== 'ready') return; const t = setInterval(() => load(picked), 5 * 60 * 1000); return () => clearInterval(t); }, [auto, phase, load, picked]);

  if (phase === 'loading') return <div className="dz-root"><div className="dz-loading">Loading…</div></div>;
  if (phase === 'signin') return <div className="dz-root"><SignIn platform={platform} onDone={start} /></div>;

  const rows = data?.rows || [];
  const section = SECTIONS.find((s) => s.id === sec);
  const props = { d: data, rows, pick: setPicked, picked, go: setSec, labs, report, cmp };
  const Body_ = { overview: Overview, sleep: Sleep, heart: Heart, activity: Activity, nutrition: Nutrition, mind: Mind, body: Body, compare: Compare, data: Data }[sec];

  return (
    <div className="dz-root">
      <aside className="dz-side">
        <a className="dz-brand" href="/dashboard"><img src="/assets/logo.png" alt="" /><span>Health Track<small>Dashboard</small></span></a>
        <nav>{SECTIONS.map((s) => <button key={s.id} className={sec === s.id ? 'on' : ''} style={{ '--accent': s.color }} onClick={() => setSec(s.id)}><span className="dz-ico">{s.icon}</span>{s.label}</button>)}</nav>
        {isAdmin && <Members members={members} current={member || me?.userId} me={me?.userId} onPick={(id) => setMember(id === me?.userId ? null : id)} includeAnon={includeAnon} setIncludeAnon={setIncludeAnon} err={membersErr} />}
        <div className="dz-side-foot">
          <div className="dz-muted small">{me?.email || 'Demo session'}</div>
          <div className="dz-row"><a href="/" className="dz-link">Phone app</a><button className="dz-link" onClick={async () => { await platform.auth.signOut(); setData(null); setMember(null); setIsAdmin(false); setPhase('signin'); }}>Sign out</button></div>
        </div>
      </aside>
      <main className="dz-main">
        <header className="dz-top">
          <div>
            <h1 style={{ '--accent': section.color }}>{section.label}</h1>
            <p className="dz-muted">{data ? `${data.person.name} · ${longDate(data.from)} to ${longDate(data.today)}` : 'Loading member…'}</p>
          </div>
          <div className="dz-controls">
            <div className="dz-seg" role="group" aria-label="Date range">{RANGES.map((r) => <button key={r} className={days === r ? 'on' : ''} onClick={() => setDays(r)}>{r} days</button>)}</div>
            {data && <label className="dz-date">Day<input type="date" min={data.from} max={data.today} value={picked || ''} onChange={(e) => e.target.value && setPicked(e.target.value)} /></label>}
            <button className="dz-btn sm" onClick={() => load(picked)} disabled={busy}>{busy ? 'Updating…' : 'Refresh'}</button>
            <label className="dz-check"><input type="checkbox" checked={auto} onChange={(e) => setAuto(e.target.checked)} /> Auto every 5 min</label>
            {data && <button className="dz-btn sm" onClick={() => downloadCsv(data)}>CSV</button>}
          </div>
        </header>
        {updated && <div className="dz-updated">Updated {updated.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}{data && !data.live ? ' · Wearable data is simulated for this member' : ''}</div>}
        {err && <div className="dz-error big" role="alert">{err}</div>}
        {data && <Body_ {...props} />}
        {!data && !err && <div className="dz-loading">Loading data…</div>}
      </main>
    </div>
  );
}
