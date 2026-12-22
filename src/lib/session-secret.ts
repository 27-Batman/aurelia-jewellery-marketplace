import { createHash } from 'node:crypto';

/** Minimum accepted SESSION_SECRET length (characters). */
export const MIN_SESSION_SECRET_LENGTH = 16;

/**
 * Resolves the key used to sign session cookies.
 *
 * Production has NO fallback: a missing or too-short SESSION_SECRET is a
 * configuration error and throws a clear message. A production deployment
 * can therefore never silently sign sessions with a key derived from
 * something else (previously: DATABASE_URL).
 *
 * Development only: when SESSION_SECRET is unset, a stable key is derived
 * from DATABASE_URL so local sign-in keeps working without extra setup.
 * That branch is unreachable in production (guard above).
 *
 * Takes an explicit env object so tests can verify the production
 * behaviour without touching the real environment or `.env.local`.
 */
export function resolveSessionSecret(env: Record<string, string | undefined> = process.env): string {
  const s = env.SESSION_SECRET;
  if (s && s.length >= MIN_SESSION_SECRET_LENGTH) return s;

  if (env.NODE_ENV === 'production') {
    throw new Error(
      'SESSION_SECRET is not configured for production. Set SESSION_SECRET to a random string of at least ' +
        MIN_SESSION_SECRET_LENGTH +
        ' characters (generate with: node -e "console.log(require(\'crypto\').randomBytes(32).toString(\'base64url\'))") ' +
        'before starting the server.',
    );
  }

  // Development-only convenience fallback (never reached in production).
  const db = env.DATABASE_URL;
  if (!db) {
    throw new Error('SESSION_SECRET is not set and DATABASE_URL is unavailable for the development fallback.');
  }
  return createHash('sha256').update(`aurelia-session:${db}`).digest('hex');
}
