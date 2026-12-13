import React, { useState } from 'react';
import { useApp, useLoad, Icon, Btn, Back, Loading, ErrorBox, Locked, SimBadge, PILLAR, bandColor, confColor, fmtH, clock, dayName } from '../kit.jsx';
import { MealPlanCard } from './mealplan.jsx';
import { ENERGY_COLOR, StressBars, WeightTrend, ProjectionChart } from './energy.jsx';
import { Ring, CountUp, BandSpark, Spark, SleepWindows, ContributionStack, CutoffTimeline, CapsuleBars, SegRing } from '../viz.jsx';

export function StatusExplained() {
  const { data: d } = useLoad('insights');
  if (!d) return <Loading />;
  const e = d.explained;
  return (
    <div className="stack">
      <Back to="today" label="Today" />
      <h1 className="page">How your status is made</h1>
      {d.alert?.at && <div className="notice info"><Icon name="bell" /><div>Your status was set at the <b>{d.alert.at}</b> update{d.alert.status != null ? ` at ${d.alert.status}` : ''}. {d.alert.moved} The numbers below are today so far{d.alert.next ? `; they become your status at ${d.alert.next}` : ''}.</div></div>}
      <div className="card center">
        <SegRing parts={e.rows.filter((r) => r.eff > 0).map((r, _, a) => ({ w: r.eff / a.reduce((x, y) => x + y.eff, 0), v: r.score ?? 0, color: PILLAR[r.key].color }))} size={190}>
          <div className="num" style={{ fontSize: 44, fontWeight: 800 }}><CountUp to={e.status ?? 0} /></div>
          <div className="xs muted">of 100</div>
        </SegRing>
        <p className="xs muted" style={{ marginTop: 6 }}>Each arc's length is the tracker's weight; how full it is shows its score.</p>
        <p className="small" style={{ marginTop: 6 }}>Four trackers, each scored 0 to 100: Sleep 30%, Recovery 25%, Activity 20% and Nutrition up to 25% (food up to 15%, scaled by how much you log, plus water 10%). When a tracker has partial data, its share shrinks instead of us guessing. Coffee, tea and alcohol are logged as context and never scored.</p>
        <ContributionStack rows={e.rows} />
      </div>
      <div className="card">
        <div className="list">
          {e.rows.map((r) => (
            <div key={r.key} className="item" style={{ alignItems: 'flex-start' }}>
              <span className="ico" style={{ background: PILLAR[r.key].tint, color: PILLAR[r.key].color }}><Icon name={PILLAR[r.key].icon} /></span>
              <div style={{ flex: 1, minWidth: 0 }}>
                <div className="row between"><b>{r.name}</b><span className="num"><b>{r.score ?? '--'}</b> <span className="xs muted" title="Effective weight (bar width) and points this tracker adds to your status">weight {Math.round(r.effPct)}% · adds {r.contrib} pts</span></span></div>
                <div className="xs muted">{r.driver}</div>
                {r.eff < r.w && <div className="xs" style={{ color: 'var(--amber)' }}>Counts {Math.round(r.eff * 100)}% instead of {Math.round(r.w * 100)}% because data is partial</div>}
              </div>
            </div>
          ))}
        </div>
      </div>
      <div className="card flat small">
        <div className="kv"><span>Raw weighted score</span><b className="num">{e.raw}</b></div>
        <div className="kv"><span>Total weight with data</span><b className="num">{Math.round(e.TW * 100)}%</b></div>
        {e.cap && <div className="kv"><span>Safety cap</span><b>{e.cap}</b></div>}
        <div className="kv"><span>Biggest lever today</span><b>{e.lever?.pillar}</b></div>
        <div className="kv"><span>Data from</span><b>{e.sources.join(', ') || 'Check-ins'}</b></div>
        <div className="kv"><span>Engine</span><b>{e.engineVersion}</b></div>
      </div>
      <p className="xs muted">Bands: Thrive 80+, Steady 65 to 79, Ease up 50 to 64, Recover under 50. Feeling unwell caps the status at 49. Your status updates four times a day, at 6 AM, 12 PM, 5 PM and 9 PM (earlier if you go to bed early).</p>
    </div>
  );
}

// The night ends on the stored date, so it starts the evening before: "Sat, Dec 5 to Sun, Dec 6".
const nightOf = (d) => {
  if (!d) return 'last night';
  const end = new Date(d + 'T12:00');
  const start = new Date(end.getTime() - 86400000);
  return `${start.toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' })} to ${end.toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' })}`;
};

