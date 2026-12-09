// Naming and display recommendation (Dec 2026): four pillars, Trackers board, Care tab, weight as an
// Activity insight that also moves Care and the Nutrition targets, status that changes only at alerts.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createService } from '../src/service/service.js';
import { memoryStore } from '../src/platform/memoryStore.js';
import { simulatedWearables } from '../src/platform/wearables.js';
import { stubAI } from '../src/platform/ai-stub.js';
import { nutritionScore, nutritionPillar } from '../src/engine/wellness.js';
import { energyDay } from '../src/engine/energy.js';

const at = (h, m = 0) => { const d = new Date(); d.setHours(h, m, 0, 0); return () => new Date(d); };
const make = (clock) => createService({ store: memoryStore(), wearables: simulatedWearables(), ai: stubAI(), ...(clock ? { now: clock } : {}) });

test('Today shows four pillar rings, with Nutrition combining food and water', async () => {
  const svc = make(at(13));
  await svc.seedDemoPersona('u1');
  const t = await svc.getToday('u1');
  assert.deepEqual(Object.keys(t.pillars), ['sleep', 'recovery', 'activity', 'nutrition']);
  assert.ok(t.statusUpdate.at === '12 PM', `alert label ${t.statusUpdate.at}`);
  assert.ok(Array.isArray(t.context));
});

test('caffeine and alcohol never lower the Nutrition score', () => {
  const meals = [1, 2, 3].map(() => ({ confirmed: true, kcal: 650, protein: 35, fiber: 9 }));
  const base = { profile: { weightKg: 70, usualMeals: 3 }, meals, need: 2000, bedtimeMin: 1380 };
  const a = nutritionScore({ ...base, caffeine: [], alcohol: 0 });
  const b = nutritionScore({ ...base, caffeine: [{ minute: 1200, mg: 190 }], alcohol: 3 });
  assert.equal(a.score, b.score);
  assert.equal(b.lateCaf, true);
  const n = nutritionPillar(a, { score: 50 });
  assert.ok(n.score < a.score && n.score > 50);
});

test('status holds between alerts while the rings fill as today so far', async () => {
  let clock = at(12, 30);
  const svc = createService({ store: memoryStore(), wearables: simulatedWearables(), ai: stubAI(), now: () => clock() });
  await svc.seedDemoPersona('u1');
  const t1 = await svc.getToday('u1');
  for (let i = 0; i < 6; i++) await svc.logWater('u1', { ml: 500 });
  const t2 = await svc.getToday('u1');
  assert.equal(t2.status, t1.status, 'status waits for the next alert');
  assert.ok(t2.pillars.nutrition >= t1.pillars.nutrition, 'ring shows today so far');
  clock = at(17, 5);
  const t3 = await svc.getToday('u1');
  assert.equal(t3.statusUpdate.at, '5 PM');
  assert.ok(t3.statusUpdate.moved.length > 5);
});

test('a weigh-in updates the Activity insight, Care and the Nutrition targets together', async () => {
  const svc = make(at(9));
  await svc.seedDemoPersona('u1');
  const before = await svc.trackers('u1');
  const act0 = before.scored.find((c) => c.key === 'activity');
  const r = await svc.logWeight('u1', { kg: (act0.weight?.trendKg || 75) + 6 });
  assert.ok(r.trendKg > act0.weight.trendKg && r.trendKg < act0.weight.trendKg + 6, 'targets follow the smoothed trend');
  const after = await svc.trackers('u1');
  assert.equal(after.scored.find((c) => c.key === 'activity').weight.trendKg, r.trendKg);
  const care = await svc.care('u1');
  assert.equal(care.weight.trendKg, r.trendKg);
  const nd = await svc.nutritionDay('u1', {});
  assert.ok(nd.targetsNote, 'Targets updated for your new weight');
  assert.equal(nd.targets.protein, nd.targetsNote.to.protein);
});

test('Trackers board has 4 scored cards and context cards; Care has three sections', async () => {
  const svc = make(at(10));
  await svc.seedDemoPersona('u1');
  const b = await svc.trackers('u1');
  assert.deepEqual(b.scored.map((c) => c.key), ['sleep', 'recovery', 'activity', 'nutrition']);
  assert.equal(b.context[0].key, 'mind');
  const c = await svc.care('u1');
  assert.ok(c.foundation.score > 0);
  assert.equal(c.longView.building, false);
  assert.equal(c.vitals.bp, null, 'vitals hidden without a cuff');
  await svc.connectDevice('u1', { id: 'bp_cuff' });
  const c2 = await svc.care('u1');
  assert.ok(['Higher', 'Usual', 'Lower'].includes(c2.vitals.bp.trend));
  const t = await svc.getToday('u1');
  assert.ok(t.status != null, 'a cuff never breaks the status');
});

