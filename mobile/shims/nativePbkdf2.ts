/**
 * Web (and type-checking) version: there is no native key stretching in a browser build, so the
 * wallet keeps using the audited JavaScript implementation. The phone version is nativePbkdf2.native.ts.
 */
import type { Pbkdf2Fn } from '../../src/security/nativeKdf';

export const nativePbkdf2Ready: Promise<Pbkdf2Fn | null> = Promise.resolve(null);
