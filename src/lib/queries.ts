import 'server-only';
import { PrismaClient, type Prisma } from '@prisma/client';
import { unstable_cache } from 'next/cache';
import { usingSampleData } from './db-url';
import {
  categories as sampleCategories,
  collections as sampleCollections,
  HERO_IMAGE,
  PARTNER_IMAGE,
  products as sampleProducts,
  reviewsHome,
  shops as sampleShops,
  SITE,
  type Category,
  type Product,
  type Review,
  type Shop,
} from './data';

const g = globalThis as unknown as { prisma?: PrismaClient };

/**
 * Use DATABASE_URL as supplied by default. When an application host cannot reach
 * Supabase's IPv6 direct endpoint, set SUPABASE_POOLER_HOST to the exact pooler
 * host from that project's dashboard. Standard PostgreSQL and pooler URLs already
 * work without any provider-specific rewriting.
 */
export function resolveDatabaseUrl(raw = process.env.DATABASE_URL): string | undefined {
  if (!raw) return raw;
  const poolerHost = process.env.SUPABASE_POOLER_HOST;
  if (!poolerHost || process.env.SUPABASE_DIRECT === '1') return raw;

  try {
    const u = new URL(raw);
    const project = u.hostname.match(/^db\.([a-z0-9]+)\.supabase\.co$/);
    if (!project) return raw;

    const username = decodeURIComponent(u.username);
    u.username = username.includes('.') ? username : `${username}.${project[1]}`;
    u.hostname = poolerHost;
    u.port = process.env.SUPABASE_POOLER_PORT ?? '6543';
    if (u.port === '6543') {
      u.searchParams.set('pgbouncer', 'true');
      if (!u.searchParams.has('connection_limit')) u.searchParams.set('connection_limit', '5');
    }
    return u.toString();
  } catch { return raw; }
}

const url = resolveDatabaseUrl();
// Interactive-transaction budgets: this environment reaches Postgres only via the
// Supabase session pooler (~sub-second RTT per round-trip). The default 2s/5s
// budgets let the reference-scan transactions (BEGIN + row lock + 6 scans + write
// + COMMIT ≈ 10 round-trips) expire deterministically (Prisma P2028), so raise
// the caps. Semantics, isolation and query behaviour are unchanged — only the
// time budget before Prisma aborts a transaction.
const TRANSACTION_OPTIONS = { maxWait: 10_000, timeout: 15_000 } as const;

export const db =
  g.prisma ??
  new PrismaClient({
    ...(url ? { datasources: { db: { url } } } : {}),
    transactionOptions: TRANSACTION_OPTIONS,
  });
if (process.env.NODE_ENV !== 'production') g.prisma = db;

const productInclude = { shop: { select: { slug: true, name: true, city: true } }, category: { select: { slug: true, name: true } } } satisfies Prisma.ProductInclude;
type ProductRow = Prisma.ProductGetPayload<{ include: typeof productInclude }>;

/** Genuine review aggregate for one product/shop (null = never rated → render nothing). */
export type RatingAggregate = { rating: number; count: number };

/**
 * One grouped pass over the Review table for the given ids — the single source behind
 * ALL five public rating surfaces (product cards, product page, shop cards, shop page,
 * homepage partners) and their JSON-LD. The seeded `rating`/`reviewCount` columns are
 * never read. Sample mode (no database) returns empty maps, so surfaces show no rating.
 *
 * STANDING CONTRACT: any future mutation of Review rows must call
 * `invalidateReviewDerived()` from `./cache-invalidation` afterwards (source-scanned by
 * scripts/checks-phase3.ts) so these aggregates stay fresh within the 60 s cache window.
 */
type RatingScope = { products?: string[]; shops?: string[] };
type GroupRow<K extends string> = Record<K, string | null> & { _count: { _all: number }; _avg: { rating: number | null } };

