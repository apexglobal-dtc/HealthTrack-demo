// Messages between the Health Track web app (inside the WebView) and this native shell.
// Web -> native: window.ReactNativeWebView.postMessage(JSON.stringify({ ht: 1, id, type, ...args }))
//   hello                                   -> { platform, version, sources, providers }
//   connect { provider, source, token }     -> { ok, error?, status? }   token comes from the server's mobileHealthToken
//   updateTokens { provider, token }        -> { ok }
//   status { provider, source }             -> status
//   disconnect { provider, source }         -> { ok }
//   openExternal { url }                    -> { ok }   (provider sign-in pages open in the phone's browser)
//   listen { lang } / stopListening         -> { ok }   speech to text for Health Genie (see voice.js)
//   speak { text, lang } / stopSpeaking     -> { ok }   reads an answer aloud; speak resolves when done
// Native -> web: window.__htNative.receive({ id, ok, result | error })   replies
//                window.__htNative.receive({ event: 'tokenExpired', provider })   the web app fetches a new token
//                window.__htNative.receive({ event: 'speechText', text } | { event: 'speechEnd' })
export const PROTOCOL_VERSION = 1;

export function parseMessage(raw, { pageUrl, allowedOrigin }) {
  let m;
  try { m = JSON.parse(raw); } catch { return null; }
  if (!m || m.ht !== 1 || typeof m.type !== 'string') return null;
  // only the Health Track site may drive the health SDKs
  try { if (new URL(pageUrl).origin !== allowedOrigin) return null; } catch { return null; }
  return m;
}

export async function handleMessage(m, { bridges, platform, version, sources, openExternal, emit, voice }) {
  const bridge = m.provider ? bridges[m.provider] : null;
  switch (m.type) {
    case 'hello':
      return { platform, version, protocol: PROTOCOL_VERSION, sources, providers: Object.keys(bridges), voice: !!voice };
    case 'connect':
      if (!bridge) throw new Error('Unknown provider');
      if (!sources.includes(m.source)) throw new Error('This phone cannot read that source');
      return bridge.connect({ token: m.token, source: m.source, onTokenExpired: () => emit({ event: 'tokenExpired', provider: m.provider, source: m.source }) });
    case 'updateTokens':
      if (!bridge) throw new Error('Unknown provider');
      bridge.updateTokens(m.token);
      return { ok: true };
    case 'status':
      if (!bridge) throw new Error('Unknown provider');
      return bridge.status(m.source);
    case 'disconnect':
      if (!bridge) throw new Error('Unknown provider');
      return bridge.disconnect(m.source);
    case 'openExternal':
      if (!/^https:\/\//.test(m.url || '')) throw new Error('Only https links');
      await openExternal(m.url);
      return { ok: true };
    case 'listen':
      if (!voice) throw new Error('Voice is not available');
      return voice.listen({ lang: typeof m.lang === 'string' ? m.lang : 'en-US', emit });
    case 'stopListening':
      if (!voice) throw new Error('Voice is not available');
      return voice.stopListening();
    case 'speak':
      if (!voice) throw new Error('Voice is not available');
      if (typeof m.text !== 'string') throw new Error('Nothing to say');
      return voice.speak({ text: m.text, lang: typeof m.lang === 'string' ? m.lang : 'en-US' });
    case 'stopSpeaking':
      if (!voice) throw new Error('Voice is not available');
      return voice.stopSpeaking();
    default:
      throw new Error(`Unknown message ${m.type}`);
  }
}

// Script run in the page before it loads: tells the web app it is inside the Health Track phone app.
export function bootScript({ platform, version, sources, voice = false }) {
  const info = JSON.stringify({ platform, version, protocol: PROTOCOL_VERSION, sources, voice });
  return `(function(){
  var pending = {}, seq = 0, listeners = [];
  window.__htNative = {
    info: ${info},
    call: function(type, args){ return new Promise(function(res, rej){ var id = 'm' + (++seq); pending[id] = { res: res, rej: rej };
      window.ReactNativeWebView.postMessage(JSON.stringify(Object.assign({ ht: 1, id: id, type: type }, args || {}))); }); },
    on: function(fn){ listeners.push(fn); },
    receive: function(m){
      if (m.id && pending[m.id]) { var p = pending[m.id]; delete pending[m.id]; m.ok ? p.res(m.result) : p.rej(new Error(m.error || 'Phone app error')); return; }
      if (m.event) listeners.forEach(function(fn){ try { fn(m); } catch (e) {} });
    }
  };
})(); true;`;
}
