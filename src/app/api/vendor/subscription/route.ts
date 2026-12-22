import { NextResponse } from 'next/server';
import { canManageShop, type Staff } from '@/lib/auth';
import { err, guard, isRes } from '@/lib/admin-api';
import { vendorSubscriptionSchema } from '@/lib/admin-schemas';
import {
  SubscriptionError,
  assignPlan,
  cancelAtPeriodEnd,
  getEffectiveSubscription,
  getSubscriptionHistory,
  listPlansConfig,
  startTrial,
  submitManualPayment,
  subscriptionFlags,
} from '@/lib/subscription';

/**
 * Vendor Subscription & Billing API.
 *
 * GET  ?shop=<id> → effective subscription (with trial eligibility), plan list,
 *                   payment history and event history for one owned shop.
 * POST           → self-service actions: trial (one-time 14-day Professional),
 *                   cancel at period end, immediate switch to Free, manual
 *                   payment submission (PENDING until an admin verifies it).
 *
 * Auth on every method: signed-in staff + shop membership (canManageShop,
 * server-side). Subscription mutations answer 503 until PHASE_3A is applied.
 */

function resolveShop(s: Staff, raw: string | null): string | null {
  if (raw) return canManageShop(s, raw) ? raw : null;
  return s.shopIds[0] ?? null;
}

export async function GET(req: Request) {
  const s = await guard(); if (isRes(s)) return s;
  const url = new URL(req.url);
  const shopId = resolveShop(s, url.searchParams.get('shop'));
  if (!shopId) return err('Choose one of your shops.', 400);

  const [flags, plans, effective, history] = await Promise.all([
    subscriptionFlags(),
    listPlansConfig(),
    getEffectiveSubscription(shopId, { trialEligibility: true }),
    getSubscriptionHistory(shopId),
  ]);
  return NextResponse.json({
    available: flags.tables,
    shopId,
    effective,
    plans: plans.plans,
    payments: history.payments,
    events: history.events,
  });
}

export async function POST(req: Request) {
  const s = await guard(); if (isRes(s)) return s;
  const p = vendorSubscriptionSchema.safeParse(await req.json().catch(() => null));
  if (!p.success) return err('Check the subscription form.', 422);
  const d = p.data;
  if (!canManageShop(s, d.shopId)) return err('This is not your shop.', 403);

  try {
    switch (d.action) {
      case 'trial':
        await startTrial(d.shopId, `vendor:${s.id}`);
        return NextResponse.json({ ok: true, trialDays: 14 });
      case 'cancel': {
        const r = await cancelAtPeriodEnd(d.shopId, s);
        return NextResponse.json({ ok: true, ...r });
      }
      case 'choose_free':
        // Immediate downgrade to Free — a plan change only; no data is touched.
        await assignPlan(d.shopId, 'free', `vendor:${s.id}`);
        return NextResponse.json({ ok: true });
      case 'submit_payment': {
        const r = await submitManualPayment(d.shopId, s, {
          planCode: d.planCode,
          amount: d.amount,
          reference: d.reference ?? null,
          note: d.note ?? null,
          idempotencyKey: d.idempotencyKey,
        });
        return NextResponse.json({ ok: true, ...r }, { status: r.duplicate ? 200 : 201 });
      }
    }
  } catch (e) {
    if (e instanceof SubscriptionError) return err(e.message, e.status);
    throw e;
  }
}
