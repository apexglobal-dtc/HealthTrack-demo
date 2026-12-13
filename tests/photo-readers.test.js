import test from 'node:test';
import assert from 'node:assert/strict';
import { createService } from '../src/service/service.js';
import { memoryStore } from '../src/platform/memoryStore.js';
import { simulatedWearables } from '../src/platform/wearables.js';
import { stubAI } from '../src/platform/ai-stub.js';
import { mealTotals } from '../src/engine/foods.js';
import { readPrompt } from '../src/platform/aiPrompts.js';

// A fake vision model that answers each reader with a fixed reply.
function fakeAI(replies) {
  return { ...stubAI(), available: () => true, async read({ kind }) { const r = replies[kind]; if (r instanceof Error) throw r; return r; } };
}
const IMG = 'data:image/jpeg;base64,AAAA';
async function svcWith(replies) {
  const svc = createService({ store: memoryStore(), wearables: simulatedWearables(), ai: fakeAI(replies) });
  await svc.completeOnboarding('u', { name: 'Sam', sex: 'male', devices: [], checkin: { energy: 4, soreness: 2, stress: 2, sleepHours: 7, sleepQuality: 4 } });
  return svc;
}

test('prompts exist for each reader and ask for JSON only', () => {
  for (const k of ['scale', 'label', 'menu']) assert.match(readPrompt({ kind: k, hasImage: true }), /ONLY JSON/);
  assert.throws(() => readPrompt({ kind: 'nope' }));
});

test('scale: reads kg and lb, refuses unclear or implausible readings', async () => {
  let svc = await svcWith({ scale: { value: 78.4, unit: 'kg', confidence: 0.92 } });
  let r = await svc.readScale('u', { image: IMG });
  assert.deepEqual([r.ok, r.kg, r.unit], [true, 78.4, 'kg']);
  svc = await svcWith({ scale: { value: 172.6, unit: 'lb', confidence: 0.9 } });
  r = await svc.readScale('u', { image: IMG });
  assert.equal(r.ok, true); assert.equal(r.kg, 78.3);
  svc = await svcWith({ scale: { value: null, unit: null, confidence: 0.1, issue: 'glare' } });
  r = await svc.readScale('u', { image: IMG });
  assert.equal(r.ok, false); assert.match(r.message, /type the number/);
  svc = await svcWith({ scale: { value: 7.8, unit: 'kg', confidence: 0.9 } }); // misread digit
  assert.equal((await svc.readScale('u', { image: IMG })).ok, false);
  svc = await svcWith({ scale: new Error('boom') });
  assert.equal((await svc.readScale('u', { image: IMG })).ok, false);
  const plain = createService({ store: memoryStore(), wearables: simulatedWearables(), ai: stubAI() });
  assert.equal((await plain.readScale('u', { image: IMG })).reason, 'no_ai');
});

test('scale photo weigh-in is saved through the normal path and marked as from a photo', async () => {
  const svc = await svcWith({});
  await svc.logWeight('u', { kg: 80, source: 'photo' });
  const ex = await svc.exportData('u');
  const log = JSON.stringify(ex);
  assert.match(log, /"source":"photo"/);
});

test('label: per serving values, per 100 g fallback, and a calorie/macro mismatch check', async () => {
  let svc = await svcWith({ label: { readable: true, product: 'Granola bar', serving_desc: '1 bar (40 g)', serving_g: 40, servings_per_pack: 6, per_serving: { kcal: 190, protein: 4, carbs: 27, fat: 7, fiber: 3 }, confidence: 0.9 } });
  let r = await svc.readLabel('u', { image: IMG });
  assert.equal(r.ok, true); assert.equal(r.perServing.kcal, 190); assert.equal(r.check, null); assert.equal(r.servingsPerPack, 6);
  svc = await svcWith({ label: { readable: true, product: 'Yogurt', serving_g: 150, per_serving: { kcal: null }, per_100g: { kcal: 60, protein: 10, carbs: 4, fat: 0.4, fiber: 0 }, confidence: 0.85 } });
  r = await svc.readLabel('u', { image: IMG });
  assert.equal(r.from, 'label-100g'); assert.equal(r.perServing.kcal, 90); assert.equal(r.perServing.protein, 15);
  svc = await svcWith({ label: { readable: true, per_serving: { kcal: 900, protein: 4, carbs: 27, fat: 7 }, confidence: 0.9 } });
  r = await svc.readLabel('u', { image: IMG });
  assert.ok(r.check); assert.ok(r.confidence < 0.9);
  svc = await svcWith({ label: { readable: false, issue: 'no panel' } });
  assert.equal((await svc.readLabel('u', { image: IMG })).ok, false);
});

