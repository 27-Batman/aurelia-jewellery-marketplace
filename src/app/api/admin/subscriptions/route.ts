import { NextResponse } from 'next/server';
import { db } from '@/lib/queries';
import { guard, isRes } from '@/lib/admin-api';
import { subscriptionFlags } from '@/lib/subscription';

/**
 * Super Admin subscription overview (read model for tests/refresh):
 * every shop's subscription state (implicit Free included), pending payments
 * and the recent event/audit log. Admin-only.
 */
export async function GET() {
  const s = await guard('ADMIN'); if (isRes(s)) return s;
  const flags = await subscriptionFlags();
  if (!flags.tables) return NextResponse.json({ available: false, subscriptions: [], pendingPayments: [], events: [] });

  const [shops, subs, pending, events] = await Promise.all([
    db.shop.findMany({ select: { id: true, name: true, slug: true }, orderBy: { name: 'asc' } }),
    db.subscription.findMany({ include: { plan: { select: { code: true, name: true, priceMonthly: true } } }, orderBy: { updatedAt: 'desc' } }),
    db.subscriptionPayment.findMany({
      where: { status: 'PENDING' },
      include: { plan: { select: { code: true, name: true } }, shop: { select: { name: true } } },
      orderBy: { createdAt: 'desc' },
      take: 100,
    }),
    db.subscriptionEvent.findMany({
      include: { shop: { select: { name: true } } },
      orderBy: { createdAt: 'desc' },
      take: 100,
    }),
  ]);
  const byShop = new Map(subs.map((x) => [x.shopId, x]));
  return NextResponse.json({
    available: true,
    subscriptions: shops.map((sh) => {
      const r = byShop.get(sh.id);
      return {
        shopId: sh.id,
        shopName: sh.name,
        planCode: r?.plan.code ?? 'free',
        planName: r?.plan.name ?? 'Free',
        status: r?.status ?? 'ACTIVE',
        periodEnd: r?.periodEnd?.toISOString() ?? null,
        graceEnd: r?.graceEnd?.toISOString() ?? null,
        cancelAtPeriodEnd: r?.cancelAtPeriodEnd ?? false,
        trialUsed: r?.trialUsed ?? false,
        virtual: !r,
      };
    }),
    pendingPayments: pending.map((p) => ({
      id: p.id,
      shopId: p.shopId,
      shopName: p.shop.name,
      planCode: p.plan.code,
      planName: p.plan.name,
      amount: p.amount,
      currency: p.currency,
      provider: p.provider,
      reference: p.reference,
      note: p.note,
      createdAt: p.createdAt.toISOString(),
    })),
    events: events.map((e) => ({
      id: e.id,
      shopId: e.shopId,
      shopName: e.shop.name,
      type: e.type,
      actor: e.actor,
      detail: e.detail === null ? null : JSON.stringify(e.detail),
      createdAt: e.createdAt.toISOString(),
    })),
  });
}