export function SleepDetail() {
  const { data: d } = useLoad('sleepDetail');
  const { data: t } = useLoad('getToday');
  if (!d) return <Loading />;
  const s = d.score;
  const last = d.nights[d.nights.length - 1];
  return (
    <div className="stack">
      <Back to="progress" label="Progress" />
      <div className="row between"><h1 className="page">Sleep &amp; Rest</h1><SimBadge show={t?.devices?.some((x) => x.provider === 'simulated')} /></div>
      <div className="card row" style={{ gap: 18 }}>
        <Ring value={s?.score} size={120} stroke={12} color="var(--sleep)"><div className="num" style={{ fontSize: 34, fontWeight: 800 }}>{s ? Math.round(s.score) : '--'}</div></Ring>
        <div style={{ flex: 1 }}>
          <div className="num" style={{ fontSize: 22, fontWeight: 800 }}>{fmtH(s?.t)}</div>
          <div className="small muted">{nightOf(last?.date)} · need {fmtH(d.need.N)}{d.need.learned ? ' (learned)' : ''}</div>
          <div className="small" style={{ marginTop: 6 }}>7-day average {fmtH(d.avg7)}</div>
        </div>
      </div>
      {s && (
        <div className="grid3">
          {[['Duration', s.D, '50%'], ['Quality', s.Q, '30%'], ['Regularity', s.R, '20%']].map(([n, v, w]) => (
            <div key={n} className="tile center"><span className="xs muted">{n}</span><b className="num" style={{ fontSize: 22 }}>{Math.round(v)}</b><span className="xs faint">weight {w}</span></div>
          ))}
        </div>
      )}
      <div className="card">
        <h3>Sleep windows</h3>
        <p className="xs muted" style={{ marginTop: 0 }}>Usual bedtime {d.usualBed}. Steady timing helps as much as length.</p>
        <SleepWindows nights={d.nights} usualBed={d.usualBed} need={d.need.N} />
      </div>
      {last?.deep != null && (
        <div className="card">
          <h3>Sleep stages · {nightOf(last?.date)}</h3>
          <div className="stackbar" style={{ marginTop: 10 }}>
            <i style={{ flexGrow: last.deep, background: 'var(--navy)' }} />
            <i style={{ flexGrow: last.rem, background: 'var(--violet)' }} />
            <i style={{ flexGrow: Math.max(0, last.tst - last.deep - last.rem), background: 'var(--sleep)' }} />
          </div>
          <div className="row between xs muted" style={{ marginTop: 8 }}><span>Deep {fmtH(last.deep)}</span><span>REM {fmtH(last.rem)}</span><span>Light {fmtH(last.tst - last.deep - last.rem)}</span></div>
          <p className="xs muted">Stages from a wearable are estimates. We use them lightly; efficiency and timing matter more.</p>
        </div>
      )}
      {d.insight && <div className="notice info"><Icon name="sparkle" /><div>{d.insight} <span className="muted">(an association in your data, not proof)</span></div></div>}
    </div>
  );
}

export function RecoveryDetail() {
  const { go } = useApp();
  const { data: d } = useLoad('recoveryDetail');
  if (!d) return <Loading />;
  const s = d.score;
  return (
    <div className="stack">
      <Back to="progress" label="Progress" />
      <h1 className="page">Recovery &amp; Restoration</h1>
      <div className="card row" style={{ gap: 18 }}>
        <Ring value={s?.score} size={120} stroke={12} color="var(--coral)"><div className="num" style={{ fontSize: 34, fontWeight: 800 }}>{s ? Math.round(s.score) : '--'}</div></Ring>
        <div style={{ flex: 1 }} className="small">
          {s?.mode === 'wearable' ? <>
            <div className="kv"><span>HRV vs normal</span><b className="num">{s.z > 0 ? '+' : ''}{s.z} SD</b></div>
            <div className="kv"><span>Resting HR vs normal</span><b className="num">{s.delta > 0 ? '+' : ''}{s.delta} bpm</b></div>
            <div className="kv"><span>Check-in</span><b className="num">{s.CHK != null ? Math.round(s.CHK) : '--'}</b></div>
          </> : <p>{s?.mode === 'phone' ? 'Without a wearable, Recovery comes from your morning check-in.' : 'Calibrating: using your check-in while we learn your normal.'}</p>}
        </div>
      </div>
      {d.hasWearable && d.base?.active && (
        <>
          <div className="card">
            <div className="row between"><h3>HRV</h3><span className="xs muted">your normal {d.base.hrvBaselineMs} ms</span></div>
            <BandSpark points={d.hrv} band={d.hrvBand} color="var(--coral)" fmt={(v) => `${v} ms`} />
          </div>
          <div className="card">
            <div className="row between"><h3>Resting heart rate</h3><span className="xs muted">your normal {d.base.rhrBaseline} bpm</span></div>
            <BandSpark points={d.rhr} band={d.rhrBand} color="var(--blue)" fmt={(v) => `${v} bpm`} />
          </div>
        </>
      )}
      <button className="card flat row" style={{ textAlign: 'left' }} onClick={() => go('mind')}>
        <span className="ico" style={{ background: 'var(--tint-amber)', color: 'var(--amber)' }}><Icon name="wave" /></span>
        <span style={{ flex: 1 }}><b className="small">Stress during the day</b><div className="xs muted">Two readings, 9 AM and 3 PM, against the same normal as your recovery</div></span>
        <Icon name="chev" />
      </button>
      {d.cycle && <div className="notice info"><Icon name="calendar" /><div>{d.cycle}</div></div>}
      <p className="xs muted">The shaded band is your normal range (30-day median ± spread). Inside it means normal for you, even if the number looks low.</p>
    </div>
  );
}

