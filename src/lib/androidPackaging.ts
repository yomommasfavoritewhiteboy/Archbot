export const CAPACITOR_CONFIG_JSON = `{
  "appId": "dev.archpulse.app",
  "appName": "ArchPulse",
  "webDir": "dist",
  "bundledWebRuntime": false,
  "server": {
    "androidScheme": "https",
    "cleartext": false
  },
  "android": {
    "allowMixedContent": false,
    "backgroundColor": "#090B0E"
  },
  "plugins": {
    "StatusBar": {
      "style": "DARK",
      "backgroundColor": "#090B0E",
      "overlaysWebView": false
    }
  }
}
`;

export const ANDROID_APK_BUILD_SCRIPT = `#!/usr/bin/env bash
set -euo pipefail

# ArchPulse Android APK Packaging Script (runs on your Arch Linux workstation)
# Prerequisites on Arch Linux:
#   sudo pacman -S --needed nodejs npm jdk17-openjdk
#   yay -S --needed android-sdk android-sdk-platform-tools android-sdk-build-tools

echo "1. Building production web bundle (dist/)..."
npm install
npm run build

echo "2. Syncing web assets & Capacitor plugins into android/..."
if [ ! -d "android" ]; then
  npx cap add android
fi
npx cap sync android

echo "3. Compiling Android APK via Gradle..."
cd android
./gradlew assembleDebug

APK_PATH="app/build/outputs/apk/debug/app-debug.apk"
echo "Built APK: android/$APK_PATH"
echo "Install over USB with: adb install -r $APK_PATH"
`;
