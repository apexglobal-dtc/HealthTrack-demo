// Wearable data adapters for the server build. All share one interface:
//   providers() -> [{ id, name, ready }]
//   connect({ userId, device, provider, externalId }) -> { ok } or { redirectUrl } (the user authorizes in a new tab), plus externalId to store
//   mobileToken({ userId, externalId }) -> what the phone app needs to sign its health SDK in (Open Wearables, Junction)
//   fetch({ userId, seed, device, provider, from, to, periods, externalId }) -> { nights, steps, workouts, daytime }
// The output shape is the one simulate.js produces (night: date, bedStartMin, bedEndMin, tstH, eff, deepH, remH, hrv, hrvMethod, rhr, skinTempDev),
// so the scoring engine does not care where data came from.
//
// IMPORTANT: the Open Wearables and Junction request/response mappings below are written from their
// public docs and have NOT been run against a live account yet. Check each TODO with the sandbox
// credentials before the first real user connects a device.
import { simulateRange } from '../src/engine/simulate.js';
import { env } from './env.js';

const simulated = {
  id: 'simulated', name: 'Simulated data', ready: () => true,
  async connect() { return { ok: true }; },
  async fetch({ seed, device, from, to, periods, wakeMin }) { return simulateRange({ seed: seed || 'seed', device, from, to, periods, wakeMin }); },
};

