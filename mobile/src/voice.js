// Voice for Health Genie inside the phone app. Android's WebView has no speech recognition and its
// speech synthesis is unreliable, so the web app asks this shell to listen and to read answers aloud.
// Web -> native: listen { lang } (resolves once listening), stopListening, speak { text, lang } (resolves when done), stopSpeaking
// Native -> web events: { event: 'speechText', text } for each final phrase, { event: 'speechEnd', error? } when listening stops
import { ExpoSpeechRecognitionModule } from 'expo-speech-recognition';
import * as Speech from 'expo-speech';

let subs = [];
const clear = () => { subs.forEach((s) => s.remove()); subs = []; };

export async function listen({ lang = 'en-US', emit }) {
  const perm = await ExpoSpeechRecognitionModule.requestPermissionsAsync();
  if (!perm.granted) throw new Error('Microphone permission denied');
  if (!ExpoSpeechRecognitionModule.isRecognitionAvailable()) throw new Error('Speech recognition is not available on this phone');
  Speech.stop();
  clear();
  let ended = false;
  const end = (error) => { if (ended) return; ended = true; clear(); emit({ event: 'speechEnd', ...(error ? { error } : {}) }); };
  subs.push(ExpoSpeechRecognitionModule.addListener('result', (e) => {
    if (e.isFinal && e.results?.[0]?.transcript) emit({ event: 'speechText', text: e.results[0].transcript.trim() });
  }));
  subs.push(ExpoSpeechRecognitionModule.addListener('error', (e) => end(e.error || 'error')));
  subs.push(ExpoSpeechRecognitionModule.addListener('end', () => end()));
  ExpoSpeechRecognitionModule.start({ lang, interimResults: false, continuous: false, addsPunctuation: true });
  return { ok: true };
}

export function stopListening() {
  ExpoSpeechRecognitionModule.stop();
  return { ok: true };
}

export function speak({ text, lang = 'en-US' }) {
  return new Promise((resolve) => {
    Speech.stop();
    const done = () => resolve({ ok: true });
    Speech.speak(String(text || '').slice(0, 1900), { language: lang, onDone: done, onStopped: done, onError: done });
  });
}

export async function stopSpeaking() {
  await Speech.stop();
  return { ok: true };
}
