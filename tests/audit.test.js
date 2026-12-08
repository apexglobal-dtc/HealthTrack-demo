// Checks for the spec-audit decisions (December 2026): no silent body defaults, honest
// ranges when weight is missing, and halal and kosher meal filtering.
import test from 'node:test';
import assert from 'node:assert/strict';
import { bodyBasis } from '../src/engine/util.js';
import { nutritionGoal, RECIPES, fitsPerson } from '../src/engine/mealplan.js';
import { waterTarget, energyNeed } from '../src/engine/wellness.js';

test('missing weight is flagged as estimated, never a silent 70 kg', () => {
  const b = bodyBasis({ sex: 'male' });
  assert.equal(b.weightEstimated, true);
  assert.equal(b.heightEstimated, true);
  assert.deepEqual(b.kgRange, [65, 105]);
  const real = bodyBasis({ sex: 'female', weightKg: 52, heightCm: 160 });
  assert.equal(real.weightEstimated, false);
  assert.equal(real.kg, 52);
  assert.deepEqual(real.kgRange, [52, 52]);
});

test('protein shows as an estimated range without weight, exact with it', () => {
  const est = nutritionGoal({ profile: { sex: 'female' }, en: { need: 1900 } });
  assert.deepEqual(est.estimated.proteinG, [66, 102]);
  const exact = nutritionGoal({ profile: { sex: 'female', weightKg: 52 }, en: { need: 1900 } });
  assert.equal(exact.estimated, null);
  assert.equal(exact.protein, 62);
});

test('real weight drives water and energy; a 110 kg man is not treated as 70 kg', () => {
  assert.equal(waterTarget({ weightKg: 110 }), 3630);
  const heavy = energyNeed({ sex: 'male', weightKg: 110, heightCm: 180, dob: '1990-01-01' }, '2026-12-01', 8000, 100);
  const light = energyNeed({ sex: 'male', weightKg: 70, heightCm: 180, dob: '1990-01-01' }, '2026-12-01', 8000, 100);
  assert.ok(heavy.REE - light.REE === 400);
});

test('halal and kosher are filtered on ingredients', () => {
  const shrimp = RECIPES.find((r) => r.id === 'd-shrimp-zucchini');
  assert.equal(fitsPerson(shrimp, { diet: 'kosher' }), false, 'no shellfish for kosher');
  assert.equal(fitsPerson(shrimp, { diet: 'halal' }), true);
  for (const r of RECIPES.filter((x) => fitsPerson(x, { diet: 'kosher' }))) {
    assert.ok(r.kosherOk, `${r.id} must not mix meat and dairy or use pork or shellfish`);
  }
});