// ---------- Open Wearables (self-hosted) ----------
// Open-source platform you run yourself (Docker Compose). Set OPEN_WEARABLES_URL (e.g. http://localhost:8000)
// and OPEN_WEARABLES_API_KEY (developer portal > Settings > Credentials).
// Written against the public API reference (openwearables.io/docs/api-reference, read Nov 2026):
//   auth header  X-Open-Wearables-API-Key
//   POST /api/v1/users                                   -> { id (uuid) }  we store this uuid per Health Track user
//   GET  /api/v1/oauth/{provider}/authorize?user_id=     -> { authorization_url }  (cloud providers)
//   GET  /api/v1/users/{id}/events/sleep                 -> { data:[session], pagination:{ next_cursor, has_more } }
//   GET  /api/v1/users/{id}/events/workouts
//   GET  /api/v1/users/{id}/summaries/recovery           -> resting_heart_rate_bpm, avg_hrv_rmssd_ms, avg_hrv_sdnn_ms
//   GET  /api/v1/users/{id}/summaries/activity           -> steps
//   GET  /api/v1/users/{id}/timeseries?types=heart_rate&resolution=5min   (daytime stretches for Stress, F9)
// Apple Health and Samsung Health have no web sign-in: the person installs the Open Wearables app (or our app
// with their SDK) and enters an invitation code made in the developer portal for the same user.
// Still to confirm on a live instance: the zone_offset format and how often each brand sends raw heart rate.
const OW_SLUG = {
  apple_watch: 'apple', oura: 'oura', garmin: 'garmin', whoop: 'whoop', polar: 'polar', withings: 'withings', ultrahuman: 'ultrahuman',
  fitbit: 'google_health', pixel: 'google_health', samsung: 'samsung',
};
const OW_SDK = new Set(['apple', 'samsung', 'google']);
// Data the phone app reads (Apple Health, Health Connect, Samsung Health). The Open Wearables SDK reports Health Connect as "google".
export const OW_PHONE = { apple_health: 'apple', health_connect: 'google', samsung_health: 'samsung' };
async function ow(path, init = {}) {
  const r = await fetch(env.openWearablesUrl.replace(/\/$/, '') + path, { ...init, headers: { 'X-Open-Wearables-API-Key': env.openWearablesKey, 'content-type': 'application/json', ...(init.headers || {}) } });
  if (!r.ok) throw new Error(`Open Wearables ${path.split('?')[0]}: ${r.status}`);
  return r.json();
}
// follow next_cursor until has_more is false (capped so one bad response cannot loop forever)
async function owAll(path, params) {
  const out = [];
  let cursor = null;
  for (let i = 0; i < 60; i++) {
    const q = new URLSearchParams(params);
    if (!q.has('limit')) q.set('limit', '1000');
    if (cursor) q.set('cursor', cursor);
    const r = await ow(`${path}?${q.toString()}`);
    out.push(...(r.data || r.items || []));
    cursor = r.pagination?.next_cursor;
    if (!r.pagination?.has_more || !cursor) break;
  }
  return out;
}
// Local calendar date and minute of day, using the record's zone_offset ("+02:00", "-0500" or seconds)
export function owLocal(iso, zone) {
  let off = 0;
  if (typeof zone === 'number') off = Math.abs(zone) > 50 ? zone / 60 : zone * 60;
  else if (typeof zone === 'string' && /^[+-]\d{2}:?\d{2}$/.test(zone)) { const sg = zone[0] === '-' ? -1 : 1; const z = zone.replace(':', ''); off = sg * (Number(z.slice(1, 3)) * 60 + Number(z.slice(3, 5))); }
  const t = new Date(new Date(iso).getTime() + off * 60000);
  return { date: t.toISOString().slice(0, 10), min: t.getUTCHours() * 60 + t.getUTCMinutes(), ms: t.getTime() };
}
// Map Open Wearables records onto the shape simulate.js produces. Pure, so it is unit tested without a server.
export function owMap({ device, sleep = [], recovery = [], activity = [], workouts = [], hr = [], steps = [], hrv = [] }) {
  const slug = OW_SLUG[device] || device;
  const method = slug === 'apple' ? 'sdnn' : 'rmssd';
  const byDate = {};
  for (const s of sleep) {
    if (s.is_nap) continue;
    const st = owLocal(s.start_time, s.zone_offset), en = owLocal(s.end_time, s.zone_offset);
    const secs = s.sleep_duration_seconds ?? s.duration_seconds ?? 0;
    const g = s.stages || {};
    const n = {
      date: en.date, bedStartMin: st.min, bedEndMin: en.min, tstH: Math.round((secs / 3600) * 100) / 100,
      eff: s.efficiency_percent != null ? Math.round(s.efficiency_percent * 10) / 1000 : null,
      stages: g.deep_minutes != null, deepH: (g.deep_minutes || 0) / 60, remH: (g.rem_minutes || 0) / 60, lightH: (g.light_minutes || 0) / 60, awakeH: (g.awake_minutes || 0) / 60,
      source: device,
    };
    if (!byDate[n.date] || n.tstH > byDate[n.date].tstH) byDate[n.date] = n; // longest main sleep wins
  }
  for (const r of recovery) {
    const d = String(r.date).slice(0, 10);
    const v = method === 'sdnn' ? (r.avg_hrv_sdnn_ms ?? null) : (r.avg_hrv_rmssd_ms ?? null); // one HRV method per device, never mixed
    if (!byDate[d] && (v != null || r.resting_heart_rate_bpm != null)) continue; // no sleep that night: leave it out
    if (byDate[d]) { if (v != null) { byDate[d].hrv = Math.round(v * 10) / 10; byDate[d].hrvMethod = method; } if (r.resting_heart_rate_bpm != null) byDate[d].rhr = r.resting_heart_rate_bpm; }
  }
  const nights = Object.values(byDate).sort((a, b) => (a.date < b.date ? -1 : 1));
  // active_calories_kcal is the wearable's measured active energy; it replaces our step-based estimate of calories burnt
  const stepRows = activity.filter((a) => a.steps != null || a.active_calories_kcal != null).map((a) => ({ date: String(a.date).slice(0, 10), steps: a.steps ?? null, activeKcal: a.active_calories_kcal ?? null, source: device }));
  const wos = workouts.map((w) => {
    const st = owLocal(w.start_time, w.zone_offset);
    const type = String(w.type || w.name || 'Workout').replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());
    return { id: `w_ow_${w.id}`, date: st.date, startMin: st.min, type: /run/i.test(type) ? 'Running' : /cycl|bike|rid/i.test(type) ? 'Cycling' : /swim/i.test(type) ? 'Swimming' : /walk/i.test(type) ? 'Walking' : /strength|weight/i.test(type) ? 'Strength' : type,
      minutes: Math.round((w.duration_seconds || w.moving_time_seconds || 0) / 60), avgHr: w.avg_heart_rate_bpm ?? null, maxHr: w.max_heart_rate_bpm ?? null,
      distanceKm: w.distance_meters ? Math.round(w.distance_meters / 100) / 10 : null, strength: /strength|weight/i.test(type), source: device };
  });
  const daytime = owDaytime({ nights, workouts: wos, hr, steps, hrv, device });
  return { nights, steps: stepRows, workouts: wos, daytime };
}
// Stress (F9) needs still 5-minute stretches: heart rate bucket, fewer than 50 steps, not within 10 minutes
// after a workout, inside the 9 AM window (waking to 9 AM) or the 3 PM window (9 AM to 3 PM).
export function owDaytime({ nights, workouts, hr, steps, hrv, device }) {
  const stepAt = new Map();
  for (const s of steps) { const l = owLocal(s.timestamp, s.zone_offset); stepAt.set(`${l.date}:${Math.floor(l.min / 5)}`, (s.stats?.sum ?? s.value ?? 0)); }
  const hrvAt = new Map();
  for (const h of hrv) { const l = owLocal(h.timestamp, h.zone_offset); hrvAt.set(`${l.date}:${Math.floor(l.min / 5)}`, h.value); }
  const wake = Object.fromEntries(nights.map((n) => [n.date, n.bedEndMin]));
  const busy = (date, min) => workouts.some((w) => w.date === date && min >= w.startMin - 5 && min <= w.startMin + w.minutes + 10);
  const days = {};
  for (const h of hr) {
    const l = owLocal(h.timestamp, h.zone_offset);
    const key = `${l.date}:${Math.floor(l.min / 5)}`;
    const wk = wake[l.date] ?? 6 * 60;
    const win = l.min >= wk && l.min < 9 * 60 ? 'am' : l.min >= 9 * 60 && l.min < 15 * 60 ? 'pm' : null;
    if (!win) continue;
    const st = stepAt.get(key);
    if (st != null && st >= 50) continue;
    if (busy(l.date, l.min)) continue;
    const bpm = h.stats?.avg ?? h.value;
    if (!bpm) continue;
    const d = (days[l.date] ||= { date: l.date, am: [], pm: [], source: device });
    const stretch = { hr: Math.round(bpm) };
    if (hrvAt.has(key)) stretch.hrv = hrvAt.get(key);
    d[win].push(stretch);
  }
  return Object.values(days).sort((a, b) => (a.date < b.date ? -1 : 1));
}
const openWearablesAdapter = {
  id: 'open_wearables', name: 'Open Wearables (self-hosted)', ready: () => !!(env.openWearablesUrl && env.openWearablesKey),
  async ensureUser({ userId, externalId }) {
    if (externalId) return externalId;
    const u = await ow('/api/v1/users', { method: 'POST', body: JSON.stringify({ external_user_id: userId }) });
    return u.id;
  },
  async connect({ userId, device, externalId, redirectUri, phoneSource }) {
    const slug = phoneSource ? OW_PHONE[phoneSource] : OW_SLUG[device];
    if (!slug) throw new Error('This device is not supported by Open Wearables yet');
    const id = await this.ensureUser({ userId, externalId });
    if (OW_SDK.has(slug)) return { ok: true, externalId: id, sdk: true, note: 'Open the Health Track phone app and tap Connect there: Open Wearables reads this device through the phone.' };
    const q = new URLSearchParams({ user_id: id });
    if (redirectUri) q.set('redirect_uri', redirectUri);
    const r = await ow(`/api/v1/oauth/${slug}/authorize?${q.toString()}`);
    return { redirectUrl: r.authorization_url, externalId: id };
  },
  // The phone app's Open Wearables SDK signs in with a user token made here, so the app id and secret stay on the server.
  //   POST /api/v1/users/{id}/token { app_id, app_secret } -> { access_token, refresh_token, expires_in }
  async mobileToken({ userId, externalId }) {
    if (!env.openWearablesAppId || !env.openWearablesAppSecret) throw new Error('Open Wearables app id and secret are not set on the server (OPEN_WEARABLES_APP_ID, OPEN_WEARABLES_APP_SECRET)');
    const id = await this.ensureUser({ userId, externalId });
    const t = await ow(`/api/v1/users/${encodeURIComponent(id)}/token`, { method: 'POST', body: JSON.stringify({ app_id: env.openWearablesAppId, app_secret: env.openWearablesAppSecret }) });
    return { provider: 'open_wearables', externalId: id, host: (env.openWearablesPublicUrl || env.openWearablesUrl).replace(/\/$/, ''), accessToken: t.access_token, refreshToken: t.refresh_token, expiresIn: t.expires_in ?? null };
  },
  async fetch({ device, from, to, externalId, phoneSource }) {
    const slug = phoneSource ? OW_PHONE[phoneSource] : OW_SLUG[device];
    if (!externalId || !slug) return { nights: [], steps: [], workouts: [], daytime: [] };
    const base = `/api/v1/users/${encodeURIComponent(externalId)}`;
    const range = { start_date: from, end_date: to, provider: slug };
    const dayFrom = new Date(Date.parse(to) - 31 * 864e5).toISOString().slice(0, 10);
    const ts = (types, resolution) => owAll(`${base}/timeseries`, { start_time: `${dayFrom}T00:00:00Z`, end_time: `${to}T23:59:59Z`, types, resolution, provider: slug });
    const hrvType = slug === 'apple' ? 'heart_rate_variability_sdnn' : 'heart_rate_variability_rmssd';
    const [sleep, recovery, activity, workouts, hr, steps, hrv] = await Promise.all([
      owAll(`${base}/events/sleep`, range), owAll(`${base}/summaries/recovery`, range), owAll(`${base}/summaries/activity`, range), owAll(`${base}/events/workouts`, range),
      ts('heart_rate', '5min').catch(() => []), ts('steps', '5min').catch(() => []), ts(hrvType, 'raw').catch(() => []),
    ]);
    return owMap({ device, sleep, recovery, activity, workouts, hr, steps, hrv });
  },
};

