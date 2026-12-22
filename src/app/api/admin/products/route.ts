import { NextResponse } from 'next/server';
import { db } from '@/lib/queries';
import { canManageShop } from '@/lib/auth';
import { err, guard, isRes, publish, uniqueSlug } from '@/lib/admin-api';
import { productSchema } from '@/lib/admin-schemas';
import { assertMediaReferenceable, MediaReferenceError } from '@/lib/media-refs';
import { entitlementApplies } from '@/lib/entitlements';
import { EntitlementLimitError, assertPublishedCapacity, entitlementGate } from '@/lib/subscription';

export async function POST(req: Request) {
  const s = await guard(); if (isRes(s)) return s;
  const p = productSchema.safeParse(await req.json().catch(() => null));
  if (!p.success) return err('Please check the product details (image links must be full URLs).', 422);
  const { categorySlug, shopId: want, branchId, ...d } = p.data;
  const shopId = want ?? s.shopIds[0];
  if (!shopId || !canManageShop(s, shopId)) return err('Choose one of your shops.', 403);
  // Subscription entitlement (vendor-only; admin bypasses; pass-through pre-PHASE_3A).
  const gate = await entitlementGate(s, shopId, 'products.manage');
  if (!gate.ok) return err(gate.message, gate.status);
  if (branchId && !(await db.branch.findFirst({ where: { id: branchId, shopId }, select: { id: true } }))) return err('Unknown branch for this shop.', 422);
  const category = await db.category.findUnique({ where: { slug: categorySlug } });
  if (!category) return err('Unknown category.', 422);
  const first = await db.product.findFirst({ orderBy: { sortOrder: 'asc' }, select: { sortOrder: true } });
  let row: { id: string; slug: string };
  try {
    // Row-lock any referenced media before writing (media-refs.assertMediaReferenceable):
    // serialises against concurrent deletions of the same asset. When the product
    // would be published, the plan's published-product limit is enforced first —
    // its Shop-row lock makes concurrent publishes exact (see subscription.ts).
    row = await db.$transaction(async (tx) => {
      if (d.published) await assertPublishedCapacity(tx, shopId, entitlementApplies(s.role));
      await assertMediaReferenceable(tx, d.images);
      return tx.product.create({ data: { ...d, slug: uniqueSlug(d.name), shopId, branchId: branchId || null, categoryId: category.id, sortOrder: (first?.sortOrder ?? 0) - 1 } });
    });
  } catch (e) {
    if (e instanceof MediaReferenceError) return err(e.message, 409);
    if (e instanceof EntitlementLimitError) return err(e.message, 403);
    throw e;
  }
  publish();
  return NextResponse.json({ id: row.id, slug: row.slug }, { status: 201 });
}
