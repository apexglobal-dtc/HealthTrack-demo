import React, { useRef, useState } from 'react';
import { useApp, useLoad, Icon, Btn, Sheet, Back, Loading, ErrorBox, SimBadge, PILLAR, PILLARS, bandColor, confColor, dayName } from '../kit.jsx';
import { Ring, CountUp, MiniRing, CapsuleBars } from '../viz.jsx';
import { CheckinFields } from './onboarding.jsx';
import { ENERGY_COLOR } from './energy.jsx';
import { shrink } from '../photo.js';

export function Today() {
  const { go, openSheet, act, toast, call, bump, boot } = useApp();
  const { data: t, error, loading } = useLoad('getToday');
  if (error) return <ErrorBox error={error} />;
  if (!t) return <Loading label="Building today" />;
  const trackers = PILLARS;
  const su = t.statusUpdate || {};
  const sim = t.devices?.some((d) => d.provider === 'simulated');

  return (
    <TodayPager>
    <div className="stack">
      <h1 className="page rise" style={{ fontSize: 24 }}>{t.greeting}, {t.name}</h1>

      {/* Wellness Status */}
      <div className="card rise" style={{ animationDelay: '.05s' }}>
        <h2 style={{ margin: 0, fontSize: 19, letterSpacing: '-.01em' }}>Your Wellness Status for {longDate(t.date)}</h2>
        <span className="row wrap" style={{ gap: 6, marginTop: 8 }}><SimBadge show={sim} /><span className={`chip ${confColor(t.confidence)}`} style={{ padding: '3px 10px', fontSize: 12 }}>{t.confidence} confidence</span></span>
        <div className="row ring-row" style={{ gap: 18, marginTop: 10 }}>
          <button onClick={() => go('status')} aria-label="How your status is made">
            <Ring value={t.status} size={150} stroke={15} dashed={!t.eligible}>
              <div className="num" style={{ fontSize: 46, fontWeight: 800, lineHeight: 1 }}>{t.status != null ? <CountUp to={t.status} /> : '--'}</div>
              <div style={{ fontWeight: 700, fontSize: 14, color: bandColor(t.band?.name) }}>{t.band?.name || 'Building'}</div>
            </Ring>
          </button>
          <div>
            <div style={{ fontSize: 20, fontWeight: 800, letterSpacing: '-.01em' }}>{t.band?.advice || 'Getting to know you'}</div>
            <p className="small" style={{ margin: '6px 0' }}>{t.reason}</p>
            {t.vsAvg != null && <div className="xs muted">{t.vsAvg === 0 ? 'Same as your 7-day average' : `${t.vsAvg > 0 ? '+' : ''}${t.vsAvg} vs your 7-day average`}</div>}
            {t.capped && <div className="xs" style={{ color: 'var(--coral)', marginTop: 4 }}>Capped at {t.cap}: {t.capReason}</div>}
          </div>
        </div>
        {su.at && <div className="xs muted" style={{ marginTop: 10 }}><Icon name="bell" size={13} /> {su.early ? `Set this morning, ahead of the ${su.at} alert.` : `Set at the ${su.at} alert.`} {su.next ? `Next at ${su.next}.` : 'Last update today.'}</div>}
        {!t.baselineActive && t.hasWearable && (
          <button className="notice info" style={{ marginTop: 12, width: '100%', textAlign: 'left' }} onClick={() => go('baseline')}>
            <Icon name="info" /><div>Learning your normal: {Math.min(14, t.baselineNights)} of 14 nights. Recovery uses your check-in until then.</div>
          </button>
        )}
      </div>

      {/* Ask Health Genie, right under the status (Ram, 7 Dec) */}
      <button className="card flat row tap rise" style={{ textAlign: 'left', animationDelay: '.08s' }} onClick={() => go('genie')}>
        <span className="genie-orb" style={{ width: 40, height: 40, margin: 0 }}><img src={(window.__HT_ASSETS__?.['genie.png']) || '/assets/genie.png'} alt="" /></span>
        <span style={{ flex: 1 }}><b className="small">Ask Health Genie</b><div className="xs muted">"Should I train today?" · "Why is my status {t.band?.name?.toLowerCase() || 'like this'}?"</div></span>
        <Icon name="chev" />
      </button>

      {/* Trackers: their own card */}
      <div className="card rise" style={{ animationDelay: '.11s' }}>
        <div className="row between" style={{ marginBottom: 10 }}>
          <div><h3 style={{ margin: 0 }}>Your trackers</h3><div className="xs muted">Today so far</div></div>
          <button className="link xs" onClick={() => go('progress')}>Trends</button>
        </div>
        <div className="row between">
          {trackers.map((k, i) => <MiniRing key={k} value={t.pillars[k] != null ? Math.round(t.pillars[k]) : null} color={PILLAR[k].color} icon={PILLAR[k].icon} label={PILLAR[k].name} delay={0.15 + i * 0.06} onClick={() => go(PILLAR[k].to)} />)}
        </div>
        <div className="xs faint" style={{ marginTop: 8 }}>Sleep and Recovery come from last night, Activity from yesterday and this week. Nutrition adds up the food and water you log today. Your status catches up at the next alert.</div>
      </div>

      <ContextRow t={t} />

      <OneThingCard t={t} />

      <AlertsAndCheckins t={t} />
    </div>
    <div className="stack">
      <div className="rise">
        <div className="eyebrow">Plan</div>
        <h1 className="page" style={{ fontSize: 24 }}>Your plan for today</h1>
      </div>

      {t.targetsNote && (
        <button className="notice info" style={{ width: '100%', textAlign: 'left' }} onClick={() => go('nutrition')}>
          <Icon name="scale" /><div><b>Targets updated for your new weight.</b> Protein {t.targetsNote.from.protein} → {t.targetsNote.to.protein} g, water {(t.targetsNote.from.water / 1000).toFixed(1)} → {(t.targetsNote.to.water / 1000).toFixed(1)} L. They follow your weight trend, not a single weigh-in.</div>
        </button>
      )}

      <TodaysPlan cats={t.planCategories} water={{ ml: t.fluid, target: t.waterTarget }} mealIdea={t.mealIdea} />

      {/* Training */}
      {t.session && t.entitlements?.train && (
        <button className="card tap rise" style={{ textAlign: 'left', animationDelay: '.25s' }} onClick={() => go('train')}>
          <div className="row between">
            <span className="row" style={{ gap: 6 }}><Icon name="dumbbell" size={18} color="var(--green)" /><b>Training</b></span>
            {!t.session.rest && <span className="xs muted" style={{ marginLeft: 'auto', marginRight: 6 }}>Readiness</span>}
            {!t.session.rest && <span className={`chip ${t.session.verdict.code === 'push' ? 'green' : t.session.verdict.code === 'rest' ? 'coral' : t.session.verdict.code === 'lighter' ? 'amber' : 'teal'}`}>{t.session.verdict.verdict}</span>}
          </div>
          {t.session.rest ? <p className="small muted" style={{ margin: '8px 0 0' }}>{t.session.subtitle || 'Rest day. A walk counts.'}</p> : (
            <>
              <h3 style={{ marginTop: 8 }}>{t.session.title} · {t.session.minutes} min</h3>
              <p className="small muted" style={{ margin: 0 }}>{t.session.verdict.note}</p>
              <div className="row wrap" style={{ marginTop: 10, gap: 6 }}>{t.session.exercises.map((e) => <span key={e.id} className="chip">{e.name}{e.load ? ` · ${e.load} kg` : ''}</span>)}</div>
            </>
          )}
        </button>
      )}

      {t.evening && <EveningCard />}

      {boot?.profile?.setupSkipped?.length > 0 && (
        <button className="card flat row" style={{ textAlign: 'left' }} onClick={() => go('setup', { only: boot.profile.setupSkipped, back: 'today' })}>
          <span className="ico" style={{ background: 'var(--tint-violet)', color: 'var(--violet)' }}><Icon name="user" /></span>
          <span style={{ flex: 1 }}><b className="small">Finish setting up</b><div className="xs muted">{boot.profile.setupSkipped.length} step{boot.profile.setupSkipped.length > 1 ? 's' : ''} skipped. A couple of minutes makes your numbers more personal.</div></span>
          <Icon name="chev" />
        </button>
      )}

      <div className="xs faint center" style={{ paddingBottom: 8 }}>Engine {t.engineVersion} · wellness guidance, not medical advice</div>
    </div>
    </TodayPager>
  );
}

