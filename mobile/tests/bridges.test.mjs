import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { createOpenWearablesBridge, OW_TYPES } from '../src/health/openWearablesBridge.js';
import { createJunctionBridge } from '../src/health/junctionBridge.js';
import { parseMessage, handleMessage, bootScript } from '../src/protocol.js';

const require = createRequire(import.meta.url);

function fakeOW({ providers = [{ id: 'google', isAvailable: true }], granted = true, user = null } = {}) {
  const log = [];
  let creds = { userId: user, provider: null, isSyncActive: false };
  let listener = null;
  return {
    log, fireAuthError: () => listener?.({ statusCode: 401 }),
    configure: (h) => log.push(['configure', h]),
    getStoredCredentials: () => creds,
    signOut: async () => { log.push(['signOut']); creds = { userId: null }; },
    signIn: async (id, a, r, k) => { log.push(['signIn', id, a, r, k]); creds = { ...creds, userId: id }; },
    addListener: (ev, fn) => { log.push(['listen', ev]); listener = fn; return { remove() {} }; },
    getAvailableProviders: () => providers,
    setProvider: (p) => { log.push(['setProvider', p]); creds.provider = p; return true; },
    requestAuthorization: async (t) => { log.push(['auth', t.length]); return granted; },
    startBackgroundSync: async (d) => { log.push(['start', d]); creds.isSyncActive = true; return true; },
    stopBackgroundSync: async () => log.push(['stop']),
    updateTokens: (a, r) => log.push(['updateTokens', a, r]),
    getSyncStatus: () => ({ isSyncing: true, initialExportDone: false, sentCount: 3 }),
  };
}
const token = { host: 'https://ow.example', externalId: 'ow-1', accessToken: 'a', refreshToken: 'r' };

test('Open Wearables bridge: Android signs in, picks Health Connect, asks, starts a 45-day sync', async () => {
  const OW = fakeOW({ user: 'someone-else' });
  let expired = 0;
  const b = createOpenWearablesBridge(OW, 'android');
  const r = await b.connect({ token, source: 'health_connect', onTokenExpired: () => expired++ });
  assert.ok(r.ok, r.error);
  assert.deepEqual(OW.log.map((x) => x[0]), ['configure', 'signOut', 'signIn', 'listen', 'setProvider', 'auth', 'start']);
  assert.deepEqual(OW.log.find((x) => x[0] === 'setProvider'), ['setProvider', 'google']);
  assert.deepEqual(OW.log.find((x) => x[0] === 'start'), ['start', 45]);
  assert.equal(OW.log.find((x) => x[0] === 'auth')[1], OW_TYPES.length);
  OW.fireAuthError();
  assert.equal(expired, 1, 'an expired token asks the web app for a new one');
  assert.equal(r.status.firstExportDone, false);
});

test('Open Wearables bridge: iPhone skips the provider step; refused access and missing Health Connect are reported', async () => {
  const ios = fakeOW();
  assert.ok((await createOpenWearablesBridge(ios, 'ios').connect({ token, source: 'apple_health' })).ok);
  assert.ok(!ios.log.some((x) => x[0] === 'setProvider'));
  const no = await createOpenWearablesBridge(fakeOW({ granted: false }), 'ios').connect({ token, source: 'apple_health' });
  assert.equal(no.ok, false);
  const noHc = await createOpenWearablesBridge(fakeOW({ providers: [] }), 'android').connect({ token, source: 'health_connect' });
  assert.match(noHc.error, /Health Connect is not installed/);
  const noTok = await createOpenWearablesBridge(fakeOW(), 'ios').connect({ token: {}, source: 'apple_health' });
  assert.match(noTok.error, /OPEN_WEARABLES_APP_ID/);
});

function fakeJunction({ current = null, available = true, outcome = 'success' } = {}) {
  const log = [];
  let user = current;
  return {
    log,
    VitalCore: { currentUserId: async () => user, signOut: async () => { log.push('signOut'); user = null; }, signIn: async (t) => { log.push(`signIn:${t}`); user = 'jx-1'; } },
    VitalHealth: {
      isAvailable: async (p) => { log.push(`available:${p}`); return available; },
      configure: async (c, p) => log.push(`configure:${p}:${c.numberOfDaysToBackFill}`),
      ask: async (r, w, cfg, p) => { log.push(`ask:${p}:${r.length}`); return outcome; },
      syncData: async () => log.push('sync'),
      getConnectionStatus: async () => 'connected',
      disconnect: async (p) => log.push(`disconnect:${p}`),
    },
  };
}

