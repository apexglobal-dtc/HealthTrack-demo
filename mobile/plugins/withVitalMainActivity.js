// Junction's Health Connect permission screen reports back through the main activity, so on Android
// MainActivity must extend VitalHealthReactActivity (docs.junction.com, Health SDK for React Native).

const BASE = 'com.vitalhealthreactnative.VitalHealthReactActivity';
function useVitalActivity(src, language) {
  if (src.includes(BASE)) return src;
  if (language === 'java') return src.replace(/extends\s+ReactActivity\b/, `extends ${BASE}`);
  return src.replace(/:\s*ReactActivity\(\)/, `: ${BASE}()`);
}

const withVitalMainActivity = (config) => require('expo/config-plugins').withMainActivity(config, (c) => {
  c.modResults.contents = useVitalActivity(c.modResults.contents, c.modResults.language);
  return c;
});
module.exports = withVitalMainActivity;
module.exports.useVitalActivity = useVitalActivity;
