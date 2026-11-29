import test from 'node:test';
import assert from 'node:assert/strict';
import { junctionMap, bucket5, JX_SLUG } from '../server/wearables.js';
import { createService } from '../src/service/service.js';
import { memoryStore } from '../src/platform/memoryStore.js';
import { simulatedWearables } from '../src/platform/wearables.js';
import { stubAI } from '../src/platform/ai-stub.js';

test('Junction: sleep summary maps to the engine shape (percent efficiency, resting HR, naps left out)', () => {
  const m = junctionMap({
    device: 'garmin',
    sleep: [
      { id: 's1', calendar_date: '2026-11-24', type: 'long_sleep', bedtime_start: '2026-11-24T04:10:00+00:00', bedtime_stop: '2026-11-24T12:05:00+00:00', timezone_offset: -18000, total: 26400, deep: 4800, rem: 5700, light: 15900, awake: 2100, efficiency: 92.5, hr_lowest: 51, hr_resting: 55, average_hrv: 48.24, temperature_delta: -0.2 },
      { id: 's2', calendar_date: '2026-11-24', type: 'acknowledged_nap', bedtime_start: '2026-11-24T19:00:00+00:00', bedtime_stop: '2026-11-24T19:30:00+00:00', total: 1800 },
    ],
    activity: [{ calendar_date: '2026-11-24', steps: 9012 }],
    workouts: [{ id: 'w1', calendar_date: '2026-11-24', sport: { name: 'Running' }, time_start: '2026-11-24T22:00:00+00:00', time_end: '2026-11-24T22:40:00+00:00', timezone_offset: -18000, moving_time: 2280, average_hr: 148, max_hr: 171, distance: 6400 }],
  });
  assert.equal(m.nights.length, 1);
  const n = m.nights[0];
  assert.equal(n.bedStartMin, 23 * 60 + 10);
  assert.equal(n.bedEndMin, 7 * 60 + 5);
  assert.equal(n.eff, 0.925);
  assert.equal(n.rhr, 55, 'resting heart rate, not the lowest');
  assert.equal(n.hrv, 48.2);
  assert.equal(n.hrvMethod, 'rmssd');
  assert.ok(n.stages);
  assert.equal(m.steps[0].steps, 9012);
  assert.equal(m.workouts[0].type, 'Running');
  assert.equal(m.workouts[0].startMin, 17 * 60);
  assert.equal(m.workouts[0].minutes, 38);
  assert.equal(m.workouts[0].distanceKm, 6.4);
  const a = junctionMap({ device: 'apple_watch', sleep: [{ calendar_date: '2026-11-24', bedtime_start: '2026-11-24T04:00:00Z', bedtime_stop: '2026-11-24T11:00:00Z', total: 25200, average_hrv: 52 }] });
  assert.equal(a.nights[0].hrvMethod, 'sdnn', 'Apple Health HRV is SDNN');
  assert.equal(JX_SLUG.samsung, 'samsung_health');
});

test('Junction: raw heart rate becomes 5-minute stretches for the 9 AM and 3 PM stress readings', () => {
  const hr = [], steps = [];
  // 07:30 to 08:30 local (UTC-5), one sample a minute, sitting still
  for (let i = 0; i < 60; i++) {
    const t = new Date(Date.UTC(2026, 10, 24, 12, 30 + i)).toISOString();
    hr.push({ timestamp: t, value: 62 + (i % 3), zone_offset: -18000 });
    steps.push({ timestamp: t, value: i >= 30 && i < 35 ? 40 : 1, zone_offset: -18000 }); // one walking stretch
  }
  const b = bucket5(hr);
  assert.equal(b.length, 12);
  const m = junctionMap({ device: 'oura', sleep: [{ calendar_date: '2026-11-24', bedtime_start: '2026-11-24T04:00:00Z', bedtime_stop: '2026-11-24T12:00:00Z', timezone_offset: -18000, total: 27000 }], hr, steps });
  assert.equal(m.daytime.length, 1);
  assert.equal(m.daytime[0].am.length, 11, 'the 5 minutes with 200 steps are left out');
  assert.equal(m.daytime[0].pm.length, 0);
});

test('phone app token: stored provider id is reused and saved', async () => {
  const base = simulatedWearables();
  let seen = null;
  const wearables = { ...base, async mobileToken(args) { seen = args; return { provider: args.provider, externalId: 'jx-123', signInToken: 'tok' }; } };
  const svc = createService({ store: memoryStore(), wearables, ai: stubAI(), now: () => new Date('2026-11-24T10:00:00') });
  await svc.seedDemoPersona('u1');
  const r = await svc.mobileHealthToken('u1', { provider: 'junction' });
  assert.equal(r.signInToken, 'tok');
  assert.equal(seen.externalId, null);
  await svc.mobileHealthToken('u1', { provider: 'junction' });
  assert.equal(seen.externalId, 'jx-123', 'second call reuses the saved Junction user');
  const noPhone = createService({ store: memoryStore(), wearables: base, ai: stubAI(), now: () => new Date('2026-11-24T10:00:00') });
  await noPhone.seedDemoPersona('u2');
  await assert.rejects(() => noPhone.mobileHealthToken('u2', { provider: 'junction' }), /Open Wearables or Junction/);
});