test('menu: keeps items with calories and flags printed against estimated', async () => {
  const svc = await svcWith({ menu: { restaurant: 'Burger Place', items: [
    { name: 'Cheeseburger', kcal: '300 Cal', protein: 15, carbs: 32, fat: 13, printed: true, confidence: 0.9 },
    { name: 'Medium fries', kcal: 320, printed: false, confidence: 0.6 },
    { name: 'Mystery', kcal: null, printed: false },
  ] } });
  const r = await svc.readMenu('u', { note: 'burger place cheeseburger' });
  assert.equal(r.ok, true); assert.equal(r.items.length, 2);
  assert.equal(r.items[0].kcal, 300); assert.equal(r.items[0].printed, true); assert.equal(r.items[1].printed, false);
});

test('label and menu items log with their own nutrients; estimates get a range and mark the meal', async () => {
  const svc = await svcWith({});
  const lab = await svc.logMeal('u', { items: [{ name: 'Granola bar', custom: { kcal: 190, protein: 4, carbs: 27, fat: 7, fiber: 3 }, servings: 2 }], confirmed: true, source: 'label' });
  assert.equal(lab.kcal, 380); assert.equal(lab.kcalLow, 380); assert.equal(lab.kcalHigh, 380); assert.equal(lab.estimate, undefined);
  const menu = await svc.logMeal('u', { items: [
    { name: 'Cheeseburger', custom: { kcal: 300, protein: 15, carbs: 32, fat: 13 }, servings: 1, estimate: false },
    { name: 'Medium fries', custom: { kcal: 320 }, servings: 1, estimate: true },
  ], confirmed: true, source: 'menu' });
  assert.equal(menu.kcal, 620); assert.equal(menu.kcalLow, 560); assert.equal(menu.kcalHigh, 680); assert.equal(menu.estimate, true);
  const day = await svc.nutritionDay('u', {});
  const names = day.meals.flatMap((m) => m.items.map((i) => i.name));
  assert.ok(names.includes('Granola bar') && names.includes('Medium fries'));
  await assert.rejects(svc.logMeal('u', { items: [{ name: 'x', custom: { kcal: null } }], confirmed: true }));
  // mixed meal: database food plus a packaged item
  const t = mealTotals([{ foodId: 'banana', grams: 100 }, { custom: { kcal: 100, protein: 5 }, servings: 1 }]);
  assert.equal(Math.round(t.kcal), 189);
});

test('plate photo meals are marked as estimates', async () => {
  const svc = await svcWith({});
  const r = await svc.logMeal('u', { items: [{ foodId: 'banana', grams: 120, gramsLow: 90, gramsHigh: 150 }], confirmed: true, source: 'photo' });
  assert.equal(r.estimate, true);
});

test('nutrition page: wearable active calories, estimate count and goal balance', async () => {
  const { owMap, junctionMap } = await import('../server/wearables.js');
  const { mergeSources } = await import('../src/service/compute.js');
  const ow = owMap({ device: 'oura', activity: [{ date: '2026-12-13', steps: 8000, active_calories_kcal: 412 }] });
  assert.equal(ow.steps[0].activeKcal, 412);
  const jx = junctionMap({ device: 'oura', activity: [{ calendar_date: '2026-12-13', steps: 8000, calories_active: 380 }] });
  assert.equal(jx.steps[0].activeKcal, 380);
  const merged = mergeSources({ oura: jx }, [{ id: 'oura', connected: true }]);
  assert.equal(merged.activeKcalByDate['2026-12-13'], 380);
  assert.equal(merged.stepsByDate['2026-12-13'], 8000);

  const svc = await svcWith({});
  await svc.logMeal('u', { items: [{ foodId: 'banana', grams: 120 }], confirmed: true, source: 'photo' });
  await svc.logMeal('u', { items: [{ name: 'Bar', custom: { kcal: 190 } }], confirmed: true, source: 'label' });
  const d = await svc.nutritionDay('u', {});
  assert.deepEqual(d.estimates, { meals: 1, of: 2 });
  assert.equal(d.burn.wearable, false);
  assert.equal(typeof d.burn.targetNet, 'number');
  assert.ok(d.totals.fat != null);
});
