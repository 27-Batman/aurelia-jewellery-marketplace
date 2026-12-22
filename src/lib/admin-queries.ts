import 'server-only';
import { db, getAbout, getHomeContent, type AboutContent, type HomeContent } from './queries';
import type { Staff } from './auth';
import type { SeoGlobal, SeoOverride } from './seo';
import { getGlobalSeo, listSeoOverrides } from './seo-store';
import { COLLECTED_NOTE, GMV_EXCLUDED, LOW_STOCK_THRESHOLD, STATS_WINDOW_DAYS } from './metrics';
import {
  getEffectiveSubscription,
  listPlansConfig,
  subscriptionFlags,
  type EffectiveSubscription,
  type EventView,
  type PaymentView,
  type PlanConfig,
} from './subscription';

export { COLLECTED_NOTE, GMV_EXCLUDED, LOW_STOCK_THRESHOLD, STATS_WINDOW_DAYS };

export type AShop = {
  id: string; slug: string; name: string; tagline: string; about: string; address: string; city: string; district: string;
  phone: string; email: string; hours: string[]; policies: string[]; coverUrl: string; status: string; verified: boolean;
  managerEmail: string; productCount: number;
};
export type ABranch = { id: string; shopId: string; name: string; address: string; city: string; phone: string };
export type AProduct = {
  id: string; slug: string; name: string; shopId: string; shopName: string; categorySlug: string; categoryName: string;
  description: string; price: number; compareAt: number | null; material: string; purity: string; weightGrams: number;
  branchId: string; branchName: string; stone: string; sizes: string[]; stock: number; collection: string; images: string[]; badge: string; published: boolean;
};
export type AOrder = {
  id: string; number: string; date: string; status: string; payment: string; customer: string; phone: string; city: string;
  total: number; items: { name: string; qty: number; price: number; shopName: string; branchName: string; status: string }[];
};
export type ATax = { id: string; slug: string; name: string; blurb: string; image: string; count?: number };

/** Phase 3 SEO block for the dashboards: readiness flag, seo:global values, SeoMeta rows. */
export type ASeo = {
  /** SeoMeta table exists (migration applied + server restarted) → overrides editable. */
  ready: boolean;
  global: SeoGlobal;
  overrides: SeoOverride[];
};
export type AMedia = {
  id: string; url: string | null; filename: string; mime: string; bytes: number;
  width: number | null; height: number | null; alt: string | null; shopId: string | null; createdAt: string;
};
export type AApp = {
  id: string; shopName: string; ownerName: string; email: string; phone: string; city: string; registration: string; date: string;
  status: string;
  files: { logo?: string; cover?: string; documents?: string[] } | null;
  /** Real uploaded application documents (private bucket, admin download proxy). */
  docs: { id: string; filename: string; role: string; bytes: number }[];
};

/** Metric constants (GMV rule, window, low-stock threshold, collected-payments note)
 *  live in `./metrics` and are re-exported here for server-side consumers. */

// ---------- Subscriptions & entitlements (Phase: subscriptions) ----------

export type ASubscriptionRow = {
  shopId: string;
  shopName: string;
  planCode: string;
  planName: string;
  status: string;
  priceMonthly: number;
  periodEnd: string | null;
  graceEnd: string | null;
  cancelAtPeriodEnd: boolean;
  trialUsed: boolean;
  /** true → no Subscription row yet (implicit Free). */
  virtual: boolean;
};
export type APaymentRow = PaymentView & { shopId: string; shopName: string };
export type AEventRow = EventView & { shopId: string; shopName: string };

export type ASubscriptionBlock = {
  /** false → subscription tables absent (pre-PHASE_3A): panels show a readiness banner. */
  available: boolean;
  plans: PlanConfig[];
  /** Vendor: effective subscription of the SELECTED shop (null for admins). */
  effective: EffectiveSubscription | null;
  /** Vendor: usage of the selected shop's limits (null for admins). */
  usage: { publishedProducts: number; mediaBytes: number } | null;
  /** Admin: every shop; vendor: their own shops. */
  rows: ASubscriptionRow[];
  /** Admin: recent payments platform-wide; vendor: the selected shop's. */
  payments: APaymentRow[];
  /** Admin: recent audit events platform-wide; vendor: the selected shop's. */
  events: AEventRow[];
};

