import React, { useEffect, useRef, useState } from 'react';
import { useApp, useLoad, Icon, Btn, Sheet, Back, Loading, Locked, clock } from '../kit.jsx';
import { Vessel, CutoffTimeline } from '../viz.jsx';
import { shrink } from '../photo.js';

export function LogSheet() {
  const { closeSheet, go, openSheet, act, call, toast } = useApp();
  const [menu, setMenu] = useState(null);
  useEffect(() => { call('logMenu').then(setMenu).catch(() => {}); }, []);
  // Seven buttons at most, ordered by how often members use them. Weight updates Activity, Care and
  // the Nutrition targets together; Period shows only when Cycle tracking is on.
  const items = [
    ['Meal', 'camera', 'var(--amber)', 'var(--tint-amber)', () => go('food')],
    ['Drink', 'drop', 'var(--blue)', 'var(--tint-blue)', () => go('water')],
    ['How you feel', 'check', 'var(--mind)', 'var(--tint-mind)', () => openSheet('checkin')],
    ['Workout', 'dumbbell', 'var(--green)', 'var(--tint-green)', () => go('workout-new')],
    ['Weight', 'scale', 'var(--green)', 'var(--tint-green)', () => openSheet('weight')],
    ...(menu?.cycleOn ? [['Period', 'dial', 'var(--cycle)', 'var(--tint-cycle)', () => go('cycle-log')]] : []),
    ['Lab report', 'flask', 'var(--metabolism)', 'var(--tint-metabolism)', () => go('lab-upload')],
  ];
  return (
    <Sheet title="Log" onClose={closeSheet}>
      <div className="grid3" style={{ gridTemplateColumns: 'repeat(4, 1fr)' }}>
        {items.map(([label, icon, c, tint, fn]) => (
          <button key={label} className="col" style={{ alignItems: 'center', gap: 6 }} onClick={fn}>
            <span className="ico" style={{ width: 54, height: 54, borderRadius: 18, background: tint, color: c }}><Icon name={icon} size={24} /></span>
            <span className="xs" style={{ fontWeight: 600 }}>{label}</span>
          </button>
        ))}
      </div>
      {menu?.sameAsYesterday?.length > 0 && (
        <>
          <div className="divider" />
          <div className="xs muted" style={{ marginBottom: 8 }}>Same as yesterday</div>
          <div className="col">
            {menu.sameAsYesterday.concat(menu.saved || []).slice(0, 3).map((m, i) => (
              <button key={i} className="card flat row" style={{ padding: 12, textAlign: 'left' }} onClick={async () => { closeSheet(); await act('logMeal', { items: m.items, name: m.name.replace(' (usual)', ''), confirmed: true, source: 'repeat' }); toast(`${m.name} logged`); }}>
                <Icon name="refresh" size={18} color="var(--violet)" />
                <span style={{ flex: 1, minWidth: 0 }}><b className="small">{m.name}</b><div className="xs muted" style={{ whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{m.items.map((x) => x.name || x.foodId).join(', ')}</div></span>
                <span className="xs num muted">{Math.round(m.kcal)} kcal</span>
              </button>
            ))}
          </div>
        </>
      )}
    </Sheet>
  );
}

function FoodReview({ result, source, image, onDone, onRetry, meal }) {
  const { act, toast, call } = useApp();
  const [items, setItems] = useState(() => result.items.map((i) => ({ ...i, size: 'M' })));
  const [usual, setUsual] = useState(false);
  const [q, setQ] = useState('');
  const [hits, setHits] = useState([]);
  useEffect(() => { if (q.length < 2) { setHits([]); return; } const t = setTimeout(() => call('searchFood', { q }).then(setHits), 200); return () => clearTimeout(t); }, [q]);
  const grams = (i) => (i.size === 'S' ? i.gramsLow : i.size === 'L' ? i.gramsHigh : i.grams);
  return (
    <div className="stack">
      {image && <div className="camera" style={{ height: 180, backgroundImage: `url(${image})` }} />}
      <div className="row between">
        <h2 style={{ margin: 0 }}>Here is what I see</h2>
        {result.stub ? <span className="badge sim">Demo estimate</span> : <span className="badge sim">Estimate</span>}
      </div>
      {result.stub
        ? <p className="xs muted" style={{ margin: 0 }}>No AI key is connected, so this is a sample estimate. Adjust it to match your plate.</p>
        : <p className="xs muted" style={{ margin: 0 }}>Read by Claude. Portions are a best guess, so check the sizes before you log. The photo is not kept.</p>}
      <MacroLine t={plateTotals(items, grams)} estimate />
      <div className="card">
        {items.length === 0 && <p className="small muted">I could not match anything. Add items below.</p>}
        <div className="list">
          {items.map((it, idx) => (
            <div key={idx} className="item" style={{ flexWrap: 'wrap' }}>
              <div style={{ flex: 1, minWidth: 0 }}>
                <b className="small">{it.foodName || it.name}</b>
                <div className="xs muted">{grams(it)} g{it.per100 ? ` · ${Math.round((it.per100.kcal * grams(it)) / 100)} kcal` : ''} · {it.confidence >= 0.8 ? 'clear' : it.confidence >= 0.6 ? 'fairly sure' : 'a guess'}</div>
              </div>
              <div className="seg" style={{ padding: 3 }}>
                {['S', 'M', 'L'].map((s) => <button key={s} className={it.size === s ? 'on' : ''} style={{ width: 34, height: 30 }} onClick={() => setItems(items.map((x, j) => (j === idx ? { ...x, size: s } : x)))} aria-label={`Portion ${s}`}>{s}</button>)}
              </div>
              <button className="icon-btn" style={{ width: 32, height: 32, boxShadow: 'none' }} aria-label={`Remove ${it.foodName}`} onClick={() => setItems(items.filter((_, j) => j !== idx))}><Icon name="x" size={16} /></button>
            </div>
          ))}
        </div>
        {result.unmatched?.length > 0 && <p className="xs muted">Not in our food list yet: {result.unmatched.join(', ')}</p>}
        <div style={{ position: 'relative', marginTop: 8 }}>
          <input className="input" placeholder="Add a food" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search foods to add" />
          {hits.length > 0 && (
            <div className="card" style={{ position: 'absolute', left: 0, right: 0, top: 54, zIndex: 5, padding: 6, maxHeight: 220, overflow: 'auto' }}>
              {hits.map((h) => <button key={h.id} className="row" style={{ width: '100%', padding: 10, textAlign: 'left' }} onClick={() => { setItems([...items, { foodId: h.id, foodName: h.name, grams: h.portions.M, gramsLow: h.portions.S, gramsHigh: h.portions.L, per100: h.per100, confidence: 1, size: 'M' }]); setQ(''); }}><span style={{ flex: 1 }} className="small">{h.name}</span><span className="xs muted">{h.kcal} kcal/100 g</span></button>)}
            </div>
          )}
        </div>
      </div>
      <label className="row small"><input type="checkbox" checked={usual} onChange={(e) => setUsual(e.target.checked)} style={{ accentColor: 'var(--violet)', width: 18, height: 18 }} />Save as a usual meal</label>
      <Btn block disabled={!items.length} onClick={async () => {
        const r = await act('logMeal', { items: items.map((i) => ({ foodId: i.foodId, grams: grams(i), gramsLow: i.gramsLow, gramsHigh: i.gramsHigh, confidence: i.confidence })), confirmed: true, source, saveAsUsual: usual, ...(meal ? { name: meal } : {}) });
        toast(`Logged ${r.kcalLow !== r.kcalHigh ? `${r.kcalLow}–${r.kcalHigh}` : Math.round(r.kcal)} kcal, ${Math.round(r.protein)} g protein`);
        onDone();
      }}>Log this meal</Btn>
      <Btn block kind="plain" onClick={onRetry}>Start over</Btn>
    </div>
  );
}

// Calories and macros for a list, shown on every review screen.
function MacroLine({ t, estimate }) {
  const r = (x) => Math.round(x || 0);
  return (
    <div className="card flat" style={{ padding: 12 }}>
      <div className="row between">
        <b className="num" style={{ fontSize: 22 }}>{estimate ? 'about ' : ''}{r(t.kcal)} kcal</b>
        {estimate && t.kcalLow != null && t.kcalHigh != null && t.kcalLow !== t.kcalHigh && <span className="xs muted num">{r(t.kcalLow)}–{r(t.kcalHigh)}</span>}
      </div>
      <div className="row wrap xs muted" style={{ gap: 12, marginTop: 4 }}>
        <span>Protein <b className="num">{r(t.protein)} g</b></span>
        <span>Carbs <b className="num">{r(t.carbs)} g</b></span>
        <span>Fiber <b className="num">{r(t.fiber)} g</b></span>
        <span>Fat <b className="num">{r(t.fat)} g</b></span>
      </div>
    </div>
  );
}

function plateTotals(items, grams) {
  const t = { kcal: 0, protein: 0, carbs: 0, fat: 0, fiber: 0, kcalLow: 0, kcalHigh: 0 };
  for (const i of items) {
    if (!i.per100) continue;
    const g = grams(i);
    for (const k of ['kcal', 'protein', 'carbs', 'fat', 'fiber']) t[k] += (i.per100[k] * g) / 100;
    t.kcalLow += (i.per100.kcal * (i.gramsLow ?? g)) / 100;
    t.kcalHigh += (i.per100.kcal * (i.gramsHigh ?? g)) / 100;
  }
  t.kcalLow = Math.round(t.kcalLow / 10) * 10; t.kcalHigh = Math.round(t.kcalHigh / 10) * 10;
  return t;
}

const sumCustom = (rows) => {
  const t = { kcal: 0, protein: 0, carbs: 0, fat: 0, fiber: 0, kcalLow: 0, kcalHigh: 0 };
  for (const { m, q, estimate } of rows) {
    for (const k of ['kcal', 'protein', 'carbs', 'fat', 'fiber']) t[k] += (Number(m[k]) || 0) * q;
    const kc = (Number(m.kcal) || 0) * q;
    t.kcalLow += estimate ? kc * 0.8 : kc; t.kcalHigh += estimate ? kc * 1.2 : kc;
  }
  t.kcalLow = Math.round(t.kcalLow / 10) * 10; t.kcalHigh = Math.round(t.kcalHigh / 10) * 10;
  return t;
};

function Stepper({ value, onChange, step = 0.5, min = 0.5, label }) {
  const fmt = (x) => (Number.isInteger(x) ? String(x) : x.toFixed(x * 4 % 2 ? 2 : 1));
  return (
    <div className="row" style={{ gap: 6 }} role="group" aria-label={label}>
      <button className="icon-btn" style={{ width: 34, height: 34, boxShadow: 'none' }} aria-label={`Less ${label}`} disabled={value <= min} onClick={() => onChange(Math.max(min, Math.round((value - step) * 100) / 100))}>−</button>
      <b className="num" style={{ minWidth: 34, textAlign: 'center' }} aria-live="polite">{fmt(value)}</b>
      <button className="icon-btn" style={{ width: 34, height: 34, boxShadow: 'none' }} aria-label={`More ${label}`} onClick={() => onChange(Math.min(20, Math.round((value + step) * 100) / 100))}>+</button>
    </div>
  );
}

const confWord = (c) => (c >= 0.8 ? 'clear reading' : c >= 0.6 ? 'fairly sure' : 'unsure, please check');

// Packaged food: the numbers come from the printed nutrition panel, so they count as exact once confirmed.
function LabelReview({ result, image, meal, onDone, onRetry }) {
  const { act, toast } = useApp();
  const [name, setName] = useState(result.product || 'Packaged food');
  const [m, setM] = useState(() => ({ ...result.perServing }));
  const [q, setQ] = useState(1);
  const [edit, setEdit] = useState(!!result.check);
  const [busy, setBusy] = useState(false);
  const t = sumCustom([{ m, q, estimate: false }]);
  const F = [['kcal', 'Calories', 'kcal'], ['protein', 'Protein', 'g'], ['carbs', 'Carbs', 'g'], ['fiber', 'Fiber', 'g'], ['fat', 'Fat', 'g']];
  return (
    <div className="stack">
      {image && <div className="camera" style={{ height: 160, backgroundImage: `url(${image})` }} />}
      <div className="row between">
        <h2 style={{ margin: 0 }}>From the label</h2>
        <span className="badge" style={{ background: 'var(--tint-green)', color: 'var(--green)' }}>Read from label</span>
      </div>
      <p className="xs muted" style={{ margin: 0 }}>{result.from === 'label-100g' ? 'Worked out from the per 100 g column and the serving size on the pack.' : result.from === 'label-100g-only' ? 'Only a per 100 g column was printed, so one serving here is 100 g.' : 'Copied from the nutrition panel.'} {confWord(result.confidence)[0].toUpperCase() + confWord(result.confidence).slice(1)}. The photo is not kept.</p>
      {result.check && <p className="small" role="alert" style={{ color: 'var(--coral)', margin: 0 }}>{result.check}</p>}
      <div className="field"><label htmlFor="lb-name">Product</label><input id="lb-name" className="input" value={name} onChange={(e) => setName(e.target.value)} /></div>
      <div className="card">
        <div className="row between">
          <div><b className="small">Per serving</b><div className="xs muted">{result.servingDesc}{result.servingsPerPack ? ` · ${result.servingsPerPack} per pack` : ''}</div></div>
          <button className="link xs" onClick={() => setEdit(!edit)}>{edit ? 'Done' : 'Edit numbers'}</button>
        </div>
        <div className="list" style={{ marginTop: 6 }}>
          {F.map(([k, label, u]) => (
            <div key={k} className="item">
              <span className="small" style={{ flex: 1 }}>{label}</span>
              {edit
                ? <input className="input" style={{ width: 90, height: 38 }} inputMode="decimal" aria-label={`${label} per serving`} value={m[k] ?? ''} onChange={(e) => setM({ ...m, [k]: e.target.value === '' ? null : Number(e.target.value) })} />
                : <b className="num small">{m[k] == null ? 'not printed' : `${m[k]} ${u}`}</b>}
            </div>
          ))}
        </div>
      </div>
      <div className="card row between">
        <div><b className="small">Servings you had</b><div className="xs muted">{result.servingsPerPack ? <button className="link xs" onClick={() => setQ(Math.min(20, result.servingsPerPack))}>Whole pack ({result.servingsPerPack})</button> : 'Use halves for part of a serving'}</div></div>
        <Stepper value={q} onChange={setQ} label="servings" step={0.5} min={0.5} />
      </div>
      <MacroLine t={t} />
      <Btn block disabled={busy || m.kcal == null || !(m.kcal >= 0)} onClick={async () => {
        setBusy(true);
        try {
          const r = await act('logMeal', { items: [{ name, custom: m, servings: q, estimate: false, confidence: result.confidence, servingDesc: result.servingDesc }], confirmed: true, source: 'label', ...(meal ? { name: meal } : {}) });
          toast(`Logged ${Math.round(r.kcal)} kcal, ${Math.round(r.protein)} g protein`);
          onDone();
        } catch (e) { toast(e.message || 'Could not log'); setBusy(false); }
      }}>Log {q === 1 ? '1 serving' : `${q} servings`}</Btn>
      <Btn block kind="plain" onClick={onRetry}>Start over</Btn>
    </div>
  );
}

// Restaurant menu: tick what you ordered. Calories printed on the menu count as exact; the rest are estimates.
function MenuReview({ result, image, meal, onDone, onRetry }) {
  const { act, toast } = useApp();
  const [qty, setQty] = useState(() => result.items.map(() => 0));
  const [busy, setBusy] = useState(false);
  const chosen = result.items.map((it, i) => ({ it, q: qty[i] })).filter((x) => x.q > 0);
  const t = sumCustom(chosen.map(({ it, q }) => ({ m: it, q, estimate: !it.printed })));
  const anyEstimate = chosen.some(({ it }) => !it.printed);
  const setAt = (i, v) => setQty(qty.map((x, j) => (j === i ? v : x)));
  return (
    <div className="stack">
      {image && <div className="camera" style={{ height: 160, backgroundImage: `url(${image})` }} />}
      <div className="row between">
        <h2 style={{ margin: 0 }}>{result.restaurant || 'Menu'}</h2>
        <span className="badge" style={{ background: 'var(--tint-violet)', color: 'var(--violet)' }}>Read from menu</span>
      </div>
      <p className="xs muted" style={{ margin: 0 }}>Tap what you ordered. "On menu" calories are copied from the menu; "Estimate" ones are Claude's best guess for that restaurant's usual portion. Macros are estimates.</p>
      <div className="card">
        <div className="list">
          {result.items.map((it, i) => (
            <div key={i} className="item" style={{ flexWrap: 'wrap' }}>
              <button style={{ flex: 1, minWidth: 0, textAlign: 'left' }} onClick={() => setAt(i, qty[i] ? 0 : 1)} aria-pressed={qty[i] > 0}>
                <b className="small">{it.name}</b>
                <div className="xs muted">
                  <span className="num">{Math.round(it.kcal)} kcal</span>
                  {it.protein != null ? ` · ${Math.round(it.protein)} g protein` : ''}{it.price ? ` · ${it.price}` : ''}
                  {' · '}{it.printed ? <span style={{ color: 'var(--green)', fontWeight: 600 }}>On menu</span> : <span style={{ color: 'var(--amber)', fontWeight: 600 }}>Estimate</span>}
                </div>
              </button>
              {qty[i] > 0
                ? <Stepper value={qty[i]} onChange={(v) => setAt(i, v)} label={`of ${it.name}`} step={1} min={0} />
                : <button className="chip select" onClick={() => setAt(i, 1)}>Add</button>}
            </div>
          ))}
        </div>
      </div>
      {chosen.length > 0 && <MacroLine t={t} estimate={anyEstimate} />}
      <Btn block disabled={busy || !chosen.length} onClick={async () => {
        setBusy(true);
        try {
          const items = chosen.map(({ it, q }) => ({ name: it.name, custom: { kcal: it.kcal, protein: it.protein, carbs: it.carbs, fat: it.fat, fiber: it.fiber }, servings: q, estimate: !it.printed, confidence: it.confidence }));
          const r = await act('logMeal', { items, confirmed: true, source: 'menu', ...(meal ? { name: meal } : result.restaurant ? { name: result.restaurant } : {}) });
          toast(`Logged ${r.kcalLow !== r.kcalHigh ? `${r.kcalLow}–${r.kcalHigh}` : Math.round(r.kcal)} kcal, ${Math.round(r.protein)} g protein`);
          onDone();
        } catch (e) { toast(e.message || 'Could not log'); setBusy(false); }
      }}>{chosen.length ? `Log ${chosen.reduce((n, x) => n + x.q, 0)} item${chosen.reduce((n, x) => n + x.q, 0) === 1 ? '' : 's'}` : 'Pick what you ordered'}</Btn>
      <Btn block kind="plain" onClick={onRetry}>Start over</Btn>
    </div>
  );
}

// Three ways to log from the camera: a plate (estimate), a packaged-food label, or a restaurant menu.
// Labels and menus need the AI connection; without it only the plate's demo estimate is offered.
const MODES = {
  plate: { tab: 'Plate', hint: 'Fit the whole plate in the frame. Shoot from above if you can.', scan: 'Reading your plate…', note: 'e.g. chicken caesar salad, half eaten', noPhoto: 'No photo? Estimate from the note' },
  label: { tab: 'Package label', hint: 'Photograph the nutrition facts panel, flat and close, without glare.', scan: 'Reading the label…', note: 'e.g. ate half the bag', noPhoto: null },
  menu: { tab: 'Restaurant', hint: 'Photograph the menu board, the order screen or your receipt.', scan: 'Reading the menu…', note: "e.g. McDonald's, Big Mac and medium fries", noPhoto: 'No photo? Use the restaurant and order above' },
};

export function FoodPhoto() {
  const { go, call, ent, params, boot } = useApp();
  const meal = params?.meal || null;
  const backTo = params?.back || 'nutrition';
  const canRead = !!boot?.ai;
  const [mode, setMode] = useState(params?.mode && canRead ? params.mode : 'plate');
  const [stage, setStage] = useState('pick');
  const [image, setImage] = useState(null);
  const [note, setNote] = useState('');
  const [result, setResult] = useState(null);
  const [error, setError] = useState(null);
  const fileRef = useRef(null);
  if (ent && ent.nutrition === false) return <div className="scroll noNav"><Back to="today" /><Locked what="Food logging" /></div>;
  const M = MODES[mode];
  async function analyze(img) {
    setStage('scan'); setError(null);
    const t0 = Date.now();
    let r;
    try {
      r = mode === 'plate' ? await call('analyzeFood', { image: img, note })
        : await call(mode === 'label' ? 'readLabel' : 'readMenu', { image: img, note });
    } catch (e) { r = { ok: false, message: 'Something went wrong reading that. Please try again.' }; }
    await new Promise((res) => setTimeout(res, Math.max(0, 1400 - (Date.now() - t0))));
    if (mode !== 'plate' && !r?.ok) { setError(r?.message || 'I could not read that.'); setStage('pick'); return; }
    setResult(r); setStage('review');
  }
  const reset = () => { setStage('pick'); setImage(null); setResult(null); setError(null); };
  const reviewProps = { result, image, meal, onDone: () => go(backTo), onRetry: reset };
  return (
    <div style={{ padding: '50px 20px 30px' }}>
      <div className="row between"><span className="small muted">{meal ? `${meal} photo` : 'Photo log'}</span><button className="close-x" style={{ margin: 0 }} aria-label="Close" onClick={() => go(backTo)}><Icon name="x" size={18} /></button></div>
      {stage === 'pick' && (
        <div className="stack rise" style={{ marginTop: 12 }}>
          {canRead && (
            <div className="seg" role="tablist" aria-label="What are you photographing">
              {Object.entries(MODES).map(([k, v]) => <button key={k} role="tab" aria-selected={mode === k} className={mode === k ? 'on' : ''} onClick={() => { setMode(k); setError(null); }}>{v.tab}</button>)}
            </div>
          )}
          <div className="camera" style={{ background: 'linear-gradient(160deg,#1b1b2e,#2c2a44)' }}>
            <div className="frame" />
            <div className="center" style={{ zIndex: 1 }}>
              <Icon name={mode === 'label' ? 'barcode' : 'camera'} size={40} color="#fff" />
              <p style={{ margin: '10px 20px', opacity: 0.85 }}>{M.hint}</p>
            </div>
          </div>
          {mode === 'plate' && canRead && <p className="xs muted" style={{ margin: 0 }}>Plate photos give an estimate. For packaged food, the label is more accurate.</p>}
          {error && <p className="small" role="alert" style={{ color: 'var(--coral)', margin: 0 }}>{error}</p>}
          <input ref={fileRef} type="file" accept="image/*" capture="environment" style={{ display: 'none' }} aria-hidden="true" tabIndex={-1} onChange={async (e) => { const f = e.target.files?.[0]; e.target.value = ''; if (!f) return; const img = await shrink(f, mode === 'plate' ? 768 : 1280); setImage(img); analyze(img); }} />
          <Btn block onClick={() => fileRef.current?.click()}><Icon name="camera" size={20} />Take or choose a photo</Btn>
          <div className="field"><label htmlFor="food-note">{mode === 'menu' ? 'Restaurant and what you ordered (optional)' : 'Add a note (optional)'}</label><input id="food-note" className="input" placeholder={M.note} value={note} onChange={(e) => setNote(e.target.value)} /></div>
          {M.noPhoto && <Btn block kind="secondary" disabled={mode === 'menu' && note.trim().length < 3} onClick={() => analyze(null)}>{M.noPhoto}</Btn>}
        </div>
      )}
      {stage === 'scan' && (
        <div className="stack" style={{ marginTop: 12 }}>
          <div className="camera" style={{ backgroundImage: image ? `url(${image})` : 'linear-gradient(160deg,#1b1b2e,#2c2a44)' }}>
            <div className="frame" />
            <div style={{ position: 'absolute', left: 30, right: 30, height: 3, background: 'linear-gradient(90deg, transparent, #7FD6E3, transparent)', animation: 'scan 1.4s ease-in-out infinite', top: '30%' }} />
            <span className="chip" style={{ position: 'absolute', bottom: 18, background: 'rgba(0,0,0,.55)', color: '#fff' }}>{M.scan}</span>
          </div>
        </div>
      )}
      {stage === 'review' && result && (
        <div style={{ marginTop: 12 }}>
          {mode === 'plate' && <FoodReview {...reviewProps} source="photo" />}
          {mode === 'label' && <LabelReview {...reviewProps} />}
          {mode === 'menu' && <MenuReview {...reviewProps} />}
        </div>
      )}
    </div>
  );
}

export function VoiceLog() {
  const { call, info } = useApp();
  const [text, setText] = useState('');
  const [listening, setListening] = useState(false);
  const [result, setResult] = useState(null);
  const [busy, setBusy] = useState(false);
  const stopRef = useRef(null);
  const { go } = useApp();
  async function mic() {
    if (listening) { stopRef.current?.(); setListening(false); return; }
    if (!info?.dictate) return;
    try {
      setListening(true);
      stopRef.current = await info.dictate({ onText: (t) => setText((x) => (x ? x + ' ' : '') + t), onEnd: () => setListening(false) });
    } catch (e) { setListening(false); }
  }
  if (result) return <div className="stack"><Back to="nutrition" label="Fuel" /><FoodReview result={result} source="voice" onDone={() => go('nutrition')} onRetry={() => setResult(null)} /></div>;
  return (
    <div className="stack">
      <Back to="nutrition" label="Fuel" />
      <h1 className="page">Say what you ate</h1>
      <p className="muted">Speak or type it the way you would tell a friend.</p>
      {info?.dictate && (
        <button onClick={mic} className="center" style={{ margin: '10px auto' }} aria-pressed={listening} aria-label={listening ? 'Stop listening' : 'Start dictation'}>
          <div className="orb" style={{ width: 130, height: 130, margin: '0 auto', animationDuration: listening ? '1.2s' : '3s', opacity: listening ? 1 : 0.85 }} />
          <div className="small" style={{ marginTop: 10, fontWeight: 600 }}>{listening ? 'Listening… tap to stop' : 'Tap to talk'}</div>
        </button>
      )}
      <textarea className="input" style={{ height: 110, paddingTop: 12, resize: 'none' }} placeholder="Two eggs on toast and a flat white" value={text} onChange={(e) => setText(e.target.value)} aria-label="What you ate" />
      <div className="row wrap" style={{ gap: 6 }}>{['Oatmeal with banana and almonds', 'Chicken, rice and broccoli', 'A burger and fries'].map((s) => <button key={s} className="chip select" onClick={() => setText(s)}>{s}</button>)}</div>
      <Btn block disabled={!text.trim() || busy} onClick={async () => { setBusy(true); setResult(await call('analyzeFood', { note: text })); setBusy(false); }}>{busy ? 'Working it out…' : 'Continue'}</Btn>
    </div>
  );
}

export function WaterCaffeine() {
  const { act, toast, go } = useApp();
  const { data: d } = useLoad('nutritionDay', {});
  if (!d) return <Loading />;
  const w = d.water;
  const add = async (ml) => { await act('logWater', { ml }); toast(`${ml} ml logged`, () => act('undoLast', { kind: 'water' })); };
  const caf = async (mg, label) => { await act('logCaffeine', { mg }); toast(`${label} logged`, () => act('undoLast', { kind: 'caffeine' })); };
  const nowM = new Date().getHours() * 60 + new Date().getMinutes();
  const late = nowM >= d.caffeine.cutoffMin;
  return (
    <div className="stack">
      <Back to="nutrition" label="Nutrition" />
      <h1 className="page">Drinks</h1>
      <div className="card row" style={{ gap: 18 }}>
        <Vessel value={w.fluid} target={w.target} label={`${w.fluid} of ${w.target} ml`} />
        <div style={{ flex: 1 }}>
          <div className="num" style={{ fontSize: 34, fontWeight: 800 }}>{(w.fluid / 1000).toFixed(2)} L</div>
          <div className="small muted">{w.range ? `of about ${(w.range[0] / 1000).toFixed(1)}–${(w.range[1] / 1000).toFixed(1)} L today (estimated)` : `of ${(w.target / 1000).toFixed(1)} L today`}</div>
          {w.range && <button className="link xs" onClick={() => go('setup', { only: ['about'], back: 'water' })}>Add your weight for a personal target</button>}
          <div className="col" style={{ marginTop: 12, gap: 8 }}>
            <Btn sm onClick={() => add(250)}>+ Glass 250 ml</Btn>
            <Btn sm kind="secondary" onClick={() => add(500)}>+ Bottle 500 ml</Btn>
          </div>
        </div>
      </div>
      <p className="xs muted" style={{ marginTop: -4 }}>Water is the Hydration half of Nutrition. Only plain water, sparkling water and unsweetened herbal tea count. Your target follows your weight trend and today's workouts.</p>
      <div className="row wrap" style={{ gap: 8, marginTop: -4 }}>
        {[['Sparkling water', 330], ['Herbal tea', 250]].map(([l, ml]) => <button key={l} className="chip select" onClick={() => add(ml)}>{l} · {ml} ml</button>)}
      </div>
      <div className="card">
        <div className="row between"><h3>Coffee and tea</h3>{late ? <span className="chip coral">Past your cut-off</span> : <span className="chip" style={{ fontSize: 11, padding: '2px 8px' }}>Context, not scored</span>}</div>
        <CutoffTimeline logs={d.caffeine.logs} cutoffMin={d.caffeine.cutoffMin} bed={d.caffeine.bed} />
        <div className="grid2" style={{ marginTop: 14 }}>
          {[['Coffee', 95], ['Espresso', 63], ['Tea', 47], ['Energy drink', 80]].map(([l, mg]) => <button key={l} className="chip select" style={{ justifyContent: 'space-between' }} onClick={() => caf(mg, l)}><span>{l}</span><span className="xs muted">{mg} mg</span></button>)}
        </div>
        {late && <p className="small" style={{ marginBottom: 0 }}>Tip: decaf or herbal tea now keeps tonight's sleep safe.</p>}
      </div>
      <div className="card">
        <h3>Alcohol and supplements</h3>
        <p className="xs muted" style={{ margin: 0 }}>Logged as context. They help explain your Sleep and Recovery and never lower your Nutrition score.</p>
        <div className="row wrap" style={{ gap: 8, marginTop: 8 }}>
          <button className="chip select" onClick={async () => { await act('logAlcohol'); toast('Drink logged'); }}>🍷 Alcoholic drink</button>
          {['Vitamin D', 'Magnesium', 'Creatine', 'Omega-3'].map((s) => <button key={s} className="chip select" onClick={async () => { await act('logSupplement', { name: s }); toast(`${s} logged`); }}>💊 {s}</button>)}
        </div>
      </div>
      {w.logs.length > 0 && <div className="xs muted">Today: {w.logs.map((l) => `${l.ml} ml at ${clock(l.minute)}`).join(' · ')}</div>}
    </div>
  );
}
