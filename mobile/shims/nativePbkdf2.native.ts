/**
 * Phone version: use react-native-quick-crypto (native PBKDF2) when it is installed in the build.
 * It is NOT available in Expo Go. In that case, or if anything about it looks wrong, this resolves to
 * null and the wallet keeps using the audited JavaScript implementation.
 * The native result is checked against that JavaScript implementation before it is ever used.
 */
import { Buffer } from 'buffer';
import { pbkdf2 as noblePbkdf2 } from '@noble/hashes/pbkdf2';
import { sha256, sha512 } from '@noble/hashes/sha2';
import { verifyNativePbkdf2, type Pbkdf2Fn } from '../../src/security/nativeKdf';

const reference: Pbkdf2Fn = async (password, salt, iterations, dkLen, hash) =>
  noblePbkdf2(hash === 'sha512' ? sha512 : sha256, password, salt, { c: iterations, dkLen });

function loadNative(): Pbkdf2Fn | null {
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const mod = require('react-native-quick-crypto');
    const qc = mod?.default ?? mod;
    if (typeof qc?.pbkdf2 !== 'function') return null;
    return (password, salt, iterations, dkLen, hash) =>
      new Promise<Uint8Array>((resolve, reject) => {
        qc.pbkdf2(
          Buffer.from(password),
          Buffer.from(salt),
          iterations,
          dkLen,
          hash,
          (error: unknown, key: ArrayBuffer | Uint8Array) => {
            if (error) reject(error);
            else resolve(new Uint8Array(key as ArrayBuffer));
          },
        );
      });
  } catch {
    return null;
  }
}

export const nativePbkdf2Ready: Promise<Pbkdf2Fn | null> = verifyNativePbkdf2(loadNative(), reference).catch(() => null);