// ---------- Junction (formerly Vital) ----------
// Hosted service. Sandbox keys come from the Junction dashboard (app.junction.com). Written against
// docs.junction.com (read Nov 2026), not yet run against a live account:
//   auth header  x-vital-api-key
//   POST /v2/user/ { client_user_id }       -> { user_id }   (400 with detail.user_id if it already exists)
//   GET  /v2/user/resolve/{client_user_id}  -> { user_id }
//   POST /v2/link/token { user_id, provider, redirect_url } -> { link_web_url }  (one use, 10 minutes; cloud brands only)
//   POST /v2/user/{id}/sign_in_token        -> { sign_in_token }  for the phone SDK (Apple Health, Samsung Health, Health Connect)
//   GET  /v2/summary/sleep|activity|workouts/{id}?start_date&end_date&provider
//   GET  /v2/timeseries/{id}/heartrate/grouped | hrv/grouped | steps/grouped   -> { groups:{ provider:[{ data:[{timestamp,value}] }] }, next_cursor }
// Apple, Samsung and Health Connect are not in Link: the phone app reads them with the Junction SDK.
const JUNCTION_BASE = process.env.JUNCTION_BASE_URL || (env.junctionEnv === 'production' ? `https://api.${env.junctionRegion}.junction.com` : `https://api.sandbox.${env.junctionRegion}.junction.com`);
export const JX_SLUG = {
  apple_watch: 'apple_health_kit', samsung: 'samsung_health', health_connect: 'health_connect',
  oura: 'oura', garmin: 'garmin', fitbit: 'fitbit', pixel: 'google_health', whoop: 'whoop_v2', polar: 'polar', withings: 'withings', ultrahuman: 'ultrahuman',
};
const JX_SDK = new Set(['apple_health_kit', 'samsung_health', 'health_connect']);
export const JX_PHONE = { apple_health: 'apple_health_kit', health_connect: 'health_connect', samsung_health: 'samsung_health' };
async function junction(path, init = {}) {
  const r = await fetch(JUNCTION_BASE + path, { ...init, headers: { 'x-vital-api-key': env.junctionKey, 'content-type': 'application/json', ...(init.headers || {}) } });
  const body = await r.json().catch(() => ({}));
  if (!r.ok) { const e = new Error(`Junction ${path.split('?')[0]}: ${r.status}`); e.status = r.status; e.body = body; throw e; }
  return body;
}
async function junctionUser(userId, externalId) {
  if (externalId) return externalId;
  try {
    const u = await junction('/v2/user/', { method: 'POST', body: JSON.stringify({ client_user_id: userId }) });
    return u.user_id;
  } catch (e) {
    if (e.body?.detail?.user_id) return e.body.detail.user_id; // already exists
    const u = await junction(`/v2/user/resolve/${encodeURIComponent(userId)}`);
    return u.user_id;
  }
}
async function junctionSeries(id, kind, params) {
  const out = [];
  let cursor = null;
  for (let i = 0; i < 40; i++) {
    const q = new URLSearchParams(params);
    if (cursor) q.set('next_cursor', cursor);
    const r = await junction(`/v2/timeseries/${id}/${kind}/grouped?${q.toString()}`);
    for (const groups of Object.values(r.groups || {})) for (const g of groups || []) out.push(...(g.data || []).map((x) => ({ ...x, zone_offset: x.timezone_offset ?? g.timezone_offset ?? params.zone })));
    cursor = r.next_cursor;
    if (!cursor) break;
  }
  return out;
}
// Raw samples -> one value per 5-minute bucket (average), in the record shape owDaytime reads
export function bucket5(samples, how = 'avg') {
  const by = new Map();
  for (const s of samples) {
    if (s.value == null) continue;
    const t = Math.floor(new Date(s.timestamp).getTime() / 300000) * 300000;
    const b = by.get(t) || { n: 0, sum: 0, zone: s.zone_offset };
    b.n++; b.sum += s.value; by.set(t, b);
  }
  return [...by.entries()].sort((a, b) => a[0] - b[0]).map(([t, b]) => ({ timestamp: new Date(t).toISOString(), zone_offset: b.zone, value: how === 'sum' ? b.sum : Math.round((b.sum / b.n) * 10) / 10 }));
}
// Map Junction summaries and timeseries onto the engine shape. Pure, so it is unit tested without an account.
export function junctionMap({ device, sleep = [], activity = [], workouts = [], hr = [], hrv = [], steps = [] }) {
  const slug = JX_SLUG[device] || device;
  const method = slug === 'apple_health_kit' ? 'sdnn' : 'rmssd';
  const byDate = {};
  for (const s of sleep) {
    if (s.type && !['long_sleep', 'unknown'].includes(s.type)) continue; // naps and short sleeps are left out
    const zone = s.timezone_offset ?? null;
    const st = owLocal(s.bedtime_start, zone), en = owLocal(s.bedtime_stop, zone);
    const total = s.total ?? s.duration ?? 0;
    const n = {
      date: String(s.calendar_date || en.date).slice(0, 10), bedStartMin: st.min, bedEndMin: en.min, tstH: Math.round((total / 3600) * 100) / 100,
      eff: s.efficiency != null ? Math.round(s.efficiency * 10) / 1000 : null, // a 0-100 percentage
      stages: s.deep != null && s.rem != null, deepH: (s.deep || 0) / 3600, remH: (s.rem || 0) / 3600, lightH: (s.light || 0) / 3600, awakeH: (s.awake || 0) / 3600,
      hrv: s.average_hrv != null ? Math.round(s.average_hrv * 10) / 10 : null, hrvMethod: s.average_hrv != null ? method : null,
      rhr: s.hr_resting ?? s.hr_lowest ?? null, skinTempDev: s.temperature_delta ?? null, source: device,
    };
    if (!byDate[n.date] || n.tstH > byDate[n.date].tstH) byDate[n.date] = n;
  }
  const nights = Object.values(byDate).sort((a, b) => (a.date < b.date ? -1 : 1));
  // calories_active is the wearable's measured active energy; it replaces our step-based estimate of calories burnt
  const stepRows = activity.filter((a) => a.steps != null || a.calories_active != null).map((a) => ({ date: String(a.calendar_date).slice(0, 10), steps: a.steps ?? null, activeKcal: a.calories_active ?? null, source: device }));
  const wos = workouts.map((w) => {
    const st = owLocal(w.time_start, w.timezone_offset ?? null);
    const type = String(w.sport?.name || w.title || 'Workout');
    const mins = w.moving_time ? w.moving_time / 60 : (new Date(w.time_end) - new Date(w.time_start)) / 60000;
    return { id: `w_junction_${w.id}`, date: String(w.calendar_date || st.date).slice(0, 10), startMin: st.min,
      type: /run/i.test(type) ? 'Running' : /cycl|bik|rid/i.test(type) ? 'Cycling' : /swim/i.test(type) ? 'Swimming' : /walk/i.test(type) ? 'Walking' : /strength|weight/i.test(type) ? 'Strength' : type,
      minutes: Math.round(mins || 0), avgHr: w.average_hr ?? null, maxHr: w.max_hr ?? null, distanceKm: w.distance ? Math.round(w.distance / 100) / 10 : null, strength: /strength|weight/i.test(type), source: device };
  });
  const daytime = owDaytime({ nights, workouts: wos, hr: bucket5(hr), steps: bucket5(steps, 'sum'), hrv: bucket5(hrv), device });
  return { nights, steps: stepRows, workouts: wos, daytime };
}
const junctionAdapter = {
  id: 'junction', name: 'Junction', ready: () => !!env.junctionKey,
  async connect({ userId, device, externalId, redirectUri, phoneSource }) {
    const slug = phoneSource ? JX_PHONE[phoneSource] : JX_SLUG[device];
    if (!slug) throw new Error('This device is not supported by Junction yet');
    const id = await junctionUser(userId, externalId);
    if (JX_SDK.has(slug)) return { ok: true, externalId: id, sdk: true, note: 'Open the Health Track phone app and tap Connect there: Junction reads this device through the phone.' };
    const body = { user_id: id, provider: slug };
    if (redirectUri) body.redirect_url = redirectUri;
    const t = await junction('/v2/link/token', { method: 'POST', body: JSON.stringify(body) });
    return { redirectUrl: t.link_web_url, externalId: id };
  },
  // The phone app signs the Junction SDK in with this one-time token. The API key never leaves the server.
  async mobileToken({ userId, externalId }) {
    const id = await junctionUser(userId, externalId);
    const t = await junction(`/v2/user/${id}/sign_in_token`, { method: 'POST' });
    return { provider: 'junction', externalId: id, signInToken: t.sign_in_token };
  },
  async fetch({ device, from, to, externalId, phoneSource, slugOverride }) {
    const slug = slugOverride || (phoneSource ? JX_PHONE[phoneSource] : JX_SLUG[device]);
    if (!externalId || !slug) return { nights: [], steps: [], workouts: [], daytime: [] };
    const q = `?${new URLSearchParams({ start_date: from, end_date: to, provider: slug }).toString()}`;
    const dayFrom = new Date(Date.parse(to) - 31 * 864e5).toISOString().slice(0, 10);
    const ts = (kind) => junctionSeries(externalId, kind, { start_date: dayFrom, end_date: to, provider: slug }).catch(() => []);
    const [sleep, activity, workouts, hr, hrv, steps] = await Promise.all([
      junction(`/v2/summary/sleep/${externalId}${q}`), junction(`/v2/summary/activity/${externalId}${q}`), junction(`/v2/summary/workouts/${externalId}${q}`),
      ts('heartrate'), ts('hrv'), ts('steps'),
    ]);
    return junctionMap({ device, sleep: sleep.sleep || [], activity: activity.activity || [], workouts: workouts.workouts || [], hr, hrv, steps });
  },
};

