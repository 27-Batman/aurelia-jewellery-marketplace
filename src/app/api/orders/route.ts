import { NextResponse } from 'next/server';
import { z } from 'zod';
import { revalidateTag } from 'next/cache';
import { db } from '@/lib/queries';
import { COD_CITIES, newOrderNumber, ORDER_NUMBER_RE, orderInclude, orderInputSchema, toOrder, toPublicOrder } from '@/lib/orders';
import { clientIp, rateLimit, tooMany } from '@/lib/rate-limit';

// Create an order. Prices and availability are always taken from the database, never from the client.
export async function POST(req: Request) {
  const parsed = orderInputSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: 'Please check your details and try again.' }, { status: 422 });
  const { customer, payment, lines } = parsed.data;
  if (payment === 'cod' && !COD_CITIES.includes(customer.city)) {
    return NextResponse.json({ error: 'Cash on delivery is not available in this city.' }, { status: 422 });
  }

  const products = await db.product.findMany({
    where: { slug: { in: lines.map((l) => l.slug) }, published: true, shop: { status: 'APPROVED' } },
  });
  const bySlug = new Map(products.map((p) => [p.slug, p]));
  for (const l of lines) {
    const p = bySlug.get(l.slug);
    if (!p) return NextResponse.json({ error: 'An item in your cart is no longer available.' }, { status: 409 });
    if (p.stock < l.qty) return NextResponse.json({ error: `Only ${p.stock} of ${p.name} left in stock.` }, { status: 409 });
  }

  const total = lines.reduce((n, l) => n + bySlug.get(l.slug)!.price * l.qty, 0);
  const number = newOrderNumber();
  const status = payment === 'cod' ? 'CONFIRMED' : 'PENDING';

  try {
    const order = await db.$transaction(async (tx) => {
      for (const l of lines) {
        const r = await tx.product.updateMany({ where: { slug: l.slug, stock: { gte: l.qty } }, data: { stock: { decrement: l.qty } } });
        if (r.count === 0) throw new Error('STOCK');
      }
      return tx.order.create({
        data: {
          number, payment: payment === 'cod' ? 'COD' : 'BANK_TRANSFER', status, total, address: customer,
          items: {
            create: lines.map((l) => {
              const p = bySlug.get(l.slug)!;
              return { productId: p.id, shopId: p.shopId, branchId: p.branchId, size: l.size, qty: l.qty, price: p.price, status };
            }),
          },
        },
        include: orderInclude,
      });
    });
    revalidateTag('catalog'); // stock changed
    return NextResponse.json(toOrder(order), { status: 201 });
  } catch (e) {
    if (e instanceof Error && e.message === 'STOCK') return NextResponse.json({ error: 'Stock changed while ordering. Please review your cart.' }, { status: 409 });
    return NextResponse.json({ error: 'Could not place the order. Please try again.' }, { status: 500 });
  }
}

// Look up orders by reference number. The number alone is never enough: the email address
// used at checkout must match (a knowledge match — NOT email verification; no OTP or link is
// sent until the notifications phase), so a leaked or guessed reference cannot expose anything.
// Unknown numbers and wrong emails are indistinguishable (both return an empty list), and the
// response itself carries tracking data only — no customer PII (see toPublicOrder).
export async function GET(req: Request) {
  const rl = rateLimit(`orders:get:${clientIp(req)}`, 10, 60_000);
  if (!rl.ok) { const t = tooMany(rl.retryAfter); return NextResponse.json(t.body, t.init); }

  const sp = new URL(req.url).searchParams;
  const email = (sp.get('email') ?? '').trim().toLowerCase();
  if (!z.string().email().safeParse(email).success) {
    return NextResponse.json({ error: 'Enter the email address used when the order was placed.' }, { status: 422 });
  }
  const numbers = (sp.get('numbers') ?? '').split(',').filter((n) => ORDER_NUMBER_RE.test(n)).slice(0, 50);
  if (!numbers.length) return NextResponse.json([]);
  const rows = await db.order.findMany({ where: { number: { in: numbers } }, include: orderInclude, orderBy: { createdAt: 'desc' } });
  const mine = rows.filter((o) => ((o.address as { email?: string }).email ?? '').toLowerCase() === email);
  return NextResponse.json(mine.map(toPublicOrder));
}
