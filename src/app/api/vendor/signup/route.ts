import { NextResponse } from 'next/server';
import { z } from 'zod';
import { db } from '@/lib/queries';
import { hashPassword, startSession } from '@/lib/auth';
import { issueTicket } from '@/lib/application-ticket';
import { uniqueSlug } from '@/lib/admin-api';
import { clientIp, rateLimit, tooMany } from '@/lib/rate-limit';

const filesSchema = z.object({
  logo: z.string().trim().max(200).optional(),
  cover: z.string().trim().max(200).optional(),
  documents: z.array(z.string().trim().max(200)).max(20).optional(),
});

const schema = z.object({
  ownerName: z.string().trim().min(2), email: z.string().trim().toLowerCase().email(), password: z.string().min(8).max(100),
  phone: z.string().trim().regex(/^[+0-9\s-]{7,16}$/), shopName: z.string().trim().min(2), address: z.string().trim().min(5),
  city: z.string().trim().min(2), district: z.string().trim().min(2), registration: z.string().trim().min(3), panVat: z.string().trim().optional(),
  files: filesSchema.optional(),
  /** Revision 3 draft mode: account + PENDING shop are created immediately (the
   *  owner can sign in at once), but the application stays a DRAFT (submittedAt
   *  NULL) so the real logo/cover/document files can be uploaded with the
   *  returned ticket before finalize submits it. Omitted => legacy flow. */
  draft: z.boolean().optional(),
});

// A shop owner creates their own account + shop. The shop stays PENDING (hidden from the public) until an admin approves it,
// but the owner can sign in at once and start adding products and branches.
// The submission is also filed as a ShopApplication (with the document file names) so the super
// admin's approval queue always contains everything needed to review this registration.
export async function POST(req: Request) {
  // Approved application-creation limits (shared across all intake paths).
  const ip = clientIp(req);
  const per10 = rateLimit(`app:create:${ip}`, 5, 10 * 60_000);
  if (!per10.ok) {
    const t = tooMany(per10.retryAfter, 'Too many applications from this address. Please try again shortly.');
    return NextResponse.json(t.body, t.init);
  }
  const perDay = rateLimit(`app:day:${ip}`, 15, 24 * 60 * 60_000);
  if (!perDay.ok) {
    const t = tooMany(perDay.retryAfter, 'Daily application limit reached. Please try again tomorrow.');
    return NextResponse.json(t.body, t.init);
  }

  const p = schema.safeParse(await req.json().catch(() => null));
  if (!p.success) return NextResponse.json({ error: 'Please check every field (password needs 8+ characters).', fields: p.error.flatten().fieldErrors }, { status: 422 });
  const d = p.data;
  if (await db.user.findUnique({ where: { email: d.email }, select: { id: true } })) return NextResponse.json({ error: 'An account with this email already exists. Please sign in.' }, { status: 409 });

  try {
    const ticket = d.draft ? issueTicket() : null;
    const result = await db.$transaction(async (tx) => {
      const u = await tx.user.create({
        data: {
          email: d.email, name: d.ownerName, phone: d.phone, role: 'VENDOR', passwordHash: hashPassword(d.password),
          shops: { create: { slug: uniqueSlug(d.shopName), name: d.shopName, address: d.address, city: d.city, district: d.district, phone: d.phone, email: d.email, registration: d.registration, panVat: d.panVat || null, status: 'PENDING' } },
        },
      });
      // Draft mode reuses a pre-existing draft for this email (created through
      // /api/applications) instead of filing a second row for the same signup.
      const existingDraft = d.draft
        ? await tx.shopApplication.findFirst({ where: { email: d.email, submittedAt: null }, select: { id: true }, orderBy: { createdAt: 'desc' } })
        : null;
      const appData = {
        ownerName: d.ownerName, shopName: d.shopName, email: d.email, phone: d.phone, address: d.address,
        city: d.city, district: d.district, registration: d.registration, panVat: d.panVat || null,
        ...(d.files ? { files: d.files } : {}),
        // Legacy path submits immediately (not a draft) — matches the backfill rule.
        // Draft mode keeps submittedAt NULL until finalize and stores the ticket hash.
        ...(d.draft
          ? { submittedAt: null, uploadTicketHash: ticket!.hash, uploadTicketExpiresAt: ticket!.expiresAt }
          : { submittedAt: new Date() }),
      };
      const app = existingDraft
        ? await tx.shopApplication.update({ where: { id: existingDraft.id }, data: appData })
        : await tx.shopApplication.create({ data: appData });
      return { userId: u.id, appId: app.id };
    });
    await startSession(result.userId);
    return NextResponse.json(
      d.draft && ticket
        ? { ok: true, draft: true, id: result.appId, ticket: ticket.ticket, expiresAt: ticket.expiresAt.toISOString() }
        : { ok: true },
      { status: 201 },
    );
  } catch {
    return NextResponse.json({ error: 'Could not create the account. Please try again.' }, { status: 500 });
  }
}
