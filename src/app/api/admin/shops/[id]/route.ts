import { NextResponse } from 'next/server';
import { z } from 'zod';
import { db } from '@/lib/queries';
import { canManageShop } from '@/lib/auth';
import { err, guard, isRes, publish } from '@/lib/admin-api';
import { assertMediaReferenceable, MediaReferenceError } from '@/lib/media-refs';

const profile = z.object({
  tagline: z.string().trim().max(160).nullable(), about: z.string().trim().max(4000).nullable(),
  address: z.string().trim().min(3), city: z.string().trim().min(2), district: z.string().trim().min(2),
  phone: z.string().trim().min(5), email: z.string().trim().email(), hours: z.array(z.string().trim()).max(14),
  policies: z.array(z.string().trim()).max(12), coverUrl: z.string().trim().url().nullable(),
}).partial();
const adminOnly = z.object({ status: z.enum(['PENDING', 'APPROVED', 'REJECTED', 'SUSPENDED']), verified: z.boolean() }).partial();

export async function PATCH(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const s = await guard(); if (isRes(s)) return s;
  const id = (await params).id;
  if (!canManageShop(s, id)) return err('This is not your shop.', 403);
  const body = await req.json().catch(() => null);
  const p = profile.safeParse(body);
  if (!p.success) return err('Please check the shop details.', 422);
  let data: Record<string, unknown> = { ...p.data };
  if (s.role === 'ADMIN') {
    const a = adminOnly.safeParse(body);
    if (!a.success) return err('Invalid status.', 422);
    data = { ...data, ...a.data };
  }
  const cur = await db.shop.findUnique({ where: { id }, select: { id: true, email: true } });
  if (!cur) return err('Shop not found.', 404);
  try {
    // Lock a referenced cover image before writing (serialises with media deletion).
    await db.$transaction(async (tx) => {
      await assertMediaReferenceable(tx, [data.coverUrl as string | null]);
      await tx.shop.update({ where: { id }, data });
    });
  } catch (e) {
    if (e instanceof MediaReferenceError) return err(e.message, 409);
    throw e;
  }
  // Keep the approval queue consistent: approving/rejecting here also settles the
  // pending application this shop was registered through (if any). Drafts
  // (submittedAt NULL) are never submissions and are left untouched.
  const newStatus = data.status;
  if (s.role === 'ADMIN' && (newStatus === 'APPROVED' || newStatus === 'REJECTED')) {
    await db.shopApplication.updateMany({
      where: { email: { equals: cur.email, mode: 'insensitive' }, status: 'PENDING', submittedAt: { not: null } },
      data: { status: newStatus },
    });
  }
  publish();
  return NextResponse.json({ ok: true });
}
