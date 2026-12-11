import { Platform } from 'react-native';
import { decideUpdate, fetchUpdatePolicy, type FetchLike, type UpdateDecision } from '../../src/release/updatePolicy';
import { getAppVersion } from './appVersion';

/**
 * Looks at the small public version file named by EXPO_PUBLIC_NOMAD_UPDATE_URL.
 * Nothing is requested if that setting is empty. Any failure means "no notice".
 * The request carries no wallet information.
 */
export async function checkForUpdate(): Promise<UpdateDecision> {
  const none: UpdateDecision = { level: 'none', message: '' };
  if (Platform.OS === 'web') return none;
  const url = process.env.EXPO_PUBLIC_NOMAD_UPDATE_URL;
  if (!url) return none;
  const fetchFn = (globalThis as { fetch?: unknown }).fetch as FetchLike | undefined;
  if (!fetchFn) return none;
  const policy = await fetchUpdatePolicy(url, fetchFn);
  return decideUpdate(getAppVersion(), policy);
}