// Context: how you are right now. Not scored, so these are words in one highlighted row, not rings.
function ContextRow({ t }) {
  const { go } = useApp();
  const items = [];
  const stress = t.context?.find((x) => x.key === 'mind');
  const mood = t.context?.find((x) => x.key === 'mood');
  items.push({ key: 'mind', label: 'Mind & Stress', value: stress ? `Stress ${stress.text.replace('Stress: ', '').toLowerCase()}` : 'Stress building', sub: mood ? `Mood ${mood.text.toLowerCase()}` : 'Mood not logged', to: 'mind' });
  if (t.energy) items.push({ key: 'energy', label: 'Energy', value: `${t.energy.now}`, sub: t.energy.band.name, to: 'energy', color: ENERGY_COLOR[t.energy.band.color] });
  const cyc = t.context?.find((x) => x.key === 'cycle');
  if (cyc) items.push({ key: 'cycle', label: 'Cycle', value: cyc.day || cyc.text, sub: cyc.sub, to: 'cycle' });
  const labs = t.context?.find((x) => x.key === 'labs');
  return (
    <div className="context-row rise" style={{ animationDelay: '.14s' }}>
      <div className="row between" style={{ padding: '0 2px 8px' }}><b className="small">Right now</b><span className="xs muted">Context · not scored</span></div>
      <div className="context-seg" role="list">
        {items.map((x) => {
          const A = PILLAR[x.key === 'energy' ? 'mind' : x.key];
          return (
            <button key={x.key} role="listitem" className="context-tile" onClick={() => go(x.to)} style={{ '--c': x.color || A.color, '--t': A.tint }}>
              <span className="row" style={{ gap: 5 }}><Icon name={x.key === 'energy' ? 'bolt' : A.icon} size={14} /><span className="xs" style={{ fontWeight: 700 }}>{x.label}</span></span>
              <b className="small">{x.value}</b>
              {x.sub && <span className="xs muted" style={{ marginTop: -2 }}>{x.sub}</span>}
            </button>
          );
        })}
      </div>
      {t.energy?.said && <div className="xs muted" style={{ marginTop: 8 }}>You said: {t.energy.said} this morning. Energy starts from your answer.</div>}
      {labs && <button className="chip teal" style={{ marginTop: 8, fontSize: 12 }} onClick={() => go('labs')}><Icon name="flask" size={13} />New lab results</button>}
    </div>
  );
}

