// Some native libraries (the Junction/Vital SDKs, react-native-webview) still pin a very old Android Gradle
// plugin (3.x to 7.x) in their own build.gradle. On today's Expo/React Native the app already supplies a
// modern one, and the old copy clashes with it ("FeaturePlugin cannot inherit from final class LibraryPlugin").
// After every npm install this removes those old pins, so every library builds with the app's own plugin.
const fs = require('fs');
const path = require('path');

const files = [
  '@tryvital/vital-core-react-native',
  '@tryvital/vital-health-react-native',
  'react-native-webview',
].map((p) => path.join(__dirname, '..', 'node_modules', p, 'android', 'build.gradle'));

const OLD_PIN = /^(\s*)classpath\s*\(?\s*['"]com\.android\.tools\.build:gradle:([0-7])\.[^'"]*['"]\s*\)?\s*$/gm;
for (const f of files) {
  if (!fs.existsSync(f)) continue;
  const code = fs.readFileSync(f, 'utf8');
  const fixed = code.replace(OLD_PIN, '$1// old Android Gradle plugin pin removed by scripts/fix-old-android-gradle.js');
  if (fixed !== code) { fs.writeFileSync(f, fixed); console.log(`fixed old Android Gradle plugin pin: ${path.relative(process.cwd(), f)}`); }
}