async function getRealRatingsRaw(scope: RatingScope): Promise<{ products: Map<string, RatingAggregate>; shops: Map<string, RatingAggregate> }> {
  const products = new Map<string, RatingAggregate>();
  const shops = new Map<string, RatingAggregate>();
  if (usingSampleData()) return { products, shops };
  const round = (v: number | null) => Math.round((v ?? 0) * 10) / 10;
  const [pg, sg] = await Promise.all([
    scope.products?.length
      ? db.review.groupBy({ by: ['productId'], where: { productId: { in: scope.products } }, _count: { _all: true }, _avg: { rating: true } })
      : Promise.resolve([] as GroupRow<'productId'>[]),
    scope.shops?.length
      ? db.review.groupBy({ by: ['shopId'], where: { shopId: { in: scope.shops } }, _count: { _all: true }, _avg: { rating: true } })
      : Promise.resolve([] as GroupRow<'shopId'>[]),
  ]);
  for (const g of pg) if (g.productId) products.set(g.productId, { rating: round(g._avg.rating), count: g._count._all });
  for (const g of sg) if (g.shopId) shops.set(g.shopId, { rating: round(g._avg.rating), count: g._count._all });
  return { products, shops };
}

const toProduct = (r: ProductRow, total: number, agg: RatingAggregate | null): Product => ({
  slug: r.slug, name: r.name, category: r.category.slug, categoryName: r.category.name,
  shop: r.shop.slug, shopName: r.shop.name, shopCity: r.shop.city,
  price: r.price, compareAt: r.compareAt ?? undefined, material: r.material as Product['material'], purity: r.purity,
  weight: Number(r.weightGrams), stone: r.stone ?? 'None', sizes: r.sizes, stock: r.stock, badge: r.badge ?? undefined,
  collection: r.collection ?? '', images: r.images, description: r.description,
  // Genuine-only: null until real reviews exist (seeded columns are never surfaced).
  rating: agg?.rating ?? null, reviewCount: agg?.count ?? null,
  popularity: r.popularity, order: total - r.sortOrder,
});

const visible = { published: true, shop: { status: 'APPROVED' as const } };

async function listProductsRaw(where: Prisma.ProductWhereInput = {}): Promise<Product[]> {
  if (usingSampleData()) {
    const category = where.category as { slug?: string | { equals?: string } } | undefined;
    const shop = where.shop as { slug?: string | { equals?: string } } | undefined;
    const categorySlug = typeof category?.slug === 'string' ? category.slug : category?.slug?.equals;
    const shopSlug = typeof shop?.slug === 'string' ? shop.slug : shop?.slug?.equals;
    const slug = typeof where.slug === 'string' ? where.slug : undefined;
    const slugs = typeof where.slug === 'object' && where.slug && 'in' in where.slug && Array.isArray(where.slug.in) ? where.slug.in : undefined;
    return sampleProducts.filter((product) =>
      (!categorySlug || product.category === categorySlug) &&
      (!shopSlug || product.shop === shopSlug) &&
      (!slug || product.slug === slug) &&
      (!slugs || slugs.includes(product.slug)),
    );
  }

  const [rows, total] = await Promise.all([
    db.product.findMany({ where: { ...visible, ...where }, include: productInclude, orderBy: { sortOrder: 'asc' } }),
    db.product.count(),
  ]);
  if (!rows.length) return [];
  const ratings = await getRealRatingsRaw({ products: rows.map((r) => r.id) });
  return rows.map((r) => toProduct(r, total, ratings.products.get(r.id) ?? null));
}

async function getProductRaw(slug: string) {
  if (usingSampleData()) return sampleProducts.find((product) => product.slug === slug) ?? null;

  const r = await db.product.findFirst({ where: { slug, ...visible }, include: productInclude });
  if (!r) return null;
  const [ratings, total] = await Promise.all([getRealRatingsRaw({ products: [r.id] }), db.product.count()]);
  return toProduct(r, total, ratings.products.get(r.id) ?? null);
}

export async function listProductsBySlugs(slugs: string[]) {
  return listProducts({ slug: { in: slugs } });
}

async function listCategoriesRaw(): Promise<Category[]> {
  if (usingSampleData()) return sampleCategories;

  const rows = await db.category.findMany({ orderBy: { sortOrder: 'asc' } });
  return rows.map((c) => ({ slug: c.slug, name: c.name, image: c.image ?? '', blurb: c.blurb ?? '' }));
}

export type CollectionCard = { slug: string; name: string; blurb: string; image: string };
async function listCollectionsRaw(): Promise<CollectionCard[]> {
  if (usingSampleData()) return sampleCollections;

  const rows = await db.collection.findMany({ orderBy: { sortOrder: 'asc' } });
  return rows.map((c) => ({ slug: c.slug, name: c.name, blurb: c.blurb ?? '', image: c.image ?? '' }));
}

export type HomeReview = { name: string; rating: number; text: string; date: string; shop: string };
export type HomeContent = { heroImage: string; partnerImage: string; reviews: HomeReview[] };