// One Thing: one small action a day that moves you from ill-being toward wellbeing. Picked from your goals
// and your trackers; done consistently for 3 weeks, it becomes a habit and you move up the habit ladder.
function OneThingCard({ t }) {
  const { act, toast, go } = useApp();
  const [why, setWhy] = useState(false);
  const [what, setWhat] = useState(false);
  const ot = t.oneThing;
  const rec = t.oneThingRecord;
  if (!ot) return null;
  const b = ot.basis || {};
  const trackerName = PILLAR[b.tracker]?.name || 'your trackers';
  return (
    <div className="card onething rise" style={{ animationDelay: '.17s' }}>
      <div className="row between">
        <span className="row" style={{ gap: 6 }}><Icon name="sparkle" size={18} /><b>Your One Thing</b></span>
        {ot.isFocus && ot.focusDone ? <span className="chip ot-chip">Habit · done {ot.focusDone.done} of last {ot.focusDone.of}</span> : <button className="link xs ot-link" onClick={() => setWhat(!what)}>{what ? 'Close' : 'What is this?'}</button>}
      </div>
      {what && (
        <div className="ot-explain small rise">
          <b>One action a day, one step at a time.</b> Each day we pick the single action most likely to move you forward, from two things: <b>your goals</b> (set in Profile) and <b>what your trackers show</b>. Do it most days for 3 weeks and it becomes a habit: it graduates, you move up the habit ladder, and a new One Thing starts.
        </div>
      )}
      <h2 style={{ fontSize: 22, margin: '10px 0 6px', letterSpacing: '-.01em' }}>{rec?.smaller ? ot.twoMin : ot.title}</h2>
      <p className="small" style={{ margin: 0, opacity: 0.85 }}>{ot.why}</p>
      <div className="row wrap" style={{ gap: 6, marginTop: 10 }}>
        {b.goal && <span className="chip ot-basis"><Icon name="target" size={12} />Your goal: {b.goal}</span>}
        <span className="chip ot-basis"><Icon name={PILLAR[b.tracker]?.icon || 'insights'} size={12} />Lifts {trackerName}{b.pillarScore != null ? ` (${b.pillarScore})` : ''}</span>
      </div>
      {ot.isFocus && ot.focusDone && <div className="ot-ladder" aria-label={`Week ${ot.focusDone.week} of 3`}>{[1, 2, 3].map((w) => <i key={w} className={w < ot.focusDone.week ? 'done' : w === ot.focusDone.week ? 'now' : ''} />)}<span className="xs">Week {ot.focusDone.week} of 3 toward a habit</span></div>}
      {why && (
        <div className="card flat small rise" style={{ marginTop: 10 }}>
          <b>How it was picked</b>
          <div className="kv"><span>Tracker gap it closes</span><b>{trackerName}</b></div>
          <div className="kv"><span>Matches your goal</span><b>{b.goal || 'No, tracker need only'}</b></div>
          <div className="kv"><span>Evidence grade</span><b>{ot.evidence}</b></div>
          <div className="kv"><span>Your success rate with it</span><b>{Math.round(ot.math.p * 100)}%</b></div>
          <p className="xs muted" style={{ marginBottom: 0 }}>Score = gap × goal fit × how doable today × your success rate × freshness ({ot.math.U}).</p>
        </div>
      )}
      {!rec?.accepted && !rec?.outcome && (
        <div className="row" style={{ marginTop: 14, gap: 8 }}>
          <Btn sm onClick={() => act('oneThingRespond', { actionId: ot.id, choice: 'accept' }, 'Added to your plan')}>I'll do it</Btn>
          <Btn sm kind="secondary" onClick={() => act('oneThingRespond', { actionId: ot.id, choice: 'smaller' }, 'Smaller version it is')}>Make it smaller</Btn>
          <button className="link small ot-link" style={{ marginLeft: 'auto' }} onClick={() => setWhy(!why)}>{why ? 'Hide' : 'Why?'}</button>
        </div>
      )}
      {rec?.accepted && !rec?.outcome && (
        <div style={{ marginTop: 14 }}>
          <div className="small" style={{ marginBottom: 8, opacity: 0.8 }}>How did it go?</div>
          <div className="row" style={{ gap: 8 }}>
            {[['done', 'Done'], ['partly', 'Partly'], ['skipped', 'Skipped']].map(([o, l]) => (
              <Btn key={o} sm kind={o === 'done' ? 'primary' : 'plain'} onClick={async () => { await act('oneThingOutcome', { actionId: ot.id, outcome: o }); toast(o === 'done' ? 'Nice. That counts.' : o === 'partly' ? 'Partly still counts.' : 'Noted. Tomorrow is a new day.'); }}>{l}</Btn>
            ))}
          </div>
        </div>
      )}
      {rec?.outcome && (
        <div className="row" style={{ marginTop: 12 }}>
          <span className={`chip ${rec.outcome === 'done' ? 'green' : rec.outcome === 'partly' ? 'teal' : 'amber'}`}><Icon name="check" size={14} />{rec.outcome === 'done' ? 'Done today' : rec.outcome === 'partly' ? 'Partly done' : 'Skipped today'}</span>
        </div>
      )}
      {ot.todayNeed && (
        <div className="row" style={{ marginTop: 12, gap: 10, alignItems: 'flex-start', background: 'var(--surface)', borderRadius: 14, padding: '10px 12px' }}>
          <span className="ico" style={{ width: 28, height: 28, flex: 'none', background: PILLAR[ot.todayNeed.pillar]?.tint, color: PILLAR[ot.todayNeed.pillar]?.color }}><Icon name={PILLAR[ot.todayNeed.pillar]?.icon || 'info'} size={15} /></span>
          <div style={{ flex: 1, minWidth: 0 }}>
            <div className="xs muted" style={{ fontWeight: 700 }}>Also today's need</div>
            <div className="small"><b>{ot.todayNeed.title}</b></div>
            <div className="xs muted">{ot.todayNeed.why} Your habit keeps going alongside it.</div>
          </div>
        </div>
      )}
      {t.keepDoing && <div className="xs" style={{ marginTop: 10, opacity: 0.85 }}><Icon name="check" size={12} /> Keep doing: {t.keepDoing.title}</div>}
      {ot.backOff && <p className="xs" style={{ marginTop: 8, opacity: 0.8 }}>You skipped this a few times, so we made it easier. It is fine to go slow.</p>}
      <button className="link xs ot-link" style={{ marginTop: 10 }} onClick={() => go('goals')}>Edit your goals</button>
    </div>
  );
}