export type AStats = {
  windowDays: number;
  gmvAllTime: number;
  gmvWindow: number;
  ordersTotal: number;
  ordersWindow: number;
  byStatus: { status: string; count: number }[];
  perDay: { date: string; count: number }[];
  topProducts: { name: string; qty: number }[];
  products: { total: number; published: number; lowStock: number };
  shops: { total: number; approved: number; pending: number; suspended: number; rejected: number };
  vendors: number | null;
  applications: { pending: number; total: number } | null;
  reviews: number;
  collected: string;
};

export type AAdminData = {
  shops: AShop[]; branches: ABranch[]; products: AProduct[]; orders: AOrder[]; categories: ATax[]; collections: ATax[]; applications: AApp[];
  home: HomeContent; about: AboutContent; rates: Record<string, Record<string, number>>; reviews: { id: string; rating: number; text: string; who: string; target: string }[];
  stats: AStats;
  /** Phase 3 SEO (seo:global + SeoMeta readiness/rows) — global editing is admin-only in the UI. */
  seo: ASeo;
  /** ACTIVE public-media rows (admin: all; vendor: own shops) — the media library display list. */
  media: AMedia[];
  /** Subscription & entitlements: plans, effective state, payments and audit events (scoped). */
  subscription: ASubscriptionBlock;
  /** Server-validated shop selection for vendors (null for admins / vendors without shops). */
  selectedShopId: string | null;
};

const dayKey = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

/** Midnight at the start of the shared stats window (STATS_WINDOW_DAYS back, today included). */
function windowStart(): Date {
  const d = new Date();
  d.setHours(0, 0, 0, 0);
  d.setDate(d.getDate() - (STATS_WINDOW_DAYS - 1));
  return d;
}

/**
 * Full-dataset analytics — computed with aggregate/groupBy/count queries over the WHOLE
 * table (never from the 200-row display list). All numbers come straight from the database;
 * nothing is estimated, and collected-revenue is a text note, never a figure.
 */