export function Nutrition() {
  const { go, act, ent } = useApp();
  const { data: d } = useLoad('nutritionDay', {});
  if (ent && ent.active === false) return <Locked what="Nutrition" />;
  if (!d) return <Loading />;
  const tg = d.targets;
  const macro = (label, v, target, color) => (
    <div style={{ flex: 1 }}>
      <div className="xs muted">{label}</div>
      <b className="num">{Math.round(v)}<span className="xs muted"> / {Array.isArray(target) ? `${target[0]}–${target[1]}` : target} g</span></b>
      <div className="progressbar" style={{ marginTop: 4 }}><i style={{ width: `${Math.min(100, (v / (Array.isArray(target) ? target[1] : target)) * 100)}%`, background: color }} /></div>
    </div>
  );
  return (
    <div className="stack">
      <Back to="progress" label="Progress" />
      <h1 className="page">Nutrition &amp; Hydration</h1>
      {d.targetsNote && <div className="notice info"><Icon name="scale" /><div><b>Targets updated for your new weight.</b> Protein {d.targetsNote.from.protein} → {d.targetsNote.to.protein} g, water {(d.targetsNote.from.water / 1000).toFixed(1)} → {(d.targetsNote.to.water / 1000).toFixed(1)} L.</div></div>}
      <div className="card row" style={{ gap: 16 }}>
        <Ring value={d.pillar?.score ?? 0} size={92} stroke={10} color="var(--amber)"><b className="num" style={{ fontSize: 24 }}>{d.pillar ? Math.round(d.pillar.score) : '--'}</b></Ring>
        <div style={{ flex: 1 }}>
          <div className="xs muted">Nutrition today so far</div>
          <div className="kv small"><span><Icon name="leaf" size={14} color="var(--amber)" /> Fuel (food)</span><b className="num">{d.score ? Math.round(d.score.score) : '--'}</b></div>
          <div className="kv small"><span><Icon name="drop" size={14} color="var(--blue)" /> Hydration (water)</span><b className="num">{d.hydration ? Math.round(d.hydration.score) : '--'}</b></div>
          <div className="xs muted">Food counts up to 15% of your status, water 10%.</div>
        </div>
      </div>
      <div className="card">
        <div className="row" style={{ gap: 6, marginBottom: 6 }}><Icon name="leaf" size={18} color="var(--amber)" /><b>Fuel</b></div>
        <div className="row between">
          <div>
            <div className="xs muted">Consumed so far</div>
            <div className="num" style={{ fontSize: 30, fontWeight: 800 }}>{!d.kcalRange ? 0 : d.kcalRange[0] === d.kcalRange[1] ? Math.round(d.totals.kcal) : `${d.kcalRange[0]}–${d.kcalRange[1]}`}<span className="small muted"> kcal</span></div>
            {d.showCalories && <div className="xs muted">of about {tg.kcal} for your day</div>}
          </div>
        </div>
        <div className="row" style={{ gap: 12, marginTop: 14 }}>
          {macro('Protein', d.totals.protein, tg.protein, 'var(--violet)')}
          {macro('Carbs', d.totals.carbs, tg.carbsRange, 'var(--amber)')}
          {macro('Fiber', d.totals.fiber, tg.fiber, 'var(--green)')}
          {macro('Fat', d.totals.fat, tg.fat, 'var(--coral)')}
        </div>
        {d.estimates?.meals > 0 && <p className="xs" style={{ margin: '10px 0 0' }}><span className="badge sim">{d.estimates.meals} of {d.estimates.of} {d.estimates.of === 1 ? 'entry is an estimate' : 'entries are estimates'}</span> <span className="muted">Plate photos, spoken meals and restaurant items without printed calories are counted as estimates.</span></p>}
        <p className="xs muted" style={{ marginBottom: 0 }}>{d.score ? `${d.score.confirmed} of ${d.score.usual} usual meals logged, so food counts ${Math.round(d.score.cov * 100)}% of its share today. Fuel scores energy range, protein and fibre; meal timing is tracked, not scored.` : 'No meals logged yet today. Snap your first meal and your Fuel score appears here.'}</p>
      </div>
      {d.showCalories && d.burn && <EnergyInOut b={d.burn} />}
      <MealPlanCard />
      <DeficitCard />
      <div className="row" style={{ gap: 8 }}>
        <Btn sm onClick={() => go('food')}><Icon name="camera" size={18} />Snap a meal</Btn>
        <Btn sm kind="secondary" onClick={() => go('voice')}><Icon name="mic" size={18} />Say it</Btn>
        <Btn sm kind="plain" onClick={() => go('water')}><Icon name="drop" size={18} />Water</Btn>
      </div>
      <div className="card">
        <h3>Meals today</h3>
        {d.meals.length === 0 && <p className="small muted">Nothing logged yet. A photo takes 5 seconds.</p>}
        <div className="list">
          {d.meals.map((m) => (
            <div key={m.id} className="item">
              <span className="ico" style={{ background: 'var(--tint-amber)', color: 'var(--amber)' }}><Icon name={m.source === 'photo' ? 'camera' : m.source === 'voice' ? 'mic' : 'leaf'} /></span>
              <div style={{ flex: 1, minWidth: 0 }}>
                <b className="small">{m.name} · {clock(m.minute)}</b>
                <div className="xs muted" style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{m.items.map((i) => i.name || i.foodId).join(', ')}</div>
              </div>
              <span className="num small">{m.kcalLow !== m.kcalHigh ? `${m.kcalLow}–${m.kcalHigh}` : Math.round(m.kcal)}</span>
              <button className="icon-btn" style={{ width: 32, height: 32, boxShadow: 'none' }} aria-label={`Delete ${m.name}`} onClick={() => act('deleteMeal', { id: m.id }, 'Meal removed')}><Icon name="trash" size={16} /></button>
            </div>
          ))}
        </div>
      </div>
      {d.idea && (
        <div className="card tint">
          <div className="xs muted">Idea for your next meal</div>
          <h3 style={{ marginTop: 4 }}>{d.idea.name}</h3>
          <div className="small muted">{d.idea.kcalLow}–{d.idea.kcalHigh} kcal · {Math.round(d.idea.protein)} g protein · {Math.round(d.idea.fiber)} g fiber</div>
          <Btn sm kind="secondary" style={{ marginTop: 10 }} onClick={() => act('logMeal', { items: d.idea.items, confirmed: true, source: 'idea' }, 'Logged')}>I ate this</Btn>
        </div>
      )}
      <button className="card tap" style={{ textAlign: 'left' }} onClick={() => go('water')}>
        <div className="row between"><span className="row" style={{ gap: 6 }}><Icon name="drop" size={18} color="var(--blue)" /><b>Hydration</b></span><Icon name="chev" size={16} /></div>
        <div className="num" style={{ fontSize: 24, fontWeight: 800, marginTop: 6 }}>{(d.water.fluid / 1000).toFixed(1)}<span className="small muted"> of {(d.water.target / 1000).toFixed(1)} L of water</span></div>
        <div className="progressbar" style={{ marginTop: 6, height: 10 }}><i style={{ width: `${Math.min(100, (d.water.fluid / d.water.target) * 100)}%`, background: 'var(--blue)' }} /></div>
        <p className="xs muted" style={{ marginBottom: 0 }}>Only plain water, sparkling water and unsweetened herbal tea count. Your target comes from your weight trend and today's workouts.</p>
      </button>
      <div className="card">
        <div className="row between"><h3>Coffee, tea and alcohol</h3><span className="chip" style={{ fontSize: 11, padding: '2px 8px' }}>Context, not scored</span></div>
        <CutoffTimeline logs={d.caffeine.logs} cutoffMin={d.caffeine.cutoffMin} bed={d.caffeine.bed} />
        <p className="xs muted" style={{ marginBottom: 0 }}>Caffeine cut-off {clock(d.caffeine.cutoffMin)}{d.alcohol ? ` · ${d.alcohol} drink${d.alcohol > 1 ? 's' : ''} of alcohol today` : ''}. These never lower your Nutrition score; they explain your Sleep and Recovery instead{d.lateCaffeine ? ', and today\'s late coffee may shorten tonight\'s deep sleep' : ''}.</p>
      </div>
      <div className="card">
        <h3>Protein, last 7 days</h3>
        {tg.proteinRange && <div className="xs muted" style={{ marginBottom: 6 }}>Target about {tg.proteinRange[0]}–{tg.proteinRange[1]} g (estimated). <button className="link xs" onClick={() => go('setup', { only: ['about'], back: 'nutrition' })}>Add your weight</button> for a personal target.</div>}
        <CapsuleBars items={d.days7.map((x) => ({ label: dayName(x.date).slice(0, 1), v: x.protein }))} target={tg.protein} fmt={(v) => `${v ?? 0} g`} />
      </div>
      <p className="xs muted">Calories are shown as ranges because photos and portions are estimates. Food values from USDA FoodData Central (rounded).</p>
    </div>
  );
}