// Alerts and check-ins share one card (Ram, 7 Dec). Alerts: the 4 status updates a day, what moved
// you and one way to adjust. Check-ins: the moments in your day to log things. Logging only.
function AlertsAndCheckins({ t }) {
  const { go, act, toast, openSheet } = useApp();
  const due = t.checkins?.due || 0;
  const [tab, setTab] = useState(due ? 'checkins' : 'alerts');
  const a = t.alerts || [];
  const ci = t.checkins;
  return (
    <div className="card rise" style={{ animationDelay: '.2s' }}>
      <div className="seg-tabs" role="tablist" aria-label="Alerts and check-ins">
        <button role="tab" aria-selected={tab === 'alerts'} className={tab === 'alerts' ? 'on' : ''} onClick={() => setTab('alerts')}><Icon name="bell" size={15} />Alerts</button>
        <button role="tab" aria-selected={tab === 'checkins'} className={tab === 'checkins' ? 'on' : ''} onClick={() => setTab('checkins')}><Icon name="check" size={15} />Check-ins{due ? <span className="dot-badge">{due}</span> : null}</button>
        <i className="seg-ink" style={{ transform: `translateX(${tab === 'alerts' ? 0 : 100}%)` }} />
      </div>
      {tab === 'alerts' ? (
        <div key="alerts" className="fade-in">
          <div className="xs muted" style={{ margin: '10px 0 6px' }}>Your status is recalculated 4 times a day from everything you logged.</div>
          <div className="timeline">
            {a.map((x) => (
              <div key={x.id} className={`tl-item ${x.state}`}>
                <span className="tl-dot" />
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div className="row between"><b className="small">{x.label}</b>{x.status != null && x.state !== 'upcoming' ? <span className="small"><b className="num">{x.status}</b> <span style={{ color: bandColor(x.band), fontWeight: 700 }}>{x.band}</span></span> : <span className="xs muted">{x.state === 'upcoming' ? 'Coming up' : ''}</span>}</div>
                  <div className="xs muted">{x.moved}</div>
                  {x.tip && <div className="xs" style={{ marginTop: 4 }}><b>One way to adjust:</b> {x.tip}</div>}
                </div>
              </div>
            ))}
          </div>
        </div>
      ) : (
        <div key="checkins" className="fade-in"><CheckinCards ci={ci} next={t.statusUpdate?.next} /></div>
      )}
    </div>
  );
}

