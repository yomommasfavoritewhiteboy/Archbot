#!/usr/bin/env bash
set -euo pipefail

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
