// Inside the Health Track phone app (mobile/), the page gets window.__htNative from the app shell.
// It lets the web app read this phone's health data (Apple Health, Health Connect) through
// Open Wearables or Junction. In a normal browser every function here is a no-op.
export const nativeApp = () => (typeof window !== 'undefined' && window.__htNative?.info ? window.__htNative : null);

// Which watch is read through the phone, and from where
export function phoneSourceFor(deviceId) {
  const n = nativeApp();
  if (!n) return null;
  const src = n.info.sources || [];
  if (n.info.platform === 'ios') return deviceId === 'apple_watch' && src.includes('apple_health') ? 'apple_health' : null;
  if (['samsung', 'pixel', 'health_connect'].includes(deviceId) && src.includes('health_connect')) return 'health_connect';
  return null;
}
export const PHONE_SOURCE_NAME = { apple_health: 'Apple Health', health_connect: 'Health Connect', samsung_health: 'Samsung Health' };

// Sign the phone's health SDK in and ask for permission. Returns the native result ({ ok, error }).
export async function connectThroughPhone(call, { provider, source }) {
  const n = nativeApp();
  const token = await call('mobileHealthToken', { provider });
  return n.call('connect', { provider, source, token });
}
export async function disconnectThroughPhone({ provider, source }) {
  const n = nativeApp();
  if (!n) return null;
  return n.call('disconnect', { provider, source }).catch(() => null);
}
export function openOutside(url) {
  const n = nativeApp();
  if (n) return n.call('openExternal', { url });
  window.open(url, '_blank', 'noopener');
  return null;
}
// The Open Wearables user token lasts about an hour: the phone asks for a fresh one when it runs out.
export function listenForTokenRefresh(call) {
  const n = nativeApp();
  if (!n || n.__tokenListener) return;
  n.__tokenListener = true;
  n.on(async (m) => {
    if (m.event !== 'tokenExpired') return;
    try { const token = await call('mobileHealthToken', { provider: m.provider }); await n.call('updateTokens', { provider: m.provider, token }); } catch (e) { /* next sync retries */ }
  });
}