// Check-ins: four accordion cards, one open at a time. Each lists its moments with times the member can edit.
// Logging only. + Log covers anything at any time, and every log feeds the next alert and Health Genie.
function CheckinCards({ ci, next }) {
  const { go, act, toast, openSheet } = useApp();
  const groups = ci?.groups || [];
  const [open, setOpen] = useState(() => (groups.find((g) => g.due) || groups.find((g) => g.done < g.total) || groups[0])?.id);
  const [editing, setEditing] = useState(null);
  const saveTime = async (x, at) => { setEditing(null); if (at && at !== x.at) await act('setCheckinTime', { field: x.field, at }, `${x.label} moved to ${fmt12(at)}`); };
  const logBtn = (x) => {
    if (x.done) return <span className="chip green" style={{ fontSize: 11, padding: '2px 8px' }}><Icon name="check" size={12} />{x.logged ? `Logged ${x.logged}` : 'Logged'}</span>;
    const cls = `chip ${x.due ? 'on-due' : ''}`;
    if (x.kind === 'meal') return <button className={cls} onClick={() => go('food', { meal: x.label, back: 'today' })}><Icon name="camera" size={13} />Log</button>;
    if (x.kind === 'workout') return <button className={cls} onClick={() => go('workout-new')}>Log</button>;
    if (x.kind === 'feel') return <button className={cls} onClick={() => openSheet('checkin')}>Check in</button>;
    if (x.kind === 'nap') return <button className={cls} onClick={() => act('logNap', { minutes: 20 }, '20-minute nap logged')}>+ 20 min</button>;
    return null;
  };
  return (
    <div className="ci-wrap">
      <div className="row between" style={{ margin: '10px 0 8px', gap: 8 }}>
        <span className="xs muted" style={{ flex: 1 }}>Log at these times, or any time. Everything you log updates your status{next ? ` at ${next}` : ''} and Health Genie's advice.</span>
        <button className="chip teal" style={{ flex: 'none' }} onClick={() => openSheet('log')}><Icon name="plus" size={13} />Log</button>
      </div>
      <div className="ci-acc">
        {groups.map((g) => {
          const isOpen = open === g.id;
          return (
            <div key={g.id} className={`ci-card ${isOpen ? 'open' : ''}`} style={{ '--c': g.color, '--t': g.tint }}>
              <button className="ci-head" aria-expanded={isOpen} onClick={() => setOpen(isOpen ? null : g.id)}>
                <span className="ico"><Icon name={g.icon} size={18} /></span>
                <span style={{ flex: 1, minWidth: 0, textAlign: 'left' }}>
                  <b className="small">{g.name}</b>
                  <div className="xs muted" style={{ whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{g.note}</div>
                </span>
                {g.due ? <span className="dot-badge" style={{ position: 'static' }}>{g.due}</span> : <span className="xs num" style={{ color: g.total && g.done >= g.total ? 'var(--c)' : 'var(--muted)', fontWeight: 700 }}>{g.done}/{g.total}</span>}
                <span className="ci-chev"><Icon name="chev" size={16} /></span>
              </button>
              <div className="ci-body" hidden={!isOpen}>
                {g.slots.map((x) => (
                  <div key={x.id} className="ci-row">
                    {editing === x.id ? (
                      <input type="time" className="ci-time-input" defaultValue={x.at} autoFocus aria-label={`${x.label} time`} onBlur={(e) => saveTime(x, e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur(); if (e.key === 'Escape') setEditing(null); }} />
                    ) : (
                      <button className="ci-time" disabled={!x.field} onClick={() => setEditing(x.id)} aria-label={x.field ? `Change ${x.label} time, now ${x.time}` : `${x.label} follows your wake time`}>
                        {x.time}{x.field && <Icon name="edit" size={11} />}
                      </button>
                    )}
                    <span style={{ flex: 1, minWidth: 0 }}><span className="small">{x.label}</span>{x.optional && <div className="xs faint">if you have one</div>}</span>
                    {logBtn(x)}
                  </div>
                ))}
                {g.id === 'hydration' && (
                  <>
                    <div className="row" style={{ gap: 10, margin: '8px 0 4px' }}>
                      <b className="num" style={{ color: 'var(--blue)' }}>{(g.water.ml / 1000).toFixed(1)}<span className="xs muted"> / {(g.water.target / 1000).toFixed(1)} L</span></b>
                      <div className="progressbar" style={{ flex: 1 }}><i style={{ width: `${Math.min(100, (g.water.ml / g.water.target) * 100)}%`, background: 'var(--blue)' }} /></div>
                    </div>
                    <div className="row wrap" style={{ gap: 6 }}>
                      <button className="chip blue" onClick={async () => { await act('logWater', { ml: 250 }); toast('250 ml water logged', () => act('undoLast', { kind: 'water' })); }}><Icon name="drop" size={13} />Water +250 ml</button>
                      <button className="chip" onClick={() => act('logCaffeine', { mg: 95 }, 'Coffee logged')}><Icon name="coffee" size={13} />Coffee or tea</button>
                      <button className="chip" onClick={() => act('logCaffeine', { mg: 80 }, 'Energy drink logged')}><Icon name="bolt" size={13} />Energy drink</button>
                      <button className="chip" onClick={() => act('logAlcohol', {}, 'Drink logged')}>Alcohol</button>
                    </div>
                    <div className="xs faint" style={{ marginTop: 6 }}>Only water counts toward Hydration. Caffeine and alcohol are noted for your sleep and recovery.</div>
                  </>
                )}
                {g.id === 'training' && <button className="chip" style={{ marginTop: 6 }} onClick={() => go('activity')}><Icon name="pulse" size={13} />Steps and activity today</button>}
                {g.id === 'fuel' && <div className="xs faint" style={{ marginTop: 6 }}>Meal ideas are in your plan.</div>}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
const fmt12 = (hm) => { const [h, m] = hm.split(':').map(Number); return `${((h + 11) % 12) + 1}${m ? `:${String(m).padStart(2, '0')}` : ''} ${h < 12 ? 'AM' : 'PM'}`; };

// Today is two pages side by side. Page 1 holds the essentials; page 2 holds the rest.
// Swipe sideways (scroll-snap) or tap the dots / hint to move between them.
function TodayPager({ children }) {
  const ref = React.useRef(null);
  const [page, setPage] = useState(0);
  const pages = React.Children.toArray(children);
  const [h, setH] = useState(null);
  // The track takes the height of the page in view, so page 1 doesn't inherit page 2's length.
  React.useEffect(() => {
    const el = ref.current?.children[page];
    if (!el) return undefined;
    const fit = () => setH(el.offsetHeight);
    fit();
    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(fit) : null;
    ro?.observe(el);
    return () => ro?.disconnect();
  }, [page]);
  const goTo = (i) => { const el = ref.current; if (el) el.scrollTo({ left: i * el.clientWidth, behavior: 'smooth' }); el?.closest('.scroll')?.scrollTo({ top: 0, behavior: 'smooth' }); };
  const onScroll = () => { const el = ref.current; if (el) setPage(Math.round(el.scrollLeft / Math.max(1, el.clientWidth))); };
  return (
    <div className="today-pager">
      <div className="pager-dots" role="tablist" aria-label="Today pages">
        {['Today', 'Plan'].map((l, i) => <button key={l} role="tab" aria-selected={page === i} className={page === i ? 'on' : ''} onClick={() => goTo(i)}>{l}</button>)}
      </div>
      <div className="pager-track" ref={ref} onScroll={onScroll} style={h ? { height: h } : undefined}>
        {pages.map((p, i) => <section key={i} className="pager-page" aria-hidden={page !== i}>{p}</section>)}
      </div>
      {page === 0 && (
        <button className="swipe-hint" onClick={() => goTo(1)}>
          <span>Your plan for today</span><Icon name="chev" size={16} />
        </button>
      )}
      {page === 1 && (
        <button className="swipe-hint left" onClick={() => goTo(0)}>
          <Icon name="back" size={16} /><span>Back to your status</span>
        </button>
      )}
    </div>
  );
}

const stressWord = (v) => (v == null ? '--' : v <= 25 ? 'At rest' : v <= 50 ? 'Low' : v <= 75 ? 'Medium' : 'High');

const longDate = (d) => new Date(d + 'T12:00').toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric' });

// Today's plan, one category at a time (radio-style picker), AM and PM instead of exact times.
function TodaysPlan({ cats, water, mealIdea }) {
  const { go, act } = useApp();
  const [sel, setSel] = useState(() => (cats.find((c) => c.done < c.total) || cats[0])?.id);
  const cat = cats.find((c) => c.id === sel) || cats[0];
  if (!cat) return null;
  const run = (a) => {
    if (!a) return;
    if (a.kind === 'water') act('logWater', { ml: 250 }, '250 ml logged');
    else if (a.kind === 'photo') go('food', { meal: a.meal, back: 'today' });
    else if (a.kind === 'go') go(a.to);
  };
  const allDone = cats.reduce((a, c) => a + c.done, 0);
  const allTotal = cats.reduce((a, c) => a + c.total, 0);
  return (
    <div className="card rise" style={{ animationDelay: '.2s' }}>
      <div className="row between" style={{ alignItems: 'baseline' }}><h3 style={{ margin: 0 }}>Today's plan</h3><span className="small num"><b>{allDone}</b><span className="muted"> of {allTotal} done</span></span></div>
      <div className="plan-progress" aria-hidden="true">
        {cats.map((c) => <span key={c.id} style={{ flex: c.total || 1, '--c': c.color }}><i style={{ width: `${c.total ? (100 * c.done) / c.total : 0}%` }} /></span>)}
      </div>
      <div role="radiogroup" aria-label="Plan category" className="plan-cats">
        {cats.map((c) => {
          const f = c.total ? c.done / c.total : 0;
          const full = c.total > 0 && c.done >= c.total;
          return (
            <button key={c.id} role="radio" aria-checked={c.id === cat.id} aria-label={`${c.name}, ${c.done} of ${c.total} done`} className={c.id === cat.id ? 'on' : ''} onClick={() => setSel(c.id)} style={{ '--c': c.color, '--t': c.tint }}>
              <span className="plan-ring">
                <svg viewBox="0 0 44 44" width="44" height="44" aria-hidden="true">
                  <circle cx="22" cy="22" r="19" fill="none" stroke="var(--t)" strokeWidth="4" />
                  {f > 0 && <circle className="plan-arc" cx="22" cy="22" r="19" fill="none" stroke="var(--c)" strokeWidth="4" strokeLinecap="round" strokeDasharray={`${(f * 119.4).toFixed(1)} 119.4`} transform="rotate(-90 22 22)" />}
                </svg>
                <Icon name={full ? 'check' : c.icon} size={18} />
              </span>
              <span className="xs" style={{ fontWeight: 700 }}>{c.name}</span>
              <span className="xs num" style={{ color: full ? 'var(--c)' : 'var(--muted)', fontWeight: full ? 700 : 500 }}>{full ? 'Done' : `${c.done} of ${c.total}`}</span>
            </button>
          );
        })}
      </div>
      <div className="xs muted" style={{ margin: '12px 0 4px' }}>{cat.name} plan · {cat.goal}</div>
      {cat.id === 'hydration' && water?.target > 0 && (
        <div className="row" style={{ gap: 10, margin: '6px 0 2px' }}>
          <b className="num" style={{ fontSize: 20, color: 'var(--blue)' }}>{(water.ml / 1000).toFixed(1)}<span className="small muted"> / {(water.target / 1000).toFixed(1)} L</span></b>
          <div className="progressbar" style={{ flex: 1 }}><i style={{ width: `${Math.min(100, (water.ml / water.target) * 100)}%`, background: 'var(--blue)' }} /></div>
        </div>
      )}
      <div className="col" style={{ gap: 0 }}>
        {cat.items.map((p, i) => (
          <div key={i} className="row" style={{ padding: '10px 0', borderBottom: i < cat.items.length - 1 ? '1px dashed var(--line)' : 0, alignItems: 'flex-start' }}>
            <span className={`chip ${p.when === 'AM' ? 'amber' : 'violet'}`} style={{ fontSize: 11, padding: '2px 8px', minWidth: 34, justifyContent: 'center' }}>{p.when}</span>
            <span style={{ flex: 1, minWidth: 0, opacity: p.done ? 0.6 : 1 }}>
              <span className="small" style={{ textDecoration: p.done ? 'line-through' : 'none', fontWeight: p.oneThing ? 700 : 400 }}>{p.text}</span>
              {p.sub && <div className="xs muted">{p.sub}</div>}
            </span>
            {p.done ? <span className="chip green" style={{ fontSize: 11, padding: '2px 8px' }}><Icon name="check" size={12} />Done</span>
              : p.action?.kind === 'water' ? <button className="chip blue" onClick={() => run(p.action)}>+250 ml</button>
              : p.action?.kind === 'photo' ? <button className="chip amber" onClick={() => run(p.action)} aria-label={`Log ${p.action.meal}`}><Icon name="camera" size={14} />Log</button>
              : p.action?.kind === 'go' ? <button className="chip teal" onClick={() => run(p.action)}>Open</button> : null}
          </div>
        ))}
      </div>
      {cat.link && (
        <button className="plan-cta" onClick={() => go(cat.link.to, { back: 'today' })} style={{ '--c': cat.color, '--t': cat.tint }}>
          <span className="ico"><Icon name={cat.icon} size={18} /></span>
          <span style={{ flex: 1, textAlign: 'left' }}>{cat.link.label}{cat.id === 'nutrition' && mealIdea && <span className="xs" style={{ display: 'block', fontWeight: 500, opacity: 0.9 }}>Next idea: {mealIdea.name}</span>}</span>
          <Icon name="chev" size={18} />
        </button>
      )}
    </div>
  );
}

function EveningCard() {
  const { openSheet } = useApp();
  return (
    <div className="card rise" style={{ background: 'linear-gradient(160deg, color-mix(in srgb, var(--sleep) 25%, transparent), transparent 70%), var(--glass)' }}>
      <div className="row" style={{ gap: 8 }}><Icon name="moon" color="var(--sleep)" /><b>Evening wind-down</b></div>
      <p className="small muted">Dim the lights, park the phone, and keep the room cool. A short check-in on your One Thing closes the day.</p>
      <Btn sm kind="secondary" onClick={() => openSheet('checkin', { evening: true })}>Close the day</Btn>
    </div>
  );
}

export function CheckinSheet({ evening }) {
  const { closeSheet, act, boot } = useApp();
  const [v, setV] = useState({ energy: 3, soreness: 2, stress: 3, mood: 3, sleepQuality: 3, sleepHours: 7 });
  const [busy, setBusy] = useState(false);
  return (
    <Sheet title={evening ? 'Close the day' : 'Morning check-in'} onClose={closeSheet}>
      <p className="small muted" style={{ marginTop: 0 }}>{evening ? 'How are you feeling tonight?' : 'Quick and honest. There are no wrong answers.'}</p>
      <CheckinFields value={v} onChange={setV} phoneOnly={boot?.phoneOnly} showSleep={!evening} />
      <Btn block style={{ marginTop: 18 }} disabled={busy} onClick={async () => { setBusy(true); await act('checkin', v, 'Check-in saved'); closeSheet(); }}>Save check-in</Btn>
    </Sheet>
  );
}

// Weight lives in + Log. One weigh-in updates the Activity insight, weight management in Care and the
// Nutrition targets together (they follow the smoothed trend).
export function WeightSheet() {
  const { closeSheet, act, call, toast, boot } = useApp();
  const imperial = boot?.profile?.units === 'imperial';
  const unit = imperial ? 'lb' : 'kg';
  const [v, setV] = useState('');
  const [busy, setBusy] = useState(false);
  const [reading, setReading] = useState(null); // { state: 'reading' | 'read' | 'unclear', ... }
  const fileRef = useRef(null);
  // Scale photos need the AI connection; without it the camera button stays hidden (typing still works).
  const canRead = !!boot?.ai;
  const save = async () => {
    setBusy(true);
    try {
      const kg = imperial ? Math.round((Number(v) / 2.2046) * 10) / 10 : Number(v);
      const r = await act('logWeight', { kg, source: reading?.state === 'read' && Number(v) === reading.shown ? 'photo' : 'typed' });
      toast(r?.targetsNote ? 'Weight saved. Targets updated for your new weight' : 'Weight saved. Activity and Care are updated');
      closeSheet();
    } catch (e) { toast(e.message || 'Could not save'); setBusy(false); }
  };
  async function readPhoto(file) {
    setReading({ state: 'reading' });
    try {
      const img = await shrink(file, 1280);
      const r = await call('readScale', { image: img });
      if (!r?.ok) { setReading({ state: 'unclear', message: r?.message || 'I could not read the scale. Please type the number.' }); return; }
      // Show the number in the user's own unit; if the scale shows the other unit, say so.
      const shown = unit === r.unit ? r.value : unit === 'lb' ? Math.round(r.kg * 2.2046 * 10) / 10 : r.kg;
      setV(String(shown));
      setReading({ state: 'read', shown, value: r.value, unit: r.unit, confidence: r.confidence });
    } catch (e) { setReading({ state: 'unclear', message: 'I could not read the scale. Please type the number.' }); }
  }
  return (
    <Sheet title="Log weight" onClose={closeSheet}>
      <p className="small muted" style={{ marginTop: 0 }}>Weigh in the morning, after the bathroom. We follow the trend, so one heavy morning never moves your targets.</p>
      {canRead && (
        <>
          <input ref={fileRef} type="file" accept="image/*" capture="environment" style={{ display: 'none' }} aria-hidden="true" tabIndex={-1}
            onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) readPhoto(f); }} />
          <Btn block kind="secondary" disabled={reading?.state === 'reading'} onClick={() => fileRef.current?.click()}>
            <Icon name="camera" size={18} />{reading?.state === 'reading' ? 'Reading your scale…' : 'Take a photo of the scale'}
          </Btn>
          {reading?.state === 'read' && (
            <div className="card flat" role="status" style={{ marginTop: 10, padding: 12 }}>
              <div className="small"><b>I read {reading.value} {reading.unit}</b>{reading.unit !== unit ? ` (${reading.shown} ${unit})` : ''}. Check it matches your scale, then save.</div>
              <div className="xs muted">{reading.confidence >= 0.8 ? 'Clear reading' : 'Fairly sure, please check'} · the photo is not kept</div>
            </div>
          )}
          {reading?.state === 'unclear' && <p className="small" role="status" style={{ color: 'var(--coral)', marginBottom: 0 }}>{reading.message}</p>}
        </>
      )}
      <div className="field"><label htmlFor="ws-w">Today's weight ({unit})</label><input id="ws-w" className="input" inputMode="decimal" autoFocus={!canRead} value={v} onChange={(e) => setV(e.target.value)} placeholder={imperial ? 'e.g. 170' : 'e.g. 78'} /></div>
      <p className="xs muted">Shows up in Activity &amp; Fitness, in weight management in Care, and in your protein, water and calorie targets.</p>
      <Btn block disabled={busy || !v || reading?.state === 'reading'} onClick={save}>{reading?.state === 'read' ? `Save ${v} ${unit}` : 'Save weight'}</Btn>
    </Sheet>
  );
}

export function Baseline() {
  const { data: b } = useLoad('baseline');
  return (
    <div className="stack">
      <Back to="today" />
      <h1 className="page">Learning your normal</h1>
      {!b ? <Loading /> : (
        <>
          <div className="card center">
            <Ring value={(b.nights / b.of) * 100} size={170} stroke={14} label={`${b.nights} of ${b.of} nights`}>
              <div className="num" style={{ fontSize: 40, fontWeight: 800 }}>{b.nights}<span className="muted" style={{ fontSize: 18 }}>/{b.of}</span></div>
              <div className="xs muted">nights</div>
            </Ring>
            <p className="small" style={{ marginTop: 12 }}>{b.active ? 'Your baseline is ready. Recovery compares each night with your own 30-day normal.' : `Recovery switches to your personal baseline around ${new Date(b.unlock + 'T12:00').toLocaleDateString('en-US', { month: 'long', day: 'numeric' })}.`}</p>
          </div>
          <div className="card">
            <h3>Why 14 nights?</h3>
            <p className="small muted">HRV and resting heart rate vary a lot between people. Comparing you with yourself is fairer than comparing you with an average. Until then, Recovery uses your morning check-in, and confidence is shown as Low or Medium.</p>
          </div>
        </>
      )}
    </div>
  );
}
