import { NextResponse } from 'next/server';
import { err, guard, isRes } from '@/lib/admin-api';
import { planUpdateSchema } from '@/lib/admin-schemas';
import { SubscriptionError, listPlansConfig, updatePlan } from '@/lib/subscription';

/**
 * Super Admin plan definitions (Subscription Plans module).
 * GET → readiness + all plans with their full feature sets.
 * PUT → edit price/name/active/order and/or replace a plan's feature rows.
 * Super Admin only; independent of vendor subscription entitlements by rule.
 */
export async function GET() {
  const s = await guard('ADMIN'); if (isRes(s)) return s;
  return NextResponse.json(await listPlansConfig());
}

export async function PUT(req: Request) {
  const s = await guard('ADMIN'); if (isRes(s)) return s;
  const p = planUpdateSchema.safeParse(await req.json().catch(() => null));
  if (!p.success) return err('Check the plan form (unknown entitlement keys are rejected).', 422);
  try {
    await updatePlan(p.data, s.id);
  } catch (e) {
    if (e instanceof SubscriptionError) return err(e.message, e.status);
    throw e;
  }
  return NextResponse.json({ ok: true });
}
