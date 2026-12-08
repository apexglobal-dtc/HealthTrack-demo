// Voice for Health Genie: speech to text and reading answers aloud.
// Inside the Health Track phone app the phone's own speech engines do the work (see mobile/src/voice.js),
// because Android's WebView has no speech recognition. In a normal browser the Web Speech API is used where it exists.
// dictate({ onText, onEnd }) starts listening straight from a tap and resolves to a stop function.
// speak(text) resolves when the phone has finished reading.

const phone = () => (typeof window !== 'undefined' && window.__htNative?.info?.voice ? window.__htNative : null);
const webSR = () => (typeof window !== 'undefined' ? window.SpeechRecognition || window.webkitSpeechRecognition : null);
const lang = () => (typeof navigator !== 'undefined' && navigator.language) || 'en-US';

function phoneDictate({ onText, onEnd }) {
  const n = phone();
  let live = true;
  const finish = () => { if (!live) return; live = false; onEnd?.(); };
  if (!n.__voiceListeners) n.__voiceListeners = new Set();
  const fn = (m) => {
    if (!live) return;
    if (m.event === 'speechText' && m.text) onText?.(m.text);
    if (m.event === 'speechEnd') { n.__voiceListeners.delete(fn); finish(); }
  };
  n.__voiceListeners.add(fn);
  if (!n.__voiceHooked) { n.__voiceHooked = true; n.on((m) => { if (m.event === 'speechText' || m.event === 'speechEnd') n.__voiceListeners.forEach((f) => f(m)); }); }
  return n.call('listen', { lang: lang() })
    .then(() => () => n.call('stopListening').catch(() => {}))
    .catch((e) => { n.__voiceListeners.delete(fn); finish(); throw e; });
}

function webDictate({ onText, onEnd }) {
  const SR = webSR();
  const r = new SR();
  r.lang = lang();
  r.interimResults = false;
  r.continuous = false;
  r.onresult = (e) => { for (let i = e.resultIndex; i < e.results.length; i++) if (e.results[i].isFinal) onText?.(e.results[i][0].transcript.trim()); };
  r.onerror = () => {};
  r.onend = () => onEnd?.();
  r.start();
  return Promise.resolve(() => r.stop());
}

function phoneSpeak(text) { return phone().call('speak', { text: String(text).slice(0, 1900), lang: lang() }); }
function webSpeak(text) {
  return new Promise((res) => {
    const u = new SpeechSynthesisUtterance(String(text).slice(0, 1900));
    u.lang = lang(); u.onend = res; u.onerror = res;
    window.speechSynthesis.cancel(); window.speechSynthesis.speak(u);
  });
}

export function voiceDictate() {
  if (phone()) return phoneDictate;
  // Inside an older phone app without voice, the WebView's recognizer exists but does not work: hide the mic.
  if (typeof window !== 'undefined' && window.__htNative) return null;
  return webSR() ? webDictate : null;
}
export function voiceSpeak() {
  if (phone()) return phoneSpeak;
  if (typeof window !== 'undefined' && window.__htNative) return null;
  return typeof window !== 'undefined' && window.speechSynthesis ? webSpeak : null;
}
export function stopSpeaking() {
  const n = phone();
  if (n) return n.call('stopSpeaking').catch(() => {});
  if (typeof window !== 'undefined' && window.speechSynthesis) window.speechSynthesis.cancel();
  return null;
}