async function computeStats(s: Staff, admin: boolean, selected: string | null): Promise<AStats> {
  const cutoff = windowStart();
  const notIn = { notIn: GMV_EXCLUDED };
  const inWindow = { gte: cutoff };
  const selIds = selected ? [selected] : [];
  const orderScope = admin ? {} : { items: { some: { shopId: { in: selIds } } } };
  const itemScope = admin ? {} : { shopId: { in: selIds } };
  const shopScope = admin ? {} : { id: { in: s.shopIds } };
  const prodScope = admin ? {} : { shopId: { in: selIds } };

  // Two Promise.all batches (<= 10 slots each) so every slot keeps its precise type —
  // a single 17-slot call falls back to a union element type and loses select shapes.
  const [batchA, batchB] = await Promise.all([
    Promise.all([
      // Status breakdown: groupBy for admin (no relation filter needed); status-only scan for
      // the vendor's own orders (bounded by that shop's volume).
      admin
        ? db.order.groupBy({ by: ['status'], _count: { _all: true } })
        : Promise.resolve(null as { status: string; _count: { _all: number } }[] | null),
      admin
        ? Promise.resolve(null as { status: string }[] | null)
        : db.order.findMany({ where: orderScope, select: { status: true } }),
      admin ? db.order.count() : db.order.count({ where: orderScope }),
      admin ? db.order.aggregate({ where: { status: notIn }, _sum: { total: true } }) : Promise.resolve(null),
      admin ? db.order.aggregate({ where: { status: notIn, createdAt: inWindow }, _sum: { total: true } }) : Promise.resolve(null),
      admin
        ? Promise.resolve(null as { price: number; qty: number }[] | null)
        : db.orderItem.findMany({ where: { ...itemScope, status: notIn, order: { status: notIn } }, select: { price: true, qty: true } }),
      admin
        ? Promise.resolve(null as { price: number; qty: number }[] | null)
        : db.orderItem.findMany({ where: { ...itemScope, status: notIn, order: { status: notIn, createdAt: inWindow } }, select: { price: true, qty: true } }),
      // Orders in window: ALL statuses, so the tile agrees with byStatus and perDay.
      // Only the GMV figures filter by status.
      db.order.count({ where: { createdAt: inWindow, ...orderScope } }),
      db.order.findMany({ where: { createdAt: inWindow, ...orderScope }, select: { createdAt: true } }),
      db.orderItem.findMany({
        where: { status: notIn, order: { status: notIn, createdAt: inWindow }, ...itemScope },
        select: { qty: true, product: { select: { name: true } } },
      }),
    ]),
    Promise.all([
      db.product.count({ where: prodScope }),
      db.product.count({ where: { ...prodScope, published: true } }),
      db.product.count({ where: { ...prodScope, stock: { lte: LOW_STOCK_THRESHOLD } } }),
      db.shop.groupBy({ by: ['status'], _count: { _all: true }, where: shopScope }),
      admin ? db.user.count({ where: { role: 'VENDOR' } }) : Promise.resolve(null),
      admin ? db.shopApplication.groupBy({ by: ['status'], _count: { _all: true }, where: { submittedAt: { not: null } } }) : Promise.resolve(null),
      db.review.count({ where: admin ? {} : { shopId: { in: selIds } } }),
    ]),
  ]);
  const [
    byStatusGroups, vendorOrderRows, orderTotal, gmvAllAgg, gmvWinAgg, vendorGmvAllRows, vendorGmvWinRows, windowOrderCount,
    dayRows, topRows,
  ] = batchA;
  const [prodTotal, prodPublished, prodLow, shopGroups, vendorCount, appGroups, reviewTotal] = batchB;

  // --- Order value (GMV): admin = sum of order totals; vendor = their own line items ---
  const sumItems = (rows: { price: number; qty: number }[] | null) => (rows ?? []).reduce((n, r) => n + r.price * r.qty, 0);
  const gmvAllTime = admin ? (gmvAllAgg?._sum?.total ?? 0) : sumItems(vendorGmvAllRows);
  const gmvWindow = admin ? (gmvWinAgg?._sum?.total ?? 0) : sumItems(vendorGmvWinRows);
  const ordersWindow = windowOrderCount;

  const byStatusMap = new Map<string, number>();
  if (byStatusGroups) for (const g of byStatusGroups) byStatusMap.set(g.status, g._count._all);
  else for (const r of vendorOrderRows ?? []) byStatusMap.set(r.status, (byStatusMap.get(r.status) ?? 0) + 1);

  // Zero-filled daily buckets over exactly the shared window (server-local dates).
  const perDay: { date: string; count: number }[] = [];
  const counts = new Map<string, number>();
  for (const r of dayRows) { const k = dayKey(r.createdAt); counts.set(k, (counts.get(k) ?? 0) + 1); }
  for (let i = 0; i < STATS_WINDOW_DAYS; i++) {
    const d = new Date(cutoff);
    d.setDate(cutoff.getDate() + i);
    const k = dayKey(d);
    perDay.push({ date: k, count: counts.get(k) ?? 0 });
  }

  const topMap = new Map<string, { name: string; qty: number }>();
  for (const r of topRows) {
    const cur = topMap.get(r.product.name) ?? { name: r.product.name, qty: 0 };
    cur.qty += r.qty;
    topMap.set(r.product.name, cur);
  }
  const topProducts = [...topMap.values()].sort((a, b) => b.qty - a.qty).slice(0, 5);

  const shopCount = (status: string) => shopGroups.find((g) => g.status === status)?._count._all ?? 0;
  const appCount = (status: string) => appGroups?.find((g) => g.status === status)?._count._all ?? 0;

  return {
    windowDays: STATS_WINDOW_DAYS,
    gmvAllTime,
    gmvWindow,
    ordersTotal: orderTotal,
    ordersWindow,
    byStatus: [...byStatusMap.entries()].map(([status, count]) => ({ status, count })).sort((a, b) => b.count - a.count),
    perDay,
    topProducts,
    products: { total: prodTotal, published: prodPublished, lowStock: prodLow },
    shops: {
      total: shopGroups.reduce((n, g) => n + g._count._all, 0),
      approved: shopCount('APPROVED'), pending: shopCount('PENDING'), suspended: shopCount('SUSPENDED'), rejected: shopCount('REJECTED'),
    },
    vendors: vendorCount,
    applications: admin ? { pending: appCount('PENDING'), total: (appGroups ?? []).reduce((n, g) => n + g._count._all, 0) } : null,
    reviews: reviewTotal,
    collected: COLLECTED_NOTE,
  };
}

