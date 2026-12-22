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

export const GITHUB_ANDROID_APK_WORKFLOW_YML = `name: Build Android APK

on:
  workflow_dispatch:
  push:
    branches: [main, master]

jobs:
  build-apk:
    runs-on: ubuntu-latest
    steps:
      - name: Checkout repository
        uses: actions/checkout@v4

      - name: Set up Node.js 22
        uses: actions/setup-node@v4
        with:
          node-version: '22'

      - name: Set up JDK 17
        uses: actions/setup-java@v4
        with:
          distribution: temurin
          java-version: '17'

      - name: Install dependencies & build web bundle
        run: |
          npm install
          npm run build

      - name: Sync Capacitor Android project
        run: npx cap sync android

      - name: Compile Debug APK
        working-directory: android
        run: |
          chmod +x gradlew
          ./gradlew assembleDebug

      - name: Upload ArchPulse APK Artifact
        uses: actions/upload-artifact@v4
        with:
          name: ArchPulse-debug-apk
          path: android/app/build/outputs/apk/debug/app-debug.apk
`;