/** Home page content from the database, falling back to the built-in defaults until the admin edits it. */
async function getHomeContentRaw(): Promise<HomeContent> {
  if (usingSampleData()) return { heroImage: HERO_IMAGE, partnerImage: PARTNER_IMAGE, reviews: reviewsHome };

  const rows = await db.siteContent.findMany();
  const m = Object.fromEntries(rows.map((r) => [r.key, r.value]));
  return {
    heroImage: typeof m.heroImage === 'string' && m.heroImage ? m.heroImage : HERO_IMAGE,
    partnerImage: typeof m.partnerImage === 'string' && m.partnerImage ? m.partnerImage : PARTNER_IMAGE,
    reviews: Array.isArray(m.reviews) ? (m.reviews as HomeReview[]) : reviewsHome,
  };
}

type ShopRow = Prisma.ShopGetPayload<{ include: { _count: { select: { products: true } } } }>;
const toShop = (s: ShopRow, agg: RatingAggregate | null): Shop => ({
  slug: s.slug, name: s.name, tagline: s.tagline ?? '', city: s.city, district: s.district, address: s.address,
  phone: s.phone, email: s.email, hours: s.hours, about: s.about ?? '',
  // Genuine-only: null until real reviews exist (seeded columns are never surfaced).
  rating: agg?.rating ?? null, reviewCount: agg?.count ?? null,
  since: s.since, verified: s.verified, cover: s.coverUrl ?? '', categories: s.categorySlugs, collections: s.collections,
  policies: s.policies, reviews: (s.sampleReviews as Review[] | null) ?? [], productCount: s._count.products,
});

async function listShopsRaw(): Promise<Shop[]> {
  // Sample mode: the fixtures carry seeded rating numbers, but they are NEVER surfaced.
  if (usingSampleData()) return sampleShops.map((s) => ({ ...s, rating: null, reviewCount: null }));

  const rows = await db.shop.findMany({ where: { status: 'APPROVED' }, include: { _count: { select: { products: true } } }, orderBy: { name: 'asc' } });
  if (!rows.length) return [];
  const ratings = await getRealRatingsRaw({ shops: rows.map((s) => s.id) });
  return rows.map((s) => toShop(s, ratings.shops.get(s.id) ?? null));
}

async function getShopRaw(slug: string) {
  if (usingSampleData()) {
    const s = sampleShops.find((shop) => shop.slug === slug);
    return s ? { ...s, rating: null, reviewCount: null } : null;
  }

  const r = await db.shop.findFirst({ where: { slug, status: 'APPROVED' }, include: { _count: { select: { products: true } } } });
  if (!r) return null;
  const ratings = await getRealRatingsRaw({ shops: [r.id] });
  return toShop(r, ratings.shops.get(r.id) ?? null);
}

// Public catalogue reads are cached for 60 s and cleared instantly by publish() (tag "catalog")
// whenever a shop, product, category or page content changes. This keeps pages fast without stale edits.
const cached = <A extends unknown[], R>(fn: (...a: A) => Promise<R>, key: string) =>
  unstable_cache(fn, [key], { revalidate: 60, tags: ['catalog'] });
export const listProducts = cached(listProductsRaw, 'listProducts');
export const getProduct = cached(getProductRaw, 'getProduct');
export const listCategories = cached(listCategoriesRaw, 'listCategories');
export const listCollections = cached(listCollectionsRaw, 'listCollections');
export const getHomeContent = cached(getHomeContentRaw, 'getHomeContent');
export const listShops = cached(listShopsRaw, 'listShops');
export const getShop = cached(getShopRaw, 'getShop');

// Real customer reviews from the Review table. The seeded sample text (Shop.sampleReviews)
// is no longer rendered on any public page — sections simply hide while there are no reviews.
export type PublicReview = { id: string; rating: number; text: string; name: string; date: string };

async function listReviewsRaw(target: { productSlug?: string; shopSlug?: string }): Promise<PublicReview[]> {
  if (usingSampleData()) return [];
  const where = target.productSlug
    ? { product: { slug: target.productSlug } }
    : target.shopSlug
      ? { shop: { slug: target.shopSlug } }
      : null;
  if (!where) return [];
  const rows = await db.review.findMany({
    where,
    include: { user: { select: { name: true, email: true } } },
    orderBy: { createdAt: 'desc' },
    take: 10,
  });
  return rows.map((r) => ({
    id: r.id, rating: r.rating, text: r.text,
    name: r.user.name ?? r.user.email,
    date: r.createdAt.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }),
  }));
}
export const listReviews = cached(listReviewsRaw, 'listReviews');

