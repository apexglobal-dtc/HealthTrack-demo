// Browser side of the server build: Supabase Auth for accounts, /api/rpc for every app call.
import { createClient } from '@supabase/supabase-js';
import { voiceDictate, voiceSpeak } from '../voice.js';

export function createServerPlatform({ url, anonKey }) {
  // A password-reset email link lands here with type=recovery in the URL (hash for the default flow,
  // query for PKCE). Read it before Supabase consumes the URL, then also listen for its recovery event.
  const loc = typeof window !== 'undefined' ? window.location : null;
  let recovering = !!loc && /type=recovery/.test(loc.hash + loc.search);
  const sb = createClient(url, anonKey);
  sb.auth.onAuthStateChange((event) => { if (event === 'PASSWORD_RECOVERY') recovering = true; });
  const token = async () => (await sb.auth.getSession()).data.session?.access_token;
  const must = ({ data, error }) => { if (error) throw new Error(error.message); return data; };

  async function call(method, args) {
    const t = await token();
    if (!t) throw new Error('Please sign in');
    const r = await fetch(`/api/rpc/${method}`, { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${t}`, 'x-tz-offset': String(new Date().getTimezoneOffset()) }, body: JSON.stringify({ args: args || {} }) });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) { const e = new Error(j.error || `Request failed (${r.status})`); e.status = r.status; throw e; }
    return j.result;
  }

  const auth = {
    async session() { const s = (await sb.auth.getSession()).data.session; return s ? { userId: s.user.id, email: s.user.email } : null; },
    async signUp({ email, password, name }) {
      const d = must(await sb.auth.signUp({ email, password, options: { data: { name } } }));
      if (!d.session) throw new Error('Check your email to confirm your account, then sign in.');
      return d.session;
    },
    async signIn({ email, password }) { return must(await sb.auth.signInWithPassword({ email, password })).session; },
    async signOut() { await sb.auth.signOut(); },
    // Supabase's built-in email (no custom SMTP) can only send a link, so the reset goes by link:
    // it opens this site signed in for recovery, and the app asks for the new password there.
    async forgot({ email }) {
      must(await sb.auth.resetPasswordForEmail(email, { redirectTo: loc ? `${loc.origin}/` : undefined }));
      return { demoCode: null, byLink: true };
    },
    async recovering() {
      if (!recovering) return false;
      return !!(await sb.auth.getSession()).data.session;
    },
    async setPassword({ password }) {
      const d = must(await sb.auth.updateUser({ password }));
      recovering = false;
      return d;
    },
    async reset({ email, code, password }) {
      must(await sb.auth.verifyOtp({ email, token: code, type: 'recovery' }));
      return must(await sb.auth.updateUser({ password }));
    },
    async demo({ reset } = {}) {
      let s = (await sb.auth.getSession()).data.session;
      if (!s || !s.user.is_anonymous) { s = must(await sb.auth.signInAnonymously()).session; reset = true; }
      if (!reset) { const b = await call('bootstrap'); if (b.profile) return s; }
      await call('seedDemoPersona');
      return s;
    },
  };

  // Desktop dashboard admin calls (server checks HT_ADMIN_EMAILS); read only.
  async function admin(method, args) {
    const t = await token();
    if (!t) throw new Error('Please sign in');
    const r = await fetch(`/api/admin/${method}`, { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${t}`, 'x-tz-offset': String(new Date().getTimezoneOffset()) }, body: JSON.stringify({ args: args || {} }) });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) { const e = new Error(j.error || `Request failed (${r.status})`); e.status = r.status; throw e; }
    return j.result;
  }

  const info = {
    mode: 'server',
    aiLabel: null, // set after bootstrap
    wearablesLabel: 'Open Wearables or Junction when configured, otherwise simulated',
    download: null,
    get dictate() { return voiceDictate(); },
    get speak() { return voiceSpeak(); },
  };
  return { call: async (m, a) => { const r = await call(m, a); if (m === 'bootstrap') info.aiLabel = r?.ai ? 'Claude' : null; return r; }, auth, info, admin };
}

// AI over HTTP for the no-database mode (data stays in the browser, Claude runs on the server).
export function remoteAI(status) {
  const post = async (kind, body) => {
    const r = await fetch(`/api/ai/${kind}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
    if (!r.ok) throw new Error('AI request failed');
    return (await r.json()).result;
  };
  return { available: () => !!status, genie: (b) => post('genie', b), food: (b) => post('food', b), labs: (b) => post('labs', b), read: (b) => post('read', b) };
}
