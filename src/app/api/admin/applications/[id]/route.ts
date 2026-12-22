import { NextResponse } from 'next/server';
import { randomBytes } from 'node:crypto';
import { z } from 'zod';
import { db } from '@/lib/queries';
import { hashPassword } from '@/lib/auth';
import { err, guard, isRes, publish, uniqueSlug } from '@/lib/admin-api';
import { promoteApplicationAssets } from '@/lib/promote-application';

const schema = z.object({ action: z.enum(['approve', 'reject']) });

/**
 * Approval-time promotion (Revision 3): copy the application's logo/cover from
 * the private documents bucket into the public media library and point the shop
 * at the public copies. A storage failure NEVER undoes the approval — it comes
 * back as a warning the admin panel shows (recovery: set the image by hand in
 * Shop Profile). Promotion is idempotent and never overwrites an existing
 * logoUrl/coverUrl.
 */
async function promote(appId: string, shopId: string): Promise<string | null> {
  try {
    const out = await promoteApplicationAssets(db, appId, shopId);
    if (out.missingSource.length) {
      return `Approved — but the application's ${out.missingSource.join(' and ')} file is no longer in storage, so it was not published. Upload a replacement in Shop Profile.`;
    }
    return null;
  } catch (e) {
    return `Approved — but the application images could not be copied to the public library (${e instanceof Error ? e.message : 'storage error'}). Set the logo/cover manually in Shop Profile.`;
  }
}

export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const s = await guard('ADMIN'); if (isRes(s)) return s;
  const p = schema.safeParse(await req.json().catch(() => null));
  if (!p.success) return err('Invalid action.', 422);
  const app = await db.shopApplication.findUnique({ where: { id: (await params).id } });
  if (!app || app.status !== 'PENDING') return err('Application not found or already reviewed.', 404);
  // Only FINALIZED applications enter review: drafts (submittedAt NULL) are not
  // submissions yet and must not be approvable even by direct API call.
  if (!app.submittedAt) return err('This application has not been submitted yet.', 409);

  // Rejecting also settles a still-pending shop registered through this application.
  if (p.data.action === 'reject') {
    await db.$transaction([
      db.shopApplication.update({ where: { id: app.id }, data: { status: 'REJECTED' } }),
      db.shop.updateMany({ where: { email: { equals: app.email, mode: 'insensitive' }, status: 'PENDING' }, data: { status: 'REJECTED' } }),
    ]);
    return NextResponse.json({ ok: true });
  }

  const email = app.email.toLowerCase();
  const existing = await db.user.findUnique({ where: { email } });
  if (existing?.role === 'ADMIN') return err('That email belongs to a super admin.', 409);

  // register-shop creates the account + PENDING shop immediately and files this application
  // alongside it. Approve that shop instead of creating a duplicate.
  const existingShop = await db.shop.findFirst({ where: { email: { equals: app.email, mode: 'insensitive' } } });
  if (existingShop) {
    await db.$transaction([
      db.shop.update({ where: { id: existingShop.id }, data: { status: 'APPROVED' } }),
      db.shopApplication.update({ where: { id: app.id }, data: { status: 'APPROVED' } }),
      ...(existing && existing.role !== 'VENDOR'
        ? [db.user.update({ where: { id: existing.id }, data: { role: 'VENDOR' as const } })]
        : []),
    ]);
    const warning = await promote(app.id, existingShop.id);
    publish();
    return NextResponse.json({ ok: true, email, ...(warning ? { warning } : {}) });
  }

  // New managers get a one-time password, shown once to the super admin to pass on.
  const tempPassword = existing?.passwordHash ? null : randomBytes(6).toString('base64url');
  const owner = existing
    ? await db.user.update({ where: { id: existing.id }, data: { role: 'VENDOR', ...(tempPassword ? { passwordHash: hashPassword(tempPassword) } : {}) } })
    : await db.user.create({ data: { email, name: app.ownerName, phone: app.phone, role: 'VENDOR', passwordHash: hashPassword(tempPassword!) } });
  // NOTE: the typed file NAMES from the legacy form stay in app.files (the admin
  // panel lists them) but are NOT written into coverUrl — that field holds a URL
  // only (admin edits validate .url()), and a real uploaded cover is promoted
  // below from the private bucket.
  const [createdShop] = await db.$transaction([
    db.shop.create({ data: { slug: uniqueSlug(app.shopName), name: app.shopName, address: app.address, city: app.city, district: app.district, phone: app.phone, email: app.email, registration: app.registration, panVat: app.panVat, status: 'APPROVED', ownerId: owner.id } }),
    db.shopApplication.update({ where: { id: app.id }, data: { status: 'APPROVED' } }),
  ]);
  const warning = await promote(app.id, createdShop.id);
  publish();
  return NextResponse.json({ ok: true, tempPassword, email, ...(warning ? { warning } : {}) });
}
