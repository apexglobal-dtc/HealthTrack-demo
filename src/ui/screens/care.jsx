import React, { useEffect } from 'react';
import { useApp, useLoad, Icon, Btn, Loading, ErrorBox, PILLAR, Sheet } from '../kit.jsx';
import { Ring, CountUp, Spark } from '../viz.jsx';

// Care is the long game (Ram, 6 Dec): Biomarker Foundation, Longevity (Long view and weight management)
// and Vitals (blood pressure and glucose), then your dietitian and Learn. Area: Functional Metabolism.
// Guardrails: trends against your own normal, no disease words, no thresholds, nothing here moves the status.
const ARTICLES = [
  { id: 'labs', title: 'What a Biomarker Foundation panel tells you', mins: 4, body: 'A yearly panel gives you a baseline: blood sugar control, cholesterol, kidney and liver markers, iron and vitamin D. The score shows how many of your markers sit in their optimal range. One result is a snapshot; two or three over a year show your direction. Bring questions to your doctor, who knows your history.' },
  { id: 'rhr', title: 'Why resting heart rate is a long-game number', mins: 3, body: 'Resting heart rate drifts down slowly as fitness improves and up with poor sleep, stress or illness. Week to week it is noisy; over months it is one of the clearest signs that training and recovery are working. That is why Long view shows months, not days.' },
  { id: 'weight', title: 'Follow the trend, not the scale', mins: 3, body: 'Water and food can move the scale 1 to 2 kg in a day. Health Track smooths your weigh-ins into a trend, and your protein, water and calorie targets follow the trend, so one heavy morning never changes your plan. Weigh in a few mornings a week.' },
];

const trendChip = (w) => (w === 'Higher' ? 'amber' : w === 'Lower' ? 'teal' : 'green');

