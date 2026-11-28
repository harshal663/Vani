/**
 * Generates SQL to seed PBKDF2-hashed synthetic demo doctor passwords for local Wrangler D1 development.
 * Usage: node scripts/seed-local.mjs | npx wrangler d1 execute vani-db --local --command "$(cat)"
 * Or save output to a temporary local SQL file and apply with `wrangler d1 execute`.
 */
import { webcrypto } from 'node:crypto';

async function hashPassword(password, saltHex) {
  const salt = new Uint8Array(saltHex.match(/.{2}/g).map((b) => parseInt(b, 16)));
  const key = await webcrypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(password),
    'PBKDF2',
    false,
    ['deriveBits']
  );
  const bits = await webcrypto.subtle.deriveBits(
    { name: 'PBKDF2', salt, iterations: 100000, hash: 'SHA-256' },
    key,
    256
  );
  return Array.from(new Uint8Array(bits), (b) => b.toString(16).padStart(2, '0')).join('');
}

const salt1 = 'a1b2c3d4e5f60718293a4b5c6d7e8f90';
const salt2 = '0f1e2d3c4b5a69788796a5b4c3d2e1f0';
const hash1 = await hashPassword('VaniDemoPassword!2026', salt1);
const hash2 = await hashPassword('VaniDemoPassword!2026', salt2);
const now = new Date().toISOString();

console.log(`-- Synthetic local demo doctor credentials (PBKDF2-SHA256, 100000 iterations)
INSERT OR REPLACE INTO doctor_auth (doctor_id, password_hash, password_salt, password_iterations, updated_at) VALUES
  ('doc_demo_1', '${hash1}', '${salt1}', 100000, '${now}'),
  ('doc_demo_2', '${hash2}', '${salt2}', 100000, '${now}');
`);
