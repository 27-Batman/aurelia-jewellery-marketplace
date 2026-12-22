import { NextResponse } from 'next/server';
import { z } from 'zod';
import { revalidateTag } from 'next/cache';
import { db } from '@/lib/queries';
import { ORDER_NUMBER_RE, orderInclude, toPublicOrder } from '@/lib/orders';
import { clientIp, rateLimit, tooMany } from '@/lib/rate-limit';

// Cancel an order that has not been packed yet, and return its stock.
// Requires the checkout email (a knowledge match, NOT email verification — no OTP/link
// is sent until the notifications phase): a guessed/leaked reference alone can neither
// cancel an order nor read anything from the response, which carries tracking data only.
//
// Cancellation is atomic and idempotent: the eligible→CANCELLED transition is claimed with
// a conditional UPDATE (row-locked inside the transaction) and stock is restored only when
// that claim affects a row, so two concurrent (or repeated) requests restore stock exactly once.
export async function DELETE(req: Request, { params }: { params: Promise<{ number: string }> }) {
  const rl = rateLimit(`orders:del:${clientIp(req)}`, 10, 60_000);
  if (!rl.ok) { const t = tooMany(rl.retryAfter); return NextResponse.json(t.body, t.init); }

  const { number } = await params;
  const email = (new URL(req.url).searchParams.get('email') ?? '').trim().toLowerCase();
  if (!z.string().email().safeParse(email).success) {
    return NextResponse.json({ error: 'Enter the email address used when the order was placed.' }, { status: 422 });
  }
  if (!ORDER_NUMBER_RE.test(number)) return NextResponse.json({ error: 'Not found' }, { status: 404 });
  const order = await db.order.findUnique({ where: { number }, include: orderInclude });
  // Wrong email answers exactly like an unknown number — no existence oracle.
  if (!order || ((order.address as { email?: string }).email ?? '').toLowerCase() !== email) {
    return NextResponse.json({ error: 'Not found' }, { status: 404 });
  }

  const updated = await db.$transaction(async (tx) => {
    // Atomic claim: only one request can move an eligible order to CANCELLED.
    // Postgres re-evaluates the WHERE against the row lock, so a concurrent loser
    // sees count = 0 and never reaches the stock restore below.
    const claimed = await tx.order.updateMany({
      where: { id: order.id, status: { in: ['PENDING', 'CONFIRMED'] } },
      data: { status: 'CANCELLED' },
    });
    if (claimed.count === 0) return null; // already cancelled/processed — no stock restore
    for (const i of order.items) await tx.product.update({ where: { id: i.productId }, data: { stock: { increment: i.qty } } });
    await tx.orderItem.updateMany({ where: { orderId: order.id }, data: { status: 'CANCELLED' } });
    return tx.order.findUnique({ where: { id: order.id }, include: orderInclude });
  });

  if (!updated) {
    // Idempotent repeat/concurrent request: preserve the existing eligibility answer.
    return NextResponse.json({ error: 'This order can no longer be cancelled.' }, { status: 409 });
  }
  revalidateTag('catalog'); // stock returned to the shop
  return NextResponse.json(toPublicOrder(updated));
}
