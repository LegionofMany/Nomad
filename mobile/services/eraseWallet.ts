import { Alert, Platform } from 'react-native';
import * as SecureStore from 'expo-secure-store';

import { clearRecentRecipients } from './recipientStore';

const POCKET_KEY = 'nomad.travelpocket.v1';

const TITLE = 'Erase this wallet from the phone?';
const BODY =
  'This removes the wallet, your Time Key and your saved recipients from this phone. It does not touch the coins. ' +
  'You can only get the wallet back with your password and all 24 Time Sets in order. If you do not have them, the coins will be lost for good.';

function askToConfirm(): Promise<boolean> {
  if (Platform.OS === 'web') {
    const ask = (globalThis as unknown as { confirm?: (text: string) => boolean }).confirm;
    return Promise.resolve(ask ? ask(`${TITLE}\n\n${BODY}`) : true);
  }
  return new Promise((resolve) => {
    Alert.alert(
      TITLE,
      BODY,
      [
        { text: 'Keep wallet', style: 'cancel', onPress: () => resolve(false) },
        { text: 'Erase', style: 'destructive', onPress: () => resolve(true) },
      ],
      { cancelable: true, onDismiss: () => resolve(false) },
    );
  });
}

/**
 * Asks first, then erases the wallet from this phone. Returns true only if it was erased.
 * `reset` is the app's own reset function, so the wallet state refreshes afterwards.
 */
export async function eraseWalletWithConfirmation(reset: () => Promise<void>): Promise<boolean> {
  if (!(await askToConfirm())) return false;
  await reset();
  await clearRecentRecipients();
  if (Platform.OS !== 'web') {
    try {
      await SecureStore.deleteItemAsync(POCKET_KEY);
    } catch {
      // nothing stored
    }
  }
  return true;
}
