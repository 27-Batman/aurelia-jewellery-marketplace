import { NextResponse } from 'next/server';
import { z } from 'zod';
import { db } from '@/lib/queries';
import { err, guard, isRes } from '@/lib/admin-api';

const schema = z.object({ status: z.enum(['PENDING', 'CONFIRMED', 'PACKED', 'SHIPPED', 'DELIVERED', 'CANCELLED', 'REFUNDED']) });

// Updates the items this user may manage (a shop manager: their shop's items; super admin: all),
// then syncs the order status once every item agrees.
export async function PATCH(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const s = await guard(); if (isRes(s)) return s;
  const p = schema.safeParse(await req.json().catch(() => null));
  if (!p.success) return err('Invalid status.', 422);
  const id = (await params).id;
  const mine = s.role === 'ADMIN' ? {} : { shopId: { in: s.shopIds } };
  const r = await db.orderItem.updateMany({ where: { orderId: id, ...mine }, data: { status: p.data.status } });
  if (r.count === 0) return err('Order not found.', 404);
  const all = await db.orderItem.findMany({ where: { orderId: id }, select: { status: true } });
  if (all.every((i) => i.status === p.data.status)) await db.order.update({ where: { id }, data: { status: p.data.status } });
  return NextResponse.json({ ok: true });
}
