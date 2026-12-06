import React, { useEffect, useState } from 'react';
import { useApp, useLoad, Icon, Btn, Back, Loading, ErrorBox, PILLAR, bandColor } from '../kit.jsx';
import { Ring, CountUp, Spark } from '../viz.jsx';

// ---------------- Progress tab: the Trackers board ----------------
// Six area cards in two groups: "Scores your day" (the four pillars) and "Context" (Mind, Cycle).
// Every card: icon, short name and source; one number with its band word (or one word); one sentence
// against your own normal; one visual; at most one action.
export function Progress() {
  const { go, ent, openSheet } = useApp();
  const { data: d, error } = useLoad('trackers');
  const { data: p } = useLoad('progress');
  if (error) return <ErrorBox error={error} />;
  if (!d) return <Loading />;
  const run = (a) => (a.sheet ? openSheet(a.sheet) : go(a.to));
  return (
    <div className="stack">
      <div className="rise"><div className="eyebrow">Progress</div><h1 className="page">What changed</h1></div>
      <div className="xs muted" style={{ fontWeight: 700, padding: '0 4px' }}>Scores your day</div>
      <div className="col" style={{ gap: 10 }}>
        {d.scored.map((c, i) => <AreaCard key={c.key} c={c} i={i} onOpen={() => go(c.to)} onAction={c.action ? () => run(c.action) : null} />)}
      </div>
      <div className="xs muted" style={{ fontWeight: 700, padding: '6px 4px 0' }}>Context</div>
      <div className="col" style={{ gap: 10 }}>
        {d.context.map((c, i) => <AreaCard key={c.key} c={c} i={i + 4} onOpen={() => go(c.to)} />)}
        {d.add.map((a) => (
          <button key={a.key} className="card flat row" style={{ textAlign: 'left' }} onClick={() => go(a.to)}>
            <span className="ico" style={{ background: PILLAR[a.key].tint, color: PILLAR[a.key].color }}><Icon name="plus" /></span>
            <b className="small" style={{ flex: 1 }}>{a.label}</b><Icon name="chev" />
          </button>
        ))}
      </div>
      {p && (
        <button className="card tap row rise" style={{ textAlign: 'left', gap: 16 }} onClick={() => go('momentum')}>
          <Ring value={p.momentum} size={72} stroke={8}><b className="num" style={{ fontSize: 20 }}>{p.momentum}</b></Ring>
          <div style={{ flex: 1 }}>
            <div className="xs muted">Momentum and habits</div>
            <b>{p.momentum >= 80 ? 'Strong and steady' : p.momentum >= 60 ? 'Building' : 'Getting going'}</b>
            <div className="xs muted" style={{ marginTop: 4 }}>{p.rate7}% of One Things done this week{p.focus ? ` · focus: ${p.focus.title}` : ''}</div>
          </div>
          <Icon name="chev" />
        </button>
      )}
      <button className="card tap row" style={{ textAlign: 'left', gap: 12 }} onClick={() => go(ent?.train === false ? 'plans' : 'train')}>
        <span className="ico" style={{ background: 'var(--tint-green)', color: 'var(--green)' }}><Icon name={ent?.train === false ? 'lock' : 'dumbbell'} /></span>
        <span style={{ flex: 1 }}><b>Train</b><div className="xs muted">Workouts, Fitness Score and training load</div></span>
        <Icon name="chev" />
      </button>
    </div>
  );
}

