// Health Track application service. One implementation, two hosts:
//  - the browser demo (Claude Artifact) runs it with browser storage and simulated wearables
//  - the Next.js server runs it with Supabase Postgres and real adapters (Open Wearables, Junction)
// Every method takes the signed-in user's id; storage and adapters are injected.

import { addDays, daysBetween, isoDate, round, mean, sum, uid, fmtHours, minToClock, ageFrom, weekday, clockToMin, bodyBasis } from '../engine/util.js';
import { ENGINE_VERSION, WEIGHTS, BANDS, checkinScore, sessionLoad, bandFor } from '../engine/wellness.js';
import { PRO_ROLES, SHARE, roleByCode, cleanShare, defaultShare, SESSIONS, coachAlerts, suggestSession, sampleAthletes, employerProgram, providerAlerts, samplePatients } from '../engine/pro.js';
import { predict, phaseOn, SYMPTOMS, FLOWS, cycleLengths } from '../engine/cycle.js';
import { ACTIONS, LADDER, actionById, habitState, successRate, fill } from '../engine/onething.js';
import { crfPercentile, fitnessScore, hrZones, loadMetrics, deloadSignals, buildPlan, EXERCISES, e1rm, roundToPlates, sessionVerdict } from '../engine/fitness.js';
import { MARKERS, markerByKey, parseLabText, foundationScore, SAMPLE_LAB_TEXT, markerStatus } from '../engine/foundation.js';
import { FOODS, findFood, searchFoods, matchFood, mealTotals, nutrientsFor } from '../engine/foods.js';
import { redFlag, SAFETY_RESPONSES, postCheck, buildPrompt, stubReply } from '../engine/genie.js';
import { DEVICE_CATALOG, deviceById, simulatedPeriods, simulateStrengthHistory } from '../engine/simulate.js';
import { dayFacts, planByCategory, buildCheckins, mealSlot } from './dayplan.js';
import { nutritionGoal, buildDay, groceryList, parseRequest, candidates, recipeById, RECIPES, SLOT_LABEL } from '../engine/mealplan.js';
import { caloriesBurned, energyBalance } from '../engine/burn.js';
import { DIETITIAN, cleanSettings, applyDietitian, rdAlerts, sampleMembers } from '../engine/rd.js';
import { PACES, deficitPlan, deficitSafety, dayDeficit, weekSummary, projection, calorieFloor } from '../engine/deficit.js';
import { learnedMaintenance, projectionRange, plateauCheck, trendWeights, PROTEIN_DEFICIT_G_PER_KG, WL_VERSION } from '../engine/weightloss.js';
import { stressBaseline, stressDay, stressAlert, stressBand, READINGS, STRESS_VERSION } from '../engine/stress.js';
import { sleepPressure, energyDay, energyBand, ENERGY_VERSION } from '../engine/energy.js';
import { computeCore, buildToday, mergeSources, todaysPlanned, nextTrainingDay, mealIdea, factsFor, gateFor } from './compute.js';

export const PRICING = {
  plus: { monthly: 12.99, yearly: 99.99, name: 'Health Track Plus' },
  essentials: { monthly: 9.99, yearly: 89.99, name: 'Health Track Essentials (Genie + Nutrition)' },
  trialDays: 30,
};

const DOCS = ['profile', 'days', 'history', 'train', 'cycle', 'labs', 'chat', 'memory', 'devices', 'reminders', 'mealplan', 'rd', 'care'];
const EMPTY = { days: {}, history: [], train: { sets: [], workouts: [], plan: null, tests: [], moved: [], overrides: {} }, cycle: { enabled: false, periods: [], flow: {}, symptoms: {} }, labs: { results: [], reports: [] }, chat: { messages: [], actions: [] }, memory: { goals: [], constraints: [], preferences: { tone: 'gentle' }, notes: [] }, devices: [], reminders: [], mealplan: { prefs: null, overrides: {}, notes: {}, grocery: [] }, rd: { member: null, roster: {} }, care: { links: null, coach: {}, employer: {}, provider: {}, referrals: [] } };

