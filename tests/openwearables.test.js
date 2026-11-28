import test from 'node:test';
import assert from 'node:assert/strict';
import { owMap, owLocal } from '../server/wearables.js';
import { createService } from '../src/service/service.js';
import { memoryStore } from '../src/platform/memoryStore.js';
import { simulatedWearables } from '../src/platform/wearables.js';
import { stubAI } from '../src/platform/ai-stub.js';

test('Open Wearables: local time from zone_offset', () => {
  assert.deepEqual(owLocal('2026-11-24T04:30:00Z', '-05:00').date, '2026-11-23');
  assert.equal(owLocal('2026-11-24T12:30:00Z', '-05:00').min, 7 * 60 + 30);
  assert.equal(owLocal('2026-11-24T12:30:00Z', -18000).min, 7 * 60 + 30); // seconds
});

test('Open Wearables: sleep, recovery, steps, workouts map to the engine shape', () => {
  const m = owMap({
    device: 'oura',
    sleep: [
      { id: 's1', start_time: '2026-11-24T04:10:00Z', end_time: '2026-11-24T12:05:00Z', zone_offset: '-05:00', sleep_duration_seconds: 26400, efficiency_percent: 92.5, stages: { deep_minutes: 80, rem_minutes: 95, light_minutes: 265, awake_minutes: 35 }, is_nap: false },
      { id: 's2', start_time: '2026-11-24T19:00:00Z', end_time: '2026-11-24T19:30:00Z', zone_offset: '-05:00', sleep_duration_seconds: 1800, is_nap: true },
    ],
    recovery: [{ date: '2026-11-24', resting_heart_rate_bpm: 56, avg_hrv_rmssd_ms: 48.2, avg_hrv_sdnn_ms: 61 }],
    activity: [{ date: '2026-11-24', steps: 8123 }],
    workouts: [{ id: 'w1', type: 'running', start_time: '2026-11-24T12:30:00Z', zone_offset: '-05:00', duration_seconds: 1800, avg_heart_rate_bpm: 145, distance_meters: 5200 }],
  });
  assert.equal(m.nights.length, 1, 'naps are left out');
  const n = m.nights[0];
  assert.equal(n.date, '2026-11-24');
  assert.equal(n.bedStartMin, 23 * 60 + 10);
  assert.equal(n.bedEndMin, 7 * 60 + 5);
  assert.equal(n.tstH, 7.33);
  assert.equal(n.eff, 0.925);
  assert.equal(n.hrv, 48.2);
  assert.equal(n.hrvMethod, 'rmssd', 'Oura uses RMSSD, never the SDNN field');
  assert.equal(n.rhr, 56);
  assert.equal(m.steps[0].steps, 8123);
  assert.equal(m.workouts[0].type, 'Running');
  assert.equal(m.workouts[0].startMin, 7 * 60 + 30);
  // Apple reports SDNN
  const a = owMap({ device: 'apple_watch', sleep: [{ start_time: '2026-11-24T04:00:00Z', end_time: '2026-11-24T11:00:00Z', zone_offset: '-05:00', sleep_duration_seconds: 25200 }], recovery: [{ date: '2026-11-24', avg_hrv_sdnn_ms: 52, avg_hrv_rmssd_ms: 40 }] });
  assert.equal(a.nights[0].hrvMethod, 'sdnn');
  assert.equal(a.nights[0].hrv, 52);
});

test('Open Wearables: daytime heart rate becomes still stretches for Stress', () => {
  const hr = [], steps = [];
  // 7:00 to 9:00 local (12:00 to 14:00 UTC at -05:00), every 5 minutes
  for (let i = 0; i < 24; i++) {
    const ts = new Date(Date.UTC(2026, 10, 24, 12, i * 5)).toISOString();
    hr.push({ timestamp: ts, zone_offset: '-05:00', value: 70, stats: { avg: 70 } });
    steps.push({ timestamp: ts, zone_offset: '-05:00', value: i < 6 ? 400 : 10, stats: { sum: i < 6 ? 400 : 10 } }); // first 30 min walking
  }
  const hrv = [{ timestamp: new Date(Date.UTC(2026, 10, 24, 13, 0)).toISOString(), zone_offset: '-05:00', value: 45 }];
  const m = owMap({ device: 'apple_watch', sleep: [{ start_time: '2026-11-24T04:00:00Z', end_time: '2026-11-24T12:00:00Z', zone_offset: '-05:00', sleep_duration_seconds: 27000 }], hr, steps, hrv });
  const d = m.daytime.find((x) => x.date === '2026-11-24');
  assert.equal(d.am.length, 18, 'walking buckets are left out');
  assert.equal(d.am.filter((s) => s.hrv).length, 1);
  assert.equal(d.pm.length, 0);
});

test('data report: what each device sent', async () => {
  const svc = createService({ store: memoryStore(), wearables: simulatedWearables(), ai: stubAI() });
  await svc.seedDemoPersona('u1');
  const r = await svc.wearableReport('u1');
  const apple = r.devices.find((x) => x.id === 'apple_watch');
  const oura = r.devices.find((x) => x.id === 'oura');
  assert.ok(oura.usedFor.includes('Sleep and recovery'));
  assert.ok(apple.usedFor.includes('Stress'));
  assert.equal(apple.hrvMethod, 'sdnn');
  assert.ok(oura.nights >= 13);
});
