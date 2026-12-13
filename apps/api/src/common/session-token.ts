import crypto from 'node:crypto';
import { SESSION_TTL_MS } from './constants.js';

const TOKEN_PREFIX = 'sws1';
const MAX_REVOKED_TOKENS = 5000;

export interface SignedSessionPayload {
  /** Random 128-bit session identifier (hex). */
  sid: string;
  /** Authenticated user ID. */
  uid: string;
  /** Session expiration timestamp in epoch milliseconds. */
  exp: number;
  /** Password version hash derived from the user's current bcrypt passwordHash. */
  pvh: string;
}

/**
 * Bounded in-memory revocation map (`tokenHash -> expiresAtMs`) so explicit logout
 * immediately invalidates signed session tokens even when stateless fallback is active.
 */
const revokedSessionTokens = new Map<string, number>();

/**
 * Computes a short non-reversible fingerprint of a user's stored password hash.
 * Any password reset generates a new bcrypt salt/hash, rotating `pvh` and
 * cryptographically invalidating all previously issued signed tokens across containers.
 */
export function computePasswordVersionHash(passwordHash: string | null): string {
  if (passwordHash === null) {
    return 'none';
  }
  return crypto.createHash('sha256').update(passwordHash, 'utf8').digest('hex').slice(0, 16);
}

/**
 * Resolves the HMAC-SHA256 signing secret for session tokens.
 * Prefers `SESSION_SECRET` when configured; otherwise derives a deterministic
 * deployment-scoped key so cold-started serverless containers agree on signatures.
 */
export function getSessionSigningSecret(): string {
  const configured = process.env.SESSION_SECRET?.trim();
  if (configured) {
    return configured;
  }
  const scope =
    process.env.VERCEL_PROJECT_ID?.trim() ||
    process.env.VERCEL_PROJECT_PRODUCTION_URL?.trim() ||
    'local-dev';
  return crypto
    .createHash('sha256')
    .update(`splitwiser-session-key:${scope}`, 'utf8')
    .digest('hex');
}

/**
 * Enables stateless HMAC session fallback when running on Vercel Serverless
 * (where ephemeral `/tmp` SQLite files do not share session rows across containers)
 * or when explicitly opted in via `STATELESS_SESSION_FALLBACK=true`.
 */
export function isStatelessSessionFallbackEnabled(): boolean {
  if (process.env.STATELESS_SESSION_FALLBACK === 'true') {
    return true;
  }
  if (process.env.VERCEL === '1' && process.env.STATELESS_SESSION_FALLBACK !== 'false') {
    return true;
  }
  return false;
}

function signTokenInput(signingInput: string): string {
  return crypto
    .createHmac('sha256', getSessionSigningSecret())
    .update(signingInput, 'utf8')
    .digest('base64url');
}

/**
 * Issues an HMAC-SHA256 signed session token:
 * `sws1.<base64url(JSON)>.<base64url(HMAC-SHA256(secret, "sws1." + payloadB64))>`
 */
export function createSignedSessionToken(input: {
  userId: string;
  expiresAtMs: number;
  passwordHash: string | null;
}): string {
  const payload: SignedSessionPayload = {
    sid: crypto.randomBytes(16).toString('hex'),
    uid: input.userId,
    exp: input.expiresAtMs,
    pvh: computePasswordVersionHash(input.passwordHash),
  };

  const payloadB64 = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const signingInput = `${TOKEN_PREFIX}.${payloadB64}`;
  const signatureB64 = signTokenInput(signingInput);
  return `${signingInput}.${signatureB64}`;
}

/**
 * Strictly validates a signed session token's structure, HMAC-SHA256 signature
 * (constant-time), payload schema, and expiry timestamp.
 * Returns the verified payload or `null` if invalid/expired.
 */
export function verifySignedSessionToken(
  rawToken: string,
  nowMs = Date.now(),
): SignedSessionPayload | null {
  if (typeof rawToken !== 'string' || !rawToken.startsWith(`${TOKEN_PREFIX}.`)) {
    return null;
  }

  const parts = rawToken.split('.');
  if (parts.length !== 3) {
    return null;
  }

  const [prefix, payloadB64, signatureB64] = parts;
  if (prefix !== TOKEN_PREFIX || !payloadB64 || !signatureB64) {
    return null;
  }

  const signingInput = `${prefix}.${payloadB64}`;
  const expectedSigB64 = signTokenInput(signingInput);
  const providedBuf = Buffer.from(signatureB64, 'utf8');
  const expectedBuf = Buffer.from(expectedSigB64, 'utf8');

  if (providedBuf.length !== expectedBuf.length || !crypto.timingSafeEqual(providedBuf, expectedBuf)) {
    return null;
  }

  let parsed: unknown;
  try {
    const jsonText = Buffer.from(payloadB64, 'base64url').toString('utf8');
    parsed = JSON.parse(jsonText);
  } catch {
    return null;
  }

  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    return null;
  }

  const record = parsed as Record<string, unknown>;
  if (
    typeof record.sid !== 'string' ||
    record.sid.length === 0 ||
    typeof record.uid !== 'string' ||
    record.uid.length === 0 ||
    typeof record.exp !== 'number' ||
    !Number.isFinite(record.exp) ||
    typeof record.pvh !== 'string' ||
    record.pvh.length === 0
  ) {
    return null;
  }

  if (record.exp <= nowMs) {
    return null;
  }

  return {
    sid: record.sid,
    uid: record.uid,
    exp: record.exp,
    pvh: record.pvh,
  };
}

/**
 * Records a session token hash as explicitly revoked in the bounded in-memory cache.
 */
export function markSessionTokenRevoked(
  tokenHash: string,
  expiresAtMs = Date.now() + SESSION_TTL_MS,
): void {
  const now = Date.now();
  if (revokedSessionTokens.size > MAX_REVOKED_TOKENS) {
    for (const [key, exp] of revokedSessionTokens.entries()) {
      if (exp <= now) {
        revokedSessionTokens.delete(key);
      }
    }
    while (revokedSessionTokens.size > MAX_REVOKED_TOKENS) {
      const oldestKey = revokedSessionTokens.keys().next().value;
      if (oldestKey === undefined) break;
      revokedSessionTokens.delete(oldestKey);
    }
  }
  revokedSessionTokens.set(tokenHash, expiresAtMs);
}

/**
 * Returns `true` if the session token hash was explicitly revoked and has not yet expired.
 */
export function isSessionTokenRevoked(tokenHash: string, nowMs = Date.now()): boolean {
  const expiresAtMs = revokedSessionTokens.get(tokenHash);
  if (expiresAtMs === undefined) {
    return false;
  }
  if (expiresAtMs <= nowMs) {
    revokedSessionTokens.delete(tokenHash);
    return false;
  }
  return true;
}

/**
 * Clears the in-memory session revocation cache (intended for unit/integration tests).
 */
export function clearRevokedSessionTokensForTest(): void {
  revokedSessionTokens.clear();
}
