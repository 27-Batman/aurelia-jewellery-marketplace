import { NextResponse } from 'next/server';
import { Prisma } from '@prisma/client';
import { db } from '@/lib/queries';
import { err } from '@/lib/admin-api';
import { paymentWebhookSchema, verifyWebhookSignature, autoActivates, SECRET_ENV } from '@/lib/payment-webhook';
import { SubscriptionError, applyPaymentActivation, openGraceForFailedRenewal, subscriptionFlags } from '@/lib/subscription';

/**
 * Automatic payment gateway callback (server-to-server only).
 *
 * Security contract (docs/SUBSCRIPTION_LIFECYCLE.md §Payment workflow):
 *  - Auth = HMAC-SHA256 signature over the RAW body (`x-payment-signature`),
 *    verified timing-safe against PAYMENT_WEBHOOK_SECRET. No cookie, no browser
 *    flow: an unsigned or forged callback can never activate anything.
 *  - The env var is only read by NAME in source; when unset/short the route
 *    answers 503 (feature off) and never reveals configuration details.
 *  - Idempotency = `event_id` unique on SubscriptionPayment: a duplicate callback
 *    finds its row and returns { duplicate: true } without side effects; a
 *    concurrent duplicate loses the unique race and is treated the same way.
 *  - Amount rule: only `succeeded` + amount >= plan price activates. Free-plan
 *    payments and underpayments are recorded PENDING for manual admin review —
 *    they never auto-activate. `failed` callbacks are recorded REJECTED.
 *  - Annual billing is not offered (coversMonths fixed to 1 by the schema).
 */
export async function POST(req: Request) {
  const raw = await req.text();
  const secret = process.env[SECRET_ENV];
  if (!secret || secret.length < 16) {
    return err('Payment webhook is not configured.', 503);
  }
  if (!verifyWebhookSignature(raw, req.headers.get('x-payment-signature'), secret)) {
    return err('Invalid signature.', 401); // generic — no configuration detail
  }

  const p = paymentWebhookSchema.safeParse(JSON.parse(raw || '{}'));
  if (!p.success) return err('Invalid payload.', 422);
  const d = p.data;

  const flags = await subscriptionFlags();
  if (!flags.tables) return err('Subscriptions are not available yet.', 503);

  try {
    // Idempotency first: an event we already stored is a duplicate, full stop.
    const seen = await db.subscriptionPayment.findUnique({
      where: { externalEventId: d.event_id },
      select: { id: true, status: true },
    });
    if (seen) return NextResponse.json({ ok: true, duplicate: true, status: seen.status });

    const plan = await db.plan.findUnique({ where: { code: d.plan_code } });
    if (!plan) return err('Unknown plan.', 422);
    const shop = await db.shop.findUnique({ where: { id: d.shop_id }, select: { id: true } });
    if (!shop) return err('Unknown shop.', 404);

    if (d.status === 'failed') {
      await db.$transaction(async (tx) => {
        await tx.subscriptionPayment.create({
          data: {
            shopId: d.shop_id,
            planId: plan.id,
            amount: d.amount,
            currency: d.currency,
            provider: d.provider,
            reference: d.reference ?? null,
            externalEventId: d.event_id,
            status: 'REJECTED',
            rejectedAt: new Date(),
            coversMonths: 1,
          },
        });
        await tx.subscriptionEvent.create({
          data: { shopId: d.shop_id, type: 'payment_rejected', actor: `gateway:${d.provider}`, detail: { eventId: d.event_id, reason: 'gateway reported failure' } },
        });
        // A failed RENEWAL (paid period already lapsed) opens the explicit
        // seven-day GRACE_PERIOD — no-op otherwise (see openGraceForFailedRenewal).
        await openGraceForFailedRenewal(tx, d.shop_id, new Date());
      });
      return NextResponse.json({ ok: true, status: 'REJECTED' });
    }

    if (!autoActivates(d, plan.priceMonthly)) {
      // Succeeded but not payable-for-this-plan (Free plan / underpayment):
      // record for manual review, never activate.
      await db.$transaction([
        db.subscriptionPayment.create({
          data: {
            shopId: d.shop_id,
            planId: plan.id,
            amount: d.amount,
            currency: d.currency,
            provider: d.provider,
            reference: d.reference ?? null,
            externalEventId: d.event_id,
            status: 'PENDING',
            coversMonths: 1,
          },
        }),
        db.subscriptionEvent.create({
          data: { shopId: d.shop_id, type: 'payment_submitted', actor: `gateway:${d.provider}`, detail: { eventId: d.event_id, needsReview: true } },
        }),
      ]);
      return NextResponse.json({ ok: true, status: 'PENDING' });
    }

    const paymentId = await db.$transaction(async (tx) => {
      const payment = await tx.subscriptionPayment.create({
        data: {
          shopId: d.shop_id,
          planId: plan.id,
          amount: d.amount,
          currency: d.currency,
          provider: d.provider,
          reference: d.reference ?? null,
          externalEventId: d.event_id,
          status: 'PENDING',
          coversMonths: 1,
        },
      });
      await applyPaymentActivation(tx, payment, {
        actor: `gateway:${d.provider}`,
        verifiedBy: null,
        planCode: plan.code,
      });
      return payment.id;
    });
    return NextResponse.json({ ok: true, status: 'VERIFIED', paymentId });
  } catch (e) {
    // Concurrent duplicate callback: the unique externalEventId race is the
    // idempotency guarantee — report it as a duplicate, never as an error.
    if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') {
      return NextResponse.json({ ok: true, duplicate: true });
    }
    if (e instanceof SubscriptionError) return err(e.message, e.status);
    throw e;
  }
}
