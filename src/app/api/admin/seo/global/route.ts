import { NextResponse } from 'next/server';
import type { Prisma } from '@prisma/client';
import { db } from '@/lib/queries';
import { err, guard, isRes, publish } from '@/lib/admin-api';
import { seoGlobalSchema } from '@/lib/admin-schemas';
import { assertMediaReferenceable, MediaReferenceError } from '@/lib/media-refs';

/**
 * Phase 3: save `seo:global` (SiteContent row) — site-wide SEO defaults plus the
 * marketplace identity used by Organization/WebSite JSON-LD. Super admin only.
 * Existing SEO behaviour is untouched while the row does not exist (reads fall back
 * to the layout defaults in seo.ts).
 */
export async function PUT(req: Request) {
  const s = await guard('ADMIN'); if (isRes(s)) return s;
  const p = seoGlobalSchema.safeParse(await req.json().catch(() => null));
  if (!p.success) return err('Fill the required SEO fields — titles 1–70 chars, description 1–170, full http(s) URLs.', 422);
  const d = p.data;
  try {
    await db.$transaction(async (tx) => {
      // Lock referenced media before the values are written (Phase 2 contract).
      await assertMediaReferenceable(tx, [d.defaultOgImage, d.organization.logo]);
      await tx.siteContent.upsert({
        where: { key: 'seo:global' },
        update: { value: d as Prisma.InputJsonValue },
        create: { key: 'seo:global', value: d as Prisma.InputJsonValue },
      });
    });
  } catch (e) {
    if (e instanceof MediaReferenceError) return err(e.message, 409);
    throw e;
  }
  publish();
  return NextResponse.json({ ok: true });
}
