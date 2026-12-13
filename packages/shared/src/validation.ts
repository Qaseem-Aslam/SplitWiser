/**
 * Canonical email normalization per FR-AUTH-02:
 * trim leading/trailing whitespace and lowercase.
 */
export function canonicalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}

const SIMPLE_EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function isValidEmail(email: string): boolean {
  const canonical = canonicalizeEmail(email);
  return canonical.length >= 5 && canonical.length <= 254 && SIMPLE_EMAIL_REGEX.test(canonical);
}

export function deriveDisplayNameFromEmail(email: string): string {
  const local = canonicalizeEmail(email).split('@')[0] ?? 'Friend';
  const cleaned = local.replace(/[._+-]+/g, ' ').trim();
  if (!cleaned) return 'Friend';
  return cleaned
    .split(/\s+/)
    .map((part) => (part[0] ? part[0].toUpperCase() + part.slice(1) : ''))
    .join(' ')
    .slice(0, 60);
}

/**
 * Canonical expense ID format (`exp_` + 24 lowercase hex chars = 96 bits of entropy).
 * Shared between client preview and server persistence so FR-EXP-06 deterministic
 * Largest Remainder tie-breaking hashes the exact same `(expenseId, userId)` key.
 */
export const EXPENSE_ID_REGEX = /^exp_[0-9a-f]{24}$/;

export function isValidExpenseId(id: string): boolean {
  return typeof id === 'string' && EXPENSE_ID_REGEX.test(id);
}

/**
 * Generates an isomorphic canonical expense ID (`exp_<24 lowercase hex chars>`)
 * usable in both browser and Node runtimes.
 */
export function generateExpenseId(): string {
  const bytes = new Uint8Array(12);
  if (typeof globalThis.crypto?.getRandomValues === 'function') {
    globalThis.crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < bytes.length; i++) {
      bytes[i] = Math.floor(Math.random() * 256);
    }
  }
  let hex = '';
  for (let i = 0; i < bytes.length; i++) {
    hex += bytes[i]!.toString(16).padStart(2, '0');
  }
  return `exp_${hex}`;
}
