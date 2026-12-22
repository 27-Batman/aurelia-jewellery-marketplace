import { NextResponse } from 'next/server';
import { err, guard, isRes } from '@/lib/admin-api';
import { adminSubscriptionSchema } from '@/lib/admin-schemas';
import {
  SubscriptionError,
  assignPlan,
  clearOverride,
  rejectPayment,
  setOverride,
  setSuspended,
  verifyPayment,
} from '@/lib/subscription';

type Ctx = { params: Promise<{ shopId: string }> };

/**
 * Super Admin subscription controls for ONE shop:
 *   assign_plan      — set/replace the plan (comp or immediate Free downgrade)
 *   suspend          — SUSPENDED: block vendor writes, keep every row
 *   unsuspend        — leave SUSPENDED (back to FREE/ACTIVE; the clock re-derives)
 *   verify_payment   — activate a pending manual payment (idempotent)
 *   reject_payment   — decline a pending manual payment (idempotent)
 *   set_override     — grant/deny one entitlement key (optional expiry)
 *   clear_override   — remove an override
 * All actions are audited to SubscriptionEvent with actor `admin:<id>`.
 */
export async function POST(req: Request, { params }: Ctx) {
  const s = await guard('ADMIN'); if (isRes(s)) return s;
  const shopId = (await params).shopId;
  const p = adminSubscriptionSchema.safeParse(await req.json().catch(() => null));
  if (!p.success) return err('Check the subscription action.', 422);
  const d = p.data;

  try {
    switch (d.action) {
      case 'assign_plan':
        await assignPlan(shopId, d.planCode, `admin:${s.id}`, d.months ?? 1);
        return NextResponse.json({ ok: true });
      case 'suspend': {
        const r = await setSuspended(shopId, true, s.id);
        return NextResponse.json({ ok: true, ...r });
      }
      case 'unsuspend': {
        const r = await setSuspended(shopId, false, s.id);
        return NextResponse.json({ ok: true, ...r });
      }
      case 'verify_payment': {
        const r = await verifyPayment(d.paymentId, s.id);
        return NextResponse.json({ ok: true, ...r });
      }
      case 'reject_payment': {
        const r = await rejectPayment(d.paymentId, s.id, d.reason);
        return NextResponse.json({ ok: true, ...r });
      }
      case 'set_override':
        await setOverride(shopId, d, s.id);
        return NextResponse.json({ ok: true });
      case 'clear_override': {
        const r = await clearOverride(shopId, d.key, s.id);
        return NextResponse.json({ ok: true, ...r });
      }
    }
  } catch (e) {
    if (e instanceof SubscriptionError) return err(e.message, e.status);
    throw e;
  }
}