export function createService({ store, wearables, ai, now = () => new Date() }) {
  const today = () => isoDate(now());
  const cache = new Map();

  async function load(u) {
    const out = {};
    await Promise.all(DOCS.map(async (k) => { out[k] = (await store.get(u, k)) ?? structuredClone(EMPTY[k] ?? null); }));
    out.profile ||= null;
    out.train = { ...EMPTY.train, ...(out.train || {}) };
    out.cycle = { ...EMPTY.cycle, ...(out.cycle || {}) };
    return out;
  }
  async function save(u, key, value) {
    if (key === 'days') {
      // keep the document small: last 150 days
      const cutoff = addDays(today(), -150);
      for (const d of Object.keys(value)) if (d < cutoff) delete value[d];
    }
    if (key === 'chat') value.messages = value.messages.slice(-80);
    cache.delete(u);
    await store.set(u, key, value);
  }

  async function wearData(u, data) {
    const t = today();
    // real providers keep syncing through the day, so their data is re-read every 15 minutes
    const live = (data.devices || []).some((x) => x.connected && x.provider && x.provider !== 'simulated');
    const key = `${u}:${t}:${live ? Math.floor(now().getTime() / 900000) : ''}:${JSON.stringify(data.devices)}:${(data.cycle.periods || []).length}`;
    if (cache.get(u)?.key === key) return cache.get(u).wear;
    const per = {};
    for (const d of (data.devices || []).filter((x) => x.connected && !deviceById(x.id)?.vitals)) {
      per[d.id] = await wearables.fetch({ userId: u, seed: data.profile.seed, device: d.id, provider: d.provider || 'simulated', externalId: data.profile.wearableIds?.[d.provider] || null, phoneSource: d.phoneSource || null, from: addDays(t, -75), to: t, periods: data.profile.simPeriods || null, wakeMin: data.profile.demo ? data.profile.usualWakeMin : null });
    }
    const wear = mergeSources(per, data.devices, data.profile.sourceOverrides || {});
    wear.perDevice = per; // kept for the data report (what each device actually sends)
    wear.fetchedMin = now().getHours() * 60 + now().getMinutes(); // shown as "updated at" on the Nutrition page
    wear.live = live;
    cache.set(u, { key, wear });
    return wear;
  }

  async function ctx(u) {
    const data = await load(u);
    if (!data.profile) throw Object.assign(new Error('Finish onboarding first'), { code: 'no_profile' });
    const wear = await wearData(u, data);
    return { data, wear };
  }

  function entitlements(profile) {
    const sub = profile?.subscription || {};
    const t = today();
    const trialActive = sub.plan === 'trial' && sub.trialEnd >= t;
    const full = trialActive || sub.plan === 'plus' || profile?.orgMember;
    const ess = sub.plan === 'essentials';
    return { full, essentials: ess, train: full, cycleInsights: full, labs: full, genie: full || ess, nutrition: full || ess, trialActive, active: full || ess };
  }

  // ---------------- account and onboarding ----------------
  async function bootstrap(u) {
    const profile = await store.get(u, 'profile');
    return { profile, entitlements: entitlements(profile), today: today(), pricing: PRICING, ai: ai.available(), engineVersion: ENGINE_VERSION };
  }

  async function completeOnboarding(u, ob) {
    const t = today();
    const profile = {
      name: ob.name || 'Friend', dob: ob.dob || null, sex: ob.sex || 'prefer_not', heightCm: Number(ob.heightCm) || null,
      weightKg: ob.weightKg ? Number(ob.weightKg) : null, units: ob.units || 'metric', goals: ob.goals || [], struggles: ob.struggles || [],
      usualBedMin: ob.bedtime ? clockToMin(ob.bedtime) : 23 * 60, usualWakeMin: ob.wake ? clockToMin(ob.wake) : 7 * 60,
      sleepNeedH: ob.sleepNeedH ? Number(ob.sleepNeedH) : null, shiftWork: !!ob.shiftWork, pregnant: !!ob.pregnant,
      activityLevel: ob.activityLevel || 'moderate', workoutsPerWeek: ob.workoutsPerWeek ?? 3, usualMeals: ob.usualMeals || 3,
      mealTimes: ob.mealTimes || { breakfast: '07:30', lunch: '12:30', dinner: '19:00' }, allergies: ob.allergies || [], diet: ob.diet || 'none',
      edFlag: !!ob.edFlag, edScreenPassed: !ob.edFlag, consents: ob.consents || {}, seed: ob.seed || uid('seed'), createdAt: t,
      subscription: { plan: 'none' }, theme: 'system', weightGoal: ob.weightGoal || 'maintain', setupSkipped: Array.isArray(ob.setupSkipped) ? ob.setupSkipped.slice(0, 10) : [],
    };
    if (ob.cycle === 'yes' && ob.sex !== 'male') {
      profile.simPeriods = simulatedPeriods(profile.seed, t, 3);
      await save(u, 'cycle', { enabled: true, storage: ob.cycleStorage || 'device', lifeStage: ob.lifeStage || 'none', typicalLength: Number(ob.typicalLength) || 29, periods: profile.simPeriods.slice(-1), flow: {}, symptoms: {} });
    }
    await save(u, 'profile', profile);
    const devices = (ob.devices || []).map((id) => ({ id, name: deviceById(id)?.name || id, connected: true, provider: ob.provider || 'simulated', connectedAt: t }));
    await save(u, 'devices', devices);
    await save(u, 'memory', { goals: profile.goals.map((g) => ({ id: uid('m'), text: g })), constraints: [...profile.allergies.map((a) => ({ id: uid('m'), text: `Allergy: ${a}` })), ...(ob.injuries ? [{ id: uid('m'), text: ob.injuries }] : [])], preferences: { tone: 'gentle' }, notes: [] });
    if (ob.checkin) await checkin(u, ob.checkin);
    return bootstrap(u);
  }

  // Returning users finish or change the setup answers later (the same screens as onboarding).
  async function updateSetup(u, ob) {
    const p = await store.get(u, 'profile');
    if (!p) throw new Error('Please finish sign-up first');
    const t = today();
    const keys = ['name', 'dob', 'sex', 'units', 'goals', 'struggles', 'shiftWork', 'pregnant', 'activityLevel', 'workoutsPerWeek', 'usualMeals', 'allergies', 'diet', 'consents'];
    for (const k of keys) if (k in ob && ob[k] !== '' && ob[k] != null) p[k] = ob[k];
    if (ob.name != null) p.name = String(ob.name).trim() || p.name;
    if (ob.heightCm) p.heightCm = Number(ob.heightCm) || p.heightCm;
    if ('weightKg' in ob) p.weightKg = ob.weightKg ? Number(ob.weightKg) : null;
    if (ob.bedtime) p.usualBedMin = clockToMin(ob.bedtime);
    if (ob.wake) p.usualWakeMin = clockToMin(ob.wake);
    if (Array.isArray(ob.setupSkipped)) p.setupSkipped = ob.setupSkipped.slice(0, 10);
    if (Array.isArray(ob.devices)) {
      const old = (await store.get(u, 'devices')) || [];
      const devs = ob.devices.map((id) => old.find((d) => d.id === id) || { id, name: deviceById(id)?.name || id, connected: true, provider: 'simulated', connectedAt: t });
      await save(u, 'devices', devs);
    }
    if (ob.cycle === 'yes' && p.sex !== 'male') {
      const c = await store.get(u, 'cycle');
      if (!c?.enabled) {
        p.simPeriods = p.simPeriods || simulatedPeriods(p.seed, t, 3);
        await save(u, 'cycle', { ...(c || { flow: {}, symptoms: {} }), enabled: true, storage: ob.cycleStorage || 'device', lifeStage: ob.lifeStage || 'none', typicalLength: Number(ob.typicalLength) || 29, periods: c?.periods?.length ? c.periods : p.simPeriods.slice(-1) });
      }
    }
    await save(u, 'profile', p);
    if (Array.isArray(ob.goals) || Array.isArray(ob.allergies)) {
      const m = (await store.get(u, 'memory')) || { goals: [], constraints: [], preferences: { tone: 'gentle' }, notes: [] };
      if (Array.isArray(ob.goals)) m.goals = p.goals.map((g) => m.goals.find((x) => x.text === g) || { id: uid('m'), text: g });
      if (Array.isArray(ob.allergies)) m.constraints = [...m.constraints.filter((c) => !/^Allergy: /.test(c.text)), ...p.allergies.map((a) => ({ id: uid('m'), text: `Allergy: ${a}` }))];
      await save(u, 'memory', m);
    }
    return bootstrap(u);
  }

  async function seedDemoPersona(u) {
    const t = today();
    const seed = 'maya-demo-v1';
    const periods = simulatedPeriods(seed, t, 5);
    const profile = {
      name: 'Maya', dob: '1992-03-08', sex: 'female', heightCm: 167, weightKg: 63, units: 'metric', goals: ['Sleep better', 'More energy', 'Build strength'],
      struggles: ['I drink coffee late in the day', 'I sleep at odd times after shifts'], usualBedMin: 22 * 60 + 30, usualWakeMin: 6 * 60 + 15, sleepNeedH: 7.75,
      shiftWork: false, pregnant: false, activityLevel: 'moderate', workoutsPerWeek: 3, usualMeals: 3, mealTimes: { breakfast: '07:00', lunch: '12:30', dinner: '19:00' },
      allergies: ['Peanuts'], diet: 'none', edFlag: false, edScreenPassed: true, consents: { sleep: true, heart: true, activity: true, nutrition: true }, seed, createdAt: addDays(t, -60),
      subscription: { plan: 'trial', billing: 'yearly', trialStart: addDays(t, -9), trialEnd: addDays(t, 21) }, theme: 'system', weightGoal: 'maintain', simPeriods: periods, demo: true,
    };
    await save(u, 'profile', profile);
    await save(u, 'devices', [{ id: 'oura', name: 'Oura Ring', connected: true, provider: 'simulated', connectedAt: addDays(t, -60) }, { id: 'apple_watch', name: 'Apple Watch', connected: true, provider: 'simulated', connectedAt: addDays(t, -60) }]);
    const sh = simulateStrengthHistory({ seed, from: addDays(t, -56), to: t, scale: 0.6 });
    const plan = buildPlan('muscle', 3, 45, 'intermediate');
    await save(u, 'train', { sets: sh.sets, workouts: sh.workouts, plan, tests: [], moved: [], overrides: {} });
    // cycle: symptoms and flow for the last periods
    const flow = {}, symptoms = {};
    for (const p of periods) for (let d = p.start, i = 0; d <= p.end; d = addDays(d, 1), i++) flow[d] = [4, 4, 3, 2, 1, 1][i] ?? 1;
    const lastP = periods[periods.length - 1];
    for (let i = 0; i < 3; i++) symptoms[addDays(lastP.start, i)] = { cramps: 2 - Math.min(i, 2), fatigue: 2, headache: i === 0 ? 1 : 0, bloating: 1, breast: 0, mood: 1 };
    await save(u, 'cycle', { enabled: true, storage: 'device', lifeStage: 'none', typicalLength: 29, periods, flow, symptoms });
    // 45 days of logs and One Thing history
    const days = {}, history = [];
    const rnd = (k) => { let h = 0; for (const ch of k) h = (h * 31 + ch.charCodeAt(0)) >>> 0; return (h % 1000) / 1000; };
    const fnv = (k) => { let h = 2166136261; for (const ch of k) { h ^= ch.charCodeAt(0); h = Math.imul(h, 16777619) >>> 0; } return (h % 1000) / 1000; };
    const meals = [
      [['oatmeal-cooked', 240], ['blueberries', 80], ['greek-yogurt-plain', 120]],
      [['grain-bowl-with-chicken', 380]], [['turkey-sandwich', 220], ['apple', 150]], [['salmon-baked', 140], ['quinoa-cooked', 150], ['roasted-vegetables', 130]],
      [['pasta-cooked', 250], ['mixed-green-salad', 100]], [['chicken-curry', 250], ['white-rice-cooked', 160]], [['scrambled-eggs', 100], ['whole-wheat-toast', 60]],
    ];
    for (let i = 45; i >= 1; i--) {
      const d = addDays(t, -i);
      const r = rnd(d);
      const day = { meals: [], water: [], caffeine: [] };
      day.checkin = { energy: 2 + Math.round(r * 3), soreness: 1 + Math.round(rnd(d + 's') * 3), stress: 2 + Math.round(rnd(d + 't') * 2), mood: 3 + Math.round(r * 2), at: '06:40' };
      const rm = fnv(d + 'meals');
      const nMeals = rm < 0.12 ? 1 : rm < 0.35 ? 2 : 3;
      const times = [7 * 60 + 40, 12 * 60 + 40, 19 * 60 + 10];
      for (let m = 0; m < nMeals; m++) {
        const items = meals[(i * 3 + m) % meals.length].map(([foodId, grams]) => ({ foodId, grams: Math.round(grams * 1.08), confirmed: true }));
        const tot = mealTotals(items);
        day.meals.push({ id: uid('meal'), minute: times[m], name: ['Breakfast', 'Lunch', 'Dinner'][m], items, ...tot, confirmed: rnd(d + m) > 0.25, source: 'photo' });
      }
      if (nMeals === 3) {
        const items = [{ foodId: 'greek-yogurt-plain', grams: 170, confirmed: true }, { foodId: 'granola', grams: 45, confirmed: true }];
        day.meals.splice(2, 0, { id: uid('meal'), minute: 15 * 60 + 30, name: 'Snack', items, ...mealTotals(items), confirmed: true, source: 'photo' });
      }
      const glasses = 3 + Math.round(rnd(d + 'w') * 5);
      for (let g = 0; g < glasses; g++) day.water.push({ minute: 8 * 60 + g * 90, ml: 250 });
      day.caffeine.push({ minute: 6 * 60 + 50, mg: 95 });
      if (rnd(d + 'c') < (i <= 4 ? 0.05 : i <= 9 ? 0.85 : 0.5)) day.caffeine.push({ minute: 16 * 60, mg: 95 });
      days[d] = day;
      // One Thing history: decaf focus habit started 4 days ago
      if (i > 4) {
        const ids = ['walk-lunch', 'water-am', 'protein-bfast', 'wind-down', 'walk-lunch', 'water-am', 'veg-half'];
        const id = ids[i % ids.length];
        const o = rnd(d + 'o');
        history.push({ date: d, actionId: id, accepted: o > 0.15, outcome: o > 0.45 ? 'done' : o > 0.3 ? 'partly' : o > 0.15 ? 'skipped' : null });
      } else {
        history.push({ date: d, actionId: 'decaf-pm', accepted: true, outcome: i === 4 ? 'partly' : 'done' });
      }
    }
    // water-am graduated earlier: done 5+ of 7 for two weeks (weeks 4-5 ago)
    for (let i = 35; i >= 22; i--) {
      const d = addDays(t, -i);
      const h = history.find((x) => x.date === d);
      if (h && i % 7 !== 3) Object.assign(h, { actionId: 'water-am', accepted: true, outcome: 'done' });
    }
    // today: a morning check-in already done, breakfast logged, two glasses of water
    days[t] = {
      checkin: { energy: 3, soreness: 3, stress: 4, mood: 3, at: '06:32' },
      meals: [{ id: uid('meal'), minute: 7 * 60 + 5, name: 'Breakfast', items: [{ foodId: 'greek-yogurt-plain', grams: 170, confirmed: true }, { foodId: 'granola', grams: 40, confirmed: true }, { foodId: 'blueberries', grams: 80, confirmed: true }], confirmed: true, source: 'photo' }],
      water: [{ minute: 6 * 60 + 25, ml: 300 }, { minute: 9 * 60 + 30, ml: 250 }], caffeine: [{ minute: 6 * 60 + 50, mg: 95 }],
    };
    Object.assign(days[t].meals[0], mealTotals(days[t].meals[0].items));
    await save(u, 'days', days);
    // Weigh-ins on about 5 days in 7 over the last 45 days: a slow drift down with day-to-day water swings,
    // so weight loss v2 has a trend line and enough data to learn maintenance.
    const weightLog = [];
    for (let i = 45; i >= 1; i--) {
      const d = addDays(t, -i);
      if (fnv(d + 'kg') < 0.3) continue;
      const kg = 63.9 - (0.9 * (45 - i)) / 44 + (fnv(d + 'kgn') - 0.5) * 0.9;
      weightLog.push({ date: d, kg: Math.round(kg * 10) / 10 });
    }
    await save(u, 'profile', { ...profile, weightKg: weightLog[weightLog.length - 1].kg, weightLog });
    await save(u, 'history', history);
    const labDate = addDays(t, -49);
    const parsed = parseLabText(SAMPLE_LAB_TEXT);
    await save(u, 'labs', { results: parsed.markers.map((m) => ({ key: m.key, value: m.value, unit: m.unit, date: labDate, confirmed: true, source: 'PDF upload' })), reports: [{ id: uid('lab'), date: labDate, name: 'Sample lab report.pdf', markers: parsed.markers.length }] });
    await save(u, 'memory', {
      goals: [{ id: uid('m'), text: 'Sleep better' }, { id: uid('m'), text: 'More energy for shifts' }, { id: uid('m'), text: 'Build strength, 3 sessions a week' }],
      constraints: [{ id: uid('m'), text: 'Allergy: peanuts' }, { id: uid('m'), text: 'Mild left knee pain on deep lunges' }],
      preferences: { tone: 'gentle', units: 'metric', notes: 'Prefers morning workouts on days off' }, notes: [],
    });
    await save(u, 'chat', { messages: [], actions: [] });
    await save(u, 'reminders', []);
    return bootstrap(u);
  }

  // ---------------- Today ----------------
  async function getToday(u) {
    const { data, wear } = await ctx(u);
    const t = today();
    const td = buildToday(data, wear, t, data.history);
    const c = td.c;
    const p = data.profile;
    // Things to do today: max 4 items (information budget)
    const plan = [];
    const fluid = c.fluid;
    if (fluid < c.wt) plan.push({ time: '10:00 am', minute: 600, text: `Water: ${round((c.wt - fluid) / 1000, 1)} L to go`, kind: 'water', done: false });
    if (td.session && !td.session.rest) plan.push({ time: '6:00 pm', minute: 1080, text: `${td.session.title} · ${td.session.minutes} min`, kind: 'train', done: td.session.exercises.every((e) => e.done >= e.sets) });
    else plan.push({ time: '12:45 pm', minute: 765, text: '20-minute walk after lunch', kind: 'walk', done: false });
    if (td.oneThing) plan.push({ time: td.oneThing.moment === 'evening' ? minToClock(c.bed - 20) : td.oneThing.moment === 'meal' ? '12:30 pm' : '8:00 am', minute: 0, text: td.oneThing.title, kind: 'onething', done: td.oneThingRecord?.outcome === 'done' });
    plan.push({ time: minToClock(c.bed - 20), minute: c.bed - 20, text: 'Start wind-down', kind: 'sleep', done: false });
    const steps7 = [];
    for (let i = 6; i >= 0; i--) { const d = addDays(t, -i); steps7.push({ date: d, steps: c.asm.stepsByDate[d] ?? (i === 0 ? Math.round((c.asm.stepsByDate[addDays(t, -1)] || 4000) * Math.min(1, (now().getHours() - 6) / 14)) : null) }); }
    const idea = mealIdea(p, c.nutrition, c.en);
    const ideaTot = mealTotals(idea.items);
    const baselineNights = c.base.validNights;
    const checkinDone = !!c.checkin;
    const checkinPct = c.checkin ? Math.round((100 * ['energy', 'soreness', 'stress', 'mood'].filter((k) => c.checkin[k] != null).length) / 4) : 0;
    const hour = now().getHours();
    const nt = nextTrainingDay(data, t);
    let planDay = null;
    try { planDay = await todayMealPlan(u, data, c); } catch (e) { planDay = null; }
    const sa = await statusAt(u, c, t);
    const facts = dayFacts({ planDay,
      date: t, profile: p, day: c.day, c, session: td.session, oneThing: td.oneThing, oneThingRecord: td.oneThingRecord,
      dinnerIdea: idea.name, stepsToday: c.asm.stepsByDate[t] ?? null, nextTrain: nt ? daysBetween(t, nt) : null, proteinPerKg: data.train.plan?.proteinGPerKg,
    });
    const showCal = p.edScreenPassed && !p.edFlag;
    const burned = showCal ? burnFor(data, c, t) : null;
    return {
      burned,
      planCategories: planByCategory(facts), basedOn: addDays(t, -1),
      alerts: alertsFor(sa, c, td), checkins: logSlots(p, c, td),
      date: t, name: p.name, greeting: hour < 12 ? 'Good morning' : hour < 18 ? 'Good afternoon' : 'Good evening',
      // The status shown is the one set at the latest alert; the rings below show today so far.
      status: sa.snap.WS, band: sa.snap.WS != null ? bandFor(sa.snap.WS) : null, bands: BANDS, eligible: sa.snap.WS != null, confidence: c.conf, reason: td.reason, vsAvg: td.avg7 != null && sa.snap.WS != null ? sa.snap.WS - td.avg7 : null,
      capped: sa.snap.capped, capReason: sa.snap.capReason, cap: sa.snap.cap,
      statusUpdate: { at: sa.snap.label, early: nowMin() < sa.slots[0].min, moved: sa.snap.moved, next: sa.next?.label || null, live: sa.liveWS, alerts: sa.slots.map((x) => x.label) },
      pillars: sa.live,
      nutritionParts: { fuel: c.nut?.fuel ?? null, hydration: c.nut?.hydration ?? null },
      context: (() => {
        const chips = [];
        try { const st = stressFor(data, wear, c, t); const w = stressWord(st, c.checkin); if (w) chips.push({ key: 'mind', text: `Stress: ${w}`, to: 'mind' }); } catch (e) { /* no stress reading yet */ }
        if (c.checkin?.mood != null) chips.push({ key: 'mood', text: ['', 'Low', 'Low', 'Okay', 'Good', 'Great'][Math.round(c.checkin.mood)] || 'Okay', to: 'mind' });
        if (c.cyc.enabled && c.cyc.pred) chips.push({ key: 'cycle', text: `Day ${c.cyc.pred.CD}, ${c.cyc.phase?.label === 'estimated' ? 'estimated ' : ''}${(c.cyc.phase?.phase || '').toLowerCase()}`, to: 'cycle', day: `Day ${c.cyc.pred.CD}`, sub: `${c.cyc.phase?.label === 'estimated' ? 'Est. ' : ''}${(c.cyc.phase?.phase || '').toLowerCase()}` });
        if (data.labs.unseen) chips.push({ key: 'labs', text: 'New lab results', to: 'labs' });
        return chips;
      })(),
      targetsNote: p.targetsNote && p.targetsNote.date >= addDays(t, -1) ? p.targetsNote : null,
      oneThing: td.oneThing, oneThingRecord: td.oneThingRecord, keepDoing: td.keepDoing, habit: { focus: td.habit.focus, backOff: td.habit.backOff },
      session: td.session, plan: plan.slice(0, 4), steps7, stepTarget: c.activity?.target || 8000,
      mealIdea: { ...idea, ...ideaTot, items: idea.items.map((i) => ({ ...i, name: findFood(i.foodId)?.name })) },
      hasWearable: c.hasWearable, devices: data.devices, baselineNights, baselineActive: c.base.active,
      checkinDone, checkinPct, checkin: c.checkin,
      cycle: c.cyc.enabled && c.cyc.pred ? { day: c.cyc.pred.CD, phase: c.cyc.phase?.phase, label: c.cyc.phase?.label, next: c.cyc.pred.next } : null,
      fluid, waterTarget: c.wt, waterRange: c.wtRange, weightEstimated: c.body.weightEstimated, engineVersion: ENGINE_VERSION, evening: hour >= 17,
      entitlements: entitlements(p),
      energy: (() => { try { const st = stressFor(data, wear, c, t); const e = energyFor(data, wear, c, t, st); return e ? { now: e.now, band: e.band, goodUntilMin: e.goodUntilMin, stressPm: st.pm.value, stressAm: st.am.value, said: e.checkinEnergy ? ['', 'very low', 'low', 'okay', 'good', 'great'][e.checkinEnergy] : null } : null; } catch (err) { return null; } })(),
    };
  }

  // ---------------- Wellness Status alerts (Ram, 5 Dec) ----------------
  // The status changes only at four alerts: 6 AM (after waking and sleep sync), 12 PM, 5 PM and 9 PM
  // (9 PM moves earlier so it never lands within 90 minutes of bedtime). Logs between alerts fill the
  // pillar rings as "today so far"; the status itself waits for the next alert.
  function alertSlots(c) {
    const wake = c.night?.bedEndMin;
    const am = Math.max(360, wake != null && wake < 720 ? wake + 10 : 360);
    let bed = c.bed;
    if (bed < 720) bed += 1440;
    const eve = Math.max(18 * 60, Math.min(21 * 60, bed - 90));
    return [
      { id: 'am', min: am, label: alertLabel(am) },
      { id: 'noon', min: 720, label: '12 PM' },
      { id: 'pm', min: 1020, label: '5 PM' },
      { id: 'eve', min: eve, label: alertLabel(eve) },
    ];
  }
  function pillarsOf(c) {
    return {
      sleep: c.sleep ? Math.round(c.sleep.score) : null, recovery: c.recovery ? Math.round(c.recovery.score) : null,
      activity: c.activity ? Math.round(c.activity.score) : null, nutrition: c.nut ? Math.round(c.nut.score) : null,
    };
  }
  const PILLAR_NAME = { sleep: 'Sleep', recovery: 'Recovery', activity: 'Activity', nutrition: 'Nutrition' };
  function movedLine(prev, snap, c) {
    if (!prev) {
      if (snap.WS == null) return 'Check in to get your status. Three taps is enough.';
      if (snap.slot !== 'am') return 'Set from last night\'s sleep, your recovery and everything logged so far today.';
      return c.checkin ? 'Last night\'s sleep, your recovery and your check-in set this morning\'s status.' : 'Last night\'s sleep and your recovery set this morning\'s status.';
    }
    if (prev.WS == null && snap.WS != null) return 'Your check-in gave you a status for today.';
    const ch = Object.keys(snap.pillars).map((k) => ({ k, d: (snap.pillars[k] ?? 0) - (prev.pillars?.[k] ?? 0) })).filter((x) => Math.abs(x.d) >= 3).sort((a, b) => Math.abs(b.d) - Math.abs(a.d));
    const names = ch.slice(0, 2).map((x) => PILLAR_NAME[x.k]);
    const who = names.length === 2 ? `${names[0]} and ${names[1]}` : names[0];
    const dWS = (snap.WS ?? 0) - (prev.WS ?? 0);
    if (!who && dWS === 0) return `No change since ${prev.label}.`;
    if (snap.band && snap.band !== prev.band) return `${who || 'Today so far'} moved you to ${snap.band}.`;
    return `${who || 'Today so far'} moved you ${dWS >= 0 ? 'up' : 'down'} ${Math.abs(dWS)} since ${prev.label}.`;
  }
  async function statusAt(u, c, t) {
    const slots = alertSlots(c);
    const nm = nowMin();
    const cur = [...slots].reverse().find((s) => s.min <= nm) || slots[0];
    // Before the first alert, the morning status stands in for it, so the next one is noon.
    const next = slots.find((s) => s.min > nm && s.id !== cur.id) || null;
    const days = (await store.get(u, 'days')) || {};
    const rec = (days[t] ||= {});
    const log = rec.statusLog || [];
    let snap = log[log.length - 1];
    const live = pillarsOf(c);
    // The morning alert waits for the check-in and for sleep to sync, so both can still change it.
    const morningRedo = snap && snap.slot === 'am' && cur.id === 'am' && ((!snap.checkin && !!c.checkin) || (!snap.slept && !!c.night) || snap.illness !== c.illness);
    if (!snap || snap.slot !== cur.id || morningRedo || (snap.WS == null && c.fused.WS != null)) {
      const prev = morningRedo ? log[log.length - 2] : snap;
      const WS = c.fused.WS;
      const fresh = { slot: cur.id, label: cur.label, WS, band: WS != null ? bandFor(WS).name : null, pillars: live, checkin: !!c.checkin, slept: !!c.night, illness: c.illness, capped: c.fused.capped, capReason: c.fused.capReason, cap: c.fused.CAP };
      fresh.moved = movedLine(prev && prev.slot !== cur.id ? prev : (morningRedo ? null : prev), fresh, c);
      rec.statusLog = [...log.filter((x) => x.slot !== cur.id), fresh];
      await save(u, 'days', days);
      snap = fresh;
    }
    return { snap, cur, next, live, liveWS: c.fused.WS, slots };
  }

  // Alerts: the four times a day the status is recalculated, each with what moved it and one way to adjust.
  function alertsFor(sa, c, td) {
    const days = c.day.statusLog || [];
    const nm = nowMin();
    const low = Object.entries(sa.live).filter(([, v]) => v != null).sort((a, b) => a[1] - b[1])[0];
    const TIP = {
      sleep: 'Protect tonight: start winding down 30 minutes earlier.',
      recovery: 'Keep training easy today and take a short breathing break.',
      activity: 'A 15-minute walk after your next meal closes the gap.',
      nutrition: 'Log your next meal and have a glass of water with it.',
    };
    return sa.slots.map((x) => {
      const snap = x.id === sa.snap.slot ? sa.snap : (c.day.statusLog || []).find((y) => y.slot === x.id);
      const state = x.id === sa.cur.id ? 'now' : x.min < nm ? 'past' : 'upcoming';
      return {
        id: x.id, label: x.label, state,
        status: snap?.WS ?? null, band: snap?.band ?? null,
        moved: state === 'upcoming' ? `Recalculates from everything you log before ${x.label}.` : snap?.moved || 'No update was made at this time.',
        tip: state === 'now' && low ? TIP[low[0]] : null,
      };
    });
  }
  // Check-ins: four cards (Fuel, Hydration, Training & Activity, Sleep & Rest), each with times the member can
  // edit. Logging only; meal ideas live in the Plan. Anything can also be logged at any time from + Log.
  const hhmm = (m) => `${String(Math.floor(m / 60) % 24).padStart(2, '0')}:${String(Math.round(m) % 60).padStart(2, '0')}`;
  const anyClock = (v) => { const m = /^(\d{1,2}):(\d{2})\s*(am|pm)?/i.exec(String(v || '')); if (!m) return null; let h = Number(m[1]) % (m[3] ? 12 : 24); if (m[3] && m[3].toLowerCase() === 'pm') h += 12; return h * 60 + Number(m[2]); };
  const CHECKIN_TIMES = { feel: null, snack: '15:30', water: ['10:00', '15:00'], workout: '18:00', nap: '14:00' };
  function logSlots(p, c, td) {
    const mt = { breakfast: '07:30', lunch: '12:30', dinner: '19:00', ...(p.mealTimes || {}) };
    const ct = { ...CHECKIN_TIMES, ...(p.checkinTimes || {}) };
    ct.feel ||= hhmm(alertSlots(c)[0].min);
    const meals = c.day.meals || [];
    const nm = nowMin();
    const mealOf = (name) => meals.find((m) => mealSlotOf(m) === name);
    const hasMeal = (name) => !!mealOf(name);
    const water = c.day.water || [];
    const inWin = (at) => water.find((w) => w.minute >= clockToMin(at) - 90 && w.minute <= clockToMin(at) + 120);
    const caf = c.day.caffeine || [];
    const sess = td.session;
    const trained = c.asm.workouts.some((w) => w.date === c.date);
    const naps = c.day.naps || [];
    const slot = (x) => { const min = clockToMin(x.at); return { ...x, min, time: alertLabel(min), logged: x.loggedMin != null ? alertLabel(x.loggedMin) : null, due: !x.done && !x.optional && min <= nm + 30 }; };
    const fuel = ['breakfast', 'lunch', 'snack', 'dinner'].map((k) => slot({ id: k, field: k === 'snack' ? 'checkin.snack' : `meal.${k}`, label: k[0].toUpperCase() + k.slice(1), at: k === 'snack' ? ct.snack : mt[k], kind: 'meal', done: hasMeal(k[0].toUpperCase() + k.slice(1)), loggedMin: mealOf(k[0].toUpperCase() + k.slice(1))?.minute, optional: k === 'snack' }));
    const hyd = ct.water.map((at, i) => slot({ id: `water${i}`, field: `checkin.water.${i}`, label: i === 0 ? 'Morning drinks' : 'Afternoon drinks', at, kind: 'drink', done: !!inWin(at), loggedMin: inWin(at)?.minute }));
    const train = [slot({ id: 'workout', field: 'checkin.workout', label: sess && !sess.rest ? sess.title : 'Movement or workout', at: ct.workout, kind: 'workout', done: trained || !!sess?.exercises?.length && sess.exercises.every((e) => e.done >= e.sets), optional: !sess || sess.rest })];
    const rest = [
      slot({ id: 'feel', field: 'checkin.feel', label: 'Morning check-in', at: ct.feel, kind: 'feel', done: !!c.checkin, loggedMin: anyClock(c.checkin?.at) }),
      slot({ id: 'nap', field: 'checkin.nap', label: 'Afternoon nap', at: ct.nap, kind: 'nap', done: naps.length > 0, loggedMin: naps[0]?.minute, optional: true }),
    ];
    const sum = (arr) => ({ done: arr.filter((x) => x.done).length, total: arr.filter((x) => !x.optional || x.done).length, due: arr.filter((x) => x.due).length });
    const groups = [
      { id: 'fuel', name: 'Fuel', icon: 'leaf', color: 'var(--amber)', tint: 'var(--tint-amber)', slots: fuel, note: `${meals.length} meal${meals.length === 1 ? '' : 's'} logged today`, ...sum(fuel) },
      { id: 'hydration', name: 'Hydration', icon: 'drop', color: 'var(--blue)', tint: 'var(--tint-blue)', slots: hyd, water: { ml: c.fluid, target: c.wt }, caffeine: caf.length, alcohol: c.day.alcohol || 0, note: `${(c.fluid / 1000).toFixed(1)} of ${(c.wt / 1000).toFixed(1)} L water${caf.length ? ` · ${caf.length} caffeine` : ''}`, ...sum(hyd) },
      { id: 'training', name: 'Training & Activity', icon: 'dumbbell', color: 'var(--green)', tint: 'var(--tint-green)', slots: train, steps: c.asm.stepsByDate[c.date] ?? null, note: c.asm.stepsByDate[c.date] != null ? `${c.asm.stepsByDate[c.date].toLocaleString('en-US')} steps so far` : 'Steps arrive from your device', ...sum(train) },
      { id: 'rest', name: 'Sleep & Rest', icon: 'moon', color: 'var(--sleep)', tint: 'var(--tint-sleep)', slots: rest, note: c.night?.tstH ? `Last night ${Math.floor(c.night.tstH)} h ${Math.round((c.night.tstH % 1) * 60)} m${naps.length ? ` · nap ${naps.reduce((a, n) => a + n.minutes, 0)} min` : ''}` : 'Log how you slept in the morning check-in', ...sum(rest) },
    ];
    return {
      groups,
      due: groups.reduce((a, g) => a + g.due, 0),
      // kept for older screens
      feel: { done: !!c.checkin, label: 'How you feel' },
      water: { ml: c.fluid, target: c.wt, logs: water.length },
      slots: [...fuel, ...train],
    };
  }
  async function setCheckinTime(u, { field, at }) {
    if (!/^\d{2}:\d{2}$/.test(at || '')) throw new Error('Pick a time');
    const p = await store.get(u, 'profile');
    const [kind, key, idx] = String(field).split('.');
    if (kind === 'meal' && ['breakfast', 'lunch', 'dinner'].includes(key)) p.mealTimes = { breakfast: '07:30', lunch: '12:30', dinner: '19:00', ...(p.mealTimes || {}), [key]: at };
    else if (kind === 'checkin' && key in CHECKIN_TIMES) {
      const ct = { ...CHECKIN_TIMES, ...(p.checkinTimes || {}) };
      if (key === 'water') { const w = [...ct.water]; w[Number(idx) || 0] = at; ct.water = w; } else ct[key] = at;
      p.checkinTimes = ct;
    } else throw new Error('Unknown check-in');
    await save(u, 'profile', p);
    return { ok: true };
  }
  async function logNap(u, { minutes = 20 }) { await mutateDay(u, today(), (d) => { (d.naps ||= []).push({ minute: nowMin(), minutes: Math.max(5, Math.min(180, Number(minutes) || 20)) }); }); return { ok: true }; }

  function stressWord(st, checkin) {
    const v = st?.day ?? st?.pm?.value ?? st?.am?.value;
    if (v != null) return stressBand(v)?.name || null;
    if (checkin?.stress != null) return ['At rest', 'At rest', 'Low', 'Medium', 'High', 'High'][Math.round(checkin.stress)] || null;
    return null;
  }
  const trendWord = (now, normal, tol) => (now == null || normal == null ? null : now - normal > tol ? 'Higher' : normal - now > tol ? 'Lower' : 'Usual');

  // ---------------- Progress: the Trackers board (6 area cards) ----------------
  async function trackers(u) {
    const { data, wear } = await ctx(u);
    const t = today();
    const p = data.profile;
    const c = computeCore(data, wear, t);
    const hist = [];
    for (let i = 6; i >= 1; i--) hist.push(computeCore(data, wear, addDays(t, -i)));
    hist.push(c);
    const ser = (fn) => hist.map((h) => { const v = fn(h); return v == null ? null : Math.round(v); });
    const avg = (arr) => { const v = arr.slice(0, -1).filter((x) => x != null); return v.length ? mean(v) : null; };
    const card = (key, score, series, rest) => ({ key, score, band: score != null ? bandFor(score).name : null, trend: trendWord(score, avg(series), 5), series, ...rest });
    const sleepS = ser((h) => h.sleep?.score);
    const recS = ser((h) => h.recovery?.score);
    const actS = ser((h) => h.activity?.score);
    const nutS = ser((h) => h.nut?.score);
    const gap = c.sleep ? Math.round((c.sleep.t - c.N.N) * 60) : null;
    const wl = trendWeights(p.weightLog || []);
    const wNow = wl.length ? wl[wl.length - 1] : null;
    const w28 = wl.find((x) => x.date >= addDays(t, -28));
    const lastWeigh = (p.weightLog || []).slice(-1)[0] || null;
    const st = (() => { try { return stressFor(data, wear, c, t); } catch (e) { return null; } })();
    const en = (() => { try { return energyFor(data, wear, c, t, st); } catch (e) { return null; } })();
    const mindWord = stressWord(st, c.checkin);
    const said = c.checkin?.energy != null ? ['', 'very low', 'low', 'okay', 'good', 'great'][Math.round(c.checkin.energy)] : null;
    const scored = [
      card('sleep', c.sleep ? Math.round(c.sleep.score) : null, sleepS, {
        source: c.night ? (c.night.source === 'manual' ? 'Entered by you' : 'Synced') : 'Not yet',
        sentence: gap == null ? 'Building. Wear your device to bed or add last night in your check-in.' : Math.abs(gap) < 15 ? `${fmtHours(c.sleep.t)}, right on your need` : gap < 0 ? `${fmtHours(c.sleep.t)}, ${Math.abs(gap)} min under your need` : `${fmtHours(c.sleep.t)}, ${gap} min over your need`,
        to: 'sleep',
      }),
      card('recovery', c.recovery ? Math.round(c.recovery.score) : null, recS, {
        source: c.recovery?.mode === 'wearable' ? 'Synced' : c.recovery ? 'Entered by you' : 'Not yet',
        sentence: !c.recovery ? 'Building. Do your morning check-in.' : c.recovery.z != null ? `HRV ${c.recovery.z <= -0.5 ? 'below' : c.recovery.z >= 0.5 ? 'above' : 'close to'} your usual${c.recovery.adjusted ? ', adjusted for your cycle' : ''}` : 'From your check-in until your normal is learned',
        to: 'recovery', action: !c.checkin ? { label: 'Check in', sheet: 'checkin' } : null,
      }),
      card('activity', c.activity ? Math.round(c.activity.score) : null, actS, {
        source: c.hasWearable || Object.keys(c.asm.stepsByDate).length ? 'Synced' : 'Entered by you',
        sentence: c.activity ? `${c.activity.mvpa7} of 150 active minutes this week` : 'Building. Steps and workouts fill this in.',
        weight: wNow ? { trendKg: round(wNow.trend, 1), change28: w28 ? round(wNow.trend - w28.trend, 1) : null, last: lastWeigh?.date, units: p.units || 'metric' } : null,
        to: 'activity', action: !lastWeigh || daysBetween(lastWeigh.date, t) > 6 ? { label: 'Log weight', sheet: 'weight' } : null,
      }),
      // Nutrition fills through the day, so it shows "So far" instead of a band, and no trend against full days.
      card('nutrition', c.nut ? Math.round(c.nut.score) : null, nutS, {
        band: c.nut ? 'So far' : null, trend: null,
        source: (c.day.meals || []).length || (c.day.water || []).length ? 'Logging today' : 'Not yet',
        sentence: c.nut ? `Fuel ${c.nut.fuel ?? '--'} · Water ${round(c.fluid / 1000, 1)} of ${round(c.wt / 1000, 1)} L` : 'Building. Log a meal or a glass of water.',
        water: { ml: c.fluid, target: c.wt },
        to: 'nutrition', action: !(c.day.meals || []).length ? { label: 'Log a meal', to: 'food' } : null,
      }),
    ];
    const cyc = c.cyc.enabled && c.cyc.pred ? c.cyc : null;
    const context = [
      { key: 'mind', word: mindWord || 'Building', source: c.hasWearable ? 'Synced' : c.checkin ? 'Entered by you' : 'Not yet',
        sentence: [en ? `Energy ${en.now} now` : null, said ? `You said: ${said} this morning` : null].filter(Boolean).join('. ') || 'Your check-in sets this until a wearable is connected.',
        series: (() => { try { const out = []; for (const h of hist) { const s = stressFor(data, wear, h, h.date); out.push(s.day ?? null); } return out; } catch (e) { return []; } })(),
        to: 'mind' },
    ];
    if (cyc) context.push({ key: 'cycle', word: `Day ${cyc.pred.CD}`, source: 'Entered by you', sentence: `${cyc.phase?.label === 'estimated' ? 'Estimated ' : ''}${(cyc.phase?.phase || '').toLowerCase()}${cyc.phase?.phase === 'Luteal' ? ': lower HRV is expected' : ''}`.replace(/^./, (x) => x.toUpperCase()), to: 'cycle' });
    const add = [];
    if (!cyc && p.sex !== 'male') add.push({ key: 'cycle', label: 'Add cycle tracking', to: 'cycle' });
    return { scored, context, add, status: c.fused.WS };
  }

  // ---------------- Progress tab: trends, comparisons and a forecast ----------------
  // Different from a tracker's own screen: weekly or monthly averages against the previous period, your own
  // normal (60 days) and, where good reference data exists, typical ranges for your age and sex.
  function linFit(ys) {
    const pts = ys.map((y, i) => [i, y]).filter(([, y]) => y != null);
    if (pts.length < 5) return null;
    const n = pts.length, mx = mean(pts.map((p) => p[0])), my = mean(pts.map((p) => p[1]));
    const sxx = sum(pts.map(([x]) => (x - mx) ** 2)) || 1;
    const slope = sum(pts.map(([x, y]) => (x - mx) * (y - my))) / sxx;
    const resid = Math.sqrt(mean(pts.map(([x, y]) => (y - (my + slope * (x - mx))) ** 2)));
    return { slope, at: (x) => my + slope * (x - mx), resid, n };
  }
  async function progressView(u, { period = 'week' } = {}) {
    const { data, wear } = await ctx(u);
    const t = today();
    const p = data.profile;
    const N = period === 'month' ? 30 : 7;
    const age = ageFrom(p.dob, t);
    const sex = p.sex;
    const span = Math.max(2 * N, 60);
    const cores = [];
    for (let i = span - 1; i >= 0; i--) cores.push(computeCore(data, wear, addDays(t, -i)));
    const cur = cores.slice(-N), prev = cores.slice(-2 * N, -N), base = cores.slice(0, -N);
    const avg = (arr, fn) => { const v = arr.map(fn).filter((x) => x != null && Number.isFinite(x)); return v.length ? mean(v) : null; };
    const night = (c) => c.night;
    const r1 = (v, d = 0) => (v == null ? null : round(v, d));
    const trend = (a, b, tol) => trendWord(a, b, tol);
    const row = (key, fn, tol) => {
      const series = cur.map((c) => { const v = fn(c); return v == null ? null : Math.round(v); });
      const a = avg(cur, fn), b = avg(prev, fn), n = avg(base, fn);
      return { key, series, avg: r1(a), prevAvg: r1(b), normal: r1(n), vsPrev: trend(a, b, 3), vsNormal: trend(a, n, 3) };
    };
    const steps = (c) => c.asm.stepsByDate[c.date] ?? null;
    const metrics = {
      sleep: { label: 'Sleep a night', unit: 'h', now: r1(avg(cur, (c) => night(c)?.tstH), 1), normal: r1(avg(base, (c) => night(c)?.tstH), 1),
        typical: age >= 65 ? '7 to 8 h at 65 and over' : age < 18 ? '8 to 10 h for teens' : '7 to 9 h for adults', ref: 'National Sleep Foundation and AASM' },
      recovery: { label: 'Resting heart rate', unit: 'bpm', now: r1(avg(cur, (c) => night(c)?.rhr)), normal: r1(avg(base, (c) => night(c)?.rhr)),
        typical: '60 to 100 bpm for adults; fitter people often sit lower', ref: 'American Heart Association',
        extra: { label: 'HRV', unit: 'ms', now: r1(avg(cur, (c) => night(c)?.hrv)), normal: r1(avg(base, (c) => night(c)?.hrv)), typical: 'No reliable range by age and sex for wearables, so we compare with your own normal only' } },
      activity: { label: 'Steps a day', unit: '', now: r1(avg(cur, steps)), normal: r1(avg(base, steps)),
        typical: age >= 60 ? '6,000 to 8,000 a day at 60 and over' : '8,000 to 10,000 a day under 60', ref: 'Paluch et al., Lancet Public Health 2022',
        extra: { label: 'Active minutes a week', unit: 'min', now: cur[cur.length - 1].activity?.mvpa7 ?? null, typical: '150 or more (WHO)' } },
      nutrition: { label: 'Protein a day', unit: 'g', now: r1(avg(cur.slice(0, -1), (c) => (c.day.meals || []).length ? sum(c.day.meals.map((m) => m.protein || 0)) : null)), normal: r1(avg(base, (c) => (c.day.meals || []).length ? sum(c.day.meals.map((m) => m.protein || 0)) : null)),
        typical: `${Math.round(0.8 * (p.weightKg || 70))} g minimum for your weight (0.8 g per kg)`, ref: 'US Dietary Reference Intakes',
        extra: { label: 'Water a day', unit: 'L', now: r1(avg(cur.slice(0, -1), (c) => (c.day.water || []).length ? c.fluid / 1000 : null), 1), typical: `${round(cores[cores.length - 1].wt / 1000, 1)} L target for you` } },
    };
    const vo2 = avg(cores.slice(-30), (c) => night(c)?.vo2max);
    if (vo2) metrics.activity.fitness = { vo2: round(vo2, 1), percentile: crfPercentile(vo2, age, sex), typical: `Compared with ${sex === 'male' ? 'men' : sex === 'female' ? 'women' : 'people'} your age (FRIEND registry)` };
    const trackers = [
      { ...row('sleep', (c) => c.sleep?.score), metric: metrics.sleep },
      { ...row('recovery', (c) => c.recovery?.score), metric: metrics.recovery },
      { ...row('activity', (c) => c.activity?.score), metric: metrics.activity },
      { ...row('nutrition', (c) => c.nut?.score), metric: metrics.nutrition },
    ];
    const status = row('status', (c) => c.fused.WS);
    // Forecast: a straight line through the last 30 days, with a range from how much days usually vary.
    const last30 = cores.slice(-30);
    const fs = linFit(last30.map((c) => c.fused.WS));
    const fr = linFit(last30.map((c) => night(c)?.rhr ?? null));
    const wl = trendWeights(p.weightLog || []).filter((x) => x.date >= addDays(t, -42));
    const fw = wl.length >= 5 ? (() => { const a = wl[0], b = wl[wl.length - 1]; const days = Math.max(1, daysBetween(a.date, b.date)); return { now: round(b.trend, 1), next: round(b.trend + ((b.trend - a.trend) / days) * 30, 1) }; })() : null;
    const clamp100 = (v) => Math.max(0, Math.min(100, v));
    const forecast = {
      status: fs ? { now: Math.round(fs.at(29)), next: Math.round(clamp100(fs.at(44))), low: Math.round(clamp100(fs.at(44) - fs.resid)), high: Math.round(clamp100(fs.at(44) + fs.resid)), dir: fs.slope > 0.05 ? 'up' : fs.slope < -0.05 ? 'down' : 'steady' } : null,
      rhr: fr ? { now: round(fr.at(29)), next: round(fr.at(59)) } : null,
      weight: fw, units: p.units || 'metric',
    };
    const st = cur.map((c) => { try { return stressFor(data, wear, c, c.date).day; } catch (e) { return null; } });
    const stressAvg = mean(st.filter((x) => x != null));
    return {
      period, days: N, age, sex, status, trackers, forecast,
      mind: { avg: Number.isFinite(stressAvg) ? Math.round(stressAvg) : null, word: Number.isFinite(stressAvg) ? stressBand(stressAvg)?.name : null, highDays: st.filter((x) => x != null && x > 75).length },
      cycle: data.cycle.enabled ? { lengths: cycleLengths(data.cycle.periods || []).filter((x) => x.valid).map((x) => x.len).slice(-3) } : null,
      notes: {
        ethnicity: 'We do not adjust for ethnicity yet: the reference data for these measures is not reliable enough across groups.',
        forecast: 'A forecast is an estimate from your last 30 days if nothing changes. It is not a prediction of your health or medical advice.',
      },
    };
  }

  // ---------------- Activity & Fitness area screen ----------------
  async function activityDetail(u) {
    const { data, wear } = await ctx(u);
    const t = today();
    const p = data.profile;
    const c = computeCore(data, wear, t);
    const steps14 = [];
    for (let i = 13; i >= 0; i--) { const d = addDays(t, -i); steps14.push({ date: d, steps: c.asm.stepsByDate[d] ?? null }); }
    const wl = trendWeights(p.weightLog || []);
    const recent = wl.filter((x) => x.date >= addDays(t, -60));
    const wNow = wl.length ? wl[wl.length - 1] : null;
    const w28 = wl.find((x) => x.date >= addDays(t, -28));
    const fit = data.train.plan || c.asm.workouts.length ? fitnessScore({ profile: p, today: t, nights: c.asm.nights, workouts: c.asm.workouts, sets: data.train.sets, tests: data.train.tests }) : null;
    return {
      score: c.activity ? Math.round(c.activity.score) : null, band: c.activity ? bandFor(c.activity.score).name : null,
      steps: c.activity?.steps ?? null, stepTarget: c.activity?.target || 8000, mvpa7: c.activity?.mvpa7 ?? 0, strength: c.activity?.strengthSessions ?? 0,
      steps14, fitness: fit ? { FS: fit.FS, confidence: fit.confidence } : null,
      weight: { log: recent, trendKg: wNow ? round(wNow.trend, 1) : null, change28: wNow && w28 ? round(wNow.trend - w28.trend, 1) : null, goal: p.weightGoal || 'maintain', units: p.units || 'metric', logged: wl.length > 0 },
      targetsNote: p.targetsNote && p.targetsNote.date >= addDays(t, -1) ? p.targetsNote : null,
      entitlements: entitlements(p),
    };
  }

  // ---------------- Care: Biomarker Foundation, Longevity, Vitals ----------------
  function simulatedVitals(seed, kind, t) {
    const out = [];
    let h = 0;
    for (const ch of `${seed}:${kind}`) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
    const r = () => { h = (h * 1664525 + 1013904223) >>> 0; return h / 4294967296; };
    const base = kind === 'bp' ? [114 + r() * 12, 72 + r() * 8] : [88 + r() * 10];
    for (let i = 29; i >= 0; i--) {
      const d = addDays(t, -i);
      if (kind === 'bp') out.push({ date: d, sys: Math.round(base[0] + (r() - 0.5) * 12), dia: Math.round(base[1] + (r() - 0.5) * 8) });
      else out.push({ date: d, avg: Math.round(base[0] + (r() - 0.5) * 10), tir: Math.round(88 + r() * 10) });
    }
    return out;
  }
  function vitalCard(points, key, tol) {
    const vals = points.map((x) => x[key]);
    const normal = mean(vals.slice(0, -7));
    const sd = Math.sqrt(mean(vals.slice(0, -7).map((v) => (v - normal) ** 2))) || 1;
    const now = mean(vals.slice(-7));
    return { now: Math.round(now), normal: Math.round(normal), trend: trendWord(now, normal, tol), discuss: Math.abs(now - normal) > 2.5 * sd };
  }

  async function care(u) {
    const { data, wear } = await ctx(u);
    const t = today();
    const p = data.profile;
    const c = computeCore(data, wear, t);
    const ent = entitlements(p);
    const fs = foundationScore(data.labs.results || [], t);
    // Long view: the same stored values as Recovery and Activity, over months instead of days.
    const nights = c.asm.nights.filter((n) => n.rhr || n.hrv || n.vo2max);
    const weekly = [];
    for (let w = 9; w >= 0; w--) {
      const from = addDays(t, -7 * w - 6), to = addDays(t, -7 * w);
      const ns = nights.filter((n) => n.date >= from && n.date <= to);
      const m = (k) => { const v = ns.map((n) => n[k]).filter((x) => x != null); return v.length ? round(mean(v), 1) : null; };
      weekly.push({ week: from, rhr: m('rhr'), hrv: m('hrv'), vo2: m('vo2max') });
    }
    const metric = (k, tol, unit, name) => {
      const v = weekly.map((x) => x[k]);
      const have = v.filter((x) => x != null);
      if (have.length < 3) return { key: k, name, unit, building: true };
      const recent = mean(v.slice(-4).filter((x) => x != null));
      const earlier = mean(v.slice(0, -4).filter((x) => x != null));
      return { key: k, name, unit, now: round(recent, 1), normal: round(earlier, 1), trend: trendWord(recent, earlier, tol), series: v };
    };
    const longView = c.hasWearable
      ? { building: false, metrics: [metric('rhr', 1.5, 'bpm', 'Resting heart rate'), metric('hrv', 3, 'ms', 'HRV'), metric('vo2', 0.8, '', 'VO2max')], weeks: weekly.length }
      : { building: true };
    let weight = null;
    try {
      const d = await deficit(u);
      const wl = trendWeights(p.weightLog || []);
      const wNow = wl.length ? wl[wl.length - 1] : null;
      weight = {
        goal: p.weightGoal || 'maintain', enabled: !!d.enabled, hidden: !!d.hidden, paused: !!d.paused,
        trendKg: wNow ? round(wNow.trend, 1) : null, change28: d.v2?.change28 ?? null, targetKg: p.targetWeightKg || null,
        target: d.eff?.target ?? null, daily: d.eff?.daily ?? null, maintenance: d.v2?.maintenance ?? null, learned: !!d.v2?.learned,
        left: d.today?.left ?? null, trend: (d.v2?.trend || []).map((x) => ({ date: x.date, kg: x.kg, trend: x.trend })), units: p.units || 'metric',
      };
    } catch (e) { weight = null; }
    const vit = (data.devices || []).filter((x) => x.connected && deviceById(x.id)?.vitals);
    const has = (k) => vit.some((x) => deviceById(x.id).vitals === k);
    const bp = has('bp') ? simulatedVitals(p.seed || u, 'bp', t) : null;
    const gl = has('glucose') ? simulatedVitals(p.seed || u, 'glucose', t) : null;
    const vitals = {
      bp: bp ? { ...vitalCard(bp, 'sys', 4), dia: vitalCard(bp, 'dia', 3), points: bp, source: vit.find((x) => deviceById(x.id).vitals === 'bp')?.name } : null,
      glucose: gl ? { ...vitalCard(gl, 'avg', 4), tir: gl[gl.length - 1].tir, points: gl, source: vit.find((x) => deviceById(x.id).vitals === 'glucose')?.name } : null,
    };
    let rd = null;
    try { const r = await myDietitian(u); rd = r?.dietitian ? { name: r.dietitian.name, nextVisit: r.nextVisit || null } : null; } catch (e) { rd = null; }
    const labsDoc = (await store.get(u, 'labs')) || {};
    return {
      foundation: { score: fs.score, testDate: fs.testDate, markers: fs.panelCoverage, worth: (fs.rows || []).filter((r) => r.status === 'Worth a look').length, top: (fs.rows || []).map((r) => ({ key: r.key, name: r.name, status: r.status })), isNew: !!labsDoc.unseen },
      checkupList: MARKERS.map((m) => m.name),
      longView, weight, vitals, dietitian: rd, entitlements: ent, hasWearable: c.hasWearable,
    };
  }
  async function markLabsSeen(u) {
    const lb = await store.get(u, 'labs');
    if (lb?.unseen) { lb.unseen = false; await save(u, 'labs', lb); }
    return { ok: true };
  }

  async function checkin(u, ci) {
    const days = (await store.get(u, 'days')) || {};
    const t = ci.date || today();
    days[t] = days[t] || {};
    days[t].checkin = { ...(days[t].checkin || {}), ...ci, at: minToClock(now().getHours() * 60 + now().getMinutes()) };
    delete days[t].checkin.date;
    await save(u, 'days', days);
    return { ok: true };
  }

  async function oneThingRespond(u, { actionId, choice }) {
    const h = (await store.get(u, 'history')) || [];
    const t = today();
    let rec = h.find((r) => r.date === t);
    if (!rec) { rec = { date: t, actionId }; h.push(rec); }
    rec.actionId = actionId;
    rec.accepted = choice === 'accept' || choice === 'smaller';
    rec.smaller = choice === 'smaller';
    await save(u, 'history', h);
    return { ok: true };
  }

  async function oneThingOutcome(u, { actionId, outcome, why }) {
    const h = (await store.get(u, 'history')) || [];
    const t = today();
    let rec = h.find((r) => r.date === t);
    if (!rec) { rec = { date: t, actionId, accepted: true }; h.push(rec); }
    rec.outcome = outcome;
    if (why) rec.why = why;
    await save(u, 'history', h);
    const hs = habitState(h, t);
    return { ok: true, backOff: hs.backOff, successRate: round(successRate(h, actionId), 2) };
  }

  // ---------------- logging ----------------
  async function mutateDay(u, date, fn) {
    const days = (await store.get(u, 'days')) || {};
    days[date] = days[date] || {};
    fn(days[date]);
    await save(u, 'days', days);
    return days[date];
  }
  const nowMin = () => now().getHours() * 60 + now().getMinutes();

  async function logMeal(u, meal) {
    const t = meal.date || today();
    const items = meal.items.map((i) => (i.custom ? customItem(i, !!meal.confirmed) : { foodId: i.foodId, grams: Number(i.grams), gramsLow: i.gramsLow, gramsHigh: i.gramsHigh, confidence: i.confidence, confirmed: !!meal.confirmed }));
    if (!items.length) throw new Error('Add at least one item to log.');
    const tot = mealTotals(items);
    // Plate photos and menu items without printed calories are estimates; the Nutrition page counts them.
    const estimate = meal.source === 'photo' || meal.source === 'voice' || items.some((i) => i.estimate);
    const rec = { id: uid('meal'), minute: meal.minute ?? nowMin(), name: meal.name || mealName(nowMin()), items, ...tot, confirmed: !!meal.confirmed, source: meal.source || 'manual', ...(estimate ? { estimate: true } : {}), ...(meal.slot ? { slot: meal.slot } : {}) };
    await mutateDay(u, t, (d) => { (d.meals ||= []).push(rec); });
    if (meal.saveAsUsual) {
      const p = await store.get(u, 'profile');
      p.savedMeals = [...(p.savedMeals || []).slice(-5), { name: rec.name + ' (usual)', items: items.map(({ foodId, grams, custom, name, servings, estimate }) => (custom ? { custom, name, servings, estimate } : { foodId, grams })) }];
      await save(u, 'profile', p);
    }
    return rec;
  }
  async function deleteMeal(u, { date, id }) { await mutateDay(u, date || today(), (d) => { d.meals = (d.meals || []).filter((m) => m.id !== id); }); return { ok: true }; }
  async function logWater(u, { ml }) { await mutateDay(u, today(), (d) => { (d.water ||= []).push({ minute: nowMin(), ml: Number(ml) }); }); return { ok: true }; }
  async function logCaffeine(u, { mg = 95, alsoWater = 0 }) {
    await mutateDay(u, today(), (d) => { (d.caffeine ||= []).push({ minute: nowMin(), mg }); if (alsoWater) (d.water ||= []).push({ minute: nowMin(), ml: alsoWater }); });
    return { ok: true };
  }
  async function logAlcohol(u) { await mutateDay(u, today(), (d) => { d.alcohol = (d.alcohol || 0) + 1; }); return { ok: true }; }
  async function logSupplement(u, { name }) { await mutateDay(u, today(), (d) => { (d.supplements ||= []).push({ minute: nowMin(), name }); }); return { ok: true }; }
  async function undoLast(u, { kind }) {
    await mutateDay(u, today(), (d) => { if (d[kind]?.length) d[kind].pop(); });
    return { ok: true };
  }

  async function logMenu(u) {
    const p = await store.get(u, 'profile');
    const days = (await store.get(u, 'days')) || {};
    const y = days[addDays(today(), -1)]?.meals || [];
    const m = nowMin();
    const ranked = y.slice().sort((a, b) => Math.abs(a.minute - m) - Math.abs(b.minute - m));
    const cyc = await store.get(u, 'cycle');
    return {
      cycleOn: !!cyc?.enabled,
      sameAsYesterday: ranked.slice(0, 2).map((x) => ({ name: x.name, items: x.items.map(({ foodId, grams, custom, name, servings, estimate }) => (custom ? { custom, name, servings, estimate } : { foodId, grams, name: findFood(foodId)?.name })), kcal: x.kcal })),
      saved: (p.savedMeals || []).map((s) => ({ ...s, kcal: mealTotals(s.items).kcal })),
    };
  }

  // ---------------- food photo (PRD 8.4) ----------------
  async function analyzeFood(u, { image, note }) {
    let items = null, stub = false, model = null;
    if (ai.available() && (image || (note && note.trim().length > 2))) {
      try {
        const r = await ai.food({ image, note, foodNames: FOODS.map((f) => f.name) });
        items = r.items; model = r.model;
      } catch (e) { items = null; }
    }
    if (!items) { items = stubFood(note); stub = true; }
    const mapped = items.map((it) => {
      const f = matchFood(it.match || it.name) || null;
      if (!f) return { name: it.name, unmatched: true };
      const lo = Number(it.grams_low) || f.portions.S, hi = Number(it.grams_high) || f.portions.L;
      const mid = Math.round((lo + hi) / 2); // F5.11
      return { name: it.name, foodId: f.id, foodName: f.name, grams: mid, gramsLow: Math.round(lo), gramsHigh: Math.round(hi), confidence: it.confidence ?? 0.7, portions: f.portions, per100: per100(f), source: f.source };
    });
    const ok = mapped.filter((m) => !m.unmatched);
    return { items: ok, unmatched: mapped.filter((m) => m.unmatched).map((m) => m.name), totals: mealTotals(ok), stub, model };
  }

  // ---------------- photo readers: scale, packaged-food label, restaurant menu ----------------
  // The photo goes to the AI model to be read and is never stored. Every reading is shown to the user
  // to confirm or edit before it is saved.
  async function readPhoto(kind, { image, note }) {
    if (!ai.available() || !ai.read) return { error: 'no_ai' };
    if (!image && !(note && String(note).trim().length > 2)) return { error: 'empty' };
    try { return (await ai.read({ kind, image: image || null, note: note || '' })) || { error: 'unreadable' }; }
    catch (e) { return { error: 'failed' }; }
  }

  async function readScale(u, { image }) {
    const r = await readPhoto('scale', { image });
    if (r.error) return { ok: false, reason: r.error, message: readError(r.error, 'the scale') };
    const value = num(r.value), unit = r.unit === 'lb' ? 'lb' : r.unit === 'kg' ? 'kg' : null;
    const conf = clampConf(r.confidence);
    const kg = value == null || !unit ? null : unit === 'lb' ? round(value / 2.20462, 1) : round(value, 1);
    if (kg == null || !(kg >= 30 && kg <= 300) || conf < 0.5) {
      return { ok: false, reason: 'unclear', message: r.issue ? `I could not read the scale clearly (${String(r.issue).slice(0, 80)}). Please type the number.` : 'I could not read the scale clearly. Please type the number.' };
    }
    return { ok: true, value: round(value, 1), unit, kg, confidence: conf, model: r.model || null };
  }

  async function readLabel(u, { image, note }) {
    const r = await readPhoto('label', { image, note });
    if (r.error) return { ok: false, reason: r.error, message: readError(r.error, 'the label') };
    const ps = macros(r.per_serving), p100 = r.per_100g ? macros(r.per_100g) : null;
    const servingG = num(r.serving_g);
    let per = ps, from = 'label';
    // Only a per-100 g column is printed: work out one serving from it when the serving size is known.
    if (per.kcal == null && p100?.kcal != null) {
      per = servingG ? scaleMacros(p100, servingG / 100) : p100;
      from = servingG ? 'label-100g' : 'label-100g-only';
    }
    if (r.readable === false || per.kcal == null || per.kcal > 3000) {
      return { ok: false, reason: 'unclear', message: r.issue ? `I could not read the nutrition panel (${String(r.issue).slice(0, 80)}). Try again closer, with less glare.` : 'I could not read the nutrition panel. Try again closer, with less glare.' };
    }
    // Check the printed calories against the macros (4/4/9 kcal per g). A big gap usually means a misread digit.
    const fromMacros = per.protein != null && per.carbs != null && per.fat != null ? per.protein * 4 + per.carbs * 4 + per.fat * 9 : null;
    const mismatch = fromMacros != null && per.kcal > 40 && Math.abs(fromMacros - per.kcal) / per.kcal > 0.3;
    return {
      ok: true, product: r.product ? String(r.product).slice(0, 80) : null,
      servingDesc: from === 'label-100g-only' ? '100 g' : r.serving_desc ? String(r.serving_desc).slice(0, 60) : servingG ? `${servingG} g` : '1 serving',
      servingG: from === 'label-100g-only' ? 100 : servingG, servingsPerPack: num(r.servings_per_pack),
      perServing: per, from, confidence: clampConf(r.confidence) * (mismatch ? 0.7 : 1),
      check: mismatch ? 'The calories and the macros on this reading do not add up. Check the numbers against the pack.' : null,
      model: r.model || null,
    };
  }

  async function readMenu(u, { image, note }) {
    const r = await readPhoto('menu', { image, note });
    if (r.error) return { ok: false, reason: r.error, message: readError(r.error, 'the menu') };
    const items = (Array.isArray(r.items) ? r.items : []).slice(0, 14).map((it) => {
      const m = macros(it);
      return { name: String(it.name || 'Item').slice(0, 70), price: it.price ? String(it.price).slice(0, 12) : null, ...m, printed: !!it.printed && m.kcal != null, confidence: clampConf(it.confidence) };
    }).filter((it) => it.kcal != null && it.kcal <= 3000);
    if (!items.length) return { ok: false, reason: 'unclear', message: r.issue ? `I could not find menu items with calories (${String(r.issue).slice(0, 80)}).` : 'I could not find menu items with calories. Try a closer photo, or type the restaurant and what you ordered.' };
    return { ok: true, restaurant: r.restaurant ? String(r.restaurant).slice(0, 60) : null, items, model: r.model || null };
  }

  // ---------------- Insights ----------------
  async function insights(u) {
    const { data, wear } = await ctx(u);
    const t = today();
    const c = computeCore(data, wear, t);
    const td = buildToday(data, wear, t, data.history);
    const series = (fn, n = 14) => { const out = []; for (let i = n - 1; i >= 0; i--) { const d = addDays(t, -i); const cc = computeCore(data, wear, d); out.push({ date: d, v: fn(cc) }); } return out; };
    const statusSeries = series((cc) => cc.fused.WS);
    // "This week vs your normal": last 7 days against the 21 days before (Insights = why things moved;
    // Today stays the single daily scoreboard).
    const PK = ['sleep', 'recovery', 'activity', 'nutrition', 'hydration'];
    const days28 = []; for (let i = 0; i < 28; i++) days28.push(computeCore(data, wear, addDays(t, -i)));
    const avg = (arr) => { const v = arr.filter((x) => x != null); return v.length ? mean(v) : null; };
    const trend = Object.fromEntries(PK.map((k) => {
      const wk = avg(days28.slice(0, 7).map((cc) => cc[k]?.score)); const base = avg(days28.slice(7).map((cc) => cc[k]?.score));
      if (wk == null || base == null) return [k, { word: 'Building', diff: null, arrow: '' }];
      const diff = round(wk - base, 1);
      return [k, { word: diff >= 4 ? 'Higher' : diff <= -4 ? 'Lower' : 'Usual', diff, arrow: diff >= 4 ? '↑' : diff <= -4 ? '↓' : '→' }];
    }));
    const NAMES = { sleep: 'Sleep', recovery: 'Recovery', activity: 'Activity', nutrition: 'Fuel', hydration: 'Water' };
    const moved = PK.filter((k) => trend[k].diff != null).sort((a, b) => Math.abs(trend[b].diff) - Math.abs(trend[a].diff)).slice(0, 3)
      .map((k) => ({ key: k, name: NAMES[k], word: trend[k].word, arrow: trend[k].arrow }));
    const up = moved.filter((m) => m.word === 'Higher').map((m) => m.name), down = moved.filter((m) => m.word === 'Lower').map((m) => m.name);
    const weekLine = !moved.length ? 'Your normal builds over the first two weeks.'
      : `${up.length ? `${up.join(' and ')} ${up.length > 1 ? 'are' : 'is'} above your normal this week. ` : ''}${down.length ? `${down.join(' and ')} ${down.length > 1 ? 'are' : 'is'} below it. ` : ''}${!up.length && !down.length ? 'Everything is close to your normal this week.' : ''}`.trim();
    const sources = (k) => {
      if (k === 'sleep') return c.night ? (c.night.source === 'manual' ? 'Manual' : c.night.estimate ? 'Phone estimate' : 'Synced') : 'Not yet';
      if (k === 'recovery') return c.recovery?.mode === 'phone' ? 'Manual' : c.recovery ? 'Synced' : 'Not yet';
      if (k === 'activity') return c.hasWearable || Object.keys(c.asm.stepsByDate).length ? 'Synced' : 'Manual';
      if (k === 'nutrition') return (c.day.meals || []).length ? 'Logging' : 'Not yet';
      if (k === 'hydration') return (c.day.water || []).length ? 'Logging' : 'Not yet';
      return 'Manual';
    };
    const labs = foundationScore(data.labs.results || [], t);
    const fit = data.train.plan || c.asm.workouts.length ? fitnessScore({ profile: data.profile, today: t, nights: c.asm.nights, workouts: c.asm.workouts, sets: data.train.sets, tests: data.train.tests }) : null;
    return {
      readiness: c.ready, readinessLine: c.ready == null ? 'Check in to see readiness' : c.ready >= 75 ? 'Ready to push today' : c.ready >= 60 ? 'Ready for a balanced day' : c.ready >= 50 ? 'Keep it light today' : 'Rest and recover today',
      confidence: c.conf, status: c.fused.WS, statusSeries, week: { line: weekLine, moved }, trainingToday: td.session?.verdict?.verdict || null,
      tiles: [
        { key: 'sleep', name: 'Sleep', trend: trend.sleep, score: c.sleep ? Math.round(c.sleep.score) : null, source: sources('sleep'), detail: c.sleep ? fmtHours(c.sleep.t) : '--' },
        { key: 'recovery', name: 'Recovery', trend: trend.recovery, score: c.recovery ? Math.round(c.recovery.score) : null, source: sources('recovery'), detail: c.recovery?.z != null ? `HRV ${c.recovery.z > 0 ? '+' : ''}${c.recovery.z} SD` : 'Check-in based' },
        { key: 'activity', name: 'Activity', trend: trend.activity, score: c.activity ? Math.round(c.activity.score) : null, source: sources('activity'), detail: c.activity ? `${c.activity.mvpa7} of 150 min` : '--' },
        { key: 'nutrition', name: 'Fuel', trend: trend.nutrition, score: c.nutrition ? Math.round(c.nutrition.score) : null, source: sources('nutrition'), detail: `${(c.day.meals || []).length} of ${data.profile.usualMeals || 3} meals` },
        { key: 'hydration', name: 'Water', trend: trend.hydration, score: c.hydration ? Math.round(c.hydration.score) : null, source: sources('hydration'), detail: `${round(c.fluid / 1000, 1)} of ${round(c.wt / 1000, 1)} L` },
        { key: 'fitness', name: 'Fitness Score', score: fit?.FS ?? null, source: fit ? 'Weekly' : 'Not yet', detail: fit ? `${fit.confidence} confidence` : 'Set a training goal' },
        { key: 'biomarkers', name: 'Foundation', score: labs.score, source: labs.score != null ? 'PDF upload' : 'Not yet', detail: labs.score != null ? `Tested ${labs.testDate}` : 'Upload a lab PDF' },
      ],
      explained: explain(c, td),
      alert: await (async () => { const sa = await statusAt(u, c, t); return { status: sa.snap.WS, at: sa.snap.label, moved: sa.snap.moved, next: sa.next?.label || null }; })(),
      entitlements: entitlements(data.profile),
    };
  }

  function explain(c, td) {
    const e = c.fused.e;
    const rows = [
      { key: 'sleep', name: 'Sleep', score: c.sleep?.score, w: WEIGHTS.sleep, eff: e.sleep, driver: c.sleep ? `${fmtHours(c.sleep.t)} vs a need of ${fmtHours(c.N.N)}; quality from ${c.sleep.qSource}` : 'No sleep data yet' },
      { key: 'recovery', name: 'Recovery', score: c.recovery?.score, w: WEIGHTS.recovery, eff: e.recovery, driver: c.recovery ? (c.recovery.mode === 'wearable' ? `HRV ${c.recovery.z > 0 ? '+' : ''}${c.recovery.z} SD, resting HR ${c.recovery.delta > 0 ? '+' : ''}${c.recovery.delta} bpm vs your normal${c.recovery.CHK != null ? ', check-in ' + Math.round(c.recovery.CHK) : ''}${c.recovery.adjusted ? ' (cycle-adjusted)' : ''}` : `Check-in ${Math.round(c.recovery.CHK ?? c.recovery.score)}${c.recovery.mode === 'calibrating' ? ', baseline still building' : ''}`) : 'Do your morning check-in' },
      { key: 'activity', name: 'Activity', score: c.activity?.score, w: WEIGHTS.activity, eff: e.activity, driver: c.activity ? `${c.activity.steps != null ? c.activity.steps.toLocaleString() + ' steps yesterday, ' : ''}${c.activity.mvpa7} of 150 min this week, ${c.activity.strengthSessions} strength session${c.activity.strengthSessions === 1 ? '' : 's'}` : 'No movement data yet' },
      { key: 'nutrition', name: 'Nutrition', score: c.nut?.score, w: WEIGHTS.nutrition + WEIGHTS.hydration, eff: (e.nutrition || 0) + (e.hydration || 0), driver: c.nut ? [c.nutrition ? `Fuel ${Math.round(c.nutrition.score)} from ${c.nutrition.confirmed + c.nutrition.unconfirmed} of ${c.nutrition.usual} meals (food counts up to 15%, scaled by what you log)` : 'No meals logged yet, so food does not count today', c.hydration ? `water ${round(c.fluid / 1000, 1)} of ${round(c.wt / 1000, 1)} L (10%)` : 'no water logged yet'].join('; ') : 'Log a meal or water to add Nutrition' },
    ].map((r) => ({ ...r, effPct: c.fused.TW ? round((100 * r.eff) / c.fused.TW, 1) : 0, score: r.score == null ? null : Math.round(r.score), contrib: r.score == null ? 0 : round((r.eff * r.score) / (c.fused.TW || 1), 1), gap: r.score == null ? 0 : round(Math.max(0, 80 - r.score) * r.eff, 2) }));
    const lever = rows.slice().sort((a, b) => b.gap - a.gap)[0];
    return {
      status: c.fused.WS, raw: c.fused.RAW, TW: c.fused.TW, rows, cap: c.fused.capped ? { value: c.fused.CAP, reason: c.fused.capReason } : null, eligible: c.fused.eligible,
      lever: lever?.gap > 0 ? { pillar: lever.name, oneThing: td.oneThing?.title } : null,
      readiness: c.ready, lb: c.lb, confidence: c.conf, engineVersion: ENGINE_VERSION,
      sources: [...new Set([c.night?.source, ...Object.keys(c.asm.stepsByDate).length ? [c.asm.workouts[0]?.source] : []].filter(Boolean))].map((s) => deviceById(s)?.name || s),
    };
  }

  async function sleepDetail(u) {
    const { data, wear } = await ctx(u);
    const t = today();
    const c = computeCore(data, wear, t);
    const nights = c.asm.nights.filter((n) => daysBetween(n.date, t) < 7);
    return {
      score: c.sleep, need: c.N, usualBed: minToClock(c.bed), nights: nights.map((n) => ({ date: n.date, start: n.bedStartMin, end: n.bedEndMin, tst: n.tstH, eff: n.eff, deep: n.deepH, rem: n.remH, source: n.source, estimate: !!n.estimate })),
      avg7: nights.length ? round(mean(nights.map((n) => n.tstH)), 2) : null, phoneEstimate: c.night?.estimate && !c.night?.confirmed,
      insight: (() => { const f = factsFor(data, c); return f.lateCafDays >= 2 && f.sleepOnCafDays ? `On the ${f.lateCafDays} days you had caffeine within 8 hours of bed, you slept ${fmtHours(f.sleepOnCafDays)} on average.` : `Your sleep midpoint moved ${f.midDev} minutes from your usual this week.`; })(),
    };
  }

  async function recoveryDetail(u) {
    const { data, wear } = await ctx(u);
    const t = today();
    const c = computeCore(data, wear, t);
    const nights = c.asm.nights.filter((n) => n.hrv && daysBetween(n.date, t) < 30);
    return {
      score: c.recovery, base: { ...c.base, hrvBaselineMs: c.base.hrvBaselineMs && round(c.base.hrvBaselineMs, 1), rhrBaseline: c.base.rhrBaseline && round(c.base.rhrBaseline, 1) },
      hrv: nights.map((n) => ({ date: n.date, v: n.hrv })), rhr: nights.map((n) => ({ date: n.date, v: n.rhr })),
      hrvBand: c.base.hrvBaselineMs ? [round(Math.exp(Math.log(c.base.hrvBaselineMs) - c.base.hrvSigma), 1), round(Math.exp(Math.log(c.base.hrvBaselineMs) + c.base.hrvSigma), 1)] : null,
      rhrBand: c.base.rhrBaseline ? [round(c.base.rhrBaseline - c.base.rhrSigma, 1), round(c.base.rhrBaseline + c.base.rhrSigma, 1)] : null,
      cycle: c.cycLinked && c.cyc.phase?.phase === 'Luteal' ? { learned: !!c.cyc.shift, note: c.cyc.shift ? `Luteal phase: resting heart rate up to ${c.cyc.shift.dRhr} bpm higher is normal for you, so Recovery adjusts for it.` : 'Luteal phase: resting heart rate often runs a little higher now. After 2 cycles we learn your own shift.' } : null,
      checkin: c.checkin, hasWearable: c.hasWearable,
    };
  }

  // Calories burned for a day (energy out). Today counts only the part of the day that has passed.
  function burnFor(data, c, d) {
    const t = today();
    const isToday = d === t;
    const nm = nowMin();
    let steps = c.asm.stepsByDate[d];
    if (steps == null && isToday) steps = Math.round((c.asm.stepsByDate[addDays(t, -1)] || 4000) * Math.min(1, Math.max(0, (now().getHours() - 6) / 14)));
    const wk = c.asm.workouts.filter((w) => w.date === d && (!isToday || (w.startMin ?? 0) + (w.minutes || 0) <= nm));
    const activeKcal = data.days[d]?.activeKcal ?? c.asm.activeKcalByDate?.[d] ?? null;
    return caloriesBurned({ REE: c.en.REE, weightKg: bodyBasis(data.profile).kg, steps, workouts: wk, activeKcal, dayFraction: isToday ? nm / 1440 : 1 });
  }

  async function nutritionDay(u, { date } = {}) {
    const { data, wear } = await ctx(u);
    const t = date || today();
    const c = computeCore(data, wear, t);
    const meals = c.day.meals || [];
    const tot = { kcal: sum(meals.map((m) => m.kcal)), protein: sum(meals.map((m) => m.protein)), carbs: sum(meals.map((m) => m.carbs || 0)), fat: sum(meals.map((m) => m.fat || 0)), fiber: sum(meals.map((m) => m.fiber)) };
    const showCalories = data.profile.edScreenPassed && !data.profile.edFlag;
    const kg = bodyBasis(data.profile).kg;
    const pt = data.train.plan?.proteinGPerKg || 1.2;
    const idea = mealIdea(data.profile, c.nutrition, c.en);
    const days7 = [];
    for (let i = 6; i >= 0; i--) { const d = addDays(t, -i); days7.push({ date: d, protein: round(sum((data.days[d]?.meals || []).map((m) => m.protein))), fluid: sum((data.days[d]?.water || []).map((w) => w.ml)) }); }
    return {
      date: t, meals: meals.map((m) => ({ ...m, items: m.items.map((i) => ({ ...i, name: i.custom ? i.name : findFood(i.foodId)?.name })) })),
      totals: Object.fromEntries(Object.entries(tot).map(([k, v]) => [k, round(v)])),
      weightEstimated: c.body.weightEstimated,
      targets: { kcal: c.en.need, protein: round(pt * kg), proteinRange: c.body.weightEstimated ? c.body.kgRange.map((x) => round(pt * x)) : null, carbsRange: [round(0.45 * c.en.need / 4), round(0.6 * c.en.need / 4)], fat: round(0.3 * c.en.need / 9), fiber: round(14 * c.en.need / 1000) },
      kcalRange: meals.length ? [sum(meals.map((m) => m.kcalLow || m.kcal)), sum(meals.map((m) => m.kcalHigh || m.kcal))] : null,
      score: c.nutrition, showCalories, idea: { ...idea, ...mealTotals(idea.items), items: idea.items.map((i) => ({ ...i, name: findFood(i.foodId)?.name })) },
      burn: (() => {
        const b = burnFor(data, c, t); const eatenK = meals.length ? round(tot.kcal) : 0;
        const fullDay = data.profile.weightGoal === 'lose' ? round(c.en.REE * c.en.AF) : round(c.en.need);
        // Balance target from the goal: intake target minus a usual day's burn (negative = planned deficit)
        const targetNet = round(c.en.need - fullDay);
        return { ...b, eaten: eatenK, net: energyBalance({ eatenKcal: eatenK, burnedKcal: b.total }), fullDay, targetNet, goal: data.profile.weightGoal || 'maintain',
          wearable: c.hasWearable, live: !!wear.live, updatedMin: wear.fetchedMin ?? null };
      })(),
      estimates: { meals: meals.filter((m) => m.estimate || m.source === 'photo' || m.source === 'voice').length, of: meals.length },
      water: { fluid: c.fluid, target: c.wt, range: c.wtRange, logs: c.day.water || [] }, caffeine: { logs: c.day.caffeine || [], cutoffMin: c.bed - 8.8 * 60, bed: c.bed }, days7,
      pillar: c.nut, hydration: c.hydration, alcohol: c.day.alcohol || 0, lateCaffeine: !!c.nutrition?.lateCaf,
      targetsNote: data.profile.targetsNote && data.profile.targetsNote.date >= addDays(t, -1) ? data.profile.targetsNote : null,
    };
  }

  // ---------------- Meal plan ----------------
  function labFlags(data) {
    const latest = {};
    for (const r of data.labs?.results || []) if (!latest[r.key] || r.date >= latest[r.key].date) latest[r.key] = r;
    return Object.values(latest).map((r) => { const m = markerByKey(r.key); return m ? { key: r.key, low: r.value < m.opt[0], high: r.value > m.opt[1] } : null; }).filter(Boolean);
  }
  function goalFor(data, c, d, t) {
    const planned = todaysPlanned(data, d);
    const isToday = d === t;
    return nutritionGoal({
      profile: data.profile, en: c.en, trainingToday: !!planned,
      trainingCode: planned ? (isToday && c.ready != null ? (c.ready >= 80 ? 'push' : c.ready < 50 ? 'lighter' : 'planned') : 'planned') : null,
      shortSleep: isToday && c.night?.tstH != null && c.night.tstH < (c.N?.N || 7.5) - 1,
      cyclePhase: isToday && c.cycLinked ? (c.cyc?.phase?.phase || null) : null, labs: labFlags(data), waterMl: isToday ? c.wt : null,
    });
  }
  function loggedSlots(data, d) {
    const out = {};
    for (const m of data.days[d]?.meals || []) out[m.slot || mealSlot(m).toLowerCase()] = true;
    return out;
  }
  function planDays(data, c, mp, from, n) {
    const t = today();
    const prefs = mp.prefs || {};
    const days = [];
    let recent = [];
    for (let i = -2; i < n; i++) {
      const d = addDays(from, i);
      const rdm = data.rd?.member;
      const goal = applyDietitian(goalFor(data, c, d, t), rdm, data.profile);
      const day = buildDay({ date: d, goal, profile: data.profile, prefs: { ...prefs, avoid: rdm?.settings?.avoid || [] }, override: mp.overrides?.[d] || {}, recent, logged: loggedSlots(data, d) });
      recent = [...recent, ...day.meals.map((m) => m.recipeId).filter(Boolean)].slice(-8);
      if (i >= 0) days.push({ ...day, goal });
    }
    return days;
  }
  async function mealPlanDoc(u) { return (await store.get(u, 'mealplan')) || structuredClone(EMPTY.mealplan); }
  async function todayMealPlan(u, data, c) {
    const mp = await mealPlanDoc(u);
    return planDays(data, c, mp, today(), 1)[0];
  }
  async function mealPlan(u, { date } = {}) {
    const { data, wear } = await ctx(u);
    const t = today();
    const c = computeCore(data, wear, t);
    const mp = await mealPlanDoc(u);
    const week = planDays(data, c, mp, t, 7);
    const sel = week.find((x) => x.date === (date || t)) || week[0];
    const showCalories = data.profile.edScreenPassed !== false && !data.profile.edFlag;
    const GOAL_PHRASE = { 'Sleep better': 'better sleep', 'More energy': 'more energy', 'Lose weight': 'losing weight', 'Build strength': 'building strength', 'Manage stress': 'managing stress', 'Eat better': 'eating better', 'Get fitter': 'getting fitter', 'Feel balanced': 'feeling balanced' };
    const masterGoal = data.profile.weightGoal === 'lose' ? 'losing weight at a safe pace' : GOAL_PHRASE[(data.profile.goals || [])[0]] || 'feeling your best';
    return {
      date: sel.date, today: t, prefs: mp.prefs, needsSetup: !mp.prefs, showCalories, masterGoal,
      goal: sel.goal, day: sel, note: mp.notes?.[sel.date] || null,
      week: week.map((x) => ({ date: x.date, kcal: x.totals.kcal, goalKcal: x.goal.kcal, meals: x.meals.filter((m) => m.slot !== 'snack').map((m) => ({ slot: m.slot, name: m.out ? 'Eating out' : m.name, prep: m.prep, kcal: m.out ? m.budget : Math.round(m.totals?.kcal || 0) })) })),
      grocery: groceryList(week, mp.grocery || []), groceryChecked: (mp.grocery || []).length,
      allergies: data.profile.allergies || [], diet: data.profile.diet || 'none',
      provenance: 'Calories and macros are calculated per gram from USDA FoodData Central values (rounded). Recipes come from the Health Track recipe library. When Claude adjusts a plan it only picks library recipes and portion sizes; it never sets the numbers.',
      aiAvailable: ai.available(),
    };
  }
  async function mealPlanAction(u, { date, op, slot, value }) {
    const mp = await mealPlanDoc(u);
    const d = date || today();
    mp.overrides ||= {}; mp.notes ||= {};
    const ov = (mp.overrides[d] ||= {});
    if (op === 'prefs') mp.prefs = { skill: value?.skill === 'beginner' ? 'beginner' : 'confident', prepMax: [15, 30, 45].includes(Number(value?.prepMax)) ? Number(value.prepMax) : 30 };
    else if (op === 'swap') { ov[slot] = { swaps: ((ov[slot]?.swaps) || 0) + 1 }; }
    else if (op === 'out') { ov[slot] = ov[slot]?.out ? {} : { out: true, by: 'you' }; }
    else if (op === 'reset') { delete mp.overrides[d]; delete mp.notes[d]; }
    else if (op === 'grocery') { const s = new Set(mp.grocery || []); if (s.has(value)) s.delete(value); else s.add(value); mp.grocery = [...s]; }
    else if (op === 'groceryClear') { mp.grocery = []; }
    else if (op === 'log') {
      const { data, wear } = await ctx(u);
      const c = computeCore(data, wear, today());
      const day = planDays(data, c, mp, d, 1)[0];
      const m = day.meals.find((x) => x.slot === slot);
      if (!m || m.out || !m.items) throw new Error('Nothing to log for that meal');
      await logMeal(u, { date: d, items: m.items.map((i) => ({ foodId: i.foodId, grams: i.grams })), name: m.name, slot, confirmed: true, source: 'plan' });
      return { ok: true };
    }
    await save(u, 'mealplan', mp);
    return { ok: true };
  }
  async function adjustMealPlan(u, { date, text }) {
    const { data, wear } = await ctx(u);
    const t = today();
    const d = date || t;
    const c = computeCore(data, wear, t);
    const mp = await mealPlanDoc(u);
    const day = planDays(data, c, mp, d, 1)[0];
    const req = String(text || '').slice(0, 400);
    let result = null;
    if (ai.available()) {
      const options = ['breakfast', 'lunch', 'dinner', 'snack'].map((s) => ({ slot: s, recipes: candidates(s, data.profile, mp.prefs || {}).map((r) => ({ id: r.id, name: r.name, kcal: Math.round(r.base.kcal), protein: Math.round(r.base.protein), tags: r.tags, ingredients: r.items.map((i) => i.foodId) })) }));
      const system = `You adjust a one-day meal plan for a wellness app. Reply with JSON only: {"changes":[{"slot":"breakfast|lunch|dinner|snack","recipeId":"<id from options or omit>","portion":<0.6-1.6 or omit>,"out":<true if the person eats this meal out>}],"explanation":"<one or two plain sentences to the person>"}.
Rules: only use recipe ids from the options (they already respect allergies and diet). Never state calorie or nutrient numbers; the app calculates them. If eating out, set out:true for that meal and make other meals a little smaller with portion 0.8-0.9. If the person mentions an ingredient they have, pick recipes containing it. Keep the day's goal in mind: ${day.goal.focus.map((f) => f.why).join(' ')}`;
      const msg = `Today's plan: ${day.meals.map((m) => `${m.slot}: ${m.out ? 'eating out' : m.name}`).join('; ')}.
Options: ${JSON.stringify(options)}
Request: ${req}`;
      try {
        const r = await ai.genie({ system, messages: [{ role: 'user', content: msg }] });
        if (r && Array.isArray(r.changes)) {
          const ov = {};
          for (const ch of r.changes.slice(0, 4)) {
            if (!['breakfast', 'lunch', 'dinner', 'snack'].includes(ch.slot)) continue;
            if (ch.out) { ov[ch.slot] = { out: true, by: 'claude' }; continue; }
            const rec = ch.recipeId ? recipeById(ch.recipeId) : null;
            const ok = rec && rec.slot === ch.slot && candidates(ch.slot, data.profile, mp.prefs || {}).some((x) => x.id === rec.id);
            const portion = Number(ch.portion) >= 0.6 && Number(ch.portion) <= 1.6 ? Math.round(Number(ch.portion) * 20) / 20 : undefined;
            if (ok || portion) ov[ch.slot] = { ...(ok ? { recipeId: rec.id } : { recipeId: day.meals.find((m) => m.slot === ch.slot)?.recipeId }), ...(portion ? { portion } : {}), by: 'claude' };
          }
          if (Object.keys(ov).length) result = { override: ov, explanation: String(r.explanation || '').slice(0, 400), by: 'claude' };
        }
      } catch (e) { /* fall back to rules */ }
    }
    if (!result) { const r = parseRequest(req, day, data.profile); result = { ...r, by: 'rules' }; }
    mp.overrides ||= {}; mp.notes ||= {};
    if (result.matched !== false) mp.overrides[d] = { ...(mp.overrides[d] || {}), ...result.override };
    // an ingredient to use up: if nothing left today can use it, carry it to tomorrow and say so
    const pref = result.override?.prefer;
    if (pref) {
      const after = planDays(data, c, mp, d, 1)[0];
      const usedToday = after.meals.some((m) => !m.logged && !m.out && m.items?.some((i) => i.foodId === pref));
      if (!usedToday) {
        const tm = addDays(d, 1);
        mp.overrides[tm] = { ...(mp.overrides[tm] || {}), prefer: pref };
        const nm = (findFood(pref)?.name || pref).toLowerCase().split(',')[0];
        result.explanation = result.explanation.replace(/Meals now use the [^.]*\./, `The meals left today can't use the ${nm}, so tomorrow's plan does.`);
      }
    }
    mp.notes[d] = { text: req, explanation: result.explanation, by: result.by };
    await save(u, 'mealplan', mp);
    return { ok: true, explanation: result.explanation, by: result.by };
  }

  // ---------------- Dietitian (Plus + Dietitian, HT 1.0) ----------------
  // Demo: the signed-in account is one member of a sample dietitian's list, next to four sample members.
  async function rdDoc(u) {
    const rd = (await store.get(u, 'rd')) || structuredClone(EMPTY.rd);
    rd.roster ||= {};
    if (!rd.member) {
      const t = today();
      rd.member = { dietitian: DIETITIAN, since: addDays(t, -14), lastVisit: addDays(t, -14), nextVisit: addDays(t, 5), settings: {}, notes: [{ at: addDays(t, -14) + 'T10:30', text: 'First visit. Goals: steadier energy and better sleep. Agreed to log meals with photos for two weeks.' }],
        messages: [{ from: 'rd', at: addDays(t, -14) + 'T11:00', text: 'Great meeting you today! I have looked at your sleep and meal logs. Keep snapping your meals and I will check in before our next visit.' }] };
      await save(u, 'rd', rd);
    }
    return rd;
  }
  const kOf = (meals, k) => sum((meals || []).map((m) => m[k] || 0));
  function labList(data) {
    const latest = {};
    for (const r of data.labs?.results || []) if (!latest[r.key] || r.date >= latest[r.key].date) latest[r.key] = r;
    return Object.values(latest).map((r) => { const m = markerByKey(r.key); return m ? { key: r.key, name: m.name, value: r.value, unit: m.unit, status: markerStatus(m, r.value).word, date: r.date } : null; }).filter(Boolean);
  }
  async function memberSelf(u) {
    const { data, wear } = await ctx(u);
    const rd = await rdDoc(u);
    data.rd = rd;
    const t = today();
    const p = data.profile;
    const c = computeCore(data, wear, t);
    const plan = await todayMealPlan(u, data, c);
    const goal = plan.goal;
    const days = [];
    for (let i = 7; i >= 1; i--) {
      const d = addDays(t, -i);
      const meals = data.days[d]?.meals || [];
      const cd = computeCore(data, wear, d);
      days.push({ date: d, kcal: meals.length ? round(kOf(meals, 'kcal')) : null, protein: meals.length ? round(kOf(meals, 'protein')) : null, fiber: meals.length ? round(kOf(meals, 'fiber')) : null, burned: burnFor(data, cd, d).total, sleep: cd.night?.tstH ?? null, steps: cd.asm.stepsByDate[d] ?? null });
    }
    const logged = days.filter((d) => d.kcal != null);
    const avg = (arr) => (arr.length ? round(mean(arr)) : null);
    const wl = (p.weightLog?.length ? p.weightLog : p.weightKg ? [{ date: p.createdAt || t, kg: p.weightKg }] : []).slice(-12).map((x) => ({ date: x.date, kg: x.kg }));
    const m = rd.member;
    const unread = (m.messages || []).filter((x) => x.from === 'member' && !x.read).length;
    return {
      id: 'me', name: p.name || 'You', age: ageFrom(p.dob, t), sex: p.sex, heightCm: p.heightCm, weightKg: p.weightKg || null, targetKg: p.targetWeightKg || null, goals: p.goals || [], weightGoal: p.weightGoal || 'maintain',
      diet: p.diet || 'none', allergies: p.allergies || [], since: m.since, lastVisit: m.lastVisit, nextVisit: m.nextVisit, live: true,
      days, logDays7: logged.length, kcalAvg: avg(logged.map((d) => d.kcal)), proteinAvg: avg(logged.map((d) => d.protein)), fiberAvg: avg(logged.map((d) => d.fiber)), burnAvg: avg(days.map((d) => d.burned)),
      kcalTarget: goal.kcal, proteinTarget: goal.protein, fiberTarget: goal.fiber, sleepAvg: days.some((d) => d.sleep) ? round(mean(days.filter((d) => d.sleep).map((d) => d.sleep)), 1) : null, stepsAvg: avg(days.filter((d) => d.steps != null).map((d) => d.steps)),
      weightTrend: wl, weeklyLossKg: wl.length > 1 ? round(wl[wl.length - 2].kg - wl[wl.length - 1].kg, 1) : null, labs: labList(data), learnedTdee: p.learnedTdee || null,
      settings: m.settings || {}, kcalFloor: m.settings?.kcalFloor || null, notes: m.notes || [], messages: m.messages || [], unread, plan, pace: p.deficitPace || null,
    };
  }
  function sampleDetail(rd, sm) {
    const t = today();
    const extra = rd.roster[sm.id] || {};
    const settings = extra.settings || {};
    const profile = { name: sm.name, sex: sm.sex, weightKg: sm.weightKg, heightCm: sm.heightCm, goals: sm.goals, weightGoal: sm.weightGoal, diet: sm.diet, allergies: sm.allergies };
    const goal = applyDietitian(nutritionGoal({ profile, en: { need: sm.kcalTarget } }), { settings, dietitian: DIETITIAN }, profile);
    const plan = { ...buildDay({ date: t, goal, profile, prefs: { avoid: settings.avoid || [] } }), goal };
    const messages = [...(sm.messages || []), ...(extra.messages || [])].sort((a, b) => (a.at < b.at ? -1 : 1));
    const unread = messages.filter((x) => x.from === 'member' && !(extra.read || []).includes(x.at)).length;
    return { ...sm, proteinTarget: goal.protein, kcalTarget: goal.kcal, fiberTarget: goal.fiber, settings, kcalFloor: settings.kcalFloor || null, notes: extra.notes || [], messages, unread, plan, pace: settings.pace || (sm.weightGoal === 'lose' ? 'gentle' : null) };
  }
  async function allMembers(u) {
    const rd = await rdDoc(u);
    const care = await careDoc(u);
    const link = care.links.dietitian;
    const me = link?.active ? limitShared(await memberSelf(u), link.share) : null;
    const others = sampleMembers(today(), addDays).map((sm) => sampleDetail(rd, sm));
    return [me, ...others].filter(Boolean).map((m) => ({ ...m, alerts: rdAlerts(m) }));
  }
  // Remove what the member chose not to share.
  function limitShared(m, share = {}) {
    const x = { ...m, share, notShared: Object.keys(SHARE).filter((k) => !share[k]) };
    if (!share.food) { x.days = x.days.map((d) => ({ ...d, kcal: null, protein: null, fiber: null })); x.kcalAvg = x.proteinAvg = x.fiberAvg = null; x.logDays7 = null; }
    if (!share.body) { x.weightKg = null; x.weightTrend = []; x.weeklyLossKg = null; x.targetKg = null; x.learnedTdee = null; }
    if (!share.activity) { x.days = x.days.map((d) => ({ ...d, burned: null, sleep: null, steps: null })); x.burnAvg = x.sleepAvg = x.stepsAvg = null; }
    if (!share.labs) x.labs = [];
    return x;
  }
  const brief = (m) => ({ id: m.id, name: m.name, age: m.age, goals: m.goals, diet: m.diet, live: !!m.live, nextVisit: m.nextVisit, lastVisit: m.lastVisit, logDays7: m.logDays7, weightKg: m.weightKg, weeklyLossKg: m.weeklyLossKg, alerts: m.alerts, unread: m.unread });
  async function rdRoster(u) {
    const list = await allMembers(u);
    const t = today();
    const sorted = [...list].sort((a, b) => b.alerts.filter((x) => x.level !== 'info').length - a.alerts.filter((x) => x.level !== 'info').length || b.alerts.length - a.alerts.length);
    return {
      dietitian: DIETITIAN, today: t, members: sorted.map(brief),
      stats: { members: list.length, needAttention: list.filter((m) => m.alerts.some((a) => a.level === 'warn')).length, visitsThisWeek: list.filter((m) => m.nextVisit >= t && daysBetween(t, m.nextVisit) <= 7).length, messages: list.reduce((a, m) => a + (m.unread || 0), 0) },
    };
  }
  async function rdMember(u, { id }) {
    const list = await allMembers(u);
    const m = list.find((x) => x.id === id);
    if (!m) throw new Error(id === 'me' ? 'This member has stopped sharing with you.' : 'Member not found');
    const recipes = RECIPES.filter((r) => fitsPersonSafe(r, m)).map((r) => ({ id: r.id, name: r.name, slot: r.slot }));
    return { ...m, dietitian: DIETITIAN, recipes, paces: Object.values(PACES).map((x) => ({ id: x.id, label: x.label || x.id })) };
  }
  function fitsPersonSafe(r, m) { try { return candidates(r.slot, { diet: m.diet, allergies: m.allergies }, {}).some((x) => x.id === r.id); } catch (e) { return true; } }
  async function rdSave(u, { id, settings }) {
    const rd = await rdDoc(u);
    const clean = cleanSettings(settings);
    if (id === 'me') {
      rd.member.settings = clean;
      if (clean.pace) { const p = await store.get(u, 'profile'); if (p.weightGoal === 'lose') { p.deficitPace = clean.pace; await save(u, 'profile', p); } }
    } else { rd.roster[id] = { ...(rd.roster[id] || {}), settings: clean }; }
    await save(u, 'rd', rd);
    return rdMember(u, { id });
  }
  async function rdNote(u, { id, text }) {
    const tx = String(text || '').trim().slice(0, 2000);
    if (!tx) throw new Error('Write a note first.');
    const rd = await rdDoc(u);
    const at = isoDate(now()) + 'T' + minToClock24(nowMin());
    if (id === 'me') rd.member.notes = [...(rd.member.notes || []), { at, text: tx }];
    else { const r = (rd.roster[id] ||= {}); r.notes = [...(r.notes || []), { at, text: tx }]; }
    await save(u, 'rd', rd);
    return rdMember(u, { id });
  }
  async function rdMessage(u, { id, text }) {
    const tx = String(text || '').trim().slice(0, 2000);
    if (!tx) throw new Error('Write a message first.');
    const rd = await rdDoc(u);
    const at = isoDate(now()) + 'T' + minToClock24(nowMin());
    if (id === 'me') { rd.member.messages = [...(rd.member.messages || []).map((x) => ({ ...x, read: true })), { from: 'rd', at, text: tx }]; }
    else { const r = (rd.roster[id] ||= {}); r.messages = [...(r.messages || []), { from: 'rd', at, text: tx }]; r.read = [...(r.read || []), ...((sampleMembers(today(), addDays).find((x) => x.id === id)?.messages || []).map((x) => x.at))]; }
    await save(u, 'rd', rd);
    return rdMember(u, { id });
  }
  // Member side: the member's own view of their dietitian.
  async function myDietitian(u) {
    const rd = await rdDoc(u);
    const m = rd.member;
    return { dietitian: m.dietitian, nextVisit: m.nextVisit, lastVisit: m.lastVisit, settings: m.settings || {}, messages: m.messages || [] };
  }
  async function memberMessage(u, { text }) {
    const tx = String(text || '').trim().slice(0, 2000);
    if (!tx) throw new Error('Write a message first.');
    const rd = await rdDoc(u);
    rd.member.messages = [...(rd.member.messages || []), { from: 'member', at: isoDate(now()) + 'T' + minToClock24(nowMin()), text: tx }];
    await save(u, 'rd', rd);
    return myDietitian(u);
  }

  // ---------------- Care team and Health Track Pro ----------------
  // The member decides who sees what. Every professional view reads through these links.
  async function careDoc(u) {
    const care = (await store.get(u, 'care')) || structuredClone(EMPTY.care);
    if (!care.links) {
      const rd = await rdDoc(u);
      care.links = { dietitian: { active: true, since: rd.member.since, share: defaultShare('dietitian') } };
      await save(u, 'care', care);
    }
    for (const k of ['coach', 'employer', 'provider']) care[k] ||= {};
    care.referrals ||= [];
    return care;
  }
  const roleView = (r) => ({ id: r.id, label: r.label, product: r.product, tier: r.tier, status: r.status, person: r.person, asks: r.asks, optional: r.optional || [], never: r.never, pitch: r.pitch, groupOnly: !!r.groupOnly, minGroup: r.minGroup || null, actions: r.actions, alerts: r.alerts, route: r.route, email: r.email });
  async function careTeam(u) {
    const care = await careDoc(u);
    const rd = await rdDoc(u);
    const nowD = today();
    const roles = Object.values(PRO_ROLES).map((r) => {
      const link = care.links[r.id] || null;
      const extra = {};
      if (r.id === 'dietitian') { extra.nextVisit = rd.member.nextVisit; extra.settings = rd.member.settings || {}; extra.lastMessage = (rd.member.messages || []).at(-1) || null; }
      if (r.id === 'coach') { extra.session = care.coach.sessions?.me || null; extra.announcements = (care.coach.announcements || []).slice(-3); }
      if (r.id === 'employer') { extra.announcements = (care.employer.announcements || []).slice(-3); extra.challenges = care.employer.challenges || []; }
      if (r.id === 'provider') { extra.orders = care.provider.patients?.me?.orders || []; }
      return { ...roleView(r), link, ...extra };
    });
    return { today: nowD, roles, share: SHARE, referrals: care.referrals.filter((x) => !x.done), codes: Object.values(PRO_ROLES).map((r) => ({ code: r.code, label: r.label })) };
  }
  async function careLookup(u, { code }) {
    const r = roleByCode(code);
    if (!r) throw new Error('That code was not found. Check it with the person who gave it to you.');
    const care = await careDoc(u);
    return { ...roleView(r), link: care.links[r.id] || null, share: SHARE, suggested: defaultShare(r.id) };
  }
  async function careConnect(u, { role, share }) {
    if (!PRO_ROLES[role]) throw new Error('Unknown professional');
    const care = await careDoc(u);
    const prev = care.links[role];
    care.links[role] = { active: true, since: prev?.active ? prev.since : today(), share: cleanShare(role, share || defaultShare(role)) };
    for (const x of care.referrals) if (x.to === role) x.done = true;
    await save(u, 'care', care);
    return careTeam(u);
  }
  async function careStop(u, { role }) {
    const care = await careDoc(u);
    if (care.links[role]) care.links[role] = { ...care.links[role], active: false, stopped: today() };
    await save(u, 'care', care);
    return careTeam(u);
  }
  async function careDecline(u, { index }) {
    const care = await careDoc(u);
    const open = care.referrals.filter((x) => !x.done);
    if (open[index]) open[index].done = true;
    await save(u, 'care', care);
    return careTeam(u);
  }
  const stampNow = () => isoDate(now()) + 'T' + minToClock24(nowMin());
  const cleanText = (text, what = 'a note') => { const tx = String(text || '').trim().slice(0, 2000); if (!tx) throw new Error(`Write ${what} first.`); return tx; };

  // ----- coach -----
  async function liveAthlete(u, link) {
    const { data, wear } = await ctx(u);
    const t = today();
    const p = data.profile;
    const c = computeCore(data, wear, t);
    const sh = link.share || {};
    const readiness7 = [];
    const load7 = [];
    for (let i = 6; i >= 0; i--) {
      const d = addDays(t, -i);
      readiness7.push(sh.activity ? computeCore(data, wear, d).ready ?? null : null);
      load7.push(sh.activity ? Math.round(sum(c.asm.workouts.filter((w) => w.date === d).map((w) => sessionLoad(w, c.hm.value)))) : null);
    }
    let checkins7 = 0;
    for (let i = 0; i < 7; i++) if (data.days[addDays(t, -i)]?.checkin) checkins7++;
    const en = sh.activity ? (() => { try { return energyFor(data, wear, c, t, stressFor(data, wear, c, t)); } catch (e) { return null; } })() : null;
    return { id: 'me', name: p.name || 'You', live: true, position: 'Member', age: ageFrom(p.dob, t), readiness: sh.activity ? c.ready : null, energy: en ? en.now : null, energyGoodUntil: en?.goodUntilMin ?? null, sleepH: sh.activity && c.night?.tstH != null ? round(c.night.tstH, 1) : null,
      acwr: sh.activity ? c.lb.acwr : null, checkins7, availability: data.days[t]?.checkin?.flags?.includes('unwell') ? 'modify' : 'available', readiness7, load7, share: sh, notShared: Object.keys(SHARE).filter((k) => !sh[k]) };
  }
  async function athletes(u) {
    const care = await careDoc(u);
    const link = care.links.coach;
    const list = [...(link?.active ? [await liveAthlete(u, link)] : []), ...sampleAthletes()];
    const cd = care.coach;
    return list.map((a) => ({ ...a, alerts: coachAlerts(a), suggested: suggestSession(a), session: cd.sessions?.[a.id] || null, notes: cd.notes?.[a.id] || [] }));
  }
  async function coachRoster(u) {
    const list = await athletes(u);
    const care = await careDoc(u);
    const order = { warn: 2, info: 1 };
    const sorted = [...list].sort((a, b) => Math.max(0, ...b.alerts.map((x) => order[x.level] || 0)) - Math.max(0, ...a.alerts.map((x) => order[x.level] || 0)) || b.alerts.length - a.alerts.length);
    return { coach: PRO_ROLES.coach.person, today: today(), athletes: sorted, sessions: SESSIONS, announcements: care.coach.announcements || [],
      stats: { athletes: list.length, ready: list.filter((a) => a.readiness != null && a.readiness >= 60).length, flagged: list.filter((a) => a.alerts.some((x) => x.level === 'warn')).length, checkedIn: list.filter((a) => a.checkins7 >= 4).length } };
  }
  async function coachAthlete(u, { id }) {
    const a = (await athletes(u)).find((x) => x.id === id);
    if (!a) throw new Error(id === 'me' ? 'This athlete has stopped sharing with you.' : 'Athlete not found');
    return { ...a, coach: PRO_ROLES.coach.person, sessions: SESSIONS };
  }
  async function coachSet(u, { id, session }) {
    if (!SESSIONS[session]) throw new Error('Pick a session');
    const care = await careDoc(u);
    care.coach.sessions = { ...(care.coach.sessions || {}), [id]: { session, label: SESSIONS[session], at: stampNow() } };
    await save(u, 'care', care);
    return coachAthlete(u, { id });
  }
  async function coachNote(u, { id, text }) {
    const care = await careDoc(u);
    care.coach.notes = { ...(care.coach.notes || {}), [id]: [...(care.coach.notes?.[id] || []), { at: stampNow(), text: cleanText(text) }] };
    await save(u, 'care', care);
    return coachAthlete(u, { id });
  }
  async function coachAnnounce(u, { text }) {
    const care = await careDoc(u);
    care.coach.announcements = [...(care.coach.announcements || []), { at: stampNow(), text: cleanText(text, 'a message') }];
    await save(u, 'care', care);
    return coachRoster(u);
  }

  // ----- employer (group totals only) -----
  async function employerDash(u) {
    const care = await careDoc(u);
    const joined = !!care.links.employer?.active;
    return { lead: PRO_ROLES.employer.person, minGroup: PRO_ROLES.employer.minGroup, ...employerProgram(joined), challenges: [...employerProgram(joined).challenges, ...(care.employer.challenges || [])], announcements: care.employer.announcements || [], youJoined: joined };
  }
  async function employerAnnounce(u, { text }) {
    const care = await careDoc(u);
    care.employer.announcements = [...(care.employer.announcements || []), { at: stampNow(), text: cleanText(text, 'a message') }];
    await save(u, 'care', care);
    return employerDash(u);
  }
  async function employerChallenge(u, { name, kind, days }) {
    const care = await careDoc(u);
    const nm = String(name || '').trim().slice(0, 60) || `${kind || 'Steps'} challenge`;
    care.employer.challenges = [...(care.employer.challenges || []), { name: nm, kind: ['Steps', 'Sleep', 'Breathing', 'Hydration'].includes(kind) ? kind : 'Steps', joined: 0, days: [7, 14, 21, 28].includes(Number(days)) ? Number(days) : 14, dayNow: 0, startsOn: addDays(today(), 1) }];
    await save(u, 'care', care);
    return employerDash(u);
  }

  // ----- provider -----
  async function livePatient(u, link) {
    const { data, wear } = await ctx(u);
    const t = today();
    const p = data.profile;
    const c = computeCore(data, wear, t);
    const sh = link.share || {};
    const nights = c.asm.nights.filter((n) => n.rhr != null);
    const rhrOf = (from, to) => { const xs = nights.filter((n) => n.date > addDays(t, -from) && n.date <= addDays(t, -to)).map((n) => n.rhr); return xs.length ? mean(xs) : null; };
    const recent = rhrOf(7, 0), older = rhrOf(35, 28);
    const sleeps = c.asm.nights.filter((n) => n.date > addDays(t, -14)).map((n) => n.tstH);
    const steps = []; for (let i = 1; i <= 14; i++) if (c.asm.stepsByDate[addDays(t, -i)] != null) steps.push(c.asm.stepsByDate[addDays(t, -i)]);
    const wl = p.weightLog || [];
    const w90 = wl.filter((x) => x.date >= addDays(t, -90));
    const results = data.labs?.results || [];
    const labs = [];
    for (const key of [...new Set(results.map((r) => r.key))]) {
      const rs = results.filter((r) => r.key === key).sort((a, b) => (a.date < b.date ? -1 : 1));
      const m = markerByKey(key); if (!m) continue;
      const last = rs.at(-1), prev = rs.at(-2);
      labs.push({ key, name: m.name, value: last.value, prev: prev?.value ?? null, unit: m.unit, status: markerStatus(m, last.value).word, date: last.date });
    }
    const lastLab = labs.map((l) => l.date).sort().at(-1);
    return { id: 'me', name: p.name || 'You', live: true, age: ageFrom(p.dob, t), sex: p.sex, conditions: p.conditions || [],
      weightKg: sh.body ? p.weightKg || null : null, weightChange90: sh.body && w90.length > 1 ? round(w90.at(-1).kg - w90[0].kg, 1) : null,
      rhr: sh.activity && recent ? round(recent) : null, rhrTrend: sh.activity && recent && older ? round(recent - older) : null,
      sleepAvg: sh.activity && sleeps.length ? round(mean(sleeps), 1) : null, stepsAvg: sh.activity && steps.length ? round(mean(steps)) : null,
      labs: sh.labs ? labs : [], labsMonthsAgo: sh.labs && lastLab ? Math.floor(daysBetween(lastLab, t) / 30) : null,
      lastVisit: addDays(t, -120), nextVisit: null, share: sh, notShared: Object.keys(SHARE).filter((k) => !sh[k]) };
  }
  async function patients(u) {
    const care = await careDoc(u);
    const link = care.links.provider;
    const t = today();
    const samples = samplePatients().map((x) => ({ ...x, lastVisit: addDays(t, x.lastVisit), nextVisit: x.nextVisit != null ? addDays(t, x.nextVisit) : null }));
    const list = [...(link?.active ? [await livePatient(u, link)] : []), ...samples];
    return list.map((x) => { const extra = care.provider.patients?.[x.id] || {}; return { ...x, alerts: providerAlerts(x), notes: extra.notes || [], orders: extra.orders || [], referred: extra.referred || null }; });
  }
  async function providerRoster(u) {
    const list = await patients(u);
    const t = today();
    const sorted = [...list].sort((a, b) => b.alerts.filter((x) => x.level === 'warn').length - a.alerts.filter((x) => x.level === 'warn').length || b.alerts.length - a.alerts.length);
    return { provider: PRO_ROLES.provider.person, today: t, patients: sorted,
      stats: { patients: list.length, careGaps: list.filter((p) => p.alerts.some((a) => a.key === 'overdue')).length, rising: list.filter((p) => p.alerts.some((a) => a.key.startsWith('rise_'))).length, visitsSoon: list.filter((p) => p.nextVisit && daysBetween(t, p.nextVisit) <= 14).length } };
  }
  async function providerPatient(u, { id }) {
    const x = (await patients(u)).find((p) => p.id === id);
    if (!x) throw new Error(id === 'me' ? 'This patient has stopped sharing with you.' : 'Patient not found');
    return { ...x, provider: PRO_ROLES.provider.person, dietitian: PRO_ROLES.dietitian.person, labOptions: ['HbA1c', 'Lipid panel', 'Ferritin and iron studies', 'Vitamin D', 'Basic metabolic panel'] };
  }
  async function providerAct(u, { id, op, text, test }) {
    const care = await careDoc(u);
    const pts = (care.provider.patients ||= {});
    const rec = (pts[id] ||= {});
    if (op === 'note') rec.notes = [...(rec.notes || []), { at: stampNow(), text: cleanText(text) }];
    else if (op === 'order') rec.orders = [...(rec.orders || []), { at: stampNow(), test: String(test || 'Follow-up labs').slice(0, 60), status: 'Ordered' }];
    else if (op === 'refer') {
      rec.referred = { to: 'dietitian', at: stampNow(), reason: String(text || '').trim().slice(0, 300) || 'Nutrition support between visits' };
      if (id === 'me' && !care.links.dietitian?.active) care.referrals.push({ from: 'provider', to: 'dietitian', at: stampNow(), reason: rec.referred.reason });
      if (id === 'me') { const rd = await rdDoc(u); rd.member.notes = [...(rd.member.notes || []), { at: stampNow(), text: `Referral from ${PRO_ROLES.provider.person.name}: ${rec.referred.reason}` }]; await save(u, 'rd', rd); }
    } else throw new Error('Unknown action');
    await save(u, 'care', care);
    return providerPatient(u, { id });
  }
  const minToClock24 = (m) => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;

  // ---------------- Stress (F13) and Energy (F14) ----------------
  function stressFor(data, wear, c, date) {
    const isToday = date === today();
    const base = stressBaseline({ daytime: wear.daytime || [], nights: c.asm.nights, date });
    const checkin = data.days[date]?.checkin || null;
    return stressDay({ date, daytime: wear.daytime || [], base, hrMax: c.hm.value, checkin, isToday, nowMin: nowMin() });
  }
  function energyFor(data, wear, c, date, stress) {
    const p = data.profile;
    const night = c.night;
    const wakeMin = night?.bedEndMin ?? p.usualWakeMin ?? 7 * 60;
    const bedMin = c.bed;
    const nights = [...c.asm.nights];
    if (!night && c.checkin?.sleepHours) nights.push({ date, tstH: c.checkin.sleepHours, bedEndMin: wakeMin });
    const sp = sleepPressure({ nights, date, wakeMin, bedMin });
    const isToday = date === today();
    const workouts = c.asm.workouts.filter((w) => w.date === date);
    const e = energyDay({ S_wake: sp.S_wake, recovery: c.recovery?.score, wakeMin, bedMin, nowMin: isToday ? nowMin() : bedMin + 1440, stress, workouts, checkinEnergy: c.checkin?.energy ?? null });
    if (!e) return null;
    return { ...e, wakeMin, bedMin, tstH: sp.tstH, source: c.hasWearable ? 'wearable' : 'phone', confidence: c.hasWearable && night?.hrv ? 'High' : 'Medium' };
  }
  async function energyStress(u) {
    const { data, wear } = await ctx(u);
    const t = today();
    const c = computeCore(data, wear, t);
    const stress = stressFor(data, wear, c, t);
    const energy = energyFor(data, wear, c, t, stress);
    const series = [];
    for (let i = 13; i >= 1; i--) {
      const d = addDays(t, -i);
      const cd = computeCore(data, wear, d);
      const sd = stressFor(data, wear, cd, d);
      let en = null; try { en = energyFor(data, wear, cd, d, sd); } catch (err) { en = null; }
      series.push({ date: d, am: sd.am.value, pm: sd.pm.value, day: sd.day, mood: cd.checkin?.mood ?? null, feltEnergy: cd.checkin?.energy ?? null, energyWake: en?.atWake ?? null, energyLow: en?.curve?.length ? Math.round(Math.min(...en.curve.map((p) => p.v))) : null });
    }
    series.push({ date: t, am: stress.am.value, pm: stress.pm.value, day: stress.day, mood: c.checkin?.mood ?? null, feltEnergy: c.checkin?.energy ?? null, energyWake: energy?.atWake ?? null, energyLow: null });
    const base = stressBaseline({ daytime: wear.daytime || [], nights: c.asm.nights, date: t });
    const avg7 = mean(series.slice(-8, -1).map((x) => x.day).filter((v) => v != null));
    return {
      date: t, nowMin: nowMin(), stress, energy, series, alert: stressAlert(series),
      stressAvg7: Number.isFinite(avg7) ? Math.round(avg7) : null,
      mind: (() => {
        const W = ['', 'Low', 'Low', 'Okay', 'Good', 'Great'];
        const moods = series.slice(-7).map((x) => x.mood).filter((v) => v != null);
        const m7 = moods.length ? mean(moods) : null;
        return { mood: c.checkin?.mood ?? null, moodWord: c.checkin?.mood != null ? W[Math.round(c.checkin.mood)] : null, stressSaid: c.checkin?.stress ?? null, mood7: m7 != null ? Math.round(m7 * 10) / 10 : null, mood7Word: m7 != null ? W[Math.round(m7)] : null, logged7: moods.length };
      })(),
      baseline: { days: base.days, active: base.active, rhr: base.rhr, hrvReadings: base.hrvReadings },
      device: wear.dayDev ? deviceById(wear.dayDev)?.name : null, hasWearable: c.hasWearable,
      readings: READINGS, versions: { stress: STRESS_VERSION, energy: ENERGY_VERSION },
    };
  }

  // ---------------- Calorie deficit ----------------
  // Weight loss v2 (F5 v2): learned maintenance from logs + weigh-ins, trend weight, curved projection, plateau
  function weightLossV2({ data, wear, p, t, plan, paceOptions, enabled, usual, kcalOf }) {
    const days = [];
    for (let i = 42; i >= 1; i--) {
      const d = addDays(t, -i);
      const dm = data.days[d]?.meals || [];
      const kcal = round(kcalOf(dm, 'kcal'));
      days.push({ date: d, kcal, complete: dm.filter((m) => m.name !== 'Snack').length >= usual }); // all usual meals: learning needs fully logged days
    }
    const log = p.weightLog || [];
    const lm = learnedMaintenance({ formulaTdee: plan.tdee, days, log, today: t, dietStart: enabled ? p.deficitStartedAt : null });
    const weightNow = lm.trendNow ?? p.weightKg;
    const AF = plan.AF;
    const startWeek = enabled && p.deficitStartedAt ? Math.max(1, Math.floor(daysBetween(p.deficitStartedAt, t) / 7) + 1) : 1;
    // targets from the learned maintenance, same pace rules and floor
    const paces = paceOptions.map((x) => {
      const target = Math.max(calorieFloor(p.sex), round(Math.max(lm.tdee * (1 - x.pct), lm.tdee - (0.01 * bodyBasis(p).kg * 7700) / 7)));
      const range = p.targetWeightKg ? projectionRange({ weightKg: weightNow, targetKg: p.targetWeightKg, intake: target, tdee: lm.tdee, AF, startWeek, today: t }) : null;
      const first = projectionRange({ weightKg: weightNow, targetKg: weightNow - 50, intake: target, tdee: lm.tdee, AF, startWeek, today: t });
      return { id: x.id, target, daily: round(lm.tdee - target), firstMonthKg: first?.firstMonthKg ?? null, range };
    });
    const pace = PACES[p.deficitPace] ? p.deficitPace : 'gentle';
    const mine = paces.find((x) => x.id === pace);
    const trend = lm.trend.filter((x) => x.date >= addDays(t, -42));
    const plateau = plateauCheck({ trend: lm.trend, days, today: t, losing: p.weightGoal === 'lose' });
    const change28 = (() => { const a = lm.trend.find((x) => x.date >= addDays(t, -28)); return a && lm.trendNow != null ? round(lm.trendNow - a.trend, 1) : null; })();
    return {
      version: WL_VERSION, learned: lm.learned, maintenance: lm.tdee, formulaTdee: lm.formulaTdee, observed: lm.observed, missing: lm.missing, k: lm.k,
      trend, trendNow: lm.trendNow, change28, paces, mine, plateau,
      proteinGPerKg: p.weightGoal === 'lose' ? PROTEIN_DEFICIT_G_PER_KG : null,
      proteinG: p.weightGoal === 'lose' && p.weightKg ? Math.round(PROTEIN_DEFICIT_G_PER_KG * p.weightKg) : null,
    };
  }
  async function deficit(u) {
    const { data, wear } = await ctx(u);
    const t = today();
    const p = data.profile;
    const c = computeCore(data, wear, t);
    const safety = deficitSafety({ profile: p, age: ageFrom(p.dob, t), lifeStage: data.cycle?.lifeStage });
    if (safety?.hidden) return { hidden: true, reason: safety.reason };
    const pace = PACES[p.deficitPace] ? p.deficitPace : 'gentle';
    const plan = deficitPlan({ REE: c.en.REE, AF: c.en.AF, sex: p.sex, weightKg: p.weightKg, pace });
    const paceOptions = Object.values(PACES).map((x) => ({ ...x, ...deficitPlan({ REE: c.en.REE, AF: c.en.AF, sex: p.sex, weightKg: p.weightKg, pace: x.id }) }));
    const kcalOf = (meals, k) => sum(meals.map((m) => m[k] ?? m.kcal ?? 0));
    const meals = c.day.meals || [];
    const usual = p.usualMeals || 3;
    const eaten = { low: round(kcalOf(meals, 'kcalLow')), high: round(kcalOf(meals, 'kcalHigh')), kcal: round(kcalOf(meals, 'kcal')), meals: meals.length, usual };
    const days7 = [];
    for (let i = 7; i >= 1; i--) {
      const d = addDays(t, -i);
      const dm = data.days[d]?.meals || [];
      const mainMeals = dm.filter((m) => m.name !== 'Snack').length; // snacks don't count toward "3 of 3 meals"
      const cd = computeCore(data, wear, d);
      const tdee = round(cd.en.REE * cd.en.AF);
      const kcal = round(kcalOf(dm, 'kcal'));
      const complete = mainMeals >= usual || (dm.length >= 2 && kcal >= 0.6 * tdee); // all usual meals, or most of the day's food clearly logged
      const burned = burnFor(data, cd, d).total;
      days7.push({ date: d, tdee, burned, kcal, meals: mainMeals, complete, deficit: complete ? tdee - kcal : null });
    }
    const week = weekSummary(days7);
    const log = (p.weightLog?.length ? p.weightLog : p.weightKg ? [{ date: p.createdAt || t, kg: p.weightKg }] : []).slice(-30);
    const enabled = p.weightGoal === 'lose' && !safety;
    const v2 = weightLossV2({ data, wear, p, t, plan, paceOptions, enabled, usual, kcalOf });
    // Learned maintenance drives the target once there is enough data (F5 v2); the meal plan reads it too.
    const eff = v2.learned && !safety ? { tdee: v2.maintenance, target: v2.mine.target, daily: v2.mine.daily, learned: true } : { tdee: plan.tdee, target: plan.target, daily: plan.daily, learned: false };
    const want = v2.learned ? v2.maintenance : null;
    if ((p.learnedTdee ?? null) !== want) { const prof = await store.get(u, 'profile'); prof.learnedTdee = want; await save(u, 'profile', prof); }
    return {
      hidden: false, paused: !!safety, pausedReason: safety?.reason || null, enabled, pace, paces: paceOptions, plan, floor: calorieFloor(p.sex),
      burned: burnFor(data, c, t),
      eff,
      today: { ...eaten, deficit: meals.length ? dayDeficit({ tdee: eff.tdee, kcalLow: eaten.low, kcalHigh: eaten.high }) : null, left: round(eff.target - eaten.kcal), complete: meals.length >= usual },
      days7, week, weightKg: p.weightKg || null, targetKg: p.targetWeightKg || null, units: p.units || 'metric', weightLog: log,
      projection: enabled ? projection({ weightKg: p.weightKg, targetKg: p.targetWeightKg, daily: plan.daily, today: t }) : null,
      startedAt: p.deficitStartedAt || null,
      v2,
    };
  }
  async function setDeficitGoal(u, { enabled, pace, targetKg, weightKg }) {
    const p = await store.get(u, 'profile');
    const t = today();
    if (weightKg != null && weightKg !== '') {
      const w = Number(weightKg);
      if (!(w >= 30 && w <= 300)) throw new Error('Please enter a weight between 30 and 300 kg.');
      if (w !== p.weightKg) { p.weightKg = w; p.weightLog = [...(p.weightLog || []).filter((x) => x.date !== t), { date: t, kg: w }].slice(-120); }
    }
    if (enabled === false) { p.weightGoal = 'maintain'; }
    else {
      if (!p.weightKg) throw new Error('Add your current weight first.');
      p.weightGoal = 'lose';
      if (PACES[pace]) p.deficitPace = pace;
      if (!p.deficitStartedAt) p.deficitStartedAt = t;
    }
    if (targetKg !== undefined) {
      const tk = targetKg === '' || targetKg == null ? null : Number(targetKg);
      if (tk != null && !(tk >= 30 && tk < (p.weightKg || 300))) throw new Error('A target weight needs to be below your current weight.');
      p.targetWeightKg = tk;
    }
    await save(u, 'profile', p);
    return deficit(u);
  }
  async function logWeight(u, { kg, source }) {
    const w = Number(kg);
    if (!(w >= 30 && w <= 300)) throw new Error('Please enter a weight between 30 and 300 kg.');
    const p = await store.get(u, 'profile');
    const t = today();
    const before = p.weightKg || null;
    p.weightLog = [...(p.weightLog || []).filter((x) => x.date !== t), { date: t, kg: w, ...(source === 'photo' ? { source: 'photo' } : {}) }].slice(-120);
    // Targets follow the smoothed trend, not a single weigh-in, so one heavy morning never moves protein or water.
    const tr = trendWeights(p.weightLog);
    p.weightKg = round(tr[tr.length - 1].trend, 1);
    const pt = (await store.get(u, 'train'))?.plan?.proteinGPerKg || 1.2; // same factor the Nutrition screen uses
    const tgt = (kg) => ({ protein: round(pt * kg), water: Math.round((33 * kg) / 10) * 10 });
    if (before) {
      const a = tgt(before), b = tgt(p.weightKg);
      if (a.protein !== b.protein || Math.abs(a.water - b.water) >= 50) p.targetsNote = { date: t, from: a, to: b, trendKg: p.weightKg };
    }
    await save(u, 'profile', p);
    return { ok: true, trendKg: p.weightKg, targetsNote: p.targetsNote?.date === t ? p.targetsNote : null };
  }

  // ---------------- Health Genie ----------------
  // Today's plan for Health Genie: what is left to do, in order, for spoken or written updates
  function summarizePlan(cats) {
    if (!cats) return null;
    const left = [];
    for (const when of ['AM', 'PM']) for (const cat of cats) for (const it of cat.items) if (!it.done && it.when === when) left.push({ area: cat.name, when, text: it.text, oneThing: !!it.oneThing });
    const done = cats.reduce((n, c) => n + c.done, 0), total = cats.reduce((n, c) => n + c.total, 0);
    return { done, total, goals: cats.map((c) => `${c.name}: ${c.goal}`), left };
  }

  async function geniePacket(u) {
    const { data, wear } = await ctx(u);
    const t = today();
    const td = buildToday(data, wear, t, data.history);
    const c = td.c;
    const f = td.facts;
    const labs = foundationScore(data.labs.results || [], t);
    const consentCycle = data.cycle.enabled;
    const nextDay = nextTrainingDay(data, t);
    const planned = todaysPlanned(data, t);
    return {
      date: t, name: data.profile.name, status: c.fused.WS, band: c.band?.name, confidence: c.conf, readiness: c.ready,
      pillars: Object.fromEntries(Object.entries(td.pillars).map(([k, v]) => [k, v ? Math.round(v.score) : null])),
      avgSleep3: f.avgSleep3 ? fmtHours(f.avgSleep3) : null, sleepNeed: fmtHours(c.N.N), lastNight: c.night ? fmtHours(c.night.tstH) : null,
      hrvZ: c.recovery?.z ?? null, rhrDelta: c.recovery?.delta ?? null, lateCaffeineDays: f.lateCafDays,
      stepsYesterday: c.activity?.steps ?? null, stepTarget: c.activity?.target ?? null, aerobicMinutes7d: c.activity?.mvpa7 ?? null,
      oneThing: td.oneThing?.title || 'Check in first', oneThingWhy: td.oneThing?.why || null, focusHabit: td.habit.focus ? actionById(td.habit.focus.actionId)?.title : null,
      trainingVerdict: td.session?.verdict?.verdict, sessionNote: td.session?.verdict?.note, plannedSession: planned?.name || null,
      trainingGate: td.session?.verdict?.gate || null, sessionOptionsToday: (td.session?.verdict?.allowed || []).join(', ') || null,
      nextTrainingDay: new Date(nextDay + 'T12:00').toLocaleDateString('en-US', { weekday: 'long' }),
      proteinSoFar: round(c.nutrition?.protein || 0), proteinTarget: round((data.train.plan?.proteinGPerKg || 1.2) * bodyBasis(data.profile).kg),
      targetsEstimated: c.body.weightEstimated ? 'Weight not given: protein and water targets are estimated ranges. Suggest adding weight in Profile.' : null,
      fluidMl: c.fluid, waterTargetMl: c.wt, windDown: minToClock(c.bed - 20),
      allergies: (data.profile.allergies || []).join(', ') || null, goals: data.memory.goals.map((g) => g.text), constraints: data.memory.constraints.map((g) => g.text), tone: data.memory.preferences?.tone,
      cycle: consentCycle && c.cycLinked && c.cyc.pred ? { day: c.cyc.pred.CD, phase: c.cyc.phase?.phase, label: c.cyc.phase?.label, next: c.cyc.pred.next, normalNote: c.cyc.phase?.phase === 'Luteal' ? 'A slightly higher resting heart rate is normal for this phase.' : '' } : null,
      foundation: labs.score != null ? { score: labs.score, date: labs.testDate, worthALook: labs.rows.filter((r) => r.status === 'Worth a look').map((r) => r.name).join(', ') || null } : null,
      todayPlan: await (async () => { try { return summarizePlan((await getToday(u)).planCategories); } catch (err) { return null; } })(),
      ...(() => { try { const st = stressFor(data, wear, c, t); const e = energyFor(data, wear, c, t, st); return { energyNow: e?.now ?? null, energyBand: e?.band?.name ?? null, energyGoodUntil: e?.goodUntilMin != null ? minToClock(e.goodUntilMin) : null, stressAm: st.am.value, stressPm: st.pm.value, stressDay: st.day }; } catch (err) { return {}; } })(),
    };
  }

  async function genieChat(u, { text }) {
    const chat = (await store.get(u, 'chat')) || { messages: [], actions: [] };
    const userMsg = { id: uid('msg'), role: 'user', text, at: now().toISOString() };
    chat.messages.push(userMsg);
    const flag = redFlag(text);
    let reply;
    if (flag) {
      // Approved copy only, no model free text; training paused (PRD 8.3)
      reply = { id: uid('msg'), role: 'assistant', safety: { key: flag, ...SAFETY_RESPONSES[flag] }, text: SAFETY_RESPONSES[flag].body, at: now().toISOString() };
      const train = (await store.get(u, 'train')) || EMPTY.train;
      train.overrides = { ...(train.overrides || {}), [today()]: { code: 'rest', verdict: 'Rest', reason: 'safety' } };
      await save(u, 'train', train);
      if (flag === 'ed') { const p = await store.get(u, 'profile'); p.edFlag = true; await save(u, 'profile', p); }
    } else {
      const packet = await geniePacket(u);
      let out = null, source = 'stub';
      if (ai.available()) {
        const prompt = buildPrompt(packet, chat.messages.slice(0, -1).filter((m) => !m.safety), text);
        for (let attempt = 0; attempt < 2 && !out; attempt++) {
          try {
            const r = await ai.genie(prompt);
            if (r && typeof r.reply === 'string') {
              const chk = postCheck(r.reply, packet, text); // F10.2
              if (chk.ok) { out = r; source = r.model || 'claude'; }
            }
          } catch (e) { if (e?.code === 'not_granted' || e?.code === 'sampling_disabled') break; }
        }
      }
      if (!out) out = stubReply(packet, text);
      reply = { id: uid('msg'), role: 'assistant', text: out.reply, chips: (out.chips || []).slice(0, 3), action: out.action ? { ...out.action, id: uid('act'), status: 'proposed' } : null, quickReplies: (out.quickReplies || []).slice(0, 2), source, at: now().toISOString() };
    }
    chat.messages.push(reply);
    await save(u, 'chat', chat);
    return { reply, messages: chat.messages };
  }

  async function genieStream(u) { return (await store.get(u, 'chat')) || { messages: [], actions: [] }; }

  async function genieAction(u, { messageId, decision }) {
    const chat = (await store.get(u, 'chat')) || { messages: [], actions: [] };
    const m = chat.messages.find((x) => x.id === messageId);
    if (!m?.action || m.action.status !== 'proposed') return { ok: false };
    const a = m.action;
    if (decision === 'confirm') {
      // Validated tool calls (PRD 8.1): the backend checks every parameter.
      if (a.type === 'log_water') { const ml = Math.min(1000, Math.max(50, Number(a.params?.ml) || 250)); await logWater(u, { ml }); a.result = `Logged ${ml} ml`; }
      else if (a.type === 'move_workout') {
        const train = (await store.get(u, 'train')) || EMPTY.train;
        const data = await load(u);
        const planned = todaysPlanned(data, today());
        const to = nextTrainingDay(data, today());
        if (planned) { train.moved = [...(train.moved || []), { from: today(), to, sessionIndex: planned.index }]; a.result = `Moved to ${new Date(to + 'T12:00').toLocaleDateString('en-US', { weekday: 'long' })}; today is a 20 min zone 2 walk`; }
        else a.result = 'Nothing was planned today, so nothing moved';
        await save(u, 'train', train);
      } else if (a.type === 'set_reminder') {
        const r = (await store.get(u, 'reminders')) || [];
        r.push({ id: uid('rem'), time: String(a.params?.time || '9:00 pm').slice(0, 10), text: String(a.params?.text || a.title).slice(0, 80), created: today() });
        await save(u, 'reminders', r);
        a.result = `Reminder set for ${a.params?.time || '9:00 pm'}`;
      } else { a.result = 'That action is not available'; a.status = 'rejected'; }
      if (a.status !== 'rejected') a.status = 'done';
      chat.actions = [...(chat.actions || []), { at: now().toISOString(), title: a.title, result: a.result }];
    } else a.status = 'dismissed';
    await save(u, 'chat', chat);
    return { ok: true, action: a };
  }

  async function flagAnswer(u, { messageId }) {
    const chat = (await store.get(u, 'chat')) || { messages: [] };
    const m = chat.messages.find((x) => x.id === messageId);
    if (m) m.flagged = true;
    await save(u, 'chat', chat);
    return { ok: true };
  }

  async function getMemory(u) {
    const mem = (await store.get(u, 'memory')) || EMPTY.memory;
    const h = (await store.get(u, 'history')) || [];
    const ids = [...new Set(h.map((r) => r.actionId))];
    const works = ids.map((id) => ({ id, title: actionById(id)?.title, rate: Math.round(100 * successRate(h, id)), n: h.filter((r) => r.actionId === id).length }))
      .filter((x) => x.title && x.n >= 2).sort((a, b) => b.rate - a.rate).slice(0, 5);
    return { ...mem, worksForMe: works };
  }
  async function updateMemory(u, mem) {
    const cur = (await store.get(u, 'memory')) || EMPTY.memory;
    const next = { ...cur, ...mem };
    delete next.worksForMe;
    await save(u, 'memory', next);
    return getMemory(u);
  }

  // ---------------- Progress ----------------
  async function progress(u) {
    const { data, wear } = await ctx(u);
    const t = today();
    const h = data.history;
    const hs = habitState(h, t);
    // Heat calendar of One Thing outcomes, 12 weeks
    const cells = [];
    const start = addDays(t, -83 - weekday(addDays(t, -83)) + 1);
    for (let d = start; d <= t; d = addDays(d, 1)) {
      const r = h.find((x) => x.date === d);
      cells.push({ date: d, v: r?.outcome === 'done' ? 3 : r?.outcome === 'partly' ? 2 : r?.outcome === 'skipped' || r?.outcome === 'notforme' ? 1 : 0 });
    }
    // Momentum: recency-weighted One Thing follow-through over 28 days (demo definition, PD)
    const momentumAt = (end) => {
      let num = 0, den = 0;
      for (let i = 0; i < 28; i++) {
        const d = addDays(end, -i);
        const r = h.find((x) => x.date === d);
        const w = Math.pow(0.95, i);
        den += w;
        num += w * (r?.outcome === 'done' ? 1 : r?.outcome === 'partly' ? 0.5 : 0);
      }
      return Math.round((100 * num) / den);
    };
    const momentum = momentumAt(t);
    const trend = [3, 2, 1, 0].map((w) => momentumAt(addDays(t, -7 * w)));
    const doneN = h.filter((r) => r.outcome === 'done').length;
    let best = 0, run = 0;
    for (const cell of cells) { if (cell.v >= 2) { run++; best = Math.max(best, run); } else run = 0; }
    const ladderIdx = (() => {
      const g = hs.graduated.map((x) => actionById(x.actionId)?.ladder).filter(Boolean);
      let i = 0; while (i < LADDER.length && g.includes(LADDER[i].id)) i++; return i;
    })();
    // goals and habits progress (7/30 day)
    const last = (n) => h.filter((r) => daysBetween(r.date, t) < n);
    const rate = (arr) => (arr.length ? Math.round((100 * arr.filter((r) => r.outcome === 'done').length) / arr.length) : 0);
    const steps30 = [];
    for (let i = 29; i >= 0; i--) { const d = addDays(t, -i); steps30.push({ date: d, v: wear.stepsByDate[d] ?? null }); }
    const goalsRows = (data.profile.goals || []).map((g) => {
      const map = { 'Sleep better': 'sleep', 'More energy': 'recovery', 'Build strength': 'activity', 'Lose weight': 'nutrition', 'Eat better': 'nutrition', 'Move more': 'activity', 'Reduce stress': 'recovery', 'Train smarter': 'activity', 'Understand my data': 'sleep' };
      const pillar = map[g] || 'activity';
      const rs = last(7).filter((r) => actionById(r.actionId)?.pillar === pillar);
      return { goal: g, pillar, done: rs.filter((r) => r.outcome === 'done').length, of: 7 };
    });
    const weekly = weeklyReview(data, wear, t);
    return {
      momentum, trend, cells, doneN, graduatedN: hs.graduated.length, bestStreak: best,
      focus: hs.focus ? { ...hs.focus, title: fill(actionById(hs.focus.actionId)?.title || '', {}), twoMin: actionById(hs.focus.actionId)?.twoMin } : null,
      graduated: hs.graduated.map((g) => ({ ...g, title: fill(actionById(g.actionId)?.title || '', {}) })), backOff: hs.backOff,
      ladder: LADDER.map((l, i) => ({ ...l, state: i < ladderIdx ? 'graduated' : i === ladderIdx ? 'current' : 'locked' })),
      rate7: rate(last(7)), rate30: rate(last(30)), goalsRows, steps30, goals: data.profile.goals, struggles: data.profile.struggles, weekly,
    };
  }

  function weeklyReview(data, wear, t) {
    const wk = (off) => { const out = []; for (let i = 0; i < 7; i++) { const cc = computeCore(data, wear, addDays(t, -i - off)); out.push(cc); } return out; };
    const thisW = wk(0), prevW = wk(7);
    const avg = (arr, f) => { const v = arr.map(f).filter((x) => x != null); return v.length ? mean(v) : null; };
    const s1 = avg(thisW, (c) => c.night?.tstH), s0 = avg(prevW, (c) => c.night?.tstH);
    const ws1 = avg(thisW, (c) => c.fused.WS), ws0 = avg(prevW, (c) => c.fused.WS);
    const done = data.history.filter((r) => daysBetween(r.date, t) < 7 && r.outcome === 'done').length;
    const cards = [
      { type: 'Win', title: `${done} One Things done this week`, body: done >= 4 ? 'That is the habit-building zone. Small and steady is working.' : 'Every one counts. Next week, aim for one more.' },
      s1 != null && s0 != null ? { type: 'Pattern', title: `Sleep ${s1 >= s0 ? 'up' : 'down'} ${fmtHours(Math.abs(s1 - s0))} a night`, body: `You averaged ${fmtHours(s1)} this week vs ${fmtHours(s0)} last week. Weeks with fewer late coffees tended to go with longer sleep (an association, not proof).` } : null,
      ws1 != null ? { type: 'Pattern', title: `Average status ${Math.round(ws1)}`, body: ws0 != null ? `${ws1 >= ws0 ? 'Up' : 'Down'} ${Math.abs(Math.round(ws1 - ws0))} points from last week.` : 'Your first full week.' } : null,
      { type: 'Next week', title: 'One thing to protect', body: 'Keep your focus habit going 5 of 7 days. That is the rule that makes it stick.' },
    ].filter(Boolean);
    return { cards, generatedBy: 'Weekly review engine (structured data only)' };
  }

  async function updateGoals(u, { goals, struggles }) {
    const p = await store.get(u, 'profile');
    if (goals) p.goals = goals.slice(0, 3);
    if (struggles) p.struggles = struggles.slice(0, 3);
    await save(u, 'profile', p);
    return { ok: true };
  }

  // ---------------- Train ----------------
  async function train(u) {
    const { data, wear } = await ctx(u);
    const t = today();
    const c = computeCore(data, wear, t);
    const td = buildToday(data, wear, t, data.history);
    const fit = fitnessScore({ profile: data.profile, today: t, nights: c.asm.nights, workouts: c.asm.workouts, sets: data.train.sets, tests: data.train.tests });
    const lm = loadMetrics(c.asm.workouts, t, c.hm.value);
    const readinessHistory = [];
    for (let i = 6; i >= 0; i--) readinessHistory.push(computeCore(data, wear, addDays(t, -i)).ready);
    const checkins = []; for (let i = 6; i >= 0; i--) checkins.push(data.days[addDays(t, -i)]?.checkin);
    const lowHrvDays = c.asm.nights.filter((n) => n.hrv && daysBetween(n.date, t) < 7 && c.base.hrvBaselineMs && Math.log(n.hrv) < Math.log(c.base.hrvBaselineMs) - c.base.hrvSigma).length;
    const dl = deloadSignals({ readinessHistory, nights: c.asm.nights, base: { lowHrvDays, delta: c.recovery?.delta }, checkins, lifts: fit.lifts, load: lm });
    // weekly hard sets per muscle group (F12.8)
    const groupSets = {};
    for (const s of data.train.sets.filter((s) => daysBetween(s.date, t) < 7 && (s.rir ?? 2) <= 4)) for (const g of EXERCISES[s.exercise]?.groups || []) groupSets[g] = (groupSets[g] || 0) + 1;
    const history = c.asm.workouts.filter((w) => daysBetween(w.date, t) < 60).slice().reverse().map((w) => ({ ...w, sourceName: w.source === 'healthtrack' || w.source === 'manual' ? (w.source === 'manual' ? 'Manual' : 'Health Track') : 'Device' }));
    const week = c.asm.workouts.filter((w) => daysBetween(w.date, t) < 7);
    return {
      plan: data.train.plan, session: td.session, readiness: c.ready, band: c.band?.name, fitness: fit, zones: hrZones(data.profile, t, c.asm.workouts, c.base.rhrBaseline),
      load: { ...c.lb, ...lm, daily: lm.daily.slice(-28) }, deload: dl, groupSets, weeklySetTarget: data.train.plan?.weeklySetsStart || 10,
      history, weekSummary: { sessions: week.length, minutes: sum(week.map((w) => w.minutes || 0)), acwr: c.lb.acwr },
      todaySets: data.train.sets.filter((s) => s.date === t), tests: data.train.tests, teen: ageFrom(data.profile.dob, t) < 18,
      entitlements: entitlements(data.profile),
    };
  }

  async function setTrainingGoal(u, cfg) {
    const tr = (await store.get(u, 'train')) || structuredClone(EMPTY.train);
    const flagged = cfg.screen && Object.values(cfg.screen).some(Boolean);
    tr.plan = { ...buildPlan(cfg.goal, Number(cfg.days), Number(cfg.minutes), cfg.experience), equipment: cfg.equipment || [], injuries: cfg.injuries || '', lightOnly: flagged };
    tr.screen = cfg.screen || {};
    await save(u, 'train', tr);
    return tr.plan;
  }

  async function logSet(u, set) {
    const tr = (await store.get(u, 'train')) || structuredClone(EMPTY.train);
    const t = today();
    const rec = { id: uid('set'), date: t, exercise: set.exercise, load: Number(set.load), reps: Number(set.reps), rir: Number(set.rir ?? 2), pain: !!set.pain, source: 'healthtrack' };
    tr.sets.push(rec);
    // a session workout record so Activity and load see it
    let w = tr.workouts.find((x) => x.date === t && x.type === 'Strength' && x.source === 'healthtrack');
    if (!w) { w = { id: uid('w'), date: t, startMin: nowMin(), type: 'Strength', minutes: 0, rpe: 7, strength: true, workingSets: 0, muscleGroups: [], source: 'healthtrack' }; tr.workouts.push(w); }
    w.workingSets += 1; w.minutes = Math.min(90, w.minutes + 4);
    w.muscleGroups = [...new Set([...w.muscleGroups, ...(EXERCISES[set.exercise]?.groups || [])])];
    if (set.pain) tr.painFlags = { ...(tr.painFlags || {}), [set.exercise]: t }; // FIT-10 blocks progression
    await save(u, 'train', tr);
    return { set: rec, e1rm: round(e1rm(rec.load, rec.reps, rec.rir), 1) };
  }

  async function logWorkout(u, w) {
    const tr = (await store.get(u, 'train')) || structuredClone(EMPTY.train);
    const rec = { id: uid('w'), date: w.date || today(), startMin: w.start ? clockToMin(w.start) : nowMin(), type: w.type, minutes: Number(w.minutes), distanceKm: w.distanceKm ? Number(w.distanceKm) : null, rpe: Number(w.rpe || 5), strength: w.type === 'Strength', workingSets: w.type === 'Strength' ? 6 : 0, muscleGroups: w.type === 'Strength' ? ['full body', 'core'] : [], notes: w.notes || '', source: w.source || 'manual', steps: w.steps || null };
    tr.workouts.push(rec);
    if (w.steps) await mutateDay(u, rec.date, (d) => { d.extraSteps = (d.extraSteps || 0) + Number(w.steps); });
    await save(u, 'train', tr);
    return rec;
  }
  async function deleteWorkout(u, { id }) {
    const tr = (await store.get(u, 'train')) || structuredClone(EMPTY.train);
    tr.workouts = tr.workouts.filter((w) => w.id !== id);
    await save(u, 'train', tr);
    return { ok: true };
  }
  async function overrideSession(u, { code }) {
    const tr = (await store.get(u, 'train')) || structuredClone(EMPTY.train);
    const labels = { push: 'Push', planned: 'As planned', lighter: 'Lighter', rest: 'Rest' };
    // The training gate (F12.24) decides which overrides are allowed today.
    const { data, wear } = await ctx(u);
    const c = computeCore(data, wear, today());
    const v = sessionVerdict(c.ready, gateFor(data, c));
    if (!v.allowed.includes(code)) {
      throw new Error(v.gate === 'hard' ? 'Training is paused today and cannot be overridden.' : `Today allows: ${v.allowed.map((k) => labels[k]).join(', ')}.`);
    }
    tr.overrides = { ...(tr.overrides || {}), [today()]: { code, verdict: labels[code], reason: 'user override', at: now().toISOString() } }; // override is logged (FIT-04)
    await save(u, 'train', tr);
    return { ok: true };
  }
  async function logFitnessTest(u, { method, value, minutes, endHr }) {
    const tr = (await store.get(u, 'train')) || structuredClone(EMPTY.train);
    const p = await store.get(u, 'profile');
    const age = ageFrom(p.dob, today());
    let vo2;
    if (method === 'cooper') vo2 = (Number(value) - 504.9) / 44.73; // F12.4
    else vo2 = 132.853 - 0.0769 * bodyBasis(p).kg * 2.2046 - 0.3877 * age + 6.315 * (p.sex === 'male' ? 1 : 0) - 3.2649 * Number(minutes) - 0.1565 * Number(endHr);
    tr.tests = [...(tr.tests || []), { date: today(), method: method === 'cooper' ? 'Cooper 12-minute run' : 'Rockport 1-mile walk', vo2: round(vo2, 1) }];
    await save(u, 'train', tr);
    return { vo2: round(vo2, 1) };
  }

  // ---------------- Labs and Foundation ----------------
  async function labs(u) {
    const data = await load(u);
    const t = today();
    const fs = foundationScore(data.labs.results || [], t);
    const history = {};
    for (const r of (data.labs.results || []).filter((x) => x.confirmed)) (history[r.key] ||= []).push({ date: r.date, value: r.value });
    return { ...fs, reports: data.labs.reports || [], history, markers: MARKERS, entitlements: entitlements(data.profile) };
  }

  async function readLabReport(u, { text, fileName }) {
    const rules = parseLabText(text || '');
    let markers = rules.markers, source = 'rules', testDate = rules.testDate;
    if (ai.available() && text) {
      try {
        const r = await ai.labs({ text: text.slice(0, 20000), markers: MARKERS.map((m) => ({ key: m.key, name: m.name, unit: m.unit })) });
        if (r?.markers?.length) {
          const merged = [];
          for (const m of r.markers) {
            const def = markerByKey(m.key);
            if (!def || m.value == null || Number.isNaN(Number(m.value))) continue;
            const ruleHit = rules.markers.find((x) => x.key === m.key);
            const agree = ruleHit && Math.abs(ruleHit.value - Number(m.value)) < 1e-6;
            merged.push({ key: m.key, name: def.name, value: Number(m.value), unit: m.unit || def.unit, loinc: def.loinc, snippet: m.snippet || ruleHit?.snippet || '', confidence: agree ? 0.95 : 0.6 });
          }
          if (merged.length) { markers = merged; source = 'ai'; testDate = r.testDate || testDate; }
        }
      } catch (e) { /* fall back to rules */ }
    }
    return { fileName, testDate: testDate || today(), markers: markers.map((m) => ({ ...m, status: markerStatus(markerByKey(m.key), m.value).word })), source };
  }

  async function confirmLabs(u, { markers, testDate, fileName }) {
    const lb = (await store.get(u, 'labs')) || structuredClone(EMPTY.labs);
    for (const m of markers.filter((x) => x.confirmed)) {
      lb.results = lb.results.filter((r) => !(r.key === m.key && r.date === testDate));
      lb.results.push({ key: m.key, value: Number(m.value), unit: m.unit, date: testDate, confirmed: true, source: 'PDF upload' });
    }
    lb.reports.push({ id: uid('lab'), date: testDate, name: fileName || 'Lab report.pdf', markers: markers.filter((x) => x.confirmed).length });
    lb.unseen = true; // shows "New lab results" on Today once
    await save(u, 'labs', lb);
    return labs(u);
  }

  // ---------------- Cycle ----------------
  async function cycle(u) {
    const { data, wear } = await ctx(u);
    const t = today();
    const c = computeCore(data, wear, t);
    const cy = data.cycle;
    if (!cy.enabled) return { enabled: false };
    const pred = c.cyc.pred;
    const days = [];
    if (pred) for (let i = 0; i < Math.max(28, Math.round(pred.Lhat)); i++) { const d = addDays(pred.lastStart, i); days.push({ date: d, cd: i + 1, phase: phaseOn(pred, cy, c.asm.nights, d)?.phase }); }
    return {
      enabled: true, storage: cy.storage, lifeStage: cy.lifeStage, pred, phase: c.cyc.phase, shift: c.cyc.shift, SB: c.cyc.SB, notices: c.cyc.notices,
      today: t, todayFlow: cy.flow?.[t] ?? 0, todaySymptoms: cy.symptoms?.[t] || {}, days, periods: cy.periods, symptomsList: SYMPTOMS, flows: FLOWS,
      recoveryNote: !c.cycLinked ? 'On this phone only: cycle data stays here for tracking and predictions. Phase-aware Recovery, cycle-aware One Thing and Genie need encrypted sync.' : c.cyc.phase?.phase === 'Luteal' ? (c.cyc.shift ? `Luteal phase: Recovery is adjusted for your usual +${c.cyc.shift.dRhr} bpm resting heart rate.` : 'Luteal phase: some rise in resting heart rate is expected. After 2 cycles Recovery adjusts for your own shift.') : null,
      entitlements: entitlements(data.profile),
    };
  }
  async function setCycle(u, cfg) {
    const cy = { ...EMPTY.cycle, ...((await store.get(u, 'cycle')) || {}) };
    Object.assign(cy, cfg);
    if (cfg.lastPeriodStart && !cy.periods.find((p) => p.start === cfg.lastPeriodStart)) cy.periods.push({ start: cfg.lastPeriodStart, end: addDays(cfg.lastPeriodStart, 4) });
    delete cy.lastPeriodStart;
    await save(u, 'cycle', cy);
    return cycle(u);
  }
  async function logCycleDay(u, { date, flow, symptoms }) {
    const cy = { ...EMPTY.cycle, ...((await store.get(u, 'cycle')) || {}) };
    const d = date || today();
    if (flow != null) {
      cy.flow = { ...cy.flow, [d]: flow };
      if (flow >= 2) {
        const last = cy.periods.slice().sort((a, b) => (a.start < b.start ? -1 : 1)).slice(-1)[0];
        if (!last || daysBetween(last.start, d) > 10) cy.periods.push({ start: d, end: d });
        else if (d > (last.end || last.start)) last.end = d;
      }
    }
    if (symptoms) cy.symptoms = { ...cy.symptoms, [d]: symptoms };
    await save(u, 'cycle', cy);
    return { ok: true };
  }
  async function deleteCycleData(u) { await save(u, 'cycle', { ...EMPTY.cycle }); const p = await store.get(u, 'profile'); delete p.simPeriods; await save(u, 'profile', p); return { ok: true }; }

  // ---------------- Profile, devices, privacy, plan ----------------
  async function profileHub(u) {
    const data = await load(u);
    const t = today();
    return {
      profile: data.profile, devices: data.devices, cycleEnabled: data.cycle.enabled, labsCount: (data.labs.results || []).length,
      entitlements: entitlements(data.profile), pricing: PRICING,
      trialDaysLeft: data.profile.subscription?.trialEnd ? Math.max(0, daysBetween(t, data.profile.subscription.trialEnd)) : null,
      reminders: data.reminders || [], memberSince: data.profile.createdAt,
    };
  }
  async function saveProfile(u, patch) {
    const p = await store.get(u, 'profile');
    const allowed = ['setupSkipped', 'name', 'dob', 'sex', 'heightCm', 'weightKg', 'units', 'theme', 'usualMeals', 'allergies', 'diet', 'sleepNeedH', 'shiftWork', 'pregnant', 'sourceOverrides', 'hideLockNumbers', 'consents', 'weightGoal'];
    for (const k of allowed) if (k in patch) p[k] = patch[k];
    if ('bedtime' in patch) p.usualBedMin = clockToMin(patch.bedtime);
    await save(u, 'profile', p);
    return p;
  }
  async function devices(u) {
    const data = await load(u);
    return { devices: data.devices, catalog: DEVICE_CATALOG, providers: wearables.providers(), overrides: data.profile.sourceOverrides || {} };
  }
  async function connectDevice(u, { id, provider = 'simulated', redirectUri = null, phoneSource = null }) {
    const ds = (await store.get(u, 'devices')) || [];
    const prof = await store.get(u, 'profile');
    const res = await wearables.connect({ userId: u, device: id, provider, externalId: prof?.wearableIds?.[provider] || null, redirectUri, phoneSource });
    // keep the provider's user id (e.g. the Open Wearables uuid) so later syncs find the same person
    if (res.externalId && prof && prof.wearableIds?.[provider] !== res.externalId) { prof.wearableIds = { ...(prof.wearableIds || {}), [provider]: res.externalId }; await save(u, 'profile', prof); }
    if (res.redirectUrl) {
      // real providers hand back a link for the user to authorize; the device is listed as waiting until data arrives
      const ex = ds.find((d) => d.id === id);
      if (ex) Object.assign(ex, { connected: true, provider, connectedAt: today(), pending: true });
      else ds.push({ id, name: deviceById(id)?.name || id, connected: true, provider, connectedAt: today(), pending: true });
      await save(u, 'devices', ds);
      return res;
    }
    const ex = ds.find((d) => d.id === id);
    const hrvBefore = ds.some((d) => d.connected && deviceById(d.id)?.hrv);
    // a phone-read device (Apple Health, Samsung Health) waits for its first sync from the phone app
    const pending = !!res.sdk;
    const rec = { connected: true, provider, connectedAt: today(), pending, phoneSource: res.sdk ? phoneSource : null };
    if (ex) Object.assign(ex, rec);
    else ds.push({ id, name: deviceById(id)?.name || id, ...rec });
    await save(u, 'devices', ds);
    return { ok: true, note: phoneSource ? null : res.note || null, sdk: !!res.sdk, devices: ds, baselineReset: hrvBefore && !!deviceById(id)?.hrv };
  }
  // The Health Track phone app asks for this before it starts the Open Wearables or Junction health SDK.
  // Only a short-lived user token goes to the phone; the provider's API key stays on the server.
  async function mobileHealthToken(u, { provider }) {
    if (!wearables.mobileToken) throw new Error('Phone health data needs Open Wearables or Junction set up on the server');
    const prof = await store.get(u, 'profile');
    const res = await wearables.mobileToken({ userId: u, provider, externalId: prof?.wearableIds?.[provider] || null });
    if (res.externalId && prof && prof.wearableIds?.[provider] !== res.externalId) { prof.wearableIds = { ...(prof.wearableIds || {}), [provider]: res.externalId }; await save(u, 'profile', prof); }
    return res;
  }
  // What each connected device actually sends: used to judge brands during the real-wearable test
  async function wearableReport(u) {
    const { data, wear } = await ctx(u);
    const t = today();
    const from = addDays(t, -14);
    const rows = Object.entries(wear.perDevice || {}).map(([id, d]) => {
      const nights = (d.nights || []).filter((n) => n.date > from && n.date <= t);
      const day = (d.daytime || []).filter((x) => x.date > from && x.date <= t);
      const readings = day.flatMap((x) => [x.am, x.pm]).filter((r) => r && r.length);
      const enough = readings.filter((r) => r.length >= 6).length;
      const withHrv = readings.filter((r) => r.some((s) => s.hrv)).length;
      const steps = (d.steps || []).filter((x) => x.date > from && x.date <= t);
      const wos = (d.workouts || []).filter((x) => x.date > from && x.date <= t);
      const devRec = (data.devices || []).find((x) => x.id === id);
      return {
        id, name: deviceById(id)?.name || id, provider: devRec?.provider || 'simulated', pending: !!devRec?.pending && !nights.length,
        nights: nights.length, nightsWithStages: nights.filter((n) => n.stages).length, nightsWithHrv: nights.filter((n) => n.hrv).length,
        hrvMethod: nights.find((n) => n.hrvMethod)?.hrvMethod || null, nightsWithRhr: nights.filter((n) => n.rhr).length,
        stepDays: steps.length, workouts: wos.length,
        daysExpected: 28, daytimeDays: day.length, readings: readings.length, readingsEnough: enough, readingsWithHrv: withHrv,
        avgStillMin: readings.length ? Math.round((readings.reduce((a, r) => a + r.length, 0) / readings.length) * 5) : 0,
        usedFor: [wear.sleepDev === id && 'Sleep and recovery', wear.stepsDev === id && 'Steps', wear.dayDev === id && 'Stress'].filter(Boolean),
      };
    });
    return { days: 14, devices: rows, baselineNights: (wear.nights || []).filter((n) => n.hrv && n.date > addDays(t, -30)).length };
  }
  // ---------------- Desktop dashboard (read only) ----------------
  // Every daily data point for the last N days in one call, for the desktop web dashboard.
  // Reads only: it never writes to the store, so an admin can open any member without changing their data.
  async function dashboard(u, { days = 30, date = null } = {}) {
    const { data, wear } = await ctx(u);
    const t = today();
    const p = data.profile;
    const N = Math.max(7, Math.min(75, Math.round(Number(days) || 30)));
    const from = addDays(t, -(N - 1));
    const r1 = (v, d = 0) => (v == null || !Number.isFinite(v) ? null : round(v, d));
    const wl = trendWeights(p.weightLog || []);
    const wByDate = Object.fromEntries(wl.map((x) => [x.date, x]));
    // Trend weight on every day: straight line between weigh-ins, carried after the last one.
    const trendOn = (d) => {
      let a = null, b = null;
      for (const x of wl) { if (x.date <= d) a = x; else { b = x; break; } }
      if (!a) return null;
      if (!b) return a.trend;
      return a.trend + ((b.trend - a.trend) * daysBetween(a.date, d)) / Math.max(1, daysBetween(a.date, b.date));
    };
    const periods = (data.cycle.periods || []).slice().sort((x, y) => (x.start < y.start ? -1 : 1));
    // Cycle day as it was on each day (periods known by then), not counted from today's prediction.
    const cycleOn = (d, nights) => {
      if (!data.cycle.enabled) return null;
      const known = periods.filter((x) => x.start <= d);
      if (!known.length) return null;
      const pred = predict({ ...data.cycle, periods: known }, d);
      const ph = pred ? phaseOn(pred, data.cycle, nights, d) : null;
      return pred ? { day: pred.CD, phase: ph?.phase || null } : null;
    };
    const rows = [];
    let last = null;
    for (let i = N - 1; i >= 0; i--) {
      const d = addDays(t, -i);
      const c = computeCore(data, wear, d);
      last = c;
      const n = c.night;
      const meals = c.day.meals || [];
      const eaten = meals.length ? meals.reduce((a, m) => ({ kcal: a.kcal + (m.kcal || 0), protein: a.protein + (m.protein || 0), carbs: a.carbs + (m.carbs || 0), fat: a.fat + (m.fat || 0), fiber: a.fiber + (m.fiber || 0) }), { kcal: 0, protein: 0, carbs: 0, fat: 0, fiber: 0 }) : null;
      let st = null, en = null;
      try { st = stressFor(data, wear, c, d); en = energyFor(data, wear, c, d, st); } catch (e) { /* not enough data that day */ }
      const wos = c.asm.workouts.filter((w) => w.date === d);
      const w = wByDate[d];
      rows.push({
        date: d,
        status: r1(c.fused.WS), band: c.band?.name || null,
        scores: { sleep: r1(c.sleep?.score), recovery: r1(c.recovery?.score), activity: r1(c.activity?.score), nutrition: r1(c.nut?.score), fuel: r1(c.nutrition?.score), hydration: r1(c.hydration?.score), readiness: r1(c.ready) },
        sleep: n ? { hours: r1(n.tstH, 2), eff: n.eff != null ? r1(n.eff * 100) : null, deep: r1(n.deepH, 2), rem: r1(n.remH, 2), light: r1(n.lightH, 2), awake: r1(n.awakeH, 2), bed: n.bedStartMin ?? null, wake: n.bedEndMin ?? null, source: n.source || null, estimate: !!n.estimate, need: r1(c.N.N, 2) } : null,
        heart: n ? { hrv: r1(n.hrv, 1), hrvMethod: n.hrvMethod || null, rhr: r1(n.rhr, 1), resp: r1(n.respRate, 1), temp: r1(n.skinTempDev, 2), vo2: r1(n.vo2max, 1) } : null,
        steps: c.asm.stepsByDate[d] ?? null, activeKcal: c.asm.activeKcalByDate?.[d] ?? null,
        workouts: wos.map((x) => ({ type: x.type, minutes: x.minutes ?? null, start: x.startMin ?? null, avgHr: x.avgHr ?? null, maxHr: x.maxHr ?? null, distanceKm: x.distanceKm ?? null, zones: x.zones || null, strength: !!x.strength, source: x.source || 'manual' })),
        food: { meals: meals.map((m) => ({ name: m.name, minute: m.minute ?? null, kcal: r1(m.kcal), protein: r1(m.protein), carbs: r1(m.carbs), fat: r1(m.fat), source: m.source || null })), totals: eaten && { kcal: r1(eaten.kcal), protein: r1(eaten.protein), carbs: r1(eaten.carbs), fat: r1(eaten.fat), fiber: r1(eaten.fiber) }, need: r1(c.en?.need) },
        water: { ml: c.fluid, target: c.wt }, caffeine: sum((c.day.caffeine || []).map((x) => x.mg || 0)), alcohol: c.day.alcohol || 0,
        checkin: c.checkin ? { energy: c.checkin.energy ?? null, soreness: c.checkin.soreness ?? null, stress: c.checkin.stress ?? null, mood: c.checkin.mood ?? null, sleepHours: c.checkin.sleepHours ?? null } : null,
        stress: st ? { am: st.am?.value ?? null, pm: st.pm?.value ?? null, day: st.day ?? null } : null,
        energy: en ? { wake: en.atWake ?? null, now: en.now ?? null, low: en.curve?.length ? Math.min(...en.curve.map((x) => x.v)) : null } : null,
        weight: w || trendOn(d) != null ? { kg: w ? r1(w.kg, 1) : null, trend: r1(trendOn(d), 2) } : null,
        cycle: cycleOn(d, c.asm.nights),
      });
    }
    // Intraday heart rate (5-minute still stretches) and the energy curve for one chosen day
    const focus = date && date >= from && date <= t ? date : t;
    const dt = (wear.daytime || []).find((x) => x.date === focus) || null;
    let curve = null;
    try { const fc = computeCore(data, wear, focus); const s = stressFor(data, wear, fc, focus); curve = energyFor(data, wear, fc, focus, s)?.curve || null; } catch (e) { curve = null; }
    const devs = (data.devices || []).map((x) => ({ id: x.id, name: x.name || deviceById(x.id)?.name || x.id, kind: deviceById(x.id)?.kind || null, connected: !!x.connected, provider: x.provider || 'simulated', phoneSource: x.phoneSource || null, connectedAt: x.connectedAt || null, pending: !!x.pending }));
    const perDevice = Object.entries(wear.perDevice || {}).map(([id, d]) => ({
      id, name: deviceById(id)?.name || id,
      nights: (d.nights || []).filter((x) => x.date >= from).length,
      days: (d.steps || []).filter((x) => x.date >= from && x.steps != null).length,
      workouts: (d.workouts || []).filter((x) => x.date >= from).length,
      daytime: (d.daytime || []).filter((x) => x.date >= from).length,
      lastDate: [...(d.nights || []), ...(d.steps || [])].map((x) => x.date).sort().slice(-1)[0] || null,
      usedFor: [wear.sleepDev === id && 'Sleep and recovery', wear.stepsDev === id && 'Steps', wear.dayDev === id && 'Stress', wear.kcalDev === id && 'Active calories'].filter(Boolean),
    }));
    return {
      today: t, from, days: N, engineVersion: ENGINE_VERSION,
      person: { name: p.name, age: ageFrom(p.dob, t), sex: p.sex, heightCm: p.heightCm ?? null, weightKg: p.weightKg ?? null, units: p.units || 'metric', goals: p.goals || [], demo: !!p.demo, createdAt: p.createdAt || null, plan: p.subscription?.plan || null, usualBed: p.usualBedMin ?? null, usualWake: p.usualWakeMin ?? null },
      live: !!wear.live, hasWearable: !!last?.hasWearable, confidence: last?.conf || null, stepTarget: last?.activity?.target || 8000,
      baseline: last ? { hrv: r1(last.base.hrvBaselineMs, 1), rhr: r1(last.base.rhrBaseline, 1), nights: last.base.validNights, active: !!last.base.active } : null,
      devices: devs, perDevice,
      rows,
      intraday: { date: focus, hr: dt ? { am: dt.am || [], pm: dt.pm || [] } : null, energy: curve, source: wear.dayDev ? deviceById(wear.dayDev)?.name || wear.dayDev : null },
      labs: (() => { try { const f = foundationScore(data.labs.results || [], t); return f ? { score: f.score ?? null } : null; } catch (e) { return null; } })(),
    };
  }

  // ---------------- Provider comparison (read only) ----------------
  // The same member's devices read through every wearable provider they have an account with
  // (Open Wearables, Junction, Junction demo), side by side per day, with agreement statistics.
  // Used to choose between the two pipelines during the test. Never writes to the store.
  async function providerCompare(u, { days = 30 } = {}) {
    const data = await load(u);
    if (!data.profile) throw Object.assign(new Error('Finish onboarding first'), { code: 'no_profile' });
    const p = data.profile;
    const t = today();
    const N = Math.max(7, Math.min(60, Math.round(Number(days) || 30)));
    const from = addDays(t, -(N - 1));
    const ids = p.wearableIds || {};
    const ready = (wearables.providers?.() || []).filter((x) => x.ready && x.id !== 'simulated');
    const NAMES = { open_wearables: 'Open Wearables', junction: 'Junction', junction_demo: 'Junction demo' };
    const ORDER = ['open_wearables', 'junction', 'junction_demo'];
    let sources = ready.filter((x) => ids[x.id]).sort((a, b) => ORDER.indexOf(a.id) - ORDER.indexOf(b.id)).map((x) => ({ id: x.id, name: NAMES[x.id] || x.name, externalId: ids[x.id] }));
    const devs = (data.devices || []).filter((d) => d.connected && !deviceById(d.id)?.vitals);
    // The demo member has no real accounts: show a clearly labelled simulated example so the page can be tried.
    const example = !sources.length && !!p.demo;
    if (example) sources = [{ id: 'open_wearables', name: 'Open Wearables (simulated example)' }, { id: 'junction', name: 'Junction (simulated example)' }];
    const metricsOf = (feed) => {
      const by = {};
      const at = (d) => (by[d] ||= { date: d });
      for (const n of feed.nights || []) if (n.date >= from && n.date <= t) Object.assign(at(n.date), { sleepH: n.tstH ?? null, eff: n.eff != null ? round(n.eff * 100, 1) : null, deepH: n.deepH ?? null, remH: n.remH ?? null, hrv: n.hrv ?? null, rhr: n.rhr ?? null, bed: n.bedStartMin ?? null, wake: n.bedEndMin ?? null, hrvMethod: n.hrvMethod || null });
      for (const s of feed.steps || []) if (s.date >= from && s.date <= t && s.steps != null) Object.assign(at(s.date), { steps: s.steps, activeKcal: s.activeKcal ?? null });
      for (const w of feed.workouts || []) if (w.date >= from && w.date <= t) { const r = at(w.date); r.workouts = (r.workouts || 0) + 1; r.workoutMin = (r.workoutMin || 0) + (w.minutes || 0); }
      for (const x of feed.daytime || []) if (x.date >= from && x.date <= t) { const all = [...(x.am || []), ...(x.pm || [])].map((s) => s.hr).filter((v) => v != null); if (all.length) Object.assign(at(x.date), { dayHr: round(mean(all), 1), stretches: all.length }); }
      return by;
    };
    // simulated example: the second feed is the first one seen through a slightly different pipeline
    const rnd = (s) => { let h = 2166136261; for (const ch of s) h = Math.imul(h ^ ch.charCodeAt(0), 16777619) >>> 0; return h / 4294967296; };
    const perturb = (feed, dev) => ({
      nights: (feed.nights || []).filter((n) => rnd(`${dev}${n.date}n`) > 0.08).map((n) => ({ ...n, tstH: round(n.tstH + (rnd(`${dev}${n.date}t`) - 0.45) * 0.3, 2), eff: n.eff != null ? Math.min(1, round(n.eff + (rnd(`${dev}${n.date}e`) - 0.5) * 0.03, 3)) : n.eff, deepH: n.deepH != null ? round(n.deepH * (0.85 + rnd(`${dev}${n.date}d`) * 0.3), 2) : n.deepH, hrv: n.hrv != null ? round(n.hrv * (0.94 + rnd(`${dev}${n.date}h`) * 0.12), 1) : n.hrv, rhr: n.rhr != null ? round(n.rhr + (rnd(`${dev}${n.date}r`) - 0.5) * 1.5, 1) : n.rhr })),
      steps: (feed.steps || []).filter((s) => rnd(`${dev}${s.date}s`) > 0.05).map((s) => ({ ...s, steps: s.steps != null ? Math.round(s.steps * (0.96 + rnd(`${dev}${s.date}x`) * 0.06)) : s.steps })),
      workouts: (feed.workouts || []).filter((w) => rnd(`${dev}${w.date}w`) > 0.15),
      daytime: (feed.daytime || []).filter((x) => rnd(`${dev}${x.date}y`) > 0.2),
    });
    const METRICS = ['sleepH', 'eff', 'deepH', 'remH', 'hrv', 'rhr', 'steps', 'workoutMin', 'dayHr'];
    const out = [];
    for (const d of devs) {
      const feeds = [];
      for (const s of sources) {
        try {
          let feed;
          if (example) {
            const base = await wearables.fetch({ userId: u, seed: p.seed, device: d.id, provider: 'simulated', from: addDays(from, -1), to: t, periods: p.simPeriods || null, wakeMin: p.usualWakeMin ?? null });
            feed = s.id === 'junction' ? perturb(base, d.id) : base;
          } else {
            feed = await wearables.fetch({ userId: u, seed: p.seed, device: d.id, provider: s.id, externalId: s.externalId, phoneSource: d.phoneSource || null, from: addDays(from, -1), to: t, periods: null, wakeMin: null });
          }
          const by = metricsOf(feed);
          const nights = Object.values(by).filter((r) => r.sleepH != null);
          feeds.push({ source: s.id, by, coverage: {
            nights: nights.length, stages: nights.filter((r) => r.deepH != null).length, hrv: nights.filter((r) => r.hrv != null).length, rhr: nights.filter((r) => r.rhr != null).length,
            hrvMethod: nights.find((r) => r.hrvMethod)?.hrvMethod || null, stepDays: Object.values(by).filter((r) => r.steps != null).length,
            workouts: Object.values(by).reduce((a, r) => a + (r.workouts || 0), 0), daytimeDays: Object.values(by).filter((r) => r.dayHr != null).length,
            lastDate: Object.keys(by).sort().slice(-1)[0] || null,
          }, error: null });
        } catch (e) {
          feeds.push({ source: s.id, by: {}, coverage: null, error: String(e?.message || e).slice(0, 200) });
        }
      }
      const rows = [];
      for (let i = N - 1; i >= 0; i--) { const date = addDays(t, -i); const r = { date }; for (const f of feeds) r[f.source] = f.by[date] || null; rows.push(r); }
      // agreement between the first two sources that returned data
      const ok = feeds.filter((f) => !f.error);
      const [A, B] = ok;
      const stats = A && B ? Object.fromEntries(METRICS.map((m) => {
        const a = rows.map((r) => r[A.source]?.[m]).filter((v) => v != null), b = rows.map((r) => r[B.source]?.[m]).filter((v) => v != null);
        const pairs = rows.map((r) => [r[A.source]?.[m], r[B.source]?.[m]]).filter(([x, y]) => x != null && y != null);
        const diffs = pairs.map(([x, y]) => y - x);
        const ma = a.length ? mean(a) : null, mb = b.length ? mean(b) : null;
        const mad = diffs.length ? mean(diffs.map(Math.abs)) : null;
        let corr = null;
        if (pairs.length >= 5) {
          const mx = mean(pairs.map((q) => q[0])), my = mean(pairs.map((q) => q[1]));
          const sxy = sum(pairs.map(([x, y]) => (x - mx) * (y - my))), sxx = sum(pairs.map(([x]) => (x - mx) ** 2)), syy = sum(pairs.map(([, y]) => (y - my) ** 2));
          corr = sxx > 0 && syy > 0 ? round(sxy / Math.sqrt(sxx * syy), 2) : null;
        }
        return [m, { a: a.length, b: b.length, both: pairs.length, onlyA: rows.filter((r) => r[A.source]?.[m] != null && r[B.source]?.[m] == null).length, onlyB: rows.filter((r) => r[B.source]?.[m] != null && r[A.source]?.[m] == null).length,
          meanA: ma == null ? null : round(ma, 2), meanB: mb == null ? null : round(mb, 2), meanDiff: diffs.length ? round(mean(diffs), 2) : null, mad: mad == null ? null : round(mad, 2),
          pct: mad != null && ma ? round((100 * mad) / Math.abs(ma), 1) : null, corr }];
      })) : null;
      out.push({ id: d.id, name: d.name || deviceById(d.id)?.name || d.id, provider: d.provider || 'simulated', phoneSource: d.phoneSource || null, feeds: feeds.map(({ by, ...f }) => f), rows, pair: A && B ? [A.source, B.source] : null, stats });
    }
    return {
      today: t, from, days: N, example,
      sources: sources.map(({ externalId, ...s }) => ({ ...s, linked: example || !!externalId })),
      providers: (wearables.providers?.() || []).filter((x) => x.id !== 'simulated').map((x) => ({ id: x.id, name: NAMES[x.id] || x.name, ready: !!x.ready, linked: !!ids[x.id] })),
      devices: out,
    };
  }

  async function disconnectDevice(u, { id }) {
    const ds = ((await store.get(u, 'devices')) || []).map((d) => (d.id === id ? { ...d, connected: false } : d));
    await save(u, 'devices', ds);
    return { ok: true, devices: ds };
  }
  async function exportData(u) {
    const data = await load(u);
    return { exportedAt: now().toISOString(), engineVersion: ENGINE_VERSION, ...data };
  }
  async function deleteAccount(u) {
    for (const k of DOCS) await store.del(u, k);
    cache.delete(u);
    return { ok: true };
  }
  async function subscription(u, { op, billing, plan }) {
    const p = await store.get(u, 'profile');
    const t = today();
    const sub = p.subscription || {};
    // Demo only: in the real app entitlement state comes from RevenueCat, never the client (PRD 12).
    if (op === 'startTrial') Object.assign(sub, { plan: 'trial', billing: billing || 'yearly', trialStart: t, trialEnd: addDays(t, PRICING.trialDays) });
    else if (op === 'choose') Object.assign(sub, { plan: plan || 'plus', billing: billing || sub.billing || 'yearly', since: t });
    else if (op === 'startCancel') { sub.saveOfferShownAt = t; }
    else if (op === 'acceptSave') Object.assign(sub, { plan: 'essentials', billing: billing || 'monthly', since: t });
    else if (op === 'cancel') Object.assign(sub, { plan: 'canceled', canceledAt: t });
    else if (op === 'trialEndingDemo') Object.assign(sub, { plan: 'trial', trialEnd: addDays(t, 2) });
    p.subscription = sub;
    await save(u, 'profile', p);
    return { subscription: sub, entitlements: entitlements(p) };
  }
  async function phoneEstimate(u) {
    const { data, wear } = await ctx(u);
    const c = computeCore(data, wear, today());
    if (!c.night?.estimate) return null;
    return { start: minToClock(c.night.bedStartMin), end: minToClock(c.night.bedEndMin), tstH: c.night.tstH, confirmed: !!c.night.confirmed };
  }
  async function devicesCatalog() { return DEVICE_CATALOG; }
  async function searchFood(u, { q }) { return searchFoods(q, 10).map((f) => ({ id: f.id, name: f.name, kcal: f.kcal, portions: f.portions, per100: per100(f) })); }
  async function baseline(u) {
    const { data, wear } = await ctx(u);
    const c = computeCore(data, wear, today());
    const n = c.base.validNights;
    const start = (data.devices.find((d) => d.connected && deviceById(d.id)?.hrv) || {}).connectedAt;
    return { nights: Math.min(14, n), of: 14, active: c.base.active, unlock: n >= 14 ? null : addDays(today(), 14 - n), hasWearable: c.hasWearable, sleepNights: c.asm.nights.filter((x) => daysBetween(x.date, today()) < 14).length, since: start };
  }

  return {
    bootstrap, completeOnboarding, seedDemoPersona, getToday, checkin, oneThingRespond, oneThingOutcome,
    logMeal, deleteMeal, logWater, logNap, setCheckinTime, logCaffeine, logAlcohol, logSupplement, undoLast, logMenu, analyzeFood, searchFood, readScale, readLabel, readMenu,
    insights, trackers, progressView, activityDetail, care, markLabsSeen, sleepDetail, recoveryDetail, nutritionDay, genieChat, genieStream, genieAction, flagAnswer, getMemory, updateMemory, geniePacket,
    progress, updateGoals, train, setTrainingGoal, logSet, logWorkout, deleteWorkout, overrideSession, logFitnessTest,
    labs, readLabReport, confirmLabs, cycle, setCycle, logCycleDay, deleteCycleData,
    profileHub, saveProfile, updateSetup, mealPlan, mealPlanAction, adjustMealPlan, rdRoster, rdMember, rdSave, rdNote, rdMessage, myDietitian, memberMessage, careTeam, careLookup, careConnect, careStop, careDecline, coachRoster, coachAthlete, coachSet, coachNote, coachAnnounce, employerDash, employerAnnounce, employerChallenge, providerRoster, providerPatient, providerAct, energyStress, deficit, setDeficitGoal, logWeight, devices, devicesCatalog, connectDevice, disconnectDevice, mobileHealthToken, wearableReport, dashboard, providerCompare, exportData, deleteAccount, subscription, phoneEstimate, baseline,
  };
}