// ---------------- Calorie deficit ----------------
const toLb = (kg) => Math.round(kg * 2.2046);
const wFmt = (kg, units) => (kg == null ? '--' : units === 'imperial' ? `${toLb(kg)} lb` : `${Math.round(kg * 10) / 10} kg`);
const wIn = (v, units) => (v === '' || v == null ? '' : units === 'imperial' ? Math.round((Number(v) / 2.2046) * 10) / 10 : Number(v));
const shortDate = (d) => new Date(d + 'T12:00').toLocaleDateString('en-US', { month: 'short', day: 'numeric' });

// Calories eaten against calories burnt today, and the balance against the goal.
// Burnt = resting energy + active calories (measured by the wearable when it sends them, else estimated
// from steps and workouts). Wearable data refreshes on app load, at most every 15 minutes.
function EnergyInOut({ b }) {
  const { go } = useApp();
  const [open, setOpen] = useState(false);
  const k = (v) => Math.round(Math.abs(v)).toLocaleString();
  const net = b.net;
  const deficit = net < 0;
  const tile = (bg, label, value, sub) => (
    <div style={{ flex: 1, background: bg, borderRadius: 14, padding: '10px 12px', minWidth: 0 }}>
      <div className="xs muted">{label}</div>
      {value}
      {sub && <div className="xs muted" style={{ marginTop: 2 }}>{sub}</div>}
    </div>
  );
  const goalLine = b.targetNet < -50 ? `Your goal is a deficit of about ${k(b.targetNet)} kcal a day.` : b.targetNet > 50 ? `Your goal is a surplus of about ${k(b.targetNet)} kcal a day.` : 'Your goal is to stay close to even.';
  return (
    <div className="card">
      <div className="row between"><h3 style={{ margin: 0 }}>Eaten, burnt and balance</h3><span className="xs muted">{b.partial ? 'So far today' : 'Whole day'}</span></div>
      <div className="row" style={{ gap: 8, marginTop: 12 }}>
        {tile('var(--tint-amber)', 'Eaten', <><b className="num" style={{ fontSize: 20 }}>{k(b.eaten)}</b><span className="xs muted"> kcal</span></>)}
        {b.wearable
          ? tile('var(--tint-blue)', 'Burnt', <><b className="num" style={{ fontSize: 20 }}>{k(b.total)}</b><span className="xs muted"> kcal</span></>, b.measured ? 'from your wearable' : 'estimated')
          : tile('var(--tint-blue)', 'Burnt', <b className="small">Not connected</b>, <button className="link xs" onClick={() => go('devices')}>Connect a wearable</button>)}
        {tile('var(--surface2)', deficit ? 'Deficit' : 'Surplus', <><b className="num" style={{ fontSize: 20, color: deficit ? 'var(--green)' : 'var(--amber)' }}>{k(net)}</b><span className="xs muted"> kcal</span></>, b.wearable ? null : 'estimate')}
      </div>
      <p className="xs muted" style={{ margin: '10px 0 0' }}>
        {deficit ? 'You have burnt more than you have eaten so far.' : 'You have eaten more than you have burnt so far.'} {goalLine}
        {b.partial ? ` A usual full day burns about ${k(b.fullDay)} kcal.` : ''}
      </p>
      <p className="xs muted" style={{ margin: '6px 0 0' }}>
        {b.wearable
          ? (b.updatedMin != null ? `Wearable data updated at ${clock(b.updatedMin)}${b.live ? '. It refreshes when you open the app, every 15 minutes at most.' : ' (simulated).'}` : null)
          : 'No wearable connected, so burnt is only an estimate from your profile, steps you enter and logged workouts.'}
        {' '}<button className="link xs" onClick={() => setOpen(!open)}>{open ? 'Hide breakdown' : 'How burnt is worked out'}</button>
      </p>
      {open && (
        <div className="small" style={{ marginTop: 8, background: 'var(--surface2)', borderRadius: 12, padding: '10px 12px' }}>
          <div className="kv"><span>Resting (your body at rest)</span><b className="num">{k(b.resting)}</b></div>
          {b.measured ? <div className="kv"><span>Active, measured by your wearable</span><b className="num">{k(b.active)}</b></div> : (
            <>
              <div className="kv"><span>Moving around{b.steps != null ? ` (${k(b.steps)} steps)` : ''}</span><b className="num">{k(b.movement)}</b></div>
              <div className="kv"><span>Workouts{b.workoutList.length ? ` (${b.workoutList.map((w) => `${w.type} ${w.minutes} min`).join(', ')})` : ''}</span><b className="num">{k(b.workouts)}</b></div>
            </>
          )}
          <div className="kv"><span>Total burnt</span><b className="num">{k(b.total)}</b></div>
          <div className="xs muted" style={{ marginTop: 6 }}>Resting comes from your age, height and weight. Active calories come from your wearable when it sends them; otherwise they are estimated from steps and workouts.</div>
        </div>
      )}
    </div>
  );
}

