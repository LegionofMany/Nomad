import { useEffect } from 'react';
import { Platform } from 'react-native';

/**
 * Call at the top of any screen that shows or collects wallet secrets (Time Sets, recovery words).
 * On a phone it blocks screenshots, screen recording and the app-switcher preview while the screen
 * is open. On web, or if the native module is missing (for example Expo Go), it does nothing.
 */
export function useSecretScreen(): void {
  useEffect(() => {
    if (Platform.OS === 'web') return undefined;
    let release: (() => void) | undefined;
    try {
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      const capture = require('expo-screen-capture');
      const key = `nomad-secret-${Math.random().toString(36).slice(2)}`;
      void capture.preventScreenCaptureAsync(key).catch(() => undefined);
      release = () => void capture.allowScreenCaptureAsync(key).catch(() => undefined);
    } catch {
      // not available in this build; nothing to do
    }
    return () => release?.();
  }, []);
}