test('Junction bridge: signs in once, uses Health Connect on Android and HealthKit on iPhone', async () => {
  const j = fakeJunction();
  const r = await createJunctionBridge(j, 'android').connect({ token: { externalId: 'jx-1', signInToken: 'tok' }, source: 'health_connect' });
  assert.ok(r.ok, r.error);
  assert.deepEqual(j.log.slice(0, 4), ['signIn:tok', 'available:health_connect', 'configure:health_connect:45', 'ask:health_connect:7']);
  const again = fakeJunction({ current: 'jx-1' });
  await createJunctionBridge(again, 'ios').connect({ token: { externalId: 'jx-1', signInToken: 'tok' }, source: 'apple_health' });
  assert.ok(!again.log.some((x) => x.startsWith('signIn')), 'same user: no new sign-in');
  assert.ok(again.log.includes('ask:apple_health_kit:7'));
  const other = fakeJunction({ current: 'jx-9' });
  await createJunctionBridge(other, 'ios').connect({ token: { externalId: 'jx-1', signInToken: 'tok' }, source: 'apple_health' });
  assert.equal(other.log[0], 'signOut');
  const cancelled = await createJunctionBridge(fakeJunction({ outcome: 'cancelled' }), 'ios').connect({ token: { externalId: 'jx-1', signInToken: 'tok' }, source: 'apple_health' });
  assert.equal(cancelled.ok, false);
});

test('protocol: only the Health Track site may call, and only for sources this phone has', async () => {
  const origin = 'https://demoapp.myhealthtrack.ai';
  const msg = JSON.stringify({ ht: 1, id: 'm1', type: 'hello' });
  assert.ok(parseMessage(msg, { pageUrl: `${origin}/#devices`, allowedOrigin: origin }));
  assert.equal(parseMessage(msg, { pageUrl: 'https://evil.example/', allowedOrigin: origin }), null);
  assert.equal(parseMessage('not json', { pageUrl: origin, allowedOrigin: origin }), null);
  const ctx = { bridges: { junction: createJunctionBridge(fakeJunction(), 'ios') }, platform: 'ios', version: '0.1.0', sources: ['apple_health'], openExternal: async () => {}, emit: () => {} };
  const hello = await handleMessage({ type: 'hello' }, ctx);
  assert.deepEqual(hello.providers, ['junction']);
  await assert.rejects(() => handleMessage({ type: 'connect', provider: 'junction', source: 'health_connect' }, ctx), /cannot read/);
  await assert.rejects(() => handleMessage({ type: 'openExternal', url: 'javascript:alert(1)' }, ctx), /https/);
  assert.match(bootScript({ platform: 'ios', version: '0.1.0', sources: ['apple_health'] }), /__htNative/);
});

test('config plugins: mavenLocal goes first, MainActivity extends the Junction activity', () => {
  const { addMavenLocal } = require('../plugins/withMavenLocal.js');
  const g = 'allprojects {\n  repositories {\n    google()\n    mavenCentral()\n  }\n}\n';
  const out = addMavenLocal(g);
  assert.ok(out.indexOf('mavenLocal()') < out.indexOf('google()'));
  assert.equal(addMavenLocal(out), out, 'added once');
  const { useVitalActivity } = require('../plugins/withVitalMainActivity.js');
  assert.match(useVitalActivity('class MainActivity : ReactActivity() {', 'kt'), /: com\.vitalhealthreactnative\.VitalHealthReactActivity\(\)/);
});

test('protocol: voice messages go to the voice module and hello reports it', async () => {
  const calls = [];
  const voice = {
    listen: async ({ lang, emit }) => { calls.push(['listen', lang]); emit({ event: 'speechText', text: 'plan for today' }); return { ok: true }; },
    stopListening: () => { calls.push(['stop']); return { ok: true }; },
    speak: async ({ text }) => { calls.push(['speak', text]); return { ok: true }; },
    stopSpeaking: async () => { calls.push(['quiet']); return { ok: true }; },
  };
  const events = [];
  const ctx = { bridges: {}, platform: 'android', version: '0.1.0', sources: [], openExternal: async () => {}, emit: (m) => events.push(m), voice };
  assert.equal((await handleMessage({ type: 'hello' }, ctx)).voice, true);
  await handleMessage({ type: 'listen', lang: 'en-GB' }, ctx);
  await handleMessage({ type: 'stopListening' }, ctx);
  await handleMessage({ type: 'speak', text: 'Your One Thing' }, ctx);
  await handleMessage({ type: 'stopSpeaking' }, ctx);
  assert.deepEqual(calls, [['listen', 'en-GB'], ['stop'], ['speak', 'Your One Thing'], ['quiet']]);
  assert.deepEqual(events, [{ event: 'speechText', text: 'plan for today' }]);
  await assert.rejects(handleMessage({ type: 'speak' }, ctx), /Nothing to say/);
  await assert.rejects(handleMessage({ type: 'listen' }, { ...ctx, voice: null }), /not available/);
  assert.match(bootScript({ platform: 'android', version: '1', sources: [], voice: true }), /"voice":true/);
});
