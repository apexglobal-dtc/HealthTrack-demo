# Health Track phone app (test build)

One app for iPhone and Android. It opens the Health Track web app (`HT_URL`, default
https://demoapp.myhealthtrack.ai) and adds what a website cannot do: read the phone's own health data.

| Phone | Reads | Through |
|---|---|---|
| iPhone | Apple Health (Apple Watch, plus anything else that writes there) | Open Wearables or Junction SDK |
| Android | Health Connect (Galaxy Watch via Samsung Health, Pixel Watch via Fitbit, others) | Open Wearables or Junction SDK |

Cloud brands (Oura, Garmin, Fitbit, WHOOP, Polar, Withings) need no phone SDK: they sign in once in the browser, and the server reads them.

## How it fits together

```
Health Track web app (inside the app's WebView)
  Devices > Connect > Apple Watch
    1. asks the server: mobileHealthToken { provider }        (server/wearables.js; API keys stay on the server)
    2. asks the phone:  window.__htNative.call('connect', { provider, source, token })
         App.js -> src/protocol.js -> src/health/openWearablesBridge.js or junctionBridge.js
         the SDK signs in, shows the Apple Health / Health Connect permission screen, starts a 45-day backfill
    3. tells the server: connectDevice { id, provider, phoneSource }
  The SDK uploads to Open Wearables or Junction in the background; the server reads it from there
  every 15 minutes, exactly like a cloud brand.
```

The web side is `src/ui/native.js` and the Devices screen in `src/ui/screens/profile.jsx`. In a normal browser
`window.__htNative` does not exist and nothing changes.

Only pages on `HT_URL`'s origin can talk to the native side (`parseMessage`). Other links open in the phone's browser.

## Versions

- Expo SDK 58 (React Native 0.88), new architecture
- `open-wearables` React Native SDK from GitHub, pinned to commit `d28baa2` (v0.3.0). Not on npm yet.
  `scripts/build-open-wearables.js` compiles it after `npm install` because the GitHub copy has no build folder.
  Its Android part needs `com.openwearables.health:sdk:0.13.3`, which is not on Maven Central:
  `scripts/eas-build-post-install.sh` builds it into the local Maven folder on the Expo build server,
  and `plugins/withMavenLocal.js` points Gradle there.
- `@tryvital/vital-core-react-native` and `@tryvital/vital-health-react-native` 6.0.5 (Junction).
  Their Expo plugin adds the HealthKit entitlement and the AppDelegate call. `plugins/withVitalMainActivity.js`
  makes Android's MainActivity extend `VitalHealthReactActivity`, which Junction's Health Connect permission screen needs.
- Samsung Health is read through Health Connect. Reading Samsung Health directly needs Samsung's partner approval.

## Commands

```sh
cd mobile
npm install                 # also compiles the Open Wearables SDK
npm test                    # bridge, protocol and config plugin tests (no phone needed)
npx expo prebuild --clean   # optional: generate ios/ and android/ to inspect them (they are not committed)

# cloud builds (needs a free Expo account: npx eas-cli login)
npx eas-cli build --profile test --platform android      # installable APK link
npx eas-cli build --profile testflight --platform ios    # needs the Apple Developer Program
npx eas-cli submit --profile testflight --platform ios   # sends that build to TestFlight
```

`eas.json` profiles: `test` (APK / ad hoc), `testflight` (App Store Connect), `dev` (development client for live reloading).
Set `HT_URL` in `eas.json` to point a build at another Health Track server.

## Server settings this needs

| Variable | For |
|---|---|
| `OPEN_WEARABLES_URL`, `OPEN_WEARABLES_API_KEY` | the server reading Open Wearables |
| `OPEN_WEARABLES_APP_ID`, `OPEN_WEARABLES_APP_SECRET` | phone sign-in tokens (developer portal > Applications) |
| `OPEN_WEARABLES_PUBLIC_URL` | the address phones use to reach Open Wearables (a tunnel URL when it runs on a laptop) |
| `JUNCTION_API_KEY`, `JUNCTION_ENV`, `JUNCTION_REGION` | Junction (sandbox key is free) |

## Not yet verified on a phone

The JavaScript bundles for both platforms build, and `expo prebuild` applies every plugin (checked: HealthKit
entitlement and background delivery, AppDelegate call, Health Connect permissions and rationale screens,
MainActivity, mavenLocal). The native compile happens on Expo's build servers and has not run yet.
