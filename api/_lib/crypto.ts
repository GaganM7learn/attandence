import crypto from 'node:crypto';

/**
 * Generates a 256-bit cryptographically random URL-safe verification token.
 */
export function generateQrToken(): string {
  return crypto.randomBytes(32).toString('base64url');
}

/**
 * Computes the one-way SHA-256 hex digest stored in PostgreSQL.
 * Plaintext QR tokens are never stored in the database.
 */
export function hashQrToken(token: string): string {
  return crypto.createHash('sha256').update(token, 'utf8').digest('hex');
}

/**
 * Timing-safe hex digest comparison for local token validation.
 */
export function safeCompareHex(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(Buffer.from(a, 'hex'), Buffer.from(b, 'hex'));
}

/**
 * Privacy-preserving HMAC key for rate-limit buckets.
 */
export function hashRateKey(namespace: string, identifier: string, secret: string): string {
  const digest = crypto
    .createHmac('sha256', secret)
    .update(`${namespace}:${identifier}`)
    .digest('hex')
    .slice(0, 32);
  return `${namespace}:${digest}`;
}
