import { Capacitor } from '@capacitor/core';
import { Haptics, ImpactStyle } from '@capacitor/haptics';
import { StatusBar, Style } from '@capacitor/status-bar';

export function isAndroidNativeApp(): boolean {
  try {
    return Capacitor.isNativePlatform() && Capacitor.getPlatform() === 'android';
  } catch {
    return false;
  }
}

export function getRuntimePlatformLabel(): 'Android APK (Capacitor)' | 'Web / PWA' {
  return isAndroidNativeApp() ? 'Android APK (Capacitor)' : 'Web / PWA';
}

export async function initAndroidChrome(): Promise<void> {
  if (!isAndroidNativeApp()) return;
  try {
    await StatusBar.setStyle({ style: Style.Dark });
    await StatusBar.setBackgroundColor({ color: '#090B0E' });
  } catch {
    // Ignore when StatusBar plugin is unavailable
  }
}

export async function triggerHapticImpact(level: 'light' | 'medium' | 'heavy' = 'light'): Promise<void> {
  if (!isAndroidNativeApp()) return;
  try {
    const style =
      level === 'heavy'
        ? ImpactStyle.Heavy
        : level === 'medium'
          ? ImpactStyle.Medium
          : ImpactStyle.Light;
    await Haptics.impact({ style });
  } catch {
    // Ignore when Haptics plugin is unavailable
  }
}
