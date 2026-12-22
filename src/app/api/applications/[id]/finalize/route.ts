import { NextResponse } from 'next/server';
import { db } from '@/lib/queries';
import { ticketFrom, ticketMatches } from '@/lib/application-ticket';
import { vendorApplicationSchema } from '@/lib/vendor-schema';
import { clientIp, rateLimit, tooMany } from '@/lib/rate-limit';

/**
 * Finalize (submit) a draft application — the one-way transition to the admin
 * queue. Requires the upload ticket; validates the stored (or freshly supplied)
 * fields with vendorApplicationSchema — text-only applications are valid when no
 * documents are required (files stay optional, exactly like the legacy path).
 * Sets submittedAt and clears the ticket hash in the SAME locked transaction,
 * so the ticket cannot be replayed afterwards.
 */

type Ctx = { params: Promise<{ id: string }> };

const json = (body: unknown, status: number) => NextResponse.json(body, { status });

export async function POST(req: Request, { params }: Ctx) {
  const appId = (await params).id;
  const ip = clientIp(req);
  const rl = rateLimit(`app:finalize:${ip}`, 10, 60_000);
  if (!rl.ok) {
    const t = tooMany(rl.retryAfter, 'Too many attempts. Please wait a moment.');
    return json(t.body, t.init.status);
  }

  const ticket = ticketFrom(req);
  if (!ticket) return json({ error: 'A valid upload ticket is required.' }, 401);

  // Optional field update at finalize time; absent body => keep the draft fields.
  let update: Record<string, unknown> | null = null;
  const raw = await req.json().catch(() => null);
  if (raw !== null) {
    const parsed = vendorApplicationSchema.safeParse(raw);
    if (!parsed.success) {
      return json({ error: 'Please check every field.', fields: parsed.error.flatten().fieldErrors }, 422);
    }
    const { files: _files, panVat, ...fields } = parsed.data;
    update = { ...fields, panVat: panVat || null };
  }

  try {
    const result = await db.$transaction(async (tx) => {
      const rows = await tx.$queryRaw<{ submittedAt: Date | null; uploadTicketHash: string | null; uploadTicketExpiresAt: Date | null }[]>`
        SELECT "submittedAt", "uploadTicketHash", "uploadTicketExpiresAt" FROM "ShopApplication" WHERE id = ${appId} FOR UPDATE`;
      if (!rows.length) return { code: 404 as const, error: 'Application not found.' };
      const cur = rows[0];
      if (cur.submittedAt) return { code: 409 as const, error: 'This application has already been submitted.' };
      if (!ticketMatches(cur.uploadTicketHash, ticket)) return { code: 401 as const, error: 'A valid upload ticket is required.' };
      if (cur.uploadTicketExpiresAt && cur.uploadTicketExpiresAt < new Date()) return { code: 401 as const, error: 'This upload ticket has expired.' };

      // Validate the fields that will be submitted (draft fields when none supplied).
      const app = await tx.shopApplication.findUnique({ where: { id: appId } });
      if (!app) return { code: 404 as const, error: 'Application not found.' };
      const base = {
        ownerName: app.ownerName, shopName: app.shopName, email: app.email, phone: app.phone,
        address: app.address, city: app.city, district: app.district, registration: app.registration,
        panVat: app.panVat ?? undefined,
      };
      const candidate = update
        ? { ...base, ...update, panVat: (update.panVat as string | null | undefined) ?? undefined }
        : base;
      const parsed = vendorApplicationSchema.safeParse(candidate);
      if (!parsed.success) {
        return { code: 422 as const, error: 'Some application details are incomplete.', fields: parsed.error.flatten().fieldErrors };
      }

      await tx.shopApplication.update({
        where: { id: appId },
        data: {
          ...(update ?? {}),
          submittedAt: new Date(), // one-way: draft -> submitted
          uploadTicketHash: null, // ticket consumed
          uploadTicketExpiresAt: null,
        },
      });
      // No in-flight uploads may remain after finalize; sweep live reservations.
      await tx.uploadReservation.deleteMany({ where: { shopApplicationId: appId } });
      return { code: 200 as const };
    });

    if ('error' in result) {
      return json({ error: result.error, ...('fields' in result ? { fields: result.fields } : {}) }, result.code);
    }
    return json({ ok: true, submitted: true }, 200);
  } catch {
    return json({ error: 'Could not submit your application. Please try again.' }, 500);
  }
}
