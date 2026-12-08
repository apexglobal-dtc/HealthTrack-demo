// Health Track test app: opens the Health Track web app and lets it use this phone's health data
// (Apple Health or Health Connect) through Open Wearables or Junction. See mobile/README.md.
import React, { useCallback, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, Linking, PixelRatio, Platform, Pressable, StyleSheet, Text, View } from 'react-native';
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context';
import { StatusBar } from 'expo-status-bar';
import Constants from 'expo-constants';
import { WebView } from 'react-native-webview';
import { bridges, phoneSources } from './src/health';
import { bootScript, handleMessage, parseMessage } from './src/protocol';
import * as voice from './src/voice';

const HT_URL = Constants.expoConfig?.extra?.htUrl || 'https://demoapp.myhealthtrack.ai';
const ORIGIN = new URL(HT_URL).origin;
const VERSION = Constants.expoConfig?.version || '0.1.0';
// Android scales WebView text with the phone's font size setting. The app's layout is sized for normal text,
// so allow a little extra for readability but not so much that cards and buttons overflow.
const TEXT_ZOOM = Math.round(Math.min(Math.max(PixelRatio.getFontScale() || 1, 1), 1.1) * 100);

export default function App() {
  const web = useRef(null);
  const [failed, setFailed] = useState(null);
  const boot = useMemo(() => bootScript({ platform: Platform.OS, version: VERSION, sources: phoneSources, voice: true }), []);

  const send = useCallback((m) => {
    web.current?.injectJavaScript(`window.__htNative && window.__htNative.receive(${JSON.stringify(m)}); true;`);
  }, []);

  const onMessage = useCallback(async (e) => {
    const m = parseMessage(e.nativeEvent.data, { pageUrl: e.nativeEvent.url, allowedOrigin: ORIGIN });
    if (!m) return;
    try {
      const result = await handleMessage(m, { bridges, platform: Platform.OS, version: VERSION, sources: phoneSources, openExternal: (u) => Linking.openURL(u), emit: send, voice });
      send({ id: m.id, ok: true, result });
    } catch (err) {
      send({ id: m.id, ok: false, error: String(err?.message || err) });
    }
  }, [send]);

  // Pages outside Health Track (provider sign-ins, links) open in the phone's browser
  const onShouldStart = useCallback((req) => {
    try {
      const u = new URL(req.url);
      if (u.origin === ORIGIN || u.protocol === 'about:' || u.protocol === 'data:' || u.protocol === 'blob:') return true;
      if (req.isTopFrame === false) return true; // embedded frames such as the sign-in captcha
    } catch { return true; }
    Linking.openURL(req.url);
    return false;
  }, []);

  return (
    <SafeAreaProvider>
      <SafeAreaView style={styles.root} edges={['top', 'bottom']}>
        <StatusBar style="auto" />
        {failed ? (
          <View style={styles.center}>
            <Text style={styles.h}>Health Track could not load</Text>
            <Text style={styles.p}>{failed}</Text>
            <Text style={styles.p}>{HT_URL}</Text>
            <Pressable style={styles.btn} onPress={() => { setFailed(null); web.current?.reload(); }}><Text style={styles.btnText}>Try again</Text></Pressable>
          </View>
        ) : null}
        <WebView
          ref={web}
          source={{ uri: HT_URL }}
          style={failed ? styles.hidden : styles.web}
          injectedJavaScriptBeforeContentLoaded={boot}
          onMessage={onMessage}
          onShouldStartLoadWithRequest={onShouldStart}
          onOpenWindow={(e) => Linking.openURL(e.nativeEvent.targetUrl)}
          setSupportMultipleWindows
          onError={(e) => setFailed(e.nativeEvent.description || 'No connection')}
          onHttpError={(e) => { if (e.nativeEvent.statusCode >= 500) setFailed(`The server answered ${e.nativeEvent.statusCode}`); }}
          textZoom={TEXT_ZOOM}
          startInLoadingState
          renderLoading={() => <View style={styles.center}><ActivityIndicator size="large" color="#1F8A7A" /></View>}
          applicationNameForUserAgent={`HealthTrackApp/${VERSION}`}
          sharedCookiesEnabled
          domStorageEnabled
          allowsBackForwardNavigationGestures
          pullToRefreshEnabled
          mediaPlaybackRequiresUserAction
        />
      </SafeAreaView>
    </SafeAreaProvider>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: '#F6F4EF' },
  web: { flex: 1, backgroundColor: '#F6F4EF' },
  hidden: { height: 0, flex: 0 },
  center: { ...StyleSheet.absoluteFillObject, alignItems: 'center', justifyContent: 'center', padding: 24, backgroundColor: '#F6F4EF' },
  h: { fontSize: 18, fontWeight: '600', color: '#1B2B28', marginBottom: 8 },
  p: { fontSize: 14, color: '#55635F', textAlign: 'center', marginBottom: 6 },
  btn: { marginTop: 14, backgroundColor: '#1F8A7A', paddingHorizontal: 20, paddingVertical: 12, borderRadius: 10 },
  btnText: { color: '#fff', fontWeight: '600' },
});
