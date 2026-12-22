/**
 * Phase 3 SEO storage layer (server-only): capability flags, `seo:global` reads and
 * SeoMeta override reads.
 *
 * MIGRATION-DEPENDENT: docs/migrations/PHASE_3_SEO_MIGRATION_REVIEW.sql has NOT been
 * executed, so the SeoMeta table and the entity `updatedAt` columns do not exist yet.
 * `seoFlags()` probes the live schema once per server process; every SeoMeta query is
 * gated behind it, which keeps the whole app running identically before the migration.
 * After applying the migration, RESTART the Next server so the memoized flags re-probe.
 */
import 'server-only';
import { unstable_cache } from 'next/cache';
import { Prisma } from '@prisma/client';
import { db } from './queries';
import { usingSampleData } from './db-url';
import {
  SEO_GLOBAL_DEFAULT,
  type PageAuto,
  type SeoGlobal,
  type SeoOverride,
  resolveSeo,
  resolveSiteBase,
} from './seo';
import type { Metadata } from 'next';

export type SeoStamp = 'updatedAt' | 'createdAt';
export type SeoTable = 'Product' | 'Shop' | 'Category' | 'Collection';

export type SeoFlags = {
  /** SeoMeta table exists → page-override reads/writes are available. */
  seoMeta: boolean;
  /**
   * Which truthful timestamp column each sitemap entity table actually has.
   * The live schema predates the plan: Product/Shop have `createdAt`, Category
   * and Collection have neither column yet, and `updatedAt` arrives only with
   * the Phase 3 migration. `undefined` → no truthful date exists → the sitemap
   * entry carries no lastmod (never an invented one).
   */
  stamps: Partial<Record<SeoTable, SeoStamp>>;
};

let flagsMemo: SeoFlags | null = null;

/** One information_schema probe per server process (memoized for the process lifetime). */
export async function seoFlags(): Promise<SeoFlags> {
  if (flagsMemo) return flagsMemo;
  if (usingSampleData()) {
    flagsMemo = { seoMeta: false, stamps: {} };
    return flagsMemo;
  }
  try {
    const rows = await db.$queryRaw<{ table_name: string; column_name: string }[]>`
      SELECT table_name, column_name FROM information_schema.columns
      WHERE table_schema = 'public'
        AND ((table_name = 'SeoMeta' AND column_name = 'key')
          OR (table_name IN ('Product', 'Shop', 'Category', 'Collection') AND column_name IN ('updatedAt', 'createdAt')))`;
    const flags: SeoFlags = { seoMeta: false, stamps: {} };
    for (const r of rows) {
      if (r.table_name === 'SeoMeta') { flags.seoMeta = true; continue; }
      const t = r.table_name as SeoTable;
      // `updatedAt` wins over `createdAt` when both exist (it is the fresher truth).
      if (r.column_name === 'updatedAt') flags.stamps[t] = 'updatedAt';
      else if (!flags.stamps[t]) flags.stamps[t] = 'createdAt';
    }
    flagsMemo = flags;
  } catch {
    flagsMemo = { seoMeta: false, stamps: {} };
  }
  return flagsMemo;
}

// ---------------------------------------------------------------- seo:global

const str = (v: unknown, max: number, fallback: string): string =>
  typeof v === 'string' && v.length > 0 && v.length <= max ? v : fallback;
const nullableStr = (v: unknown, max: number): string | null =>
  typeof v === 'string' && v.length > 0 && v.length <= max ? v : null;
const urlOrNull = (v: unknown, max = 500): string | null => {
  if (typeof v !== 'string' || !v || v.length > max) return null;
  try { return new URL(v).toString(); } catch { return null; }
};

/**
 * `seo:global` from SiteContent with per-field defensive re-validation (a hand-edited
 * row can never break rendering — each bad field falls back to the layout default).
 * Cached with the `catalog` tag so admin saves show up immediately after publish().
 */
async function getGlobalSeoRaw(): Promise<SeoGlobal> {
  if (usingSampleData()) return SEO_GLOBAL_DEFAULT;
  const row = await db.siteContent.findUnique({ where: { key: 'seo:global' } });
  const v = row?.value as Record<string, unknown> | null | undefined;
  if (!v || typeof v !== 'object' || Array.isArray(v)) return SEO_GLOBAL_DEFAULT;
  const org = (typeof v.organization === 'object' && v.organization !== null && !Array.isArray(v.organization)
    ? v.organization
    : {}) as Record<string, unknown>;
  const sameAs = Array.isArray(org.sameAs)
    ? org.sameAs.filter((u): u is string => typeof u === 'string' && !!urlOrNull(u, 300)).slice(0, 10)
    : [];
  const separator = typeof v.titleSeparator === 'string' && v.titleSeparator.length <= 10 ? v.titleSeparator : SEO_GLOBAL_DEFAULT.titleSeparator;
  const twitter = v.defaultTwitterCard === 'summary' ? 'summary' as const : 'summary_large_image' as const;
  return {
    siteName: str(v.siteName, 60, SEO_GLOBAL_DEFAULT.siteName),
    defaultTitle: str(v.defaultTitle, 70, SEO_GLOBAL_DEFAULT.defaultTitle),
    titleSeparator: separator,
    defaultDescription: str(v.defaultDescription, 170, SEO_GLOBAL_DEFAULT.defaultDescription),
    defaultOgImage: urlOrNull(v.defaultOgImage),
    defaultRobots: v.defaultRobots === 'noindex,follow' || v.defaultRobots === 'noindex,nofollow' || v.defaultRobots === 'index,follow'
      ? (v.defaultRobots as SeoGlobal['defaultRobots'])
      : SEO_GLOBAL_DEFAULT.defaultRobots,
    defaultTwitterCard: twitter,
    baseUrl: urlOrNull(v.baseUrl, 300),
    organization: {
      legalName: str(org.legalName, 120, SEO_GLOBAL_DEFAULT.organization.legalName),
      logo: urlOrNull(org.logo),
      contactEmail: nullableStr(org.contactEmail, 120),
      contactPhone: nullableStr(org.contactPhone, 30),
      sameAs,
    },
  };
}

