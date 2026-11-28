import { generateSecureToken, sha256Hex } from '@vani/shared';

function bytesToHex(bytes: Uint8Array): string {
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

function hexToBytes(hex: string): Uint8Array {
  const out = new Uint8Array(hex.length / 2);
  for (let i = 0; i < out.length; i++) {
    out[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}

export function timingSafeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

export async function hashPassword(
  password: string,
  saltHex?: string,
  iterations = 100000
): Promise<{ hashHex: string; saltHex: string; iterations: number }> {
  const salt = saltHex ? hexToBytes(saltHex) : hexToBytes(generateSecureToken(16));
  const enc = new TextEncoder();
  const baseKey = await globalThis.crypto.subtle.importKey(
    'raw',
    enc.encode(password),
    'PBKDF2',
    false,
    ['deriveBits']
  );
  const derived = await globalThis.crypto.subtle.deriveBits(
    {
      name: 'PBKDF2',
      salt: salt as unknown as BufferSource,
      iterations,
      hash: 'SHA-256',
    },
    baseKey,
    256
  );
  return {
    hashHex: bytesToHex(new Uint8Array(derived)),
    saltHex: bytesToHex(salt),
    iterations,
  };
}

export async function verifyPassword(
  password: string,
  expectedHashHex: string,
  saltHex: string,
  iterations = 100000
): Promise<boolean> {
  const computed = await hashPassword(password, saltHex, iterations);
  return timingSafeEqual(computed.hashHex, expectedHashHex);
}

/**
 * Hashes access tokens, patient tokens, and share tokens at rest using SHA-256 with a server-side pepper.
 */
export async function hashTokenAtRest(rawToken: string, pepper: string): Promise<string> {
  return sha256Hex(`${pepper}::${rawToken}`);
}