// ---------- Junction demo accounts (sandbox only) ----------
// Junction's sandbox can attach a demo account that sends 30 days of realistic sample data, then
// new data every few hours, through the real pipeline: no device needed. Docs (read Nov 2026):
//   POST /v2/link/connect/demo { user_id, provider }  provider: apple_health_kit | whoop_v2 | oura | freestyle_libre
// A Junction user with a demo connection cannot also have real ones, so demos live on a separate
// Junction user (client_user_id "<id>:demo") and a separate provider id here. Demo users expire after 60 days.
export const JX_DEMO = { oura: 'oura', whoop: 'whoop_v2', apple_watch: 'apple_health_kit' };
const junctionDemoAdapter = {
  id: 'junction_demo', name: 'Junction demo', ready: () => !!env.junctionKey && env.junctionEnv !== 'production',
  devices: Object.keys(JX_DEMO),
  async connect({ userId, device, externalId }) {
    const slug = JX_DEMO[device];
    if (!slug) throw new Error('Junction has no demo account for this device');
    const id = await junctionUser(`${userId}:demo`, externalId);
    await junction('/v2/link/connect/demo', { method: 'POST', body: JSON.stringify({ user_id: id, provider: slug }) });
    return { ok: true, externalId: id, note: 'Demo account connected. Its sample data shows up within a few minutes.' };
  },
  fetch: (args) => junctionAdapter.fetch({ ...args, phoneSource: null, slugOverride: JX_DEMO[args.device] }),
};

const ADAPTERS = [simulated, openWearablesAdapter, junctionAdapter, junctionDemoAdapter];

export function serverWearables() {
  const by = (id) => ADAPTERS.find((a) => a.id === id) || simulated;
  return {
    providers: () => ADAPTERS.map((a) => ({ id: a.id, name: a.name, ready: a.ready(), phone: !!a.mobileToken, devices: a.devices || null })),
    async connect(args) { const a = by(args.provider); if (!a.ready()) throw new Error(`${a.name} is not configured on the server`); return a.connect(args); },
    async mobileToken(args) { const a = by(args.provider); if (!a.ready() || !a.mobileToken) throw new Error(`${a.name} is not configured on the server`); return a.mobileToken(args); },
    async fetch(args) {
      const a = by(args.provider);
      if (!a.ready()) return simulated.fetch(args);
      return a.fetch(args);
    },
  };
}