/**
 * Subscription block for the dashboards — always server-scoped: the vendor gets
 * their SELECTED shop's effective state + usage + that shop's payments/events;
 * the admin gets every shop's row plus platform-wide payments and audit events.
 * Pre-PHASE_3A (tables absent) → an empty, `available: false` block: identical
 * behaviour today, readiness banner in the UI.
 */
async function loadSubscriptionBlock(s: Staff, admin: boolean, selected: string | null, products: { shopId: string; published: boolean }[]): Promise<ASubscriptionBlock> {
  const flags = await subscriptionFlags();
  if (!flags.tables) return { available: false, plans: [], effective: null, usage: null, rows: [], payments: [], events: [] };

  const { plans } = await listPlansConfig();
  const [shopRows, paymentQ, eventQ, effective, mediaBytes] = await Promise.all([
    db.shop.findMany({
      where: admin ? {} : { id: { in: s.shopIds } },
      select: {
        id: true,
        name: true,
        subscription: { include: { plan: { select: { code: true, name: true, priceMonthly: true } } } },
      },
      orderBy: { name: 'asc' },
    }),
    db.subscriptionPayment.findMany({
      where: admin ? {} : { shopId: selected ?? '__none__' },
      include: { plan: { select: { code: true, name: true } }, shop: { select: { name: true } } },
      orderBy: { createdAt: 'desc' },
      take: 100,
    }),
    db.subscriptionEvent.findMany({
      where: admin ? {} : { shopId: selected ?? '__none__' },
      include: { shop: { select: { name: true } } },
      orderBy: { createdAt: 'desc' },
      take: 100,
    }),
    !admin && selected ? getEffectiveSubscription(selected, { trialEligibility: true }) : Promise.resolve(null),
    !admin && selected
      ? db.mediaAsset.aggregate({ where: { shopId: selected, bucket: 'media', status: { not: 'DELETED' } }, _sum: { bytes: true } })
      : Promise.resolve(null),
  ]);

  return {
    available: true,
    plans,
    effective,
    usage: selected && !admin
      ? {
          publishedProducts: products.filter((p) => p.shopId === selected && p.published).length,
          mediaBytes: mediaBytes?._sum.bytes ?? 0,
        }
      : null,
    rows: shopRows.map((sh) => ({
      shopId: sh.id,
      shopName: sh.name,
      planCode: sh.subscription?.plan.code ?? 'free',
      planName: sh.subscription?.plan.name ?? 'Free',
      status: sh.subscription?.status ?? 'ACTIVE',
      priceMonthly: sh.subscription?.plan.priceMonthly ?? 0,
      periodEnd: sh.subscription?.periodEnd?.toISOString() ?? null,
      graceEnd: sh.subscription?.graceEnd?.toISOString() ?? null,
      cancelAtPeriodEnd: sh.subscription?.cancelAtPeriodEnd ?? false,
      trialUsed: sh.subscription?.trialUsed ?? false,
      virtual: !sh.subscription,
    })),
    payments: paymentQ.map((p) => ({
      id: p.id,
      shopId: p.shopId,
      shopName: p.shop.name,
      planCode: p.plan.code,
      planName: p.plan.name,
      amount: p.amount,
      currency: p.currency,
      provider: p.provider,
      reference: p.reference,
      status: p.status,
      note: p.note,
      createdAt: p.createdAt.toISOString(),
      verifiedAt: p.verifiedAt ? p.verifiedAt.toISOString() : null,
    })),
    events: eventQ.map((e) => ({
      id: e.id,
      shopId: e.shopId,
      shopName: e.shop.name,
      type: e.type,
      actor: e.actor,
      detail: e.detail === null ? null : JSON.stringify(e.detail),
      createdAt: e.createdAt.toISOString(),
    })),
  };
}

