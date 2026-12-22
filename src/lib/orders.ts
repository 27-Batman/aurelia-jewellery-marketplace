import 'server-only';
import { randomBytes } from 'node:crypto';
import { z } from 'zod';
import type { Prisma } from '@prisma/client';
import type { Order } from './store';

// Order references carry 64 bits of entropy (1980s-era 8-hex refs were brute-forceable).
// The same pattern is used for lookup and cancellation so every endpoint agrees.
export const ORDER_NUMBER_RE = /^AUR-[0-9A-F]{16}$/;
export const newOrderNumber = () => 'AUR-' + randomBytes(8).toString('hex').toUpperCase();

export const orderInputSchema = z.object({
  customer: z.object({
    name: z.string().trim().min(2),
    phone: z.string().trim().regex(/^[+0-9\s-]{7,16}$/),
    email: z.string().trim().email(),
    address: z.string().trim().min(3),
    city: z.string().trim().min(2),
  }),
  payment: z.enum(['bank', 'cod']),
  lines: z.array(z.object({ slug: z.string(), size: z.string(), qty: z.number().int().min(1).max(20) })).min(1).max(30),
});

export const COD_CITIES = ['Kathmandu', 'Lalitpur', 'Bhaktapur'];

const STATUS_LABEL: Record<string, string> = {
  PENDING: 'Awaiting payment', CONFIRMED: 'Confirmed', PACKED: 'Packed', SHIPPED: 'Shipped',
  DELIVERED: 'Delivered', CANCELLED: 'Cancelled', REFUNDED: 'Refunded',
};

export const orderInclude = { items: { include: { product: { select: { slug: true, name: true } }, shop: { select: { slug: true, name: true } } } } } satisfies Prisma.OrderInclude;
type OrderRow = Prisma.OrderGetPayload<{ include: typeof orderInclude }>;

export function toOrder(o: OrderRow): Order {
  return {
    id: o.number,
    date: o.createdAt.toISOString(),
    lines: o.items.map((i) => ({ slug: i.product.slug, name: i.product.name, shop: i.shop.slug, shopName: i.shop.name, size: i.size ?? '', qty: i.qty, price: i.price })),
    total: o.total,
    payment: o.payment === 'COD' ? 'cod' : 'bank',
    status: STATUS_LABEL[o.status] ?? o.status,
    customer: o.address as Order['customer'],
  };
}

/**
 * Tracking view returned by the guest lookup and cancellation APIs.
 * Deliberately excludes ALL customer PII (name, phone, email, address, city):
 * the reference + checkout-email match only proves knowledge of the checkout
 * details — it is not email verification (no OTP/link is sent until the
 * notifications phase) — so the response carries only what is needed to track
 * an order. Customer data stays in the database and in guarded admin/vendor
 * views. The order-placement response (POST) still echoes the submitter their
 * own details for the confirmation screen.
 */
export function toPublicOrder(o: OrderRow) {
  return {
    id: o.number,
    date: o.createdAt.toISOString(),
    lines: o.items.map((i) => ({ slug: i.product.slug, name: i.product.name, shop: i.shop.slug, shopName: i.shop.name, size: i.size ?? '', qty: i.qty, price: i.price })),
    total: o.total,
    payment: o.payment === 'COD' ? 'cod' : 'bank',
    status: STATUS_LABEL[o.status] ?? o.status,
  };
}
