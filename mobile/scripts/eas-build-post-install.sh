#!/usr/bin/env bash
# Runs on the Expo build server after npm install. Android only: publish the Open Wearables
# Android SDK (not on Maven Central yet) to the local Maven folder, where plugins/withMavenLocal.js points Gradle.
set -euo pipefail
PLATFORM="${EAS_BUILD_PLATFORM:-${1:-}}"
if [ "$PLATFORM" != "android" ]; then
  echo "Open Wearables Android SDK: not needed for ${PLATFORM:-this platform}"
  exit 0
fi
OW_ANDROID_VERSION="${OW_ANDROID_VERSION:-v0.13.3}"
DIR="${TMPDIR:-/tmp}/open_wearables_android_sdk"
rm -rf "$DIR"
git clone --depth 1 --branch "$OW_ANDROID_VERSION" https://github.com/the-momentum/open_wearables_android_sdk "$DIR"
cd "$DIR"
chmod +x ./gradlew
./gradlew --no-daemon publishToMavenLocal
echo "Open Wearables Android SDK $OW_ANDROID_VERSION published to ~/.m2"
