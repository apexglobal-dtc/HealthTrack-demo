// Junction (formerly Vital) phone SDK: @tryvital/vital-core-react-native and @tryvital/vital-health-react-native 6.0.5.
// The SDK reads Apple Health or Health Connect and uploads to Junction; Health Track then reads it from Junction's API.
// Factory so the logic is tested with a fake SDK (tests/bridges.test.mjs).

// Junction health providers on the phone
export const JX_PHONE = { apple_health: 'apple_health_kit', health_connect: 'health_connect', samsung_health: 'samsung_health' };
export const JX_RESOURCES = ['sleep', 'activity', 'workout', 'heartRate', 'heartRateVariability', 'steps', 'body'];
export const JX_DAYS_BACK = 45;

export function createJunctionBridge({ VitalCore, VitalHealth }, os) {
  const providerFor = (source) => (os === 'ios' ? 'apple_health_kit' : JX_PHONE[source] || 'health_connect');
  return {
    id: 'junction',
    // token: what the server's mobileHealthToken returns { externalId, signInToken }
    async connect({ token, source }) {
      if (!token?.signInToken) return { ok: false, error: 'The server did not send a Junction sign-in. Check JUNCTION_API_KEY.' };
      const provider = providerFor(source);
      const current = await VitalCore.currentUserId();
      if (current && current !== token.externalId) await VitalCore.signOut(); // a different Health Track user was signed in on this phone
      if (current !== token.externalId) await VitalCore.signIn(token.signInToken);
      if (!(await VitalHealth.isAvailable(provider))) {
        return { ok: false, error: provider === 'apple_health_kit' ? 'Apple Health is not available on this device.' : provider === 'samsung_health' ? 'Samsung Health is not available on this phone.' : 'Health Connect is not installed on this phone. Install it from the Play Store, then try again.' };
      }
      await VitalHealth.configure({
        logsEnabled: false, numberOfDaysToBackFill: JX_DAYS_BACK, connectionPolicy: 'autoConnect',
        androidConfig: { syncOnAppStart: true }, iOSConfig: { dataPushMode: 'automatic', backgroundDeliveryEnabled: true },
      }, provider);
      const outcome = await VitalHealth.ask(JX_RESOURCES, [], undefined, provider);
      // ask() resolves 'success' | 'cancelled' | 'unknownError' | 'notPrompted' | 'healthDataUnavailable'.
      // Apple never says which types were refused, so 'success' only means the sheet was shown; the data report shows what arrived.
      if (outcome === 'cancelled') return { ok: false, error: 'Health access was not allowed. You can turn it on in Settings, then try again.' };
      if (outcome === 'healthDataUnavailable') return { ok: false, error: 'Health data is not available on this device.' };
      if (outcome === 'unknownError') return { ok: false, error: 'The health permission screen failed. Please try again.' };
      VitalHealth.syncData(undefined, provider).catch(() => {});
      return { ok: true, status: await this.status(source) };
    },
    updateTokens() {}, // the Junction SDK refreshes its own session after signIn
    async status(source) {
      const provider = providerFor(source);
      const [user, conn] = await Promise.all([VitalCore.currentUserId(), VitalHealth.getConnectionStatus(provider).catch(() => null)]);
      return { provider: 'junction', signedIn: !!user, source: provider, connection: conn };
    },
    async disconnect(source) {
      const provider = providerFor(source);
      await VitalHealth.disconnect(provider).catch(() => {});
      await VitalCore.signOut();
      return { ok: true };
    },
  };
}