export function Care() {
  const { go, openSheet, ent } = useApp();
  const { data: d, error } = useLoad('care');
  if (error) return <ErrorBox error={error} />;
  if (!d) return <Loading />;
  const f = d.foundation;
  const w = d.weight;
  const imperial = w?.units === 'imperial';
  const kg = (v) => (v == null ? '--' : imperial ? `${Math.round(v * 2.2046)} lb` : `${Math.round(v * 10) / 10} kg`);
  const M = PILLAR.metabolism;
  const showList = () => openSheet('custom', { title: 'Checkup marker list', render: () => <CheckupList names={d.checkupList} /> });
  const read = (a) => openSheet('custom', { title: a.title, render: () => <p className="small" style={{ lineHeight: 1.6 }}>{a.body}</p> });
  const lv = d.longView;
  const lvWord = lv.building ? 'Building' : (lv.metrics.find((m) => m.key === 'rhr')?.trend || 'Usual');
  const vitalsOn = !!(d.vitals.bp || d.vitals.glucose);
  const jump = (id) => document.getElementById(id)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  const MARK = { Optimal: 'var(--green)', 'In range': 'var(--teal)', 'Worth a look': 'var(--amber)' };
  return (
    <div className="stack">
      <div className="rise"><div className="eyebrow">Care · the long game</div><h1 className="page">Care</h1></div>

      {/* At a glance: one tile per section */}
      <div className="care-hero rise">
        <button className="care-tile" style={{ '--c': M.color }} onClick={() => jump('care-foundation')}>
          <Ring value={f.score ?? 0} size={58} stroke={7} color={M.color}><b className="num small">{f.score ?? '--'}</b></Ring>
          <span className="xs" style={{ fontWeight: 700 }}>Foundation</span>
          <span className="xs muted">{f.score != null ? (f.worth ? `${f.worth} to look at` : 'All in range') : 'Start yours'}</span>
        </button>
        <button className="care-tile" style={{ '--c': 'var(--coral)' }} onClick={() => jump('care-longevity')}>
          <span className="care-ico"><Icon name="heart" size={26} /></span>
          <span className="xs" style={{ fontWeight: 700 }}>Longevity</span>
          <span className="xs muted">{lv.building ? 'Building' : `Heart rate ${lvWord.toLowerCase()}`}</span>
        </button>
        <button className="care-tile" style={{ '--c': 'var(--violet)' }} onClick={() => jump('care-vitals')}>
          <span className="care-ico"><Icon name="pulse" size={26} /></span>
          <span className="xs" style={{ fontWeight: 700 }}>Vitals</span>
          <span className="xs muted">{vitalsOn ? [d.vitals.bp && `BP ${d.vitals.bp.trend.toLowerCase()}`, d.vitals.glucose && `glucose ${d.vitals.glucose.trend.toLowerCase()}`].filter(Boolean).join(', ') : 'Add a device'}</span>
        </button>
      </div>
      <p className="xs muted" style={{ margin: '-4px 2px 0' }}>Functional Metabolism: labs, long-term heart and fitness trends, weight, blood pressure and glucose. Nothing here changes your daily status.</p>

      {/* 1. Biomarker Foundation */}
      <section id="care-foundation" className="care-sec" style={{ '--c': M.color, '--t': M.tint }}>
        <h2 className="care-h"><Icon name="flask" size={18} />Biomarker Foundation</h2>
        {ent?.labs === false ? (
          <button className="card tap row" style={{ textAlign: 'left' }} onClick={() => go('plans')}><Icon name="lock" /><span className="small" style={{ flex: 1 }}>Lab reports and the Biomarker Foundation score come with Health Track Plus.</span><Icon name="chev" /></button>
        ) : f.score != null ? (
          <div className="card">
            <button className="row tap" style={{ width: '100%', textAlign: 'left', gap: 16 }} onClick={() => go('labs')}>
              <Ring value={f.score} size={96} stroke={10} color={M.color}><b className="num" style={{ fontSize: 28 }}><CountUp to={f.score} /></b></Ring>
              <div style={{ flex: 1, minWidth: 0 }}>
                <div className="row" style={{ gap: 6 }}><b>Foundation score</b><span className="chip" style={{ fontSize: 10, padding: '1px 6px' }}>beta</span>{f.isNew && <span className="chip teal" style={{ fontSize: 10, padding: '1px 6px' }}>New</span>}</div>
                <div className="xs muted">{f.markers} markers · lab, {new Date(f.testDate + 'T12:00').toLocaleDateString('en-US', { month: 'short', year: 'numeric' })}</div>
                <div className="xs" style={{ marginTop: 4 }}>{f.worth ? `${f.worth} marker${f.worth > 1 ? 's' : ''} worth a look` : 'All markers in range'}</div>
              </div>
              <Icon name="chev" />
            </button>
            <div className="marker-grid">
              {f.top.map((m) => (
                <button key={m.key} className="marker" onClick={() => go('marker', { key: m.key })} style={{ '--m': MARK[m.status] || 'var(--muted)' }}>
                  <i /><span className="xs">{m.name}</span>
                </button>
              ))}
            </div>
            <div className="row xs muted" style={{ gap: 12, marginTop: 8 }}>{Object.entries(MARK).map(([k, c]) => <span key={k} className="row" style={{ gap: 4 }}><i style={{ width: 8, height: 8, borderRadius: 9, background: c, display: 'inline-block' }} />{k}</span>)}</div>
          </div>
        ) : (
          <div className="card">
            <b>Start your Foundation</b>
            <p className="small muted" style={{ margin: '4px 0 10px' }}>Upload a recent lab report, or take our checkup list to your next appointment. We read the report, you confirm every value, and you get a Foundation score.</p>
          </div>
        )}
        {ent?.labs !== false && <div className="row" style={{ gap: 8 }}><Btn sm kind={f.score != null ? 'secondary' : 'primary'} onClick={() => go('lab-upload')}><Icon name="file" size={16} />Upload a lab report</Btn><Btn sm kind="plain" onClick={showList}>Checkup marker list</Btn></div>}
      </section>

      {/* 2. Longevity */}
      <section id="care-longevity" className="care-sec" style={{ '--c': 'var(--coral)', '--t': 'var(--tint-coral)' }}>
        <h2 className="care-h"><Icon name="heart" size={18} />Longevity</h2>
        <div className="card">
          <div className="row between"><b>Long view</b><span className="xs muted">{lv.building ? 'Building' : `Last ${lv.weeks} weeks vs your normal`}</span></div>
          {lv.building ? (
            <p className="small muted" style={{ marginBottom: 0 }}>Building. Resting heart rate, HRV and VO2max come from a wearable and show here over months. <button className="link small" onClick={() => go('devices')}>Connect a device</button></p>
          ) : (
            <div className="lv-grid">
              {lv.metrics.map((m) => (
                <div key={m.key} className="lv-card">
                  <span className="xs muted">{m.name}</span>
                  {m.building ? <b className="small">Building</b> : <>
                    <b className="num" style={{ fontSize: 22 }}>{m.now}<span className="xs muted"> {m.unit}</span></b>
                    <Spark values={m.series} color="var(--coral)" w={92} h={30} />
                    <span className={`chip ${trendChip(m.trend)}`} style={{ fontSize: 10, padding: '1px 7px' }}>{m.trend}</span>
                  </>}
                </div>
              ))}
            </div>
          )}
        </div>
        {w && !w.hidden && w.goal === 'lose' ? (
          <button className="card tap" style={{ textAlign: 'left' }} onClick={() => go('deficit')}>
            <div className="row between"><span className="row" style={{ gap: 6 }}><Icon name="scale" size={18} color="var(--green)" /><b>Weight management</b></span><Icon name="chev" /></div>
            <div className="row" style={{ gap: 16, marginTop: 8 }}>
              <div><div className="xs muted">Trend</div><b className="num" style={{ fontSize: 22 }}>{kg(w.trendKg)}</b></div>
              {w.change28 != null && <div><div className="xs muted">4 weeks</div><b className="num" style={{ fontSize: 22 }}>{w.change28 <= 0 ? '−' : '+'}{imperial ? Math.round(Math.abs(w.change28) * 2.2046 * 10) / 10 : Math.abs(w.change28)}</b></div>}
              {w.target != null && !w.paused && <div><div className="xs muted">Today's target</div><b className="num" style={{ fontSize: 22 }}>{w.target.toLocaleString()}</b><span className="xs muted"> kcal</span></div>}
            </div>
            {w.trend?.length > 1 && <Spark values={w.trend.map((x) => x.trend)} color="var(--green)" w={300} h={40} />}
            <div className="xs muted">{w.paused ? 'Paused for now. Tap to see why.' : `${w.learned ? 'Maintenance learned from your logs' : 'Maintenance from the formula until we learn yours'}${w.targetKg ? ` · goal ${kg(w.targetKg)}` : ''}`}</div>
          </button>
        ) : (
          <button className="card flat row" style={{ textAlign: 'left' }} onClick={() => go('goals')}>
            <span className="ico" style={{ background: 'var(--tint-green)', color: 'var(--green)' }}><Icon name="scale" /></span>
            <span style={{ flex: 1 }}><b className="small">Set a weight goal</b>{w?.trendKg != null && <div className="xs muted">Weight trend {kg(w.trendKg)}</div>}</span>
            <Icon name="chev" />
          </button>
        )}
      </section>

      {/* 3. Vitals */}
      <section id="care-vitals" className="care-sec" style={{ '--c': 'var(--violet)', '--t': 'var(--tint-violet)' }}>
        <h2 className="care-h"><Icon name="pulse" size={18} />Vitals</h2>
        {d.vitals.bp && <VitalCard title="Blood pressure" v={d.vitals.bp} unit="mmHg" value={`${d.vitals.bp.now}/${d.vitals.bp.dia.now}`} normal={`${d.vitals.bp.normal}/${d.vitals.bp.dia.normal}`} series={d.vitals.bp.points.map((x) => x.sys)} />}
        {d.vitals.glucose && <VitalCard title="Blood glucose" v={d.vitals.glucose} unit="mg/dL average" value={d.vitals.glucose.now} normal={d.vitals.glucose.normal} series={d.vitals.glucose.points.map((x) => x.avg)} extra={`${d.vitals.glucose.tir}% of yesterday in your usual range`} />}
        {(!d.vitals.bp || !d.vitals.glucose) && (
          <button className="card flat row" style={{ textAlign: 'left' }} onClick={() => go('devices')}>
            <span className="ico" style={{ background: 'var(--tint-violet)', color: 'var(--violet)' }}><Icon name="plus" /></span>
            <span style={{ flex: 1 }}><b className="small">Add a {!d.vitals.bp && !d.vitals.glucose ? 'blood pressure cuff or glucose sensor' : !d.vitals.bp ? 'blood pressure cuff' : 'glucose sensor'}</b><div className="xs muted">Readings show as trends against your own normal</div></span>
            <Icon name="chev" />
          </button>
        )}
      </section>

      {/* Your dietitian */}
      <h2 className="care-h" style={{ '--c': 'var(--amber)' }}><Icon name="leafdrop" size={18} color="var(--amber)" />Your dietitian</h2>
      {d.dietitian ? (
        <button className="card tap row" style={{ textAlign: 'left' }} onClick={() => go('my-dietitian')}>
          <span className="ico" style={{ background: 'var(--tint-amber)', color: 'var(--amber)' }}><Icon name="user" /></span>
          <span style={{ flex: 1 }}><b className="small">{d.dietitian.name}</b><div className="xs muted">{d.dietitian.nextVisit ? `Next video visit ${new Date(String(d.dietitian.nextVisit).slice(0, 10) + 'T12:00').toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' })}` : 'Message or book a video visit'}</div></span>
          <Icon name="chev" />
        </button>
      ) : (
        <button className="card tint row" style={{ textAlign: 'left' }} onClick={() => go('plans')}>
          <span style={{ flex: 1 }}><b className="small">Add a registered dietitian</b><div className="xs muted">Video visits and a plan that fits your labs and goals. Health Track Plus with Dietitian.</div></span>
          <Icon name="chev" />
        </button>
      )}

      {/* Learn */}
      <h2 className="care-h"><Icon name="book" size={18} color="var(--navy)" />Learn</h2>
      <div className="learn-row">
        {ARTICLES.map((a, i) => (
          <button key={a.id} className="learn-card" onClick={() => read(a)} style={{ '--c': ['var(--metabolism)', 'var(--coral)', 'var(--green)'][i % 3] }}>
            <Icon name="book" size={20} />
            <b className="small">{a.title}</b>
            <span className="xs muted">{a.mins} min read</span>
          </button>
        ))}
      </div>
      <p className="xs muted">Health Track is a wellness app. It explains trends in plain words; it does not diagnose or give medication advice.</p>
    </div>
  );
}

function VitalCard({ title, v, unit, value, normal, series, extra }) {
  return (
    <div className="card">
      <div className="row between"><b>{title}</b><span className="badge">{v.source || 'Synced'}</span></div>
      <div className="row" style={{ gap: 12, marginTop: 6, alignItems: 'center' }}>
        <div style={{ flex: 1 }}>
          <div className="row" style={{ alignItems: 'baseline', gap: 6 }}><b className="num" style={{ fontSize: 24 }}>{value}</b><span className="xs muted">{unit}, last 7 days</span></div>
          <div className="xs muted">{v.trend} than your normal of {normal}</div>
          {extra && <div className="xs muted">{extra}</div>}
        </div>
        <Spark values={series} color="var(--violet)" w={90} h={34} />
      </div>
      {v.discuss && <div className="xs" style={{ marginTop: 6, color: 'var(--amber)' }}>Worth discussing with your doctor.</div>}
    </div>
  );
}

function CheckupList({ names }) {
  return (
    <div>
      <p className="small muted" style={{ marginTop: 0 }}>Ask your doctor or lab about these markers at your next checkup. Print this list or show it on your phone.</p>
      <ol className="small" style={{ paddingLeft: 20, lineHeight: 1.7 }}>{names.map((n) => <li key={n}>{n}</li>)}</ol>
      <Btn sm kind="secondary" onClick={() => { try { window.print(); } catch (e) { /* printing not available */ } }}>Print</Btn>
    </div>
  );
}