function DeficitCard() {
  const { go } = useApp();
  const { data: d } = useLoad('deficit');
  if (!d || d.hidden) return null;
  return (
    <button className="card tap row" style={{ textAlign: 'left', gap: 12 }} onClick={() => go('deficit')}>
      <span className="ico" style={{ background: 'var(--tint-coral)', color: 'var(--coral)' }}><Icon name="target" /></span>
      <span style={{ flex: 1, minWidth: 0 }}>
        <b>Weight management</b>
        <div className="xs muted">{d.paused ? 'Paused for now. Tap to see why.' : d.enabled
          ? `Target ${d.plan.target.toLocaleString()} kcal today · ${d.today.left >= 0 ? `${d.today.left.toLocaleString()} left` : `${Math.abs(d.today.left).toLocaleString()} over`}`
          : 'See your maintenance calories and set a safe weight-loss pace'}</div>
      </span>
      <Icon name="chev" />
    </button>
  );
}

export function Deficit() {
  const { act, toast, bump, go } = useApp();
  const { data: d, error } = useLoad('deficit');
  const [pace, setPace] = useState(null);
  const [w, setW] = useState('');
  const [target, setTarget] = useState(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState(null);
  const [newW, setNewW] = useState('');
  if (error) return <ErrorBox error={error} />;
  if (!d) return <Loading />;
  const u = d.units;
  const unit = u === 'imperial' ? 'lb' : 'kg';
  const show = (kg) => (kg == null ? '' : u === 'imperial' ? toLb(kg) : kg);
  if (d.hidden) return <div className="stack"><Back to="care" label="Care" /><h1 className="page">Weight management</h1><div className="card"><p className="small">{d.reason}</p></div></div>;
  const sel = pace || d.pace;
  const opt = d.paces.find((x) => x.id === sel) || d.paces[0];
  const tgt = target ?? (d.targetKg != null ? show(d.targetKg) : '');
  async function save(enabled) {
    setBusy(true); setErr(null);
    try {
      await act('setDeficitGoal', { enabled, pace: sel, weightKg: d.weightKg ? undefined : wIn(w, u), targetKg: enabled ? wIn(tgt, u) : undefined });
      toast(enabled ? 'Calorie target set' : 'Calorie deficit turned off');
      setPace(null); setTarget(null); bump();
    } catch (e) { setErr(e.message || String(e)); }
    setBusy(false);
  }
  const p = d.plan;
  const v2 = d.v2;
  const ef = d.eff;
  const v2opt = v2.paces.find((x) => x.id === sel) || v2.paces[0];
  const shown = v2.learned ? { ...opt, target: v2opt.target, daily: v2opt.daily } : opt;
  const kgFmt = (kg) => (u === 'imperial' ? `${Math.round(kg * 2.2046 * 10) / 10} lb` : `${kg} kg`);
  const mdate = (iso) => new Date(iso + 'T12:00').toLocaleDateString('en-US', { month: 'short', year: 'numeric' });
  const eatenPct = Math.min(100, (d.today.kcal / Math.max(1, ef.target)) * 100);
  return (
    <div className="stack">
      <Back to="care" label="Care" />
      <div className="rise"><div className="eyebrow">Care · Longevity</div><h1 className="page">Weight management</h1></div>
      <p className="small muted" style={{ marginTop: -6 }}>Your weight goal is set in <button className="link small" onClick={() => go('goals')}>Profile, Goals</button>. Weigh-ins from + Log update this page, the weight insight in Activity and your Nutrition targets together.</p>

      {d.paused && <div className="notice info"><Icon name="info" /><div>{d.pausedReason}</div></div>}

      {d.enabled && (
        <div className="card rise">
          <div className="xs muted">Today's target</div>
          <div className="row between" style={{ alignItems: 'baseline' }}>
            <div className="num" style={{ fontSize: 34, fontWeight: 800 }}>{ef.target.toLocaleString()}<span className="small muted"> kcal</span></div>
            <span className="chip coral">−{ef.daily} kcal a day</span>
          </div>
          <div className="progressbar" style={{ marginTop: 8, height: 10 }}><i style={{ width: `${eatenPct}%`, background: d.today.left < 0 ? 'var(--coral)' : 'var(--amber)' }} /></div>
          <div className="row between xs muted" style={{ marginTop: 6 }}>
            <span>Consumed {d.today.low === d.today.high ? d.today.kcal : `${d.today.low}–${d.today.high}`} kcal ({d.today.meals} of {d.today.usual} meals)</span>
            <b style={{ color: d.today.left < 0 ? 'var(--coral)' : 'var(--text)' }}>{d.today.left >= 0 ? `${d.today.left.toLocaleString()} left` : `${(-d.today.left).toLocaleString()} over`}</b>
          </div>
          {d.today.deficit && (
            <div className="small" style={{ marginTop: 10, background: 'var(--surface2)', borderRadius: 12, padding: '10px 12px' }}>
              {d.today.complete
                ? <>Today's deficit so far: <b>{d.today.deficit.low === d.today.deficit.high ? d.today.deficit.mid : `${d.today.deficit.low} to ${d.today.deficit.high}`} kcal</b> below your maintenance of {ef.tdee.toLocaleString()}.</>
                : <>Log all your meals today and we will show today's real deficit. Until then it would look bigger than it is.</>}
            </div>
          )}
          {d.burned && <div className="xs muted" style={{ marginTop: 8 }}>Burned so far today: <b style={{ color: 'var(--text)' }}>{d.burned.total.toLocaleString()} kcal</b> ({d.burned.resting.toLocaleString()} resting, {d.burned.active.toLocaleString()} from moving and workouts).</div>}
        </div>
      )}

      {v2.plateau?.plateau && (
        <div className="notice"><Icon name="info" /><div><b>This is a plateau, and it is normal.</b> Your trend moved {kgFmt(v2.plateau.movedKg)} in 3 weeks while you logged {v2.plateau.loggedPct}% of days. As weight falls, your body needs less, so we have re-learned your maintenance instead of cutting calories further. Your dietitian can help you choose the next step.</div></div>
      )}

      <div className="card rise" style={{ animationDelay: '.03s' }}>
        <div className="row between"><h3 style={{ margin: 0 }}>Your maintenance</h3><span className={`chip ${v2.learned ? 'green' : 'teal'}`} style={{ fontSize: 11, padding: '2px 8px' }}>{v2.learned ? 'Learned from your data' : 'Formula estimate'}</span></div>
        <div className="num" style={{ fontSize: 34, fontWeight: 800, marginTop: 6 }}>{v2.maintenance.toLocaleString()}<span className="small muted"> kcal a day</span></div>
        {v2.learned ? (
          <>
            <p className="small" style={{ margin: '4px 0 0' }}>Learned from {v2.observed.completeDays} fully logged days and your weight trend over {v2.observed.days} days. The formula alone said {v2.formulaTdee.toLocaleString()} kcal.</p>
            <div className="kv small" style={{ marginTop: 8 }}><span>Average eaten on full days</span><b className="num">{v2.observed.intake.toLocaleString()} kcal</b></div>
            <div className="kv small"><span>Trend weight change</span><b className="num">{v2.observed.lossKg > 0 ? '−' : '+'}{kgFmt(Math.abs(v2.observed.lossKg))}</b></div>
            <div className="kv small"><span>Trust in your data vs the formula</span><b className="num">{Math.round(v2.k * 100)}%</b></div>
            <p className="xs muted" style={{ marginBottom: 0 }}>What you ate plus the energy that came out of your body (the trend change × {v2.observed.rho.toLocaleString()} kcal per kg) equals what you burned. It updates weekly and never moves more than 150 kcal in a week.</p>
          </>
        ) : (
          <p className="small muted" style={{ margin: '4px 0 0' }}>Learning your real number: {v2.missing.completeDays} of 10 fully logged days and {v2.missing.weighIns14} of 6 weigh-ins in the last 2 weeks. Until then we use the formula below.</p>
        )}
      </div>

      <div className="card rise" style={{ animationDelay: '.05s' }}>
        <h3>How your numbers are worked out</h3>
        <div className="kv"><span>Resting burn (BMR)<div className="xs faint">Mifflin-St Jeor: weight, height, age, sex</div></span><b className="num">{p.bmr.toLocaleString()} kcal</b></div>
        <div className="kv"><span>Activity factor<div className="xs faint">From your last 14 days of steps and exercise</div></span><b className="num">× {p.AF}</b></div>
        <div className="kv"><span>Formula maintenance<div className="xs faint">Resting burn × activity factor</div></span><b className="num">{p.tdee.toLocaleString()} kcal</b></div>
        {v2.learned && <div className="kv"><span>Learned maintenance<div className="xs faint">Used for your target</div></span><b className="num">{v2.maintenance.toLocaleString()} kcal</b></div>}
        {!d.paused && <div className="kv"><span>Deficit ({Math.round(opt.pct * 100)}% pace)<div className="xs faint">Never more than 20% of maintenance</div></span><b className="num">−{shown.daily} kcal</b></div>}
        {!d.paused && <div className="kv"><span>Daily target<div className="xs faint">Never below {d.floor.toLocaleString()} kcal</div></span><b className="num">{shown.target.toLocaleString()} kcal</b></div>}
        {!d.paused && v2opt.firstMonthKg != null && <div className="kv"><span>Expected change<div className="xs faint">Faster at first, then slower</div></span><b className="num">about {kgFmt(v2opt.firstMonthKg)} in 4 weeks</b></div>}
        {v2.proteinG && <div className="kv"><span>Protein<div className="xs faint">1.6 g per kg protects muscle in a deficit</div></span><b className="num">{v2.proteinG} g a day</b></div>}
        {opt.limitedBy === 'floor' && <p className="xs" style={{ color: 'var(--amber)' }}>Your target is held at the {d.floor.toLocaleString()} kcal minimum, so the deficit is smaller than the pace suggests.</p>}
        {opt.limitedBy === 'pace' && <p className="xs" style={{ color: 'var(--amber)' }}>Capped so you lose no more than 1% of your body weight a week.</p>}
        <p className="xs muted" style={{ marginBottom: 0 }}>Early weight loss holds less energy per kg (about 4,900 kcal) than later loss (about 6,600 kcal), and maintenance falls as you get lighter, so loss is quicker at the start and slows over time. Water can move the scale 1 to 2 kg from day to day, which is why we follow the trend.</p>
      </div>

      {!d.paused && (
        <div className="card rise" style={{ animationDelay: '.1s' }}>
          <h3>{d.enabled ? 'Your pace' : 'Set up a calorie deficit'}</h3>
          {!d.weightKg && (
            <div className="field"><label htmlFor="df-w">Your weight now ({unit})</label><input id="df-w" className="input" inputMode="decimal" value={w} onChange={(e) => setW(e.target.value)} placeholder={u === 'imperial' ? 'e.g. 170' : 'e.g. 78'} /></div>
          )}
          <div role="radiogroup" aria-label="Pace" className="col" style={{ gap: 8, marginTop: 6 }}>
            {d.paces.map((x) => (
              <button key={x.id} role="radio" aria-checked={x.id === sel} className={`pill-opt ${x.id === sel ? 'on' : ''}`} onClick={() => setPace(x.id)}>
                <div className="row between"><b>{x.label} · {Math.round(x.pct * 100)}%</b><span className="num small">{(v2.learned ? v2.paces.find((y) => y.id === x.id).target : x.target).toLocaleString()} kcal a day</span></div>
                <div className="xs muted">{x.note}. About {kgFmt(v2.paces.find((y) => y.id === x.id).firstMonthKg ?? x.weeklyKg * 4)} in the first 4 weeks.</div>
              </button>
            ))}
          </div>
          <div className="field" style={{ marginTop: 10 }}><label htmlFor="df-t">Target weight ({unit}), optional</label><input id="df-t" className="input" inputMode="decimal" value={tgt} onChange={(e) => setTarget(e.target.value)} placeholder="Leave empty if you just want a steady pace" /></div>
          {err && <p className="small" style={{ color: 'var(--coral)' }}>{err}</p>}
          <Btn block disabled={busy || (!d.weightKg && !w)} onClick={() => save(true)} style={{ marginTop: 6 }}>{d.enabled ? 'Save changes' : 'Start my calorie deficit'}</Btn>
          {d.enabled && <Btn block kind="plain" disabled={busy} onClick={() => save(false)} style={{ marginTop: 6 }}>Turn off, eat at maintenance</Btn>}
        </div>
      )}

      {d.targetKg && v2opt.range && (
        <div className="card rise">
          <div className="xs muted">{d.enabled ? 'At your pace' : `If you start at the ${opt.label.toLowerCase()} pace`}</div>
          {v2opt.range.reachable
            ? <b>{wFmt(d.targetKg, u)} between {mdate(v2opt.range.dateFast)} and {v2opt.range.weeksSlow ? mdate(v2opt.range.dateSlow) : 'later'}</b>
            : <b>Your weight levels out near {wFmt(v2opt.range.flatAtKg, u)} at this intake</b>}
          <ProjectionChart range={v2opt.range} targetKg={d.targetKg} units={u} />
          <div className="xs muted">Solid line: on target every day. Dashed: hitting 80% of the planned deficit. The curve bends because your maintenance falls as you lose weight. Most people land somewhere in the shaded range.</div>
        </div>
      )}

      <div className="card rise">
        <div className="row between"><h3>Last 7 days</h3><span className="xs muted">{d.week.loggedDays} fully logged</span></div>
        <div className="list">
          {d.days7.map((x) => (
            <div key={x.date} className="kv">
              <span>{dayName(x.date)} {shortDate(x.date)}<div className="xs faint">{x.meals} of {d.today.usual} meals · maintenance {x.tdee.toLocaleString()}</div></span>
              {x.complete ? <b className="num" style={{ color: x.deficit >= 0 ? 'var(--green)' : 'var(--coral)' }}>{x.deficit >= 0 ? `−${x.deficit}` : `+${-x.deficit}`} kcal</b> : <span className="xs muted">Not fully logged</span>}
            </div>
          ))}
        </div>
        <p className="xs muted" style={{ marginBottom: 0 }}>{d.week.loggedDays ? `On fully logged days you averaged ${d.week.avgDaily >= 0 ? `${d.week.avgDaily} kcal under` : `${-d.week.avgDaily} kcal over`} maintenance, about ${u === 'imperial' ? `${Math.round(d.week.estKg * 2.2046 * 10) / 10} lb` : `${d.week.estKg} kg`} in total.` : 'Only days with all your usual meals logged (or most of the day\'s food) count, so half-logged days do not look like big deficits.'}</p>
      </div>

      <div className="card rise">
        <h3>Weight</h3>
        <div className="row" style={{ gap: 8 }}>
          <input className="input" inputMode="decimal" aria-label={`Today's weight in ${unit}`} placeholder={`Today's weight (${unit})`} value={newW} onChange={(e) => setNewW(e.target.value)} />
          <Btn sm disabled={!newW} onClick={async () => { try { await act('logWeight', { kg: wIn(newW, u) }, 'Weight saved'); setNewW(''); } catch (e) { toast(e.message); } }}>Save</Btn>
        </div>
        {v2.trend.length > 1 ? (
          <>
            <div className="row between small" style={{ marginTop: 8 }}><span>Trend weight <b className="num">{wFmt(v2.trendNow, u)}</b></span>{v2.change28 != null && <span className="muted">{v2.change28 <= 0 ? '−' : '+'}{kgFmt(Math.abs(v2.change28))} in 4 weeks</span>}</div>
            <WeightTrend points={v2.trend} units={u} />
            <div className="xs muted">Dots are your weigh-ins; the line is your trend, which smooths out water swings.</div>
          </>
        ) : d.weightLog.length > 1 && <Spark values={d.weightLog.map((x) => x.kg)} w={300} h={50} />}
        <div className="list" style={{ marginTop: 6 }}>
          {d.weightLog.slice(-5).reverse().map((x) => <div key={x.date} className="kv"><span>{shortDate(x.date)}</span><b className="num">{wFmt(x.kg, u)}</b></div>)}
        </div>
        <p className="xs muted" style={{ marginBottom: 0 }}>Weigh in the morning, after the bathroom, a few times a week. Look at the trend, not single days.</p>
      </div>
      <p className="xs muted">Health Track is a wellness app, not medical advice. If you have a health condition or take medication, check with your doctor before cutting calories.</p>
    </div>
  );
}

// ---------------- Activity & Fitness ----------------
// Steps, active minutes and strength score the pillar. Weight is an insight here (Ram, 6 Dec): one weigh-in
// updates this card, weight management in Care and the Nutrition targets together.
export function ActivityDetail() {
  const { go, openSheet } = useApp();
  const { data: d, error } = useLoad('activityDetail');
  if (error) return <ErrorBox error={error} />;
  if (!d) return <Loading />;
  const w = d.weight;
  const imperial = w.units === 'imperial';
  const kgFmt = (kg) => (kg == null ? '--' : imperial ? `${Math.round(kg * 2.2046)} lb` : `${Math.round(kg * 10) / 10} kg`);
  const chg = (kg) => (kg == null ? null : `${kg <= 0 ? '−' : '+'}${imperial ? Math.round(Math.abs(kg) * 2.2046 * 10) / 10 + ' lb' : Math.abs(kg) + ' kg'}`);
  return (
    <div className="stack">
      <Back to="progress" label="Progress" />
      <h1 className="page">Activity &amp; Fitness</h1>
      <div className="card row" style={{ gap: 18 }}>
        <Ring value={d.score} size={120} stroke={12} color="var(--green)"><div className="num" style={{ fontSize: 34, fontWeight: 800 }}>{d.score ?? '--'}</div><div className="xs" style={{ fontWeight: 700, color: bandColor(d.band) }}>{d.band || 'Building'}</div></Ring>
        <div style={{ flex: 1 }}>
          <div className="kv small"><span>Steps yesterday</span><b className="num">{d.steps != null ? d.steps.toLocaleString() : '--'}</b></div>
          <div className="kv small"><span>Active minutes, 7 days</span><b className="num">{d.mvpa7} of 150</b></div>
          <div className="kv small"><span>Strength sessions</span><b className="num">{d.strength}</b></div>
        </div>
      </div>
      <div className="card">
        <div className="row between"><h3>Steps, last 14 days</h3><span className="xs muted">Target {d.stepTarget.toLocaleString()}</span></div>
        <CapsuleBars items={d.steps14.map((s) => ({ label: dayName(s.date).slice(0, 1), v: s.steps }))} target={d.stepTarget} fmt={(v) => (v == null ? '--' : v >= 1000 ? `${(v / 1000).toFixed(1)}k` : v)} />
      </div>
      <div className="card">
        <div className="row between"><span className="row" style={{ gap: 6 }}><Icon name="scale" size={18} color="var(--green)" /><h3 style={{ margin: 0 }}>Weight</h3></span><span className="chip" style={{ fontSize: 11, padding: '2px 8px' }}>Insight, not scored</span></div>
        {w.logged ? (
          <>
            <div className="row between small" style={{ marginTop: 8 }}><span>Trend <b className="num">{kgFmt(w.trendKg)}</b></span>{w.change28 != null && <span className="muted">{chg(w.change28)} in 4 weeks</span>}</div>
            <WeightTrend points={w.log} units={w.units} />
            <div className="xs muted">Dots are weigh-ins; the line is your trend. Your protein, water and calorie targets follow the trend.</div>
          </>
        ) : <p className="small muted">Log your weight to see your trend here. It also keeps your Nutrition targets right for you.</p>}
        {d.targetsNote && <div className="xs" style={{ marginTop: 8, color: 'var(--green)' }}>Targets updated for your new weight: protein {d.targetsNote.to.protein} g, water {(d.targetsNote.to.water / 1000).toFixed(1)} L.</div>}
        <div className="row" style={{ gap: 8, marginTop: 10 }}>
          <Btn sm kind="secondary" onClick={() => openSheet('weight')}><Icon name="plus" size={16} />Log weight</Btn>
          <Btn sm kind="plain" onClick={() => go('deficit')}>{w.goal === 'lose' ? 'Weight management in Care' : 'Set a weight goal'}</Btn>
        </div>
      </div>
      <button className="card tap row" style={{ textAlign: 'left', gap: 12 }} onClick={() => go(d.entitlements?.train === false ? 'plans' : 'train')}>
        <span className="ico" style={{ background: 'var(--tint-green)', color: 'var(--green)' }}><Icon name={d.entitlements?.train === false ? 'lock' : 'dumbbell'} /></span>
        <span style={{ flex: 1 }}><b>Train</b><div className="xs muted">{d.fitness ? `Fitness Score ${d.fitness.FS} this week · workouts, training load and today's readiness` : 'Workouts, Fitness Score and training load'}</div></span>
        <Icon name="chev" />
      </button>
      <button className="card flat row" style={{ textAlign: 'left' }} onClick={() => go('genie')}>
        <span className="ico" style={{ background: 'var(--tint-violet)', color: 'var(--violet)' }}><Icon name="sparkle" /></span>
        <span style={{ flex: 1 }}><b className="small">Ask Health Genie</b><div className="xs muted">"How do I get to 150 active minutes?"</div></span>
        <Icon name="chev" />
      </button>
    </div>
  );
}
