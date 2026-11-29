// Open Wearables phone SDK (github.com/the-momentum/open-wearables-react-native-sdk, v0.3.0).
// The SDK reads Apple Health or Health Connect on the phone and uploads to your Open Wearables server.
// Written as a factory so the logic is tested with a fake SDK (tests/bridges.test.mjs).

// What Health Track scores: sleep, recovery (resting HR, HRV), steps, workouts, stress (daytime heart rate), weight.
export const OW_TYPES = ['sleep', 'heartRate', 'restingHeartRate', 'heartRateVariabilitySDNN', 'steps', 'workout', 'activeEnergy', 'bodyMass'];
export const OW_DAYS_BACK = 45; // enough for the 14-day stress baseline and the 28-day maintenance estimate

export function createOpenWearablesBridge(OW, os) {
  let authSub = null;
  return {
    id: 'open_wearables',
    // token: what the server's mobileHealthToken returns { host, externalId, accessToken, refreshToken }
    async connect({ token, source, onTokenExpired }) {
      if (!token?.host || !token?.externalId || !token?.accessToken) return { ok: false, error: 'The server did not send an Open Wearables sign-in. Check OPEN_WEARABLES_APP_ID and OPEN_WEARABLES_APP_SECRET.' };
      OW.configure(token.host);
      const creds = OW.getStoredCredentials?.() || {};
      if (creds.userId && creds.userId !== token.externalId) await OW.signOut(); // a different Health Track user was signed in on this phone
      await OW.signIn(token.externalId, token.accessToken, token.refreshToken || null, null);
      authSub?.remove?.();
      authSub = OW.addListener?.('onAuthError', () => onTokenExpired?.()) || null;
      if (os === 'android') {
        const want = source === 'samsung_health' ? 'samsung' : 'google';
        const avail = (OW.getAvailableProviders?.() || []).filter((p) => p.isAvailable !== false).map((p) => p.id);
        if (!avail.includes(want)) return { ok: false, error: want === 'samsung' ? 'Samsung Health is not available on this phone.' : 'Health Connect is not installed on this phone. Install it from the Play Store, then try again.' };
        OW.setProvider(want);
      }
      const granted = await OW.requestAuthorization(OW_TYPES);
      if (!granted) return { ok: false, error: 'Health access was not allowed. You can turn it on in Settings, then try again.' };
      const started = await OW.startBackgroundSync(OW_DAYS_BACK);
      if (!started) return { ok: false, error: 'Sync could not start. The Open Wearables server may not be reachable from this phone.' };
      return { ok: true, status: this.status() };
    },
    updateTokens(token) { if (token?.accessToken) OW.updateTokens(token.accessToken, token.refreshToken || null); },
    status() {
      const s = OW.getSyncStatus?.() || {};
      const c = OW.getStoredCredentials?.() || {};
      return { provider: 'open_wearables', signedIn: !!c.userId, source: c.provider || null, syncing: !!s.isSyncing, active: !!c.isSyncActive, firstExportDone: s.initialExportDone ?? null, sent: s.sentCount ?? null };
    },
    async disconnect() {
      authSub?.remove?.(); authSub = null;
      await OW.stopBackgroundSync?.();
      await OW.signOut(); // also tells the server the connection ended
      return { ok: true };
    },
  };
}
