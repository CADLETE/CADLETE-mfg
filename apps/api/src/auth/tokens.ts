import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';

/** 256-bit random, URL-safe. Used for session, guest, verification and reset tokens. */
export function newToken(): string {
  return randomBytes(32).toString('base64url');
}

/** Tokens are stored only as an HMAC keyed by SESSION_SECRET, so a database
 * leak alone does not yield usable session or reset tokens. */
export function hashToken(token: string, secret: string): string {
  return createHmac('sha256', secret).update(token).digest('hex');
}

export function safeEqual(a: string, b: string): boolean {
  const ab = Buffer.from(a);
  const bb = Buffer.from(b);
  return ab.length === bb.length && timingSafeEqual(ab, bb);
}
