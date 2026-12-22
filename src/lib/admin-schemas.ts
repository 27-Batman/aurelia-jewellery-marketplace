import { z } from 'zod';

export const productSchema = z.object({
  name: z.string().trim().min(2).max(120),
  categorySlug: z.string().min(1),
  shopId: z.string().optional(),
  branchId: z.string().nullable().optional(),
  description: z.string().trim().min(5).max(4000),
  price: z.number().int().min(0),
  compareAt: z.number().int().min(0).nullable().optional(),
  material: z.string().trim().min(1),
  purity: z.string().trim().min(1),
  weightGrams: z.number().min(0),
  stone: z.string().trim().nullable().optional(),
  sizes: z.array(z.string().trim().min(1)).max(30).default([]),
  stock: z.number().int().min(0),
  collection: z.string().trim().nullable().optional(),
  images: z.array(z.string().trim().url()).max(10).default([]),
  badge: z.string().trim().max(30).nullable().optional(),
  published: z.boolean().default(true),
});

export const branchSchema = z.object({ name: z.string().trim().min(2).max(80), address: z.string().trim().min(3).max(200), city: z.string().trim().min(2).max(60), phone: z.string().trim().max(20).nullable().optional() });

export const taxonomySchema = z.object({
  name: z.string().trim().min(2).max(80),
  blurb: z.string().trim().max(300).nullable().optional(),
  image: z.string().trim().url().nullable().optional(),
  sortOrder: z.number().int().optional(),
});

// ---------- Phase 3 SEO ----------
// `''` (form-cleared) normalises to null so a blank field means "no value", never "".
const emptyToNull = <T extends z.ZodTypeAny>(inner: T) =>
  z.preprocess((v) => (v === '' || v === undefined ? null : v), inner.nullable());

const ROBOTS_ENUM = z.enum(['index,follow', 'noindex,follow', 'noindex,nofollow']);
const TWITTER_ENUM = z.enum(['summary_large_image', 'summary']);

/** `seo:global` (SiteContent row) — site-wide SEO defaults + marketplace identity. */
export const seoGlobalSchema = z.object({
  siteName: z.string().trim().min(1).max(60),
  defaultTitle: z.string().trim().min(1).max(70),
  titleSeparator: z.string().max(10),
  defaultDescription: z.string().trim().min(1).max(170),
  defaultOgImage: emptyToNull(z.string().trim().max(500).url()).default(null),
  defaultRobots: ROBOTS_ENUM,
  defaultTwitterCard: TWITTER_ENUM,
  baseUrl: emptyToNull(z.string().trim().max(300).url()).default(null),
  organization: z.object({
    legalName: z.string().trim().max(120).default(''),
    logo: emptyToNull(z.string().trim().max(500).url()).default(null),
    contactEmail: emptyToNull(z.string().trim().max(120).email()).default(null),
    contactPhone: emptyToNull(z.string().trim().max(30)).default(null),
    sameAs: z.array(z.string().trim().max(300).url()).max(10).default([]),
  }).default({}),
});

/** One SeoMeta page/entity override (PUT /api/admin/seo/meta). `clear` removes the row. */
export const seoOverrideSchema = z.object({
  key: z.string().trim().min(3).max(100),
  clear: z.boolean().optional().default(false),
  title: z.string().trim().max(70).nullable().optional(),
  description: z.string().trim().max(170).nullable().optional(),
  canonical: emptyToNull(z.string().trim().max(500)).optional(),
  robots: ROBOTS_ENUM.nullable().optional(),
  ogImage: emptyToNull(z.string().trim().max(500).url()).optional(),
  ogTitle: z.string().trim().max(100).nullable().optional(),
  ogDescription: z.string().trim().max(200).nullable().optional(),
});

// ---------- Subscriptions & entitlements ----------
// Annual billing is intentionally absent (deferred): payment periods are always
// single months (`coversMonths` is fixed to 1 at the service layer).

/** Vendor self-service actions (POST /api/vendor/subscription). */
export const vendorSubscriptionSchema = z.discriminatedUnion('action', [
  z.object({ action: z.literal('trial'), shopId: z.string().min(1).max(60) }),
  z.object({ action: z.literal('cancel'), shopId: z.string().min(1).max(60) }),
  z.object({ action: z.literal('choose_free'), shopId: z.string().min(1).max(60) }),
  z.object({
    action: z.literal('submit_payment'),
    shopId: z.string().min(1).max(60),
    planCode: z.string().trim().min(1).max(40),
    amount: z.number().int().positive(),
    reference: z.string().trim().max(120).nullable().optional(),
    note: z.string().trim().max(500).nullable().optional(),
    idempotencyKey: z.string().trim().min(8).max(64).optional(),
  }),
]);

/** Super Admin subscription actions (POST /api/admin/subscriptions/[shopId]). */
export const adminSubscriptionSchema = z.discriminatedUnion('action', [
  z.object({ action: z.literal('assign_plan'), planCode: z.string().trim().min(1).max(40), months: z.number().int().min(1).max(12).optional() }),
  z.object({ action: z.literal('suspend') }),
  z.object({ action: z.literal('unsuspend') }),
  z.object({ action: z.literal('verify_payment'), paymentId: z.string().min(1).max(60) }),
  z.object({ action: z.literal('reject_payment'), paymentId: z.string().min(1).max(60), reason: z.string().trim().max(300).optional() }),
  z.object({
    action: z.literal('set_override'),
    key: z.string().trim().min(3).max(60),
    enabled: z.boolean(),
    limitValue: z.number().int().min(0).nullable().optional(),
    expiresAt: z.string().datetime().nullable().optional(),
  }),
  z.object({ action: z.literal('clear_override'), key: z.string().trim().min(3).max(60) }),
]);

/** One plan's editable fields + full feature set (PUT /api/admin/plans). */
export const planUpdateSchema = z.object({
  code: z.string().trim().min(1).max(40),
  name: z.string().trim().min(1).max(60).optional(),
  description: z.string().trim().max(300).nullable().optional(),
  priceMonthly: z.number().int().min(0).max(100_000_000).optional(),
  active: z.boolean().optional(),
  sortOrder: z.number().int().min(0).max(999).optional(),
  features: z.array(z.object({
    key: z.string().trim().min(3).max(60),
    enabled: z.boolean(),
    limit: z.number().int().min(0).nullable(),
  })).min(1).max(50).optional(),
});
