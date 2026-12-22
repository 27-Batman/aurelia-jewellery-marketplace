/**
 * Payment webhook verification — PURE (no database, no server-only).
 *
 * Provider-agnostic by rule: no gateway is hardcoded. The contract is a signed
 * JSON callback — HMAC-SHA256 over the RAW request body, sent as
 * `x-payment-signature: sha256=<hex>` with a shared `PAYMENT_WEBHOOK_SECRET`.
 * A browser can never satisfy this without the server-side secret, and the
 * activation decision is re-checked against the plan price before anything
 * becomes ACTIVE (mismatched amounts stay PENDING for manual review).
 *
 * Credentials are never logged, echoed or embedded in code — only the env var
 * NAME appears in source (PAYMENT_WEBHOOK_SECRET).
 */
import { createHmac, timingSafeEqual } from 'node:crypto';
import { z } from 'zod';

export const SIGNATURE_HEADER = 'x-payment-signature';
export const SECRET_ENV = 'PAYMENT_WEBHOOK_SECRET';

/** Minimum secret length before the webhook route accepts configuration. */
export const MIN_WEBHOOK_SECRET_LENGTH = 16;

/** Signed callback payload. `event_id` is the idempotency key (unique column). */
export const paymentWebhookSchema = z.object({
  event_id: z.string().min(8).max(120),
  shop_id: z.string().min(1).max(60),
  plan_code: z.string().min(1).max(40),
  amount: z.number().int().positive(),
  currency: z.string().regex(/^[A-Z]{3}$/, '3-letter uppercase currency code'),
  provider: z.string().min(1).max(40),
  reference: z.string().max(120).optional(),
  status: z.enum(['succeeded', 'failed']),
});

export type PaymentWebhookPayload = z.infer<typeof paymentWebhookSchema>;

/** `sha256=<hex>` over the raw body — used by tests and any future sender. */
export function signPayload(raw: string, secret: string): string {
  return `sha256=${createHmac('sha256', secret).update(raw).digest('hex')}`;
}

/**
 * Timing-safe signature check. Returns false (never throws) for a missing
 * secret, missing header, wrong scheme or mismatch — the route maps that to a
 * generic 401 with no detail.
 */
export function verifyWebhookSignature(
  raw: string,
  header: string | null,
  secret: string | null | undefined,
): boolean {
  if (!secret || secret.length < MIN_WEBHOOK_SECRET_LENGTH) return false;
  if (!header) return false;
  const expected = signPayload(raw, secret);
  const a = Buffer.from(header);
  const b = Buffer.from(expected);
  if (a.length !== b.length) return false;
  return timingSafeEqual(a, b);
}

/**
 * Activation rule for an automatic callback: only a succeeded payment that
 * covers the plan's price activates/extends a PAID plan. Free-plan payments and
 * underpayments are recorded but never activate (they land PENDING for admin
 * review) — a forged-but-signed callback still cannot grant more than paid for.
 */
export function autoActivates(payload: { status: 'succeeded' | 'failed'; amount: number }, priceMonthly: number): boolean {
  return payload.status === 'succeeded' && priceMonthly > 0 && payload.amount >= priceMonthly;
}