/** Real review aggregate for structured data (Revision 3: AggregateRating may be
 *  emitted ONLY when REAL reviews exist — the seeded rating/reviewCount columns
 *  are display placeholders recomputed in Phase 5/6 and must never reach search
 *  engines). Returns null when there are no real reviews. Counted over ALL real
 *  rows (not the display list, which is capped at 10). */
async function reviewStatsRaw(target: { productSlug?: string; shopSlug?: string }): Promise<{ count: number; average: number } | null> {
  if (usingSampleData()) return null;
  const where = target.productSlug
    ? { product: { slug: target.productSlug } }
    : target.shopSlug
      ? { shop: { slug: target.shopSlug } }
      : null;
  if (!where) return null;
  const agg = await db.review.aggregate({ where, _count: { _all: true }, _avg: { rating: true } });
  if (!agg._count._all) return null;
  return { count: agg._count._all, average: Math.round((agg._avg.rating ?? 0) * 10) / 10 };
}
export const reviewStats = cached(reviewStatsRaw, 'reviewStats');

// ---------- Global CMS: public page copy (Revision 3 / Phase 2 Step 13) ----------
// Page content lives in SiteContent under `page:<route>` keys with the original
// hardcoded copy as in-code fallbacks, so an empty table renders exactly as
// before. Values are defensively re-checked on read: a hand-edited row can
// never break rendering (bad shapes fall back per-field to the defaults).

export type AboutFeature = { title: string; body: string };
export type AboutContent = {
  eyebrow: string;
  heading: string;
  story: string[]; // paragraphs, rendered in order
  features: AboutFeature[];
  metaTitle: string;
  metaDescription: string;
};

const ABOUT_DEFAULTS: AboutContent = {
  eyebrow: 'Our story',
  heading: 'One marketplace, many trusted jewellers.',
  story: [
    'Aurelia is a marketplace for jewellery shops and the people who love their work. Each shop is reviewed and verified before its products go live, so you can browse collections from across Nepal with confidence and compare prices side by side.',
    SITE.tagline,
  ],
  features: [
    { title: 'Verified shops', body: 'Business registration and PAN/VAT details are reviewed by our team before a shop is approved.' },
    { title: 'Insured delivery', body: 'Each shop dispatches its own orders with insured delivery. Multi-shop carts ship as separate parcels.' },
    { title: 'Exchange & care', body: 'Most pieces can be exchanged within 7 days when unworn. Shop-specific policies are shown on every storefront.' },
  ],
  metaTitle: 'About Aurelia',
  metaDescription: 'Aurelia connects trusted jewellery shops with customers across Nepal through one premium online marketplace.',
};

const isStr = (v: unknown, max: number): v is string => typeof v === 'string' && v.length > 0 && v.length <= max;

async function getAboutRaw(): Promise<AboutContent> {
  if (usingSampleData()) return ABOUT_DEFAULTS;
  const row = await db.siteContent.findUnique({ where: { key: 'page:about' } });
  const v = row?.value as Record<string, unknown> | null | undefined;
  if (!v || typeof v !== 'object' || Array.isArray(v)) return ABOUT_DEFAULTS;
  return {
    eyebrow: isStr(v.eyebrow, 60) ? v.eyebrow : ABOUT_DEFAULTS.eyebrow,
    heading: isStr(v.heading, 160) ? v.heading : ABOUT_DEFAULTS.heading,
    story: Array.isArray(v.story) && v.story.length > 0 && v.story.length <= 8 && v.story.every((p) => isStr(p, 1200))
      ? (v.story as string[])
      : ABOUT_DEFAULTS.story,
    features: Array.isArray(v.features) && v.features.length > 0 && v.features.length <= 8
      && v.features.every((f) => f && typeof f === 'object' && isStr((f as AboutFeature).title, 80) && isStr((f as AboutFeature).body, 500))
      ? (v.features as AboutFeature[])
      : ABOUT_DEFAULTS.features,
    metaTitle: isStr(v.metaTitle, 70) ? v.metaTitle : ABOUT_DEFAULTS.metaTitle,
    metaDescription: isStr(v.metaDescription, 170) ? v.metaDescription : ABOUT_DEFAULTS.metaDescription,
  };
}
export const getAbout = cached(getAboutRaw, 'getAbout');
