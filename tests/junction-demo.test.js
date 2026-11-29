import test from 'node:test';
import assert from 'node:assert/strict';

process.env.JUNCTION_API_KEY = 'sk_test';
process.env.JUNCTION_ENV = 'sandbox';
const { serverWearables, JX_DEMO } = await import('../server/wearables.js');

test('Junction demo: listed as a sandbox provider with only its demo devices', () => {
  const p = serverWearables().providers().find((x) => x.id === 'junction_demo');
  assert.equal(p.ready, true);
  assert.equal(p.phone, false);
  assert.deepEqual(p.devices, Object.keys(JX_DEMO));
});

test('Junction demo: connect uses a separate Junction user and the demo endpoint', async () => {
  const calls = [];
  const real = globalThis.fetch;
  globalThis.fetch = async (url, init) => {
    calls.push({ url, body: init.body ? JSON.parse(init.body) : null });
    const body = url.endsWith('/v2/user/') ? { user_id: 'jx-demo-1' } : { success: true };
    return { ok: true, status: 200, json: async () => body };
  };
  try {
    const r = await serverWearables().connect({ provider: 'junction_demo', userId: 'u1', device: 'oura' });
    assert.equal(r.externalId, 'jx-demo-1');
    assert.equal(calls[0].body.client_user_id, 'u1:demo');
    assert.match(calls[1].url, /api\.sandbox\.us\.junction\.com\/v2\/link\/connect\/demo$/);
    assert.deepEqual(calls[1].body, { user_id: 'jx-demo-1', provider: 'oura' });
    await assert.rejects(serverWearables().connect({ provider: 'junction_demo', userId: 'u1', device: 'garmin' }), /no demo account/);
  } finally { globalThis.fetch = real; }
});

test('Junction demo: sync reads summaries for the demo provider slug', async () => {
  const urls = [];
  const real = globalThis.fetch;
  globalThis.fetch = async (url) => { urls.push(url); return { ok: true, status: 200, json: async () => ({}) }; };
  try {
    const r = await serverWearables().fetch({ provider: 'junction_demo', device: 'whoop', externalId: 'jx-demo-1', from: '2026-10-01', to: '2026-11-29' });
    assert.deepEqual(r.nights, []);
    assert.ok(urls.some((u) => u.includes('/v2/summary/sleep/jx-demo-1') && u.includes('provider=whoop_v2')));
  } finally { globalThis.fetch = real; }
});
