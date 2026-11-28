// Wearable data adapters for the server build. All share one interface:
//   providers() -> [{ id, name, ready }]
//   connect({ userId, device, provider, externalId }) -> { ok } or { redirectUrl } (the user authorizes in a new tab), plus externalId to store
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
  async fetch({ seed, device, from, to, periods }) { return simulateRange({ seed: seed || 'seed', device, from, to, periods }); },
};

// ---------- Junction (formerly Vital) ----------
// Docs: https://docs.junction.com  · Sandbox keys come from the Junction dashboard.
const JUNCTION_BASE = process.env.JUNCTION_BASE_URL || (env.junctionEnv === 'production' ? `https://api.${env.junctionRegion}.junction.com` : `https://api.sandbox.${env.junctionRegion}.junction.com`);
async function junction(path, init = {}) {
  const r = await fetch(JUNCTION_BASE + path, { ...init, headers: { 'x-vital-api-key': env.junctionKey, 'content-type': 'application/json', ...(init.headers || {}) } });
  if (!r.ok) throw new Error(`Junction ${path}: ${r.status}`);
  return r.json();
}
const junctionIds = new Map(); // TODO: persist the Junction user id in user_docs ('devices' doc) instead of memory
async function junctionUser(userId) {
  if (junctionIds.has(userId)) return junctionIds.get(userId);
  const u = await junction('/v2/user', { method: 'POST', body: JSON.stringify({ client_user_id: userId }) }).catch(async () => junction(`/v2/user/resolve/${userId}`));
  junctionIds.set(userId, u.user_id);
  return u.user_id;
}
const junctionAdapter = {
  id: 'junction', name: 'Junction', ready: () => !!env.junctionKey,
  async connect({ userId, device }) {
    const id = await junctionUser(userId);
    const t = await junction('/v2/link/token', { method: 'POST', body: JSON.stringify({ user_id: id, provider: device }) });
    return { redirectUrl: t.link_web_url };
  },
  async fetch({ userId, from, to }) {
    const id = await junctionUser(userId);
    const q = `?start_date=${from}&end_date=${to}`;
    const [sleep, activity, workouts] = await Promise.all([
      junction(`/v2/summary/sleep/${id}${q}`), junction(`/v2/summary/activity/${id}${q}`), junction(`/v2/summary/workouts/${id}${q}`),
    ]);
    // TODO verify field names against a sandbox response
    const nights = (sleep.sleep || []).map((s) => {
      const start = new Date(s.bedtime_start), end = new Date(s.bedtime_stop);
      return {
        date: String(s.calendar_date || s.date).slice(0, 10), bedStartMin: start.getHours() * 60 + start.getMinutes(), bedEndMin: end.getHours() * 60 + end.getMinutes(), stages: s.deep != null,
        tstH: (s.total || 0) / 3600, eff: s.efficiency != null ? s.efficiency / 100 : null, deepH: (s.deep || 0) / 3600, remH: (s.rem || 0) / 3600,
        hrv: s.average_hrv ?? null, hrvMethod: 'rmssd', rhr: s.hr_lowest ?? s.hr_average ?? null, skinTempDev: s.temperature_delta ?? null, source: s.source?.slug || 'junction',
      };
    });
    const steps = (activity.activity || []).map((a) => ({ date: String(a.calendar_date || a.date).slice(0, 10), steps: a.steps ?? 0 }));
    const wos = (workouts.workouts || []).map((w) => {
      const st = new Date(w.time_start);
      return { id: `w_junction_${w.id}`, date: st.toISOString().slice(0, 10), startMin: st.getHours() * 60 + st.getMinutes(), type: w.sport?.name || 'Workout', minutes: Math.round(((new Date(w.time_end) - st) / 60000) || 0), avgHr: w.average_hr ?? null, maxHr: w.max_hr ?? null, distanceKm: w.distance ? w.distance / 1000 : null, strength: /strength|weight/i.test(w.sport?.name || ''), source: w.source?.slug || 'junction' };
    });
    return { nights, steps, workouts: wos };
  },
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
const OW_SDK = new Set(['apple', 'samsung', 'health_connect']);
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
  const stepRows = activity.filter((a) => a.steps != null).map((a) => ({ date: String(a.date).slice(0, 10), steps: a.steps, source: device }));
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
  async connect({ userId, device, externalId, redirectUri }) {
    const slug = OW_SLUG[device];
    if (!slug) throw new Error('This device is not supported by Open Wearables yet');
    const id = await this.ensureUser({ userId, externalId });
    if (OW_SDK.has(slug)) return { ok: true, externalId: id, sdk: true, note: `Install the Open Wearables app and enter an invitation code created in the developer portal for user ${id}.` };
    const q = new URLSearchParams({ user_id: id });
    if (redirectUri) q.set('redirect_uri', redirectUri);
    const r = await ow(`/api/v1/oauth/${slug}/authorize?${q.toString()}`);
    return { redirectUrl: r.authorization_url, externalId: id };
  },
  async fetch({ device, from, to, externalId }) {
    const slug = OW_SLUG[device];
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

const ADAPTERS = [simulated, openWearablesAdapter, junctionAdapter];

export function serverWearables() {
  const by = (id) => ADAPTERS.find((a) => a.id === id) || simulated;
  return {
    providers: () => ADAPTERS.map((a) => ({ id: a.id, name: a.name, ready: a.ready() })),
    async connect(args) { const a = by(args.provider); if (!a.ready()) throw new Error(`${a.name} is not configured on the server`); return a.connect(args); },
    async fetch(args) {
      const a = by(args.provider);
      if (!a.ready()) return simulated.fetch(args);
      return a.fetch(args);
    },
  };
}
