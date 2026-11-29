// The Open Wearables Android SDK is not on Maven Central yet: it is published to the build machine's
// local Maven folder (scripts/eas-build-post-install.sh), so Gradle must look there first.

function addMavenLocal(src) {
  if (/allprojects\s*\{[\s\S]*?repositories\s*\{\s*mavenLocal\(\)/.test(src)) return src;
  const re = /(allprojects\s*\{[\s\S]*?repositories\s*\{)/;
  if (re.test(src)) return src.replace(re, '$1\n    mavenLocal()');
  return `${src}\nallprojects {\n  repositories {\n    mavenLocal()\n  }\n}\n`;
}

const withMavenLocal = (config) => require('expo/config-plugins').withProjectBuildGradle(config, (c) => {
  c.modResults.contents = addMavenLocal(c.modResults.contents);
  return c;
});
module.exports = withMavenLocal;
module.exports.addMavenLocal = addMavenLocal;