function AreaCard({ c, i, onOpen, onAction }) {
  const A = PILLAR[c.key];
  const vals = (c.series || []).filter((v) => v != null);
  const imperial = c.weight?.units === 'imperial';
  const kg = (v) => (imperial ? `${Math.round(v * 2.2046)} lb` : `${Math.round(v * 10) / 10} kg`);
  return (
    <div className="card rise" style={{ animationDelay: `${0.04 * i}s`, padding: 14 }}>
      <button className="row" style={{ width: '100%', textAlign: 'left', gap: 12, alignItems: 'flex-start' }} onClick={onOpen} aria-label={`Open ${A.full}`}>
        <span className="ico" style={{ background: A.tint, color: A.color, width: 36, height: 36, flex: 'none' }}><Icon name={A.icon} size={19} /></span>
        <div style={{ flex: 1, minWidth: 0 }}>
          <div className="row between"><b className="small">{A.name}</b><span className="badge">{c.source}</span></div>
          <div className="row" style={{ alignItems: 'baseline', gap: 8, marginTop: 2 }}>
            {c.word != null ? <b style={{ fontSize: 22, color: A.color }}>{c.word}</b> : <>
              <b className="num" style={{ fontSize: 26 }}>{c.score ?? '--'}</b>
              <span className="small" style={{ fontWeight: 700, color: bandColor(c.band) }}>{c.band || 'Building'}</span>
              {c.trend && <span className="xs muted">· {c.trend}</span>}
            </>}
          </div>
          <div className="xs muted">{c.sentence}</div>
          {c.weight && <div className="xs" style={{ marginTop: 4 }}><Icon name="scale" size={12} /> Weight trend {kg(c.weight.trendKg)}{c.weight.change28 != null ? `, ${c.weight.change28 <= 0 ? '−' : '+'}${imperial ? Math.round(Math.abs(c.weight.change28) * 2.2046 * 10) / 10 + ' lb' : Math.abs(c.weight.change28) + ' kg'} in 4 weeks` : ''}</div>}
        </div>
        <div style={{ flex: 'none', alignSelf: 'center' }}>
          {c.key === 'nutrition' && c.water ? (
            <div className="vessel" title="Water today" style={{ width: 26, height: 40, borderRadius: 8, border: '2px solid var(--blue)', position: 'relative', overflow: 'hidden' }}>
              <i style={{ position: 'absolute', left: 0, right: 0, bottom: 0, height: `${Math.min(100, (c.water.ml / c.water.target) * 100)}%`, background: 'var(--blue)', opacity: 0.7 }} />
            </div>
          ) : vals.length > 1 ? <Spark values={c.series} color={A.color} w={70} h={30} /> : null}
        </div>
      </button>
      {onAction && <button className="link xs" style={{ marginTop: 8, marginLeft: 48 }} onClick={onAction}>{c.action.label}</button>}
    </div>
  );
}

