// Admin access for the desktop dashboard: lets the team open any test member's data, read only.
// Admins are listed by email in HT_ADMIN_EMAILS (comma separated). Anonymous demo sessions are never admins.
import { adminClient } from './store-supabase.js';

export function adminEmails() {
  return (process.env.HT_ADMIN_EMAILS || '').split(',').map((s) => s.trim().toLowerCase()).filter(Boolean);
}
export function isAdmin(user) {
  if (!user || user.is_anonymous || !user.email) return false;
  return adminEmails().includes(user.email.toLowerCase());
}

// Read-only service methods an admin may run for another member. None of these write to the store.
export const ADMIN_VIEW_METHODS = new Set(['dashboard', 'labs', 'wearableReport', 'providerCompare']);

// Every account with its profile summary, devices and last activity, newest activity first.
export async function listMembers({ includeAnonymous = false } = {}) {
  const db = adminClient();
  const users = [];
  for (let page = 1; page <= 20; page++) {
    const { data, error } = await db.auth.admin.listUsers({ page, perPage: 200 });
    if (error) throw error;
    users.push(...(data?.users || []));
    if (!data?.users?.length || data.users.length < 200) break;
  }
  const { data: docs, error } = await db.from('user_docs').select('user_id, key, updated_at').order('updated_at', { ascending: false }).limit(20000);
  if (error) throw error;
  const lastByUser = {};
  for (const d of docs || []) if (!lastByUser[d.user_id] || d.updated_at > lastByUser[d.user_id]) lastByUser[d.user_id] = d.updated_at;
  const ids = users.map((u) => u.id);
  const pick = async (key) => {
    const out = {};
    for (let i = 0; i < ids.length; i += 200) {
      const { data, error: e } = await db.from('user_docs').select('user_id, data').eq('key', key).in('user_id', ids.slice(i, i + 200));
      if (e) throw e;
      for (const r of data || []) out[r.user_id] = r.data;
    }
    return out;
  };
  const [profiles, devices] = await Promise.all([pick('profile'), pick('devices')]);
  return users
    .filter((u) => includeAnonymous || !u.is_anonymous)
    .map((u) => {
      const p = profiles[u.id] || null;
      const devs = (devices[u.id] || []).filter((d) => d.connected);
      return {
        id: u.id, email: u.email || null, anonymous: !!u.is_anonymous, createdAt: u.created_at, lastSignIn: u.last_sign_in_at || null,
        lastActivity: lastByUser[u.id] || null, onboarded: !!p, name: p?.name || null, demo: !!p?.demo,
        devices: devs.map((d) => ({ id: d.id, name: d.name || d.id, provider: d.provider || 'simulated', phoneSource: d.phoneSource || null })),
      };
    })
    .sort((a, b) => String(b.lastActivity || b.createdAt).localeCompare(String(a.lastActivity || a.createdAt)));
}
