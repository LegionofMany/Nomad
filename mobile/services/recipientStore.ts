import * as SecureStore from 'expo-secure-store';
import { Platform } from 'react-native';
import { addRecentRecipient, parseRecentRecipients, type RecentRecipient } from '../../src/engine/sendSafety';

const KEY = 'nomad.recent.recipients.v1';

/**
 * Remembers the last few addresses the owner paid, so they can pick one instead of retyping it.
 * Kept in the phone's secure storage. Nothing is uploaded. On the web preview nothing is kept.
 */
export async function loadRecentRecipients(): Promise<RecentRecipient[]> {
  if (Platform.OS === 'web') return [];
  try {
    return parseRecentRecipients(await SecureStore.getItemAsync(KEY));
  } catch {
    return [];
  }
}

export async function rememberRecipient(address: string): Promise<RecentRecipient[]> {
  const next = addRecentRecipient(await loadRecentRecipients(), address, new Date().toISOString());
  if (Platform.OS !== 'web') {
    try {
      await SecureStore.setItemAsync(KEY, JSON.stringify(next));
    } catch {
      // Not being able to remember a recipient must never affect a payment that already went out.
    }
  }
  return next;
}

export async function clearRecentRecipients(): Promise<void> {
  if (Platform.OS === 'web') return;
  try {
    await SecureStore.deleteItemAsync(KEY);
  } catch {
    // nothing to clear
  }
}