test('the Energy gauge starts from the check-in answer', () => {
  const args = { S_wake: 0.1, recovery: 80, wakeMin: 420, bedMin: 1380, nowMin: 430 };
  const free = energyDay(args);
  const low = energyDay({ ...args, checkinEnergy: 2 });
  assert.ok(low.atWake < free.atWake - 15, `${low.atWake} vs ${free.atWake}`);
  assert.equal(low.fromCheckin, true);
});

test('a focus habit stays the One Thing, with a bigger need of the day shown under it', async () => {
  const { chooseOneThing } = await import('../src/engine/onething.js');
  const today = '2026-12-06';
  const history = [
    { date: '2026-12-03', actionId: 'decaf-pm', accepted: true, outcome: 'done' },
    { date: '2026-12-04', actionId: 'decaf-pm', accepted: true, outcome: 'done' },
    { date: '2026-12-05', actionId: 'decaf-pm', accepted: true, outcome: 'skipped' },
  ];
  const e = { sleep: 0.3, recovery: 0.25, activity: 0.2, nutrition: 0.15, hydration: 0.1 };
  const pillars = { sleep: { score: 75 }, recovery: { score: 30 }, activity: { score: 85 }, nutrition: { score: 85 }, hydration: { score: 90 } };
  const facts = { lateCafDays: 3, sleepOnCafDays: 6.2, stepTarget: 8000, stress: 4, recovery: 30, lastSleep: 6, soreness: 3, need: 8, avgSleep3: 6.5 };
  const r = chooseOneThing({ pillars, e, band: 'Recover', readiness: 40, profile: {}, cycle: null, history, today, facts });
  assert.equal(r.oneThing.id, 'decaf-pm');
  assert.equal(r.oneThing.focusDone.done, 2);
  assert.equal(r.oneThing.focusDone.of, 4);
  assert.ok(r.oneThing.todayNeed && r.oneThing.todayNeed.pillar === 'recovery', JSON.stringify(r.oneThing.todayNeed));
});

test('check-ins come as four cards with times the member can change', async () => {
  const svc = make(at(13));
  await svc.seedDemoPersona('u1');
  let ci = (await svc.getToday('u1')).checkins;
  assert.deepEqual(ci.groups.map((g) => g.id), ['fuel', 'hydration', 'training', 'rest']);
  await svc.setCheckinTime('u1', { field: 'meal.lunch', at: '13:15' });
  await svc.setCheckinTime('u1', { field: 'checkin.water.1', at: '16:00' });
  await svc.logNap('u1', { minutes: 25 });
  ci = (await svc.getToday('u1')).checkins;
  assert.equal(ci.groups[0].slots.find((x) => x.id === 'lunch').time, '1:15 PM');
  assert.equal(ci.groups[1].slots[1].at, '16:00');
  assert.ok(ci.groups[3].slots.find((x) => x.id === 'nap').done);
  await assert.rejects(() => svc.setCheckinTime('u1', { field: 'checkin.bogus', at: '10:00' }));
});

test('morning check-in time is editable and shows when it was logged', async () => {
  const svc = make(at(13));
  await svc.seedDemoPersona('u1');
  await svc.setCheckinTime('u1', { field: 'checkin.feel', at: '07:00' });
  const rest = (await svc.getToday('u1')).checkins.groups[3];
  const feel = rest.slots.find((x) => x.id === 'feel');
  assert.equal(feel.time, '7 AM');
  assert.ok(feel.field);
  assert.ok(!feel.done || feel.logged, 'a logged check-in shows its time');
});

test('Mind & Stress and Energy have their own data', async () => {
  const svc = make(at(13));
  await svc.seedDemoPersona('u1');
  const d = await svc.energyStress('u1');
  assert.ok(d.mind && 'moodWord' in d.mind && 'mood7' in d.mind);
  assert.ok(d.series.some((x) => x.mood != null) && d.series.some((x) => x.feltEnergy != null));
  const t = await svc.getToday('u1');
  assert.equal(t.context.find((x) => x.key === 'mind')?.to, 'mind');
});
