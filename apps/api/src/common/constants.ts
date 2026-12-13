import crypto from 'node:crypto';

export const SESSION_COOKIE_NAME = 'sw_session';
export const DEVICE_COOKIE_NAME = 'sw_device';

export const BCRYPT_COST_ROUNDS = 10;

export const SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000; // 30 days
export const DEVICE_COOKIE_TTL_MS = 365 * 24 * 60 * 60 * 1000; // 365 days
export const INVITE_MAGIC_LINK_TTL_MS = 7 * 24 * 60 * 60 * 1000; // 7 days
export const EMAIL_VERIFICATION_TTL_MS = 24 * 60 * 60 * 1000; // 24 hours
export const PASSWORD_RESET_TTL_MS = 15 * 60 * 1000; // 15 minutes

export const MAGIC_LINK_RATE_LIMIT_WINDOW_MS = 15 * 60 * 1000; // 15 minutes
export const MAGIC_LINK_MAX_PER_WINDOW = 5;
export const LOGIN_MAX_ATTEMPTS_PER_WINDOW = 10;
export const LOGIN_EMAIL_IP_MAX_PER_WINDOW = 15;
export const LOGIN_EMAIL_DEVICE_MAX_PER_WINDOW = 15;
export const LOGIN_EMAIL_GLOBAL_MAX_PER_WINDOW = 30;
export const LOGIN_DEVICE_MAX_PER_WINDOW = 60;

function normalizeOriginUrl(rawUrl: string): string {
  const trimmed = rawUrl.trim().replace(/\/+$/, '');
  if (/^https?:\/\//i.test(trimmed)) {
    return trimmed;
  }
  return `https://${trimmed}`;
}

export function getWebOrigin(): string {
  if (process.env.WEB_ORIGIN?.trim()) {
    return normalizeOriginUrl(process.env.WEB_ORIGIN);
  }
  if (process.env.VERCEL_PROJECT_PRODUCTION_URL?.trim()) {
    return normalizeOriginUrl(process.env.VERCEL_PROJECT_PRODUCTION_URL);
  }
  if (process.env.VERCEL_URL?.trim()) {
    return normalizeOriginUrl(process.env.VERCEL_URL);
  }
  return 'http://localhost:5173';
}

/**
 * Generates a cryptographically secure 256-bit (32-byte) URL-safe random token.
 */
export function generateSecureToken(): string {
  return crypto.randomBytes(32).toString('base64url');
}

/**
 * Hashes a raw token using SHA-256 hex digest for safe persistence at rest.
 */
export function hashToken(rawToken: string): string {
  return crypto.createHash('sha256').update(rawToken, 'utf8').digest('hex');
}

/**
 * Generates a prefixed cryptographically random ID (e.g. `exp_...`).
 */
export function generateEntityId(prefix: string): string {
  return `${prefix}_${crypto.randomBytes(12).toString('hex')}`;
}