export const getGlobalSeo = unstable_cache(getGlobalSeoRaw, ['getGlobalSeo'], { revalidate: 60, tags: ['catalog'] });

/** Absolute base for metadataBase / sitemap / JSON-LD (seo:global.baseUrl override, else SITE.url). */
export async function getSiteBase(): Promise<string> {
  return resolveSiteBase(await getGlobalSeo());
}

// ---------------------------------------------------------------- SeoMeta overrides

const toOverride = (r: {
  key: string; title: string | null; description: string | null; canonical: string | null; robots: string | null;
  ogImage: string | null; ogTitle: string | null; ogDescription: string | null; updatedAt: Date;
}): SeoOverride => ({
  key: r.key,
  title: r.title,
  description: r.description,
  canonical: r.canonical,
  robots: r.robots,
  ogImage: r.ogImage,
  ogTitle: r.ogTitle,
  ogDescription: r.ogDescription,
  updatedAt: r.updatedAt.toISOString(),
});

async function getSeoOverrideRaw(key: string): Promise<SeoOverride | null> {
  const flags = await seoFlags();
  if (!flags.seoMeta) return null;
  const row = await db.seoMeta.findUnique({ where: { key } });
  return row ? toOverride(row) : null;
}

/** Per-key cached override read (60 s, `catalog` tag — cleared by publish()). */
export const getSeoOverride = unstable_cache(getSeoOverrideRaw, ['getSeoOverride'], { revalidate: 60, tags: ['catalog'] });

/** Uncached list for the admin panel (freshest rows, includes a `ready` flag). */
export async function listSeoOverrides(): Promise<{ ready: boolean; overrides: SeoOverride[] }> {
  const flags = await seoFlags();
  if (!flags.seoMeta) return { ready: false, overrides: [] };
  const rows = await db.seoMeta.findMany({ orderBy: { key: 'asc' } });
  return { ready: true, overrides: rows.map(toOverride) };
}

// ---------------------------------------------------------------- page assembly

export type SeoPage = { metadata: Metadata; global: SeoGlobal; base: string };

/**
 * Builds one page's metadata through the full precedence chain and hands back the
 * global config + absolute base for the page's JSON-LD blocks.
 */
export async function seoPage(
  key: string,
  auto: PageAuto | null,
  path: string,
  policy?: { noindex?: boolean },
): Promise<SeoPage> {
  const [override, global] = await Promise.all([getSeoOverride(key), getGlobalSeo()]);
  return {
    metadata: resolveSeo({ path, auto, override, global, policy }),
    global,
    base: resolveSiteBase(global),
  };
}

// ---------------------------------------------------------------- sitemap lastmod

export type EntityLastmods = {
  product: Map<string, Date>;
  shop: Map<string, Date>;
  category: Map<string, Date>;
  collection: Map<string, Date>;
};

const emptyLastmods = (): EntityLastmods => ({
  product: new Map(), shop: new Map(), category: new Map(), collection: new Map(),
});

/**
 * Truthful per-entity lastmod dates: `updatedAt` once the Phase 3 migration columns
 * exist, else `createdAt` where the table has one — both are real database timestamps.
 * The live schema is uneven (Category/Collection have no timestamp column at all
 * until the migration adds a nullable `updatedAt`), so each table is selected only with a
 * column that actually exists — a table with no truthful date simply contributes
 * no entry and its sitemap URL omits lastModified. On any failure the maps stay
 * EMPTY too: omit, never invent. A request-time timestamp is forbidden here.
 */
export async function entityLastmods(): Promise<EntityLastmods> {
  if (usingSampleData()) return emptyLastmods();
  const flags = await seoFlags();
  const parts = (Object.entries(flags.stamps) as [SeoTable, SeoStamp][])
    .map(([table, col]) => `SELECT '${table.toLowerCase()}' AS kind, slug, "${col}" AS t FROM "${table}"`);
  if (parts.length === 0) return emptyLastmods();
  try {
    const rows = await db.$queryRaw<{ kind: string; slug: string; t: Date | null }[]>(
      Prisma.raw(parts.join(' UNION ALL ')),
    );
    const out = emptyLastmods();
    for (const r of rows) {
      if (!r.t) continue;
      if (r.kind === 'product') out.product.set(r.slug, r.t);
      else if (r.kind === 'shop') out.shop.set(r.slug, r.t);
      else if (r.kind === 'category') out.category.set(r.slug, r.t);
      else if (r.kind === 'collection') out.collection.set(r.slug, r.t);
    }
    return out;
  } catch {
    return emptyLastmods();
  }
}