function mealSlotOf(m) { const n = String(m.name || '').toLowerCase(); for (const s of ['breakfast', 'lunch', 'dinner', 'snack']) if (n.includes(s)) return s[0].toUpperCase() + s.slice(1); const x = m.minute ?? 0; return x < 630 ? 'Breakfast' : x < 900 ? 'Lunch' : x < 1050 ? 'Snack' : 'Dinner'; }

function alertLabel(m) { const h = Math.floor(m / 60) % 24; const mm = Math.round(m % 60); return `${h % 12 || 12}${mm ? `:${String(mm).padStart(2, '0')}` : ''} ${h < 12 ? 'AM' : 'PM'}`; }

function mealName(m) { return m < 10 * 60 + 30 ? 'Breakfast' : m < 15 * 60 ? 'Lunch' : m < 17 * 60 + 30 ? 'Snack' : 'Dinner'; }

// ---------------- photo reader helpers ----------------
const per100 = (f) => ({ kcal: f.kcal, protein: f.protein, carbs: f.carbs, fat: f.fat, fiber: f.fiber });
const num = (v) => { const n = typeof v === 'string' ? Number(v.replace(/[^0-9.\-]/g, '')) : Number(v); return v == null || v === '' || !Number.isFinite(n) || n < 0 ? null : n; };
const clampConf = (c) => { const n = Number(c); return Number.isFinite(n) ? Math.max(0, Math.min(1, n)) : 0.6; };
function macros(o) {
  const out = {};
  for (const k of ['kcal', 'protein', 'carbs', 'fat', 'fiber']) { const v = num(o?.[k]); out[k] = v == null ? null : Math.round(v * 10) / 10; }
  return out;
}
function scaleMacros(m, k) { const out = {}; for (const [key, v] of Object.entries(m)) out[key] = v == null ? null : Math.round(v * k * 10) / 10; return out; }
function readError(code, what) {
  if (code === 'no_ai') return 'Photo reading needs the AI connection, which is not set up here. Please type it instead.';
  if (code === 'empty') return 'Add a photo first.';
  return `I could not read ${what} just now. Please try again or type it.`;
}
// A packaged or restaurant item as stored on a meal: nutrients per serving, number of servings eaten.
function customItem(i, confirmed) {
  const c = macros(i.custom);
  if (c.kcal == null || c.kcal > 3000) throw new Error('Each item needs its calories.');
  for (const k of ['protein', 'carbs', 'fat', 'fiber']) if (c[k] == null) c[k] = 0;
  const servings = Math.max(0.25, Math.min(20, Number(i.servings) || 1));
  return { name: String(i.name || 'Item').slice(0, 80), custom: c, servings, estimate: !!i.estimate, confidence: i.confidence ?? null, ...(i.servingDesc ? { servingDesc: String(i.servingDesc).slice(0, 60) } : {}), confirmed };
}

