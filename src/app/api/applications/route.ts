import { NextResponse } from 'next/server';
import { db } from '@/lib/queries';
import { vendorApplicationSchema } from '@/lib/vendor-schema';
import { issueTicket } from '@/lib/application-ticket';
import { clientIp, rateLimit, tooMany } from '@/lib/rate-limit';

/**
 * Draft application intake (Revision 3 lifecycle).
 *
 * Creates a DRAFT ShopApplication (submittedAt = NULL, invisible to the admin
 * queue) and returns a one-time upload ticket. The client then uploads logo /
 * cover / documents with the ticket and calls finalize to submit. A duplicate
 * draft for the same email is REUSED (fields updated + ticket reissued) instead
 * of creating a second row, so a lost ticket never locks an email out.
 *
 * Rate limits: 5 / 10 min and 15 / day per IP (approved application-creation
 * limits; the daily bucket lives in this process and resets on restart).
 */
export async function POST(req: Request) {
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

  const parsed = vendorApplicationSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ error: 'Please check every field.', fields: parsed.error.flatten().fieldErrors }, { status: 422 });
  }
  const { files: _files, panVat, ...fields } = parsed.data;
  const ticket = issueTicket();

  try {
    const existing = await db.shopApplication.findFirst({
      where: { email: fields.email, submittedAt: null },
      select: { id: true },
      orderBy: { createdAt: 'desc' },
    });
    if (existing) {
      await db.shopApplication.update({
        where: { id: existing.id },
        data: { ...fields, panVat: panVat || null, uploadTicketHash: ticket.hash, uploadTicketExpiresAt: ticket.expiresAt },
      });
      return NextResponse.json({ id: existing.id, ticket: ticket.ticket, expiresAt: ticket.expiresAt.toISOString(), reissued: true }, { status: 200 });
    }
    const row = await db.shopApplication.create({
      data: {
        ...fields,
        panVat: panVat || null,
        uploadTicketHash: ticket.hash,
        uploadTicketExpiresAt: ticket.expiresAt,
        // submittedAt stays NULL => draft (hidden from the admin queue).
      },
    });
    return NextResponse.json({ id: row.id, ticket: ticket.ticket, expiresAt: ticket.expiresAt.toISOString() }, { status: 201 });
  } catch {
    return NextResponse.json({ error: 'Could not save your application. Please try again.' }, { status: 500 });
  }
}
