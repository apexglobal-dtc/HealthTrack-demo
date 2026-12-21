'use client';
import { useEffect, useState } from 'react';
import Dashboard from '../../src/dashboard/Dashboard.jsx';
import '../../src/dashboard/dashboard.css';
import { createServerPlatform, remoteAI } from '../../src/platform/server/client.js';
import { createArtifactPlatform } from '../../src/platform/artifact/platform.js';

// Desktop dashboard: same accounts and data as the phone app (Supabase when configured, else this browser).
export default function DashboardPage() {
  const [platform, setPlatform] = useState(null);
  useEffect(() => {
    document.title = 'Health Track dashboard';
    const url = process.env.NEXT_PUBLIC_SUPABASE_URL, anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
    if (url && anonKey) { setPlatform(createServerPlatform({ url, anonKey })); return; }
    fetch('/api/ai/status').then((r) => r.json()).catch(() => ({})).then((s) =>
      createArtifactPlatform({ mode: 'browser', ai: remoteAI(s?.available) })).then(setPlatform);
  }, []);
  return platform ? <Dashboard platform={platform} /> : null;
}
