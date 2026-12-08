// Health Track test app: the Health Track web app inside a phone shell, plus the phone's own health data
// (Apple Health on iPhone, Health Connect on Android) read through Open Wearables or Junction.
// Set HT_URL to the Health Track server the app should open (eas.json sets it per build).
const HT_URL = process.env.HT_URL || 'https://demoapp.myhealthtrack.ai';
const BUNDLE_ID = process.env.HT_BUNDLE_ID || 'ai.healthvibe.healthtrack.test';

// Health Connect read permissions for what Health Track scores: sleep, heart rate, HRV, steps, workouts.
const HEALTH_CONNECT = [
  'READ_SLEEP', 'READ_HEART_RATE', 'READ_HEART_RATE_VARIABILITY', 'READ_RESTING_HEART_RATE', 'READ_STEPS',
  'READ_EXERCISE', 'READ_DISTANCE', 'READ_ACTIVE_CALORIES_BURNED', 'READ_TOTAL_CALORIES_BURNED', 'READ_WEIGHT',
  'READ_HEALTH_DATA_IN_BACKGROUND',
].map((p) => `android.permission.health.${p}`);

const MIC_TEXT = 'Health Track uses the microphone only while you talk to Health Genie.';
const SPEECH_TEXT = 'Health Track turns what you say to Health Genie into text.';
const HEALTH_TEXT = 'Health Track reads your sleep, heart rate, HRV, steps and workouts to score your sleep, recovery, stress and energy. It never writes to Apple Health.';

module.exports = {
  expo: {
    name: 'Health Track',
    slug: 'healthtrack-test',
    owner: process.env.EXPO_OWNER || 'healthtrackwellness',
    version: '0.1.0',
    orientation: 'portrait',
    icon: './assets/icon.png',
    userInterfaceStyle: 'light',
    newArchEnabled: true,
    splash: { image: './assets/icon.png', resizeMode: 'contain', backgroundColor: '#FFFFFF' },
    ios: {
      bundleIdentifier: BUNDLE_ID,
      supportsTablet: false,
      infoPlist: { NSHealthShareUsageDescription: HEALTH_TEXT, NSMicrophoneUsageDescription: MIC_TEXT, NSSpeechRecognitionUsageDescription: SPEECH_TEXT, ITSAppUsesNonExemptEncryption: false },
    },
    android: {
      package: BUNDLE_ID,
      adaptiveIcon: { foregroundImage: './assets/icon.png', backgroundColor: '#FFFFFF' },
      permissions: [...HEALTH_CONNECT, 'android.permission.SCHEDULE_EXACT_ALARM', 'android.permission.RECORD_AUDIO'],
    },
    extra: { htUrl: HT_URL, eas: { projectId: process.env.EAS_PROJECT_ID || '39db8f1e-1981-445b-bf71-7d50dc406871' } },
    plugins: [
      'expo-dev-client',
      ['expo-build-properties', { android: { minSdkVersion: 29, compileSdkVersion: 37, targetSdkVersion: 36, buildToolsVersion: '36.0.0' }, ios: { deploymentTarget: '16.4' } }],
      ['open-wearables', { healthShareUsage: HEALTH_TEXT, healthUpdateUsage: 'Health Track does not write health data.' }],
      '@tryvital/vital-core-react-native',
      ['@tryvital/vital-health-react-native', { healthSharePermission: HEALTH_TEXT }],
      ['expo-speech-recognition', { microphonePermission: MIC_TEXT, speechRecognitionPermission: SPEECH_TEXT }],
      './plugins/withMavenLocal',
      './plugins/withVitalMainActivity',
    ],
  },
};