/**
 * Everything the dashboards need, already limited to what this staff member may see.
 *
 * For a VENDOR, `opts.shopId` selects which of THEIR shops to scope to. It is validated
 * against `staff.shopIds` here, server-side: a manipulated value falls back to their first
 * shop, and an empty id list matches nothing — client-side filtering is never the access
 * control. The returned `shops` list stays complete (it feeds the shop selector).
 *
 * `orders` below is the 200-row DISPLAY list only; every metric comes from `stats`, which
 * aggregates the whole table.
 */
export async function loadAdminData(s: Staff, opts?: { shopId?: string }): Promise<AAdminData> {
  const admin = s.role === 'ADMIN';
  const selected = admin ? null : opts?.shopId && s.shopIds.includes(opts.shopId) ? opts.shopId : s.shopIds[0] ?? null;
  const selIds = selected ? [selected] : [];
  const shopWhere = admin ? {} : { id: { in: s.shopIds } };
  // Media library display list (started early so it runs alongside the batch
  // below; kept out of the 10-slot Promise.all to preserve precise slot types).
  const mediaQ = db.mediaAsset.findMany({
    where: { bucket: 'media', status: 'ACTIVE', ...(admin ? {} : { shopId: { in: s.shopIds } }) },
    orderBy: { createdAt: 'desc' },
    take: 200,
  });
  const [shops, branches, products, orders, categories, collections, apps, rates, reviews, stats] = await Promise.all([
    db.shop.findMany({ where: shopWhere, include: { owner: { select: { email: true } }, _count: { select: { products: true } } }, orderBy: { name: 'asc' } }),
    db.branch.findMany({ where: admin ? {} : { shopId: { in: selIds } }, orderBy: { createdAt: 'asc' } }),
    db.product.findMany({ where: admin ? {} : { shopId: { in: selIds } }, include: { branch: { select: { name: true } }, shop: { select: { name: true } }, category: { select: { slug: true, name: true } } }, orderBy: { sortOrder: 'asc' } }),
    db.order.findMany({
      where: admin ? {} : { items: { some: { shopId: { in: selIds } } } },
      include: { items: { where: admin ? {} : { shopId: { in: selIds } }, include: { branch: { select: { name: true } }, product: { select: { name: true } }, shop: { select: { name: true } } } } },
      orderBy: { createdAt: 'desc' }, take: 200,
    }),
    db.category.findMany({ orderBy: { sortOrder: 'asc' }, include: { _count: { select: { products: true } } } }),
    db.collection.findMany({ orderBy: { sortOrder: 'asc' } }),
    // Drafts (submittedAt NULL) are invisible to the admin queue until finalized.
    // Real uploaded documents ride along so the panel can offer admin-only downloads.
    admin ? db.shopApplication.findMany({
      where: { submittedAt: { not: null } },
      include: { assets: { where: { bucket: 'documents', status: 'ACTIVE' }, select: { id: true, filename: true, role: true, bytes: true }, orderBy: { createdAt: 'asc' } } },
      orderBy: { createdAt: 'desc' }, take: 100,
    }) : Promise.resolve([]),
    db.metalRate.findMany({ where: admin ? {} : { shopId: { in: selIds } } }),
    db.review.findMany({ where: admin ? {} : { shopId: { in: selIds } }, include: { user: { select: { name: true, email: true } }, shop: { select: { name: true } }, product: { select: { name: true } } }, orderBy: { createdAt: 'desc' }, take: 100 }),
    computeStats(s, admin, selected),
  ]);
  const rateMap: AAdminData['rates'] = {};
  for (const r of rates) (rateMap[r.shopId] ??= {})[r.metal] = r.perGram;
  // Phase 3 SEO: seo:global (cached, `catalog` tag) + fresh SeoMeta rows/readiness.
  // Vendors only receive rows for keys they could edit anyway (own shops + the
  // selected shop's products) — server-side scoping, the same rule every other
  // vendor list follows; the panel's client filter is defence in depth only.
  const [seoGlobal, seoList] = await Promise.all([getGlobalSeo(), listSeoOverrides()]);
  const ownShopSlugs = new Set(shops.map((x) => x.slug));
  const ownProductSlugs = new Set(products.map((x) => x.slug));
  const seoOverrides = admin ? seoList.overrides : seoList.overrides.filter((o) => {
    const i = o.key.indexOf(':');
    const kind = i < 0 ? '' : o.key.slice(0, i);
    const slug = i < 0 ? '' : o.key.slice(i + 1);
    return (kind === 'shop' && ownShopSlugs.has(slug)) || (kind === 'product' && ownProductSlugs.has(slug));
  });
  return {
    shops: shops.map((x) => ({
      id: x.id, slug: x.slug, name: x.name, tagline: x.tagline ?? '', about: x.about ?? '', address: x.address, city: x.city, district: x.district,
      phone: x.phone, email: x.email, hours: x.hours, policies: x.policies, coverUrl: x.coverUrl ?? '', status: x.status, verified: x.verified,
      managerEmail: x.owner.email, productCount: x._count.products,
    })),
    branches: branches.map((b) => ({ id: b.id, shopId: b.shopId, name: b.name, address: b.address, city: b.city, phone: b.phone ?? '' })),
    products: products.map((p) => ({
      id: p.id, slug: p.slug, name: p.name, shopId: p.shopId, shopName: p.shop.name, categorySlug: p.category.slug, categoryName: p.category.name,
      description: p.description, price: p.price, compareAt: p.compareAt, material: p.material, purity: p.purity, weightGrams: Number(p.weightGrams),
      branchId: p.branchId ?? '', branchName: p.branch?.name ?? '', stone: p.stone ?? '', sizes: p.sizes, stock: p.stock, collection: p.collection ?? '', images: p.images, badge: p.badge ?? '', published: p.published,
    })),
    orders: orders.map((o) => {
      const a = o.address as { name?: string; phone?: string; city?: string };
      const items = o.items.map((i) => ({ name: i.product.name, qty: i.qty, price: i.price, shopName: i.shop.name, branchName: i.branch?.name ?? '', status: i.status }));
      return { id: o.id, number: o.number, date: o.createdAt.toISOString(), status: admin ? o.status : (items[0]?.status ?? o.status), payment: o.payment, customer: a.name ?? '', phone: a.phone ?? '', city: a.city ?? '', total: admin ? o.total : items.reduce((n, i) => n + i.qty * i.price, 0), items };
    }),
    categories: categories.map((c) => ({ id: c.id, slug: c.slug, name: c.name, blurb: c.blurb ?? '', image: c.image ?? '', count: c._count.products })),
    collections: collections.map((c) => ({ id: c.id, slug: c.slug, name: c.name, blurb: c.blurb ?? '', image: c.image ?? '' })),
    applications: apps.map((a) => ({
      id: a.id, shopName: a.shopName, ownerName: a.ownerName, email: a.email, phone: a.phone, city: a.city,
      registration: a.registration, date: a.createdAt.toISOString(), status: a.status,
      files: (a.files as { logo?: string; cover?: string; documents?: string[] } | null) ?? null,
      docs: a.assets.map((d) => ({ id: d.id, filename: d.filename, role: d.role ?? 'document', bytes: d.bytes })),
    })),
    home: await getHomeContent(),
    about: await getAbout(),
    rates: rateMap,
    reviews: reviews.map((r) => ({ id: r.id, rating: r.rating, text: r.text, who: r.user.name ?? r.user.email, target: r.product?.name ?? r.shop?.name ?? '' })),
    media: (await mediaQ).map((m) => ({
      id: m.id, url: m.url, filename: m.filename, mime: m.mime, bytes: m.bytes,
      width: m.width, height: m.height, alt: m.alt, shopId: m.shopId, createdAt: m.createdAt.toISOString(),
    })),
    stats,
    seo: { ready: seoList.ready, global: seoGlobal, overrides: seoOverrides },
    subscription: await loadSubscriptionBlock(s, admin, selected, products),
    selectedShopId: selected,
  };
}