// ---------------- Momentum and habits (inside Progress) ----------------
export function Momentum() {
  const { go, ent } = useApp();
  const { data: p, error } = useLoad('progress');
  if (error) return <ErrorBox error={error} />;
  if (!p) return <Loading />;
  const cells = p.cells.slice(-84);
  return (
    <div className="stack">
      <Back to="progress" label="Progress" />
      <div className="rise"><div className="eyebrow">Momentum and habits</div><h1 className="page">Small steps, adding up</h1></div>

      <button className="card tap row rise" style={{ textAlign: 'left', gap: 16 }} onClick={() => go('review')}>
        <Ring value={p.momentum} size={96} stroke={10}><b className="num" style={{ fontSize: 26 }}><CountUp to={p.momentum} /></b></Ring>
        <div style={{ flex: 1 }}>
          <div className="xs muted">Momentum</div>
          <b>{p.momentum >= 80 ? 'Strong and steady' : p.momentum >= 60 ? 'Building' : 'Getting going'}</b>
          <div className="xs muted" style={{ marginTop: 4 }}>{p.rate7}% of One Things done this week · best streak {p.bestStreak} days</div>
          <span className="link xs">Open your weekly review →</span>
        </div>
      </button>

      {p.focus && (
        <div className="card rise" style={{ animationDelay: '.05s' }}>
          <div className="row between"><b>Focus habit</b><span className="chip violet" style={{ fontSize: 12 }}>Done {p.focus.doneRecent} of last {p.focus.span} days</span></div>
          <h3 style={{ margin: '8px 0 4px' }}>{p.focus.title}</h3>
          <div className="xs muted">Week {p.focus.week} · done {p.focus.doneThisWeek} of 7 this week. Doing it on 5 of 7 days for 2 weeks in a row graduates it to "Keep doing".</div>
          <div className="col" style={{ marginTop: 12, gap: 8 }}>
            {p.focus.weeks.map((w, i) => (
              <div key={i} className="streak">{w.map((d) => <i key={d.date} className={d.outcome || 'missed'} title={`${d.date}: ${d.outcome || 'no entry'}`}>{d.outcome === 'done' ? '✓' : ''}</i>)}</div>
            ))}
          </div>
        </div>
      )}

      <div className="card rise" style={{ animationDelay: '.1s' }}>
        <div className="row between"><h3>Last 12 weeks</h3><span className="xs muted">{p.doneN} done · {p.graduatedN} habit{p.graduatedN === 1 ? '' : 's'} graduated</span></div>
        <div className="heat" style={{ marginTop: 10 }} role="img" aria-label="One Thing calendar for the last 12 weeks">
          {cells.map((c, i) => <i key={c.date} className={c.v ? `v${c.v}` : ''} style={{ animationDelay: `${i * 6}ms` }} title={c.date} />)}
        </div>
        <div className="row xs muted" style={{ marginTop: 8, gap: 6 }}>Less <i className="dot" style={{ background: 'var(--track)' }} /><i className="dot" style={{ background: 'color-mix(in srgb, var(--violet) 22%, var(--track))' }} /><i className="dot" style={{ background: 'color-mix(in srgb, var(--violet) 55%, var(--track))' }} /><i className="dot" style={{ background: 'var(--violet)' }} /> More</div>
      </div>

      {p.graduated.length > 0 && (
        <div className="card flat">
          <div className="xs muted" style={{ marginBottom: 6 }}>Graduated habits 🎓</div>
          {p.graduated.map((g) => <div key={g.actionId} className="row small"><Icon name="check" size={16} color="var(--green)" />{g.title}</div>)}
        </div>
      )}

      <div className="card">
        <div className="row between"><h3>Habits toward your goals</h3><button className="link xs" onClick={() => go('goals')}>Edit goal</button></div>
        {p.goalsRows.map((g) => (
          <div key={g.goal} style={{ marginTop: 10 }}>
            <div className="row between small"><span>{g.goal}</span><span className="xs muted">{g.done} of {g.of} days on track</span></div>
            <div className="progressbar" style={{ marginTop: 4 }}><i style={{ width: `${(g.done / g.of) * 100}%`, background: PILLAR[g.pillar]?.color }} /></div>
          </div>
        ))}
      </div>

      <div className="grid2">
        <button className="tile" onClick={() => go(ent?.train === false ? 'plans' : 'train')}>
          <span className="ico" style={{ background: 'var(--tint-teal)', color: 'var(--teal)', width: 34, height: 34 }}><Icon name={ent?.train === false ? 'lock' : 'dumbbell'} size={18} /></span>
          <b>Train</b><span className="xs muted">Plan, sets, fitness score</span>
        </button>
        <div className="tile">
          <span className="ico" style={{ background: 'var(--tint-green)', color: 'var(--green)', width: 34, height: 34 }}><Icon name="pulse" size={18} /></span>
          <b>Steps, 30 days</b>
          <Spark values={p.steps30.map((s) => s.v)} color="var(--green)" w={130} h={34} />
        </div>
      </div>

      <div className="card">
        <h3>Fitness ladder</h3>
        <p className="xs muted" style={{ marginTop: 0 }}>One rung at a time. Each unlocks when the one below is steady.</p>
        <div className="ladder">
          {p.ladder.map((r, i) => (
            <div key={r.id} className={`rung ${r.state}`}>
              <span className="ico" style={{ width: 34, height: 34, background: r.state === 'done' ? 'var(--green)' : r.state === 'current' ? 'var(--violet)' : 'var(--track)', color: '#fff', borderRadius: 99 }}>{r.state === 'done' ? <Icon name="check" size={16} /> : r.state === 'locked' ? <Icon name="lock" size={14} /> : i + 1}</span>
              <div><b className="small">{r.title}</b><div className="xs muted">{r.rule}</div></div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

const ALL_GOALS = ['Sleep better', 'More energy', 'Lose weight', 'Build strength', 'Manage stress', 'Eat better', 'Get fitter', 'Feel balanced'];
const ALL_STRUGGLES = ['I drink coffee late in the day', 'I sleep at odd times after shifts', 'I skip meals', 'I forget to drink water', 'I sit most of the day', 'I train hard without rest', 'I snack late at night'];

export function Goals() {
  const { act, go, boot, call, refreshBoot } = useApp();
  const { data: p } = useLoad('progress');
  const [g, setG] = useState(null);
  const [s, setS] = useState(null);
  const [wg, setWg] = useState(boot?.profile?.weightGoal || 'maintain');
  useEffect(() => { if (p && !g) { setG(p.goals); setS(p.struggles); } }, [p]);
  if (!g) return <Loading />;
  const tog = (arr, set, v, max = 99) => set(arr.includes(v) ? arr.filter((x) => x !== v) : arr.length >= max ? arr : [...arr, v]);
  return (
    <div className="stack">
      <Back to="profile" label="Profile" />
      <h1 className="page">Your goals</h1>
      <p className="muted" style={{ marginTop: -6 }}>Goals are set here, in one place. Up to 3. Each shows its progress where it is used: habits in Progress, training in Train, weight in Care.</p>
      <div className="row wrap">{ALL_GOALS.map((x) => <button key={x} className={`chip select ${g.includes(x) ? 'on' : ''}`} aria-pressed={g.includes(x)} onClick={() => tog(g, setG, x, 3)}>{x}</button>)}</div>
      <h3 style={{ margin: '10px 0 0' }}>What gets in the way</h3>
      <div className="row wrap">{ALL_STRUGGLES.map((x) => <button key={x} className={`chip select ${s.includes(x) ? 'on' : ''}`} aria-pressed={s.includes(x)} onClick={() => tog(s, setS, x)}>{x}</button>)}</div>
      <h3 style={{ margin: '10px 0 0' }}>Weight goal</h3>
      <div className="row wrap">{[['lose', 'Lose weight'], ['maintain', 'Stay where I am'], ['gain', 'Gain weight']].map(([v, l]) => <button key={v} className={`chip select ${wg === v ? 'on' : ''}`} aria-pressed={wg === v} onClick={() => setWg(v)}>{l}</button>)}</div>
      <p className="xs muted" style={{ margin: 0 }}>Progress shows in Care, under Longevity. Your calorie and protein targets follow it.</p>
      <h3 style={{ margin: '10px 0 0' }}>Training goal</h3>
      <button className="card flat row" style={{ textAlign: 'left' }} onClick={() => go('train-setup')}><Icon name="dumbbell" color="var(--green)" /><span className="small" style={{ flex: 1 }}>Set your training goal, days and time</span><Icon name="chev" /></button>
      <Btn block disabled={!g.length} onClick={async () => { await call('saveProfile', { weightGoal: wg }); await refreshBoot(); await act('updateGoals', { goals: g, struggles: s }, 'Goals updated'); go(wg === 'lose' && boot?.profile?.weightGoal !== 'lose' ? 'deficit' : 'profile'); }}>Save goals</Btn>
    </div>
  );
}

export function WeeklyReview() {
  const { go } = useApp();
  const { data: p } = useLoad('progress');
  const [i, setI] = useState(0);
  const [tick, setTick] = useState(0);
  const cards = p?.weekly?.cards || [];
  useEffect(() => {
    if (!cards.length) return;
    setTick(0);
    const t = setInterval(() => setTick((x) => { if (x >= 100) { setI((k) => Math.min(cards.length - 1, k + 1)); return 0; } return x + 2; }), 100);
    return () => clearInterval(t);
  }, [i, cards.length]);
  if (!p) return <Loading />;
  const c = cards[i];
  const emoji = { Win: '🏆', Pattern: '🔍', 'Next week': '🎯', Focus: '✨' }[c?.type] || '✨';
  return (
    <div className="story" onClick={(e) => { const x = e.clientX - e.currentTarget.getBoundingClientRect().left; setI((k) => (x < e.currentTarget.clientWidth / 3 ? Math.max(0, k - 1) : Math.min(cards.length - 1, k + 1))); }}>
      <div className="segs">{cards.map((_, k) => <i key={k}><b style={{ width: k < i ? '100%' : k === i ? `${tick}%` : '0%' }} /></i>)}</div>
      <div className="row between"><span style={{ opacity: 0.8 }}>Your week in review</span><button onClick={(e) => { e.stopPropagation(); go('progress'); }} style={{ color: '#fff' }} aria-label="Close"><Icon name="x" /></button></div>
      {c && (
        <div key={i} className="rise" style={{ marginTop: 60 }}>
          <div style={{ fontSize: 64 }}>{emoji}</div>
          <div style={{ textTransform: 'uppercase', letterSpacing: '.1em', fontSize: 13, opacity: 0.7, marginTop: 10 }}>{c.type}</div>
          <h1 style={{ fontSize: 32, lineHeight: 1.1, margin: '8px 0 14px' }}>{c.title}</h1>
          <p style={{ fontSize: 17, opacity: 0.88, lineHeight: 1.5 }}>{c.body}</p>
        </div>
      )}
      <div className="spacer" />
      <div className="xs" style={{ opacity: 0.6 }}>{p.weekly.generatedBy}. Tap the right side to go on.</div>
    </div>
  );
}
