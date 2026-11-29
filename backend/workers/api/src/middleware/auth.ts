// purpose: WebCrypto HMAC-SHA256 doctor bearer auth and SHA-256 patient session token verification.
import type { MiddlewareHandler } from 'hono';
import type { AppEnv, DoctorAuth } from './context.js';
import { ApiError } from './error.js';

const encoder = new TextEncoder();
const decoder = new TextDecoder();

export type AuthRole = 'doctor' | 'patient';

interface DoctorTokenClaims {
  v: 1;
  role: 'doctor';
  clinicId: string;
  doctorId: string;
  displayName: string;
  iat: number;
  exp: number;
}

function base64UrlEncode(bytes: Uint8Array): string {
  let binary = '';
  for (const byte of bytes) {
    binary += String.fromCharCode(byte);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

function base64UrlDecode(input: string): Uint8Array | null {
  try {
    const normalized = input.replace(/-/g, '+').replace(/_/g, '/');
    const padLength = (4 - (normalized.length % 4)) % 4;
    const padded = normalized + '='.repeat(padLength);
    const binary = atob(padded);
    const out = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i += 1) {
      out[i] = binary.charCodeAt(i);
    }
    return out;
  } catch {
    return null;
  }
}

async function importHmacKey(secret: string): Promise<CryptoKey> {
  return crypto.subtle.importKey(
    'raw',
    encoder.encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign', 'verify']
  );
}

export async function sha256Hex(input: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', encoder.encode(input));
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

export function timingSafeEqualHex(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i += 1) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

export async function timingSafeEqualSecret(a: string, b: string): Promise<boolean> {
  const [hashA, hashB] = await Promise.all([sha256Hex(a), sha256Hex(b)]);
  return timingSafeEqualHex(hashA, hashB);
}

export async function signDoctorToken(
  payload: { clinicId: string; doctorId: string; displayName: string; ttlSeconds?: number },
  secret: string
): Promise<{ token: string; expiresAt: number }> {
  const iat = Math.floor(Date.now() / 1000);
  const exp = iat + (payload.ttlSeconds ?? 8 * 3600);
  const claims: DoctorTokenClaims = {
    v: 1,
    role: 'doctor',
    clinicId: payload.clinicId,
    doctorId: payload.doctorId,
    displayName: payload.displayName,
    iat,
    exp,
  };
  const payloadB64 = base64UrlEncode(encoder.encode(JSON.stringify(claims)));
  const key = await importHmacKey(secret);
  const signature = await crypto.subtle.sign('HMAC', key, encoder.encode(payloadB64));
  const sigB64 = base64UrlEncode(new Uint8Array(signature));
  return { token: `${payloadB64}.${sigB64}`, expiresAt: exp };
}

export async function verifyDoctorToken(token: string, secret: string): Promise<DoctorAuth | null> {
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [payloadB64, sigB64] = parts;
  if (!payloadB64 || !sigB64) return null;

  const sigBytes = base64UrlDecode(sigB64);
  const payloadBytes = base64UrlDecode(payloadB64);
  if (!sigBytes || !payloadBytes) return null;

  const key = await importHmacKey(secret);
  const valid = await crypto.subtle.verify('HMAC', key, sigBytes, encoder.encode(payloadB64));
  if (!valid) return null;

  try {
    const parsed = JSON.parse(decoder.decode(payloadBytes)) as Partial<DoctorTokenClaims>;
    if (
      parsed.v !== 1 ||
      parsed.role !== 'doctor' ||
      typeof parsed.clinicId !== 'string' ||
      typeof parsed.doctorId !== 'string' ||
      typeof parsed.displayName !== 'string' ||
      typeof parsed.exp !== 'number'
    ) {
      return null;
    }
    const now = Math.floor(Date.now() / 1000);
    if (parsed.exp <= now) {
      return null;
    }
    return {
      role: 'doctor',
      clinicId: parsed.clinicId,
      doctorId: parsed.doctorId,
      displayName: parsed.displayName,
      exp: parsed.exp,
    };
  } catch {
    return null;
  }
}

export async function verifyPatientTokenHash(rawToken: string, expectedHash: string): Promise<boolean> {
  if (!rawToken || !expectedHash) return false;
  const actualHash = await sha256Hex(rawToken);
  return timingSafeEqualHex(actualHash, expectedHash.toLowerCase());
}

export function requireAuth(
  allowedRoles: AuthRole[],
  options?: { allowQueryToken?: boolean }
): MiddlewareHandler<AppEnv> {
  return async (c, next) => {
    const authHeader = c.req.header('Authorization');
    const queryToken = options?.allowQueryToken ? c.req.query('token') : undefined;
    const queryRole = options?.allowQueryToken ? c.req.query('role') : undefined;
    const queryBearer = queryRole === 'patient' ? undefined : queryToken;
    const sessionTokenHeader = c.req.header('X-Session-Token');
    const querySessionToken = options?.allowQueryToken
      ? (c.req.query('sessionToken') ?? (queryRole === 'patient' ? queryToken : undefined))
      : undefined;

    if (authHeader || queryBearer) {
      let bearerToken = queryBearer;
      if (authHeader) {
        const match = /^Bearer\s+(.+)$/i.exec(authHeader.trim());
        if (!match?.[1]) {
          throw new ApiError({
            code: 'UNAUTHORIZED',
            title: 'Unauthorized',
            detail: 'Malformed Authorization bearer header.',
          });
        }
        bearerToken = match[1].trim();
      }

      if (!bearerToken) {
        throw new ApiError({
          code: 'UNAUTHORIZED',
          title: 'Unauthorized',
          detail: 'Missing bearer token.',
        });
      }

      const secret = c.env?.SESSION_SECRET;
      if (!secret) {
        throw new ApiError({
          code: 'INTERNAL_ERROR',
          title: 'Server Misconfigured',
          detail: 'SESSION_SECRET is not configured.',
        });
      }

      const doctor = await verifyDoctorToken(bearerToken, secret);
      if (!doctor) {
        throw new ApiError({
          code: 'UNAUTHORIZED',
          title: 'Unauthorized',
          detail: 'Invalid or expired doctor bearer token.',
        });
      }

      if (!allowedRoles.includes('doctor')) {
        throw new ApiError({
          code: 'FORBIDDEN',
          title: 'Forbidden',
          detail: 'Doctor role is not permitted for this endpoint.',
        });
      }

      c.set('auth', doctor);
      await next();
      return;
    }

    const rawSessionToken = (sessionTokenHeader ?? querySessionToken)?.trim();
    if (rawSessionToken) {
      const tokenHash = await sha256Hex(rawSessionToken);
      if (!allowedRoles.includes('patient')) {
        throw new ApiError({
          code: 'FORBIDDEN',
          title: 'Forbidden',
          detail: 'Patient session token is not permitted for this endpoint.',
        });
      }

      c.set('auth', {
        role: 'patient',
        tokenHash,
      });
      await next();
      return;
    }

    throw new ApiError({
      code: 'UNAUTHORIZED',
      title: 'Unauthorized',
      detail: 'Missing Authorization bearer token or X-Session-Token.',
    });
  };
}
