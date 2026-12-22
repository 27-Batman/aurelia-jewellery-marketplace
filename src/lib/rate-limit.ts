/**
 * In-memory fixed-window rate limiter (no dependencies).
 *
 * Limitation: state lives in this server process, so limits are per instance.
 * That is sufficient for the current single-instance deployment; a shared store
 * (e.g. Upstash) would be required if the app scales to multiple instances.
 */

type Bucket = { count: number; resetAt: number };

const store = new Map<string, Bucket>();
const PRUNE_THRESHOLD = 5000;

/** Records one attempt against `key`. Returns ok=false (with retryAfter seconds) once the limit is reached. */
export function rateLimit(key: string, limit: number, windowMs: number): { ok: boolean; retryAfter: number } {
  const now = Date.now();
  if (store.size > PRUNE_THRESHOLD) {
    for (const [k, b] of store) if (b.resetAt <= now) store.delete(k);
  }
  let b = store.get(key);
  if (!b || b.resetAt <= now) {
    b = { count: 0, resetAt: now + windowMs };
    store.set(key, b);
  }
  if (b.count >= limit) return { ok: false, retryAfter: Math.max(1, Math.ceil((b.resetAt - now) / 1000)) };
  b.count += 1;
  return { ok: true, retryAfter: 0 };
}

/** Clears a bucket (used after a successful sign-in so legit users are not locked out). */
export function clearRateLimit(key: string) {
  store.delete(key);
}

/** First hop of x-forwarded-for, else the platform's real-ip header, else a local marker. */
export function clientIp(req: Request): string {
  const fwd = req.headers.get('x-forwarded-for');
  if (fwd) return fwd.split(',')[0].trim();
  return req.headers.get('x-real-ip')?.trim() || 'local';
}

/** Standard 429 body + Retry-After header for JSON APIs. */
export function tooMany(retryAfter: number, message = 'Too many attempts. Please wait a moment and try again.') {
  return {
    body: { error: message } as const,
    init: { status: 429, headers: { 'Retry-After': String(retryAfter), 'Cache-Control': 'no-store' } } as const,
  };
}
