import { NextResponse } from 'next/server';
import { hasSupabase } from '../../../../server/env.js';
import { userFromRequest } from '../../../../server/store-supabase.js';
import { getService } from '../../../../server/service.js';
import { isAdmin, listMembers, ADMIN_VIEW_METHODS } from '../../../../server/admin.js';
import { explain } from '../../../../server/diagnose.js';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

// Admin API for the desktop dashboard (read only).
//   whoami                         -> { admin }
//   members { includeAnonymous }   -> [{ id, email, name, devices, lastActivity, ... }]
//   view { userId, method, args }  -> the result of a read-only service method for that member
export async function POST(req, { params }) {
  const { method } = await params;
  if (!hasSupabase()) return NextResponse.json({ error: 'Server database is not configured' }, { status: 503 });
  const user = await userFromRequest(req);
  if (!user) return NextResponse.json({ error: 'Please sign in' }, { status: 401 });
  if (method === 'whoami') return NextResponse.json({ result: { admin: isAdmin(user) } });
  if (!isAdmin(user)) return NextResponse.json({ error: 'This account is not on the admin list' }, { status: 403 });
  let args = {};
  try { const body = await req.json(); args = body?.args || {}; } catch (e) {}
  try {
    if (method === 'members') return NextResponse.json({ result: await listMembers({ includeAnonymous: !!args.includeAnonymous }) });
    if (method === 'view') {
      if (!ADMIN_VIEW_METHODS.has(args.method)) return NextResponse.json({ error: 'Not a read-only view' }, { status: 400 });
      if (typeof args.userId !== 'string' || !/^[0-9a-f-]{36}$/i.test(args.userId)) return NextResponse.json({ error: 'Bad member id' }, { status: 400 });
      const svc = getService(Number(req.headers.get('x-tz-offset')));
      return NextResponse.json({ result: (await svc[args.method](args.userId, args.args || {})) ?? null });
    }
    return NextResponse.json({ error: 'Unknown method' }, { status: 404 });
  } catch (e) {
    console.error(`[admin ${method}]`, e);
    if (e.code === 'no_profile') return NextResponse.json({ error: 'This member has not finished onboarding yet' }, { status: 409 });
    return NextResponse.json({ error: explain(e) || 'Something went wrong on the server.' }, { status: 500 });
  }
}
