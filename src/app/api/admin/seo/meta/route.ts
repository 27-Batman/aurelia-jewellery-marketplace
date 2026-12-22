import { NextResponse } from 'next/server';
import { db } from '@/lib/queries';
import { canManageShop } from '@/lib/auth';
import { err, guard, isRes, publish } from '@/lib/admin-api';
import { seoOverrideSchema } from '@/lib/admin-schemas';
import { getGlobalSeo, listSeoOverrides, seoFlags } from '@/lib/seo-store';
import { isSeoKey, parseSeoKey, validateCanonical } from '@/lib/seo';
import { assertMediaReferenceable, MediaReferenceError } from '@/lib/media-refs';
import { entitlementGate } from '@/lib/subscription';

/**
 * Phase 3: one SeoMeta page/entity override per key.
 *
 * PUT body: seoOverrideSchema — `clear: true` deletes the row, otherwise the provided
 * fields upsert. Validation order matters: key shape → auth scope → subscription
 * entitlement (vendor: seo.basic, plus seo.advanced for robots/canonical) →
 * canonical/robots rules → storage readiness (503 until docs/migrations/
 * PHASE_3_SEO_MIGRATION_REVIEW.sql is applied), so a bad request always fails
 * with a precise message even pre-migration.
 *
 * Auth: static/page/category keys are super admin; `shop:<slug>` and `product:<slug>`
 * are allowed for the shop's vendor via canManageShop() (slug → id resolved server-side).
 * GET reports readiness + the current override rows for the admin panel.
 */
export async function PUT(req: Request) {
  const s = await guard(); if (isRes(s)) return s;
  const p = seoOverrideSchema.safeParse(await req.json().catch(() => null));
  if (!p.success) return err('Check the SEO form — titles up to 70 chars, descriptions up to 170, robots must be one of the three options.', 422);
  const d = p.data;

  // 1. Key shape (allowlist) — unknown keys are never stored.
  const parsed = isSeoKey(d.key) ? parseSeoKey(d.key) : null;
  if (!parsed) return err('Unknown SEO key.', 422);

  // 2. Auth scope, resolved server-side from the key itself.
  let scopeShopId: string | null = null;
  if (parsed.kind === 'static') {
    if (s.role !== 'ADMIN') return err('Only a super admin can edit static page SEO.', 403);
  } else if (parsed.kind === 'category' || parsed.kind === 'collection') {
    if (s.role !== 'ADMIN') return err('Only a super admin can edit category and collection SEO.', 403);
  } else if (parsed.kind === 'shop') {
    const shop = await db.shop.findUnique({ where: { slug: parsed.slug }, select: { id: true } });
    if (!shop) return err('No shop with that address.', 404);
    if (s.role !== 'ADMIN' && !canManageShop(s, shop.id)) return err('This is not your shop.', 403);
    scopeShopId = shop.id;
  } else if (parsed.kind === 'product') {
    const product = await db.product.findUnique({ where: { slug: parsed.slug }, select: { shopId: true } });
    if (!product) return err('No product with that address.', 404);
    if (s.role !== 'ADMIN' && !canManageShop(s, product.shopId)) return err('This product belongs to another shop.', 403);
    scopeShopId = product.shopId;
  }

  // 2.5 Subscription entitlement (vendor scope only — Super Admin bypasses; the
  //     gate passes through before PHASE_3A is applied). seo.basic covers title/
  //     description/OG editing; robots + canonical are seo.advanced fields.
  if (s.role === 'VENDOR' && scopeShopId) {
    const basic = await entitlementGate(s, scopeShopId, 'seo.basic');
    if (!basic.ok) return err(basic.message, basic.status);
    const touchesAdvanced = (d.robots !== null && d.robots !== undefined) || (d.canonical !== null && d.canonical !== undefined);
    if (touchesAdvanced) {
      const advanced = await entitlementGate(s, scopeShopId, 'seo.advanced');
      if (!advanced.ok) return err(advanced.message, advanced.status);
    }
  }

  // 3. Canonical validation BEFORE the readiness check (plan rule): leading '/',
  // no '//', prod HTTPS, no credentials/fragment; cross-host is a warning only.
  if (d.canonical !== null && d.canonical !== undefined) {
    const global = await getGlobalSeo();
    const v = validateCanonical(d.canonical, { production: process.env.NODE_ENV === 'production', baseUrl: global.baseUrl ?? undefined });
    if (!v.ok) return err(v.errors.join(' '), 422);
  }

  // 4. Storage readiness — the SeoMeta table arrives with the Phase 3 migration.
  const flags = await seoFlags();
  if (!flags.seoMeta) {
    return err('Page SEO overrides are not available until the Phase 3 migration is applied (docs/migrations/PHASE_3_SEO_MIGRATION_REVIEW.sql).', 503);
  }

  try {
    if (d.clear) {
      await db.seoMeta.deleteMany({ where: { key: d.key } });
    } else {
      const row = {
        title: d.title ?? null,
        description: d.description ?? null,
        canonical: d.canonical ?? null,
        robots: d.robots ?? null,
        ogImage: d.ogImage ?? null,
        ogTitle: d.ogTitle ?? null,
        ogDescription: d.ogDescription ?? null,
      };
      await db.$transaction(async (tx) => {
        await assertMediaReferenceable(tx, [d.ogImage ?? null]);
        await tx.seoMeta.upsert({ where: { key: d.key }, update: row, create: { key: d.key, ...row } });
      });
    }
  } catch (e) {
    if (e instanceof MediaReferenceError) return err(e.message, 409);
    throw e;
  }
  publish();
  return NextResponse.json({ ok: true, cleared: d.clear });
}

/** Readiness + current rows (fresh, uncached — the panel renders from this). */
export async function GET() {
  const s = await guard(); if (isRes(s)) return s;
  return NextResponse.json(await listSeoOverrides());
}
