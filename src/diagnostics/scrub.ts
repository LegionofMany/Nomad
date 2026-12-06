/**
 * Removes anything that could be a secret or an identifier from free text before it goes into a
 * diagnostics report. It errs on the side of removing too much.
 */
const RULES: Array<[RegExp, string]> = [
  // 64+ hex characters (private keys, seeds, hashes), with or without 0x
  [/\b(?:0x)?[0-9a-fA-F]{64,}\b/g, '[removed key]'],
  // EVM addresses
  [/\b0x[0-9a-fA-F]{40}\b/g, '[removed address]'],
  // Bitcoin bech32 and base58 addresses
  [/\b(?:bc1|tb1)[a-z0-9]{20,90}\b/gi, '[removed address]'],
  [/\b[123mn][1-9A-HJ-NP-Za-km-z]{25,34}\b/g, '[removed address]'],
  // 12 or more plain lowercase words in a row (a recovery phrase)
  [/\b(?:[a-z]{3,8}\s+){11,}[a-z]{3,8}\b/g, '[removed phrase]'],
  // Time Sets look like 13:05:22
  [/\b\d{1,2}:\d{2}:\d{2}\b/g, '[removed time]'],
];

export const MAX_MESSAGE_LENGTH = 200;

export function scrubSecrets(text: string): string {
  let out = String(text ?? '');
  for (const [pattern, replacement] of RULES) out = out.replace(pattern, replacement);
  out = out.replace(/\s+/g, ' ').trim();
  return out.length > MAX_MESSAGE_LENGTH ? out.slice(0, MAX_MESSAGE_LENGTH) + '…' : out;
}
