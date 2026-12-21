import test from 'node:test';
import assert from 'node:assert/strict';
import { createService } from '../src/service/service.js';
import { memoryStore } from '../src/platform/memoryStore.js';
import { simulatedWearables } from '../src/platform/wearables.js';
import { stubAI } from '../src/platform/ai-stub.js';
import { ADMIN_VIEW_METHODS, isAdmin } from '../server/admin.js';

test('desktop dashboard returns every day in the range and never writes', async () => {
  const store = memoryStore();
  let writes = 0;
  const counted = { ...store, set: async (...a) => { writes++; return store.set(...a); }, del: async (...a) => { writes++; return store.del(...a); } };
  const svc = createService({ store: counted, wearables: simulatedWearables(), ai: stubAI() });
  await svc.seedDemoPersona('u1');
  writes = 0;
  const d = await svc.dashboard('u1', { days: 30 });
  assert.equal(d.rows.length, 30);
  assert.equal(d.rows[29].date, d.today);
  assert.equal(d.person.name, 'Maya');
  const night = d.rows.find((r) => r.sleep);
  assert.ok(night.sleep.hours > 3 && night.heart.hrv > 0 && night.heart.rhr > 0);
  assert.ok(d.rows.some((r) => r.food.totals?.kcal > 0));
  assert.ok(d.rows.some((r) => r.workouts.length));
  assert.ok(d.rows.some((r) => r.stress?.am != null));
  assert.ok(d.intraday.hr.am.length > 0);
  assert.equal(d.perDevice.length, 2);
  for (const m of ADMIN_VIEW_METHODS) await svc[m]('u1', {});
  assert.equal(writes, 0, 'read-only views must not write');
  // range is clamped and a focus day picks the intraday panel
  assert.equal((await svc.dashboard('u1', { days: 500 })).rows.length, 75);
  const focus = d.rows[20].date;
  assert.equal((await svc.dashboard('u1', { days: 30, date: focus })).intraday.date, focus);
});

test('admin list comes from HT_ADMIN_EMAILS and never includes demo sessions', () => {
  process.env.HT_ADMIN_EMAILS = 'Ops@Example.com, second@example.com';
  assert.equal(isAdmin({ email: 'ops@example.com' }), true);
  assert.equal(isAdmin({ email: 'other@example.com' }), false);
  assert.equal(isAdmin({ email: 'ops@example.com', is_anonymous: true }), false);
  assert.equal(isAdmin(null), false);
  delete process.env.HT_ADMIN_EMAILS;
});
