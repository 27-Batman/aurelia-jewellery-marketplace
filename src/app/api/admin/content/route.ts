import { NextResponse } from 'next/server';
import type { Prisma } from '@prisma/client';
import { z } from 'zod';
import { db } from '@/lib/queries';
import { err, guard, isRes, publish } from '@/lib/admin-api';
import { assertMediaReferenceable, MediaReferenceError } from '@/lib/media-refs';

// Global CMS (Phase 2 Step 13): `about` is stored under the SiteContent key
// `page:about`; the homepage keys keep their flat names. Every field is
// optional so each section saves independently — only provided keys are
// written, never the others (a partial save cannot clobber sibling content).
const aboutSchema = z.object({
  eyebrow: z.string().trim().min(1).max(60),
  heading: z.string().trim().min(1).max(160),
  story: z.array(z.string().trim().min(1).max(1200)).min(1).max(8),
  features: z.array(z.object({
    title: z.string().trim().min(1).max(80),
    body: z.string().trim().min(1).max(500),
  })).min(1).max(8),
  metaTitle: z.string().trim().min(1).max(70),
  metaDescription: z.string().trim().min(1).max(170),
});

const schema = z.object({
  heroImage: z.string().trim().url().or(z.literal('')).optional(),
  partnerImage: z.string().trim().url().or(z.literal('')).optional(),
  reviews: z.array(z.object({
    name: z.string().trim().min(1).max(60), rating: z.number().int().min(1).max(5),
    text: z.string().trim().min(1).max(400), date: z.string().trim().max(30), shop: z.string().trim().max(80),
  })).max(12).optional(),
  about: aboutSchema.optional(),
});

// Super admin: save homepage images/testimonials and/or public page copy.
export async function PUT(req: Request) {
  const s = await guard('ADMIN'); if (isRes(s)) return s;
  const p = schema.safeParse(await req.json().catch(() => null));
  if (!p.success) return err('Image links must be full URLs, reviews need a name and text, and page copy needs every field filled.', 422);
  const d = p.data;
  if (d.heroImage === undefined && d.partnerImage === undefined && d.reviews === undefined && d.about === undefined) {
    return err('Nothing to save.', 422);
  }
  try {
    await db.$transaction(async (tx) => {
      // Lock any referenced media before the homepage values are written.
      await assertMediaReferenceable(tx, [d.heroImage, d.partnerImage]);
      const put = (key: string, value: Prisma.InputJsonValue) =>
        tx.siteContent.upsert({ where: { key }, update: { value }, create: { key, value } });
      if (d.heroImage !== undefined) await put('heroImage', d.heroImage);
      if (d.partnerImage !== undefined) await put('partnerImage', d.partnerImage);
      if (d.reviews !== undefined) await put('reviews', d.reviews);
      if (d.about !== undefined) await put('page:about', d.about);
    });
  } catch (e) {
    if (e instanceof MediaReferenceError) return err(e.message, 409);
    throw e;
  }
  publish();
  return NextResponse.json({ ok: true });
}