function stubFood(note) {
  const n = (note || '').toLowerCase();
  const h = new Date().getHours();
  if (/salad|caesar/.test(n)) return [{ name: 'Caesar salad with chicken', grams_low: 260, grams_high: 340, confidence: 0.7 }, { name: 'Caesar dressing', grams_low: 20, grams_high: 40, confidence: 0.5 }];
  if (/pizza/.test(n)) return [{ name: 'Pizza, cheese', grams_low: 180, grams_high: 260, confidence: 0.75 }];
  if (/burger/.test(n)) return [{ name: 'Burger, beef, in bun', grams_low: 200, grams_high: 260, confidence: 0.75 }, { name: 'French fries', grams_low: 90, grams_high: 140, confidence: 0.6 }];
  if (h < 11) return [{ name: 'Oatmeal, cooked', grams_low: 200, grams_high: 280, confidence: 0.7 }, { name: 'Banana', grams_low: 90, grams_high: 130, confidence: 0.85 }, { name: 'Almonds', grams_low: 10, grams_high: 25, confidence: 0.6 }];
  return [{ name: 'Grilled chicken breast', grams_low: 110, grams_high: 160, confidence: 0.75 }, { name: 'Brown rice, cooked', grams_low: 130, grams_high: 190, confidence: 0.65 }, { name: 'Broccoli, steamed', grams_low: 70, grams_high: 110, confidence: 0.8 }];
}
