// Second spec audit, decisions A to D (training gate, phone-only first status,
// on-phone cycle mode, check-in rules) and the sharing table (PRD section 10).
import test from 'node:test';
import assert from 'node:assert/strict';
import { trainingGate, sessionVerdict } from '../src/engine/fitness.js';
import { fuse, checkinScore, recoveryScore } from '../src/engine/wellness.js';
import { cleanShare, defaultShare, shareable } from '../src/engine/pro.js';

test('A: feeling unwell is a hard stop with no override', () => {
  const g = trainingGate({ capKind: 'illness', readiness: 80 });
  assert.equal(g.kind, 'hard');
  const v = sessionVerdict(80, g);
  assert.equal(v.code, 'rest');
  assert.deepEqual(v.allowed, ['rest']);
});

test('A: other capped days and Readiness under 50 allow only a logged lighter session', () => {
  for (const g of [trainingGate({ capKind: 'sleep', readiness: 70 }), trainingGate({ capKind: 'hrv', readiness: 70 }), trainingGate({ readiness: 45 })]) {
    const v = sessionVerdict(70, g);
    assert.equal(v.code, 'rest');
    assert.deepEqual(v.allowed, ['rest', 'lighter']);
  }
});

test('A: Push is never offered in pregnancy or teen mode, or on a capped day', () => {
  assert.equal(sessionVerdict(90, trainingGate({ readiness: 90 })).code, 'push');
  for (const g of [trainingGate({ readiness: 90, pregnant: true }), trainingGate({ readiness: 90, teen: true }), trainingGate({ readiness: 90, screenFlag: true })]) {
    const v = sessionVerdict(90, g);
    assert.equal(v.code, 'planned');
    assert.ok(!v.allowed.includes('push'));
  }
});

test('A: a cap kind is reported even when the raw status is under the cap', () => {
  const f = fuse({ sleep: { score: 40 }, recovery: { score: 40 }, illness: false, wearable: true, tstH: 3.5, z: 0, delta: 0 });
  assert.equal(f.capKind, 'sleep');
  assert.equal(f.capped, false);
});

test('B: phone-only check-in plus sleep hours is eligible; check-in alone is not', () => {
  const rec = recoveryScore({ checkin: { energy: 3, soreness: 2, stress: 3 }, wearable: false });
  assert.equal(fuse({ recovery: rec, wearable: false }).eligible, false);
  const f = fuse({ sleep: { score: 70 }, recovery: rec, wearable: false });
  assert.equal(f.TW, 0.55);
  assert.equal(f.eligible, true);
});

test('D: a partial check-in does not feed Recovery', () => {
  assert.equal(checkinScore({ energy: 3, soreness: null, stress: 2 }), null);
  assert.equal(recoveryScore({ checkin: { energy: 3, stress: 2 }, wearable: false }), null);
  assert.equal(checkinScore({ energy: 5, soreness: 1, stress: 1 }), 100);
});

test('Sharing table: coaches can be offered food and weight as opt-in, never labs or cycle', () => {
  assert.deepEqual(defaultShare('coach'), { food: false, body: false, activity: true, labs: false });
  assert.deepEqual(cleanShare('coach', { food: true, body: true, labs: true, cycle: true }), { food: true, body: true, activity: false, labs: false });
  assert.ok(!shareable('coach').includes('labs'));
  assert.deepEqual(shareable('employer'), ['activity']);
  for (const r of ['dietitian', 'coach', 'employer', 'provider']) assert.ok(!shareable(r).includes('cycle'));
});
