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
