/**
 * Phase 3 SEO core — pure logic only (no database, no Next runtime side effects),
 * so `scripts/checks-phase3.ts` can exercise every rule directly.
 *
 * Layers, resolved field-by-field by `resolveSeo()`:
 *   SeoMeta override  >  automatic entity values  >  `seo:global` (SiteContent)  >  layout defaults.
 *
 * Hard policy (never overridable to a looser state):
 *   - private paths are always noindex;
 *   - `/jewellery?q=…` and `?sort=…` are `noindex,follow` with NO canonical;
 *   - unknown / empty collections on `/jewellery?collection=…` are 404.
 */
import type { Metadata } from 'next';
import { SITE } from './data';

// ---------------------------------------------------------------- types

/** One SeoMeta row. NULL (or absent) field = no override for that field. */
export type SeoOverride = {
  key: string;
  title: string | null;
  description: string | null;
  canonical: string | null;
  robots: string | null;
  ogImage: string | null;
  ogTitle: string | null;
  ogDescription: string | null;
  updatedAt?: string | null;
};

export type SeoOrganization = {
  legalName: string;
  logo: string | null;
  contactEmail: string | null;
  contactPhone: string | null;
  sameAs: string[];
};

/** `seo:global` in SiteContent — the site-wide defaults. */
export type SeoGlobal = {
  siteName: string;
  defaultTitle: string;
  titleSeparator: string;
  defaultDescription: string;
  defaultOgImage: string | null;
  /** e.g. `index,follow` / `noindex,follow` / `noindex,nofollow`. */
  defaultRobots: string;
  defaultTwitterCard: 'summary_large_image' | 'summary';
  /** Absolute origin override for metadataBase / canonicals / sitemap / JSON-LD. */
  baseUrl: string | null;
  organization: SeoOrganization;
};

/** Page-supplied automatic values (the "auto entity" layer). */
export type PageAuto = {
  title?: string;
  description?: string;
  canonical?: string;
  robots?: string;
  ogImage?: string;
  ogTitle?: string;
  ogDescription?: string;
};

/** Indexing policy forced by route rules (parameter matrix / private paths). */
export type SeoPolicy = {
  /** Force `noindex,follow` and suppress the canonical tag entirely. */
  noindex?: boolean;
};

export type ResolvedRobots = { index: boolean; follow: boolean };

// ---------------------------------------------------------------- defaults

/** Layout-default layer: identical output to the pre-Phase-3 hardcoded metadata until seo:global is configured. */
export const SEO_GLOBAL_DEFAULT: SeoGlobal = {
  siteName: 'Aurelia',
  defaultTitle: 'Aurelia — Jewellery Marketplace',
  titleSeparator: ' | ',
  defaultDescription: 'Discover jewellery from trusted jewellery shops. Compare collections and find the perfect jewellery for every occasion.',
  defaultOgImage: null,
  defaultRobots: 'index,follow',
  defaultTwitterCard: 'summary_large_image',
  baseUrl: null,
  organization: { legalName: 'Aurelia', logo: null, contactEmail: null, contactPhone: null, sameAs: [] },
};

/** SeoMeta keys for static routes (home + the public directory pages + register-shop + about). */
export const SEO_STATIC_KEYS = [
  'page:/',
  'page:/jewellery',
  'page:/categories',
  'page:/shops',
  'page:/collections',
  'page:/about',
  'page:/register-shop',
] as const;

const ENTITY_KINDS = ['product', 'shop', 'category', 'collection'] as const;
export type SeoEntityKind = (typeof ENTITY_KINDS)[number];

export const seoEntityKey = (kind: SeoEntityKind, slug: string): string => `${kind}:${slug}`;

/** Allowlist: static page keys + `<kind>:<slug>` with a conservative slug shape. */
export function isSeoKey(key: string): boolean {
  if ((SEO_STATIC_KEYS as readonly string[]).includes(key)) return true;
  const m = /^(product|shop|category|collection):([a-z0-9](?:[a-z0-9-]{0,78}[a-z0-9])?)$/.exec(key);
  return !!m && !m[2].includes('--');
}

/** Which entity an override key targets (for auth scoping). */
export function parseSeoKey(key: string): { kind: 'static' } | { kind: SeoEntityKind; slug: string } | null {
  if ((SEO_STATIC_KEYS as readonly string[]).includes(key)) return { kind: 'static' };
  const m = /^(product|shop|category|collection):(.+)$/.exec(key);
  if (!m) return null;
  if (!isSeoKey(key)) return null;
  return { kind: m[1] as SeoEntityKind, slug: m[2] };
}

// ---------------------------------------------------------------- private paths

/** Hard-noindex routes (also disallowed in robots.ts). */
export const PRIVATE_PATHS = ['/cart', '/checkout', '/account', '/login', '/admin', '/vendor'] as const;

export function isPrivatePath(pathname: string): boolean {
  const p = pathname.split('?')[0].split('#')[0];
  return PRIVATE_PATHS.some((x) => p === x || p.startsWith(`${x}/`));
}

// ---------------------------------------------------------------- canonical validation

export type CanonicalResult = { ok: boolean; value: string; errors: string[]; warnings: string[] };

const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]', '::1']);

const isAbsoluteHttp = (v: string) => /^[a-z][a-z0-9+.-]*:\/\//i.test(v);

/**
 * Canonical rules (Phase 3):
 *  - path-absolute (`/products/x`) or absolute http(s) URL;
 *  - no protocol-relative `//host`, no credentials, no `#fragment`, no whitespace/control chars;
 *  - in production, absolute canonicals must be https:// (http allowed for localhost dev);
 *  - a host that differs from the site base is a WARNING, not an error (cross-host canonicals are legal).
 * Empty input is valid and means "no canonical" (clear the override).
 */
export function validateCanonical(raw: string, opts: { baseUrl?: string; production?: boolean } = {}): CanonicalResult {
  const value = (raw ?? '').trim();
  const errors: string[] = [];
  const warnings: string[] = [];
  if (!value) return { ok: true, value: '', errors, warnings };

  const production = opts.production ?? process.env.NODE_ENV === 'production';

  if (/[\u0000-\u001f\u007f]/.test(value) || /\s/.test(value)) {
    errors.push('Canonical URLs cannot contain whitespace or control characters.');
  }
  if (value.includes('#')) {
    errors.push('Canonical URLs cannot contain a fragment (#…).');
  }
  if (value.includes('\\')) {
    errors.push('Backslashes are not allowed in canonical URLs.');
  }

  if (isAbsoluteHttp(value)) {
    let u: URL | null = null;
    try { u = new URL(value); } catch { /* handled below */ }
    if (!u) {
      errors.push('Not a valid absolute URL.');
    } else {
      if (u.username || u.password) errors.push('Canonical URLs cannot contain credentials (user:pass@).');
      if (u.protocol !== 'http:' && u.protocol !== 'https:') {
        errors.push('Only http(s) canonical URLs are allowed.');
      } else if (u.protocol === 'http:' && production && !LOCAL_HOSTS.has(u.hostname)) {
        errors.push('Production canonicals must use https://.');
      }
      const base = opts.baseUrl ?? (SITE.url || undefined);
      if (base) {
        try {
          const b = new URL(base);
          if (u.host !== b.host) warnings.push(`Cross-host canonical (${u.host} vs site host ${b.host}) — confirm this is intended.`);
        } catch { /* unparseable base: skip the warning */ }
      }
    }
  } else if (value.startsWith('//')) {
    errors.push('Protocol-relative URLs (//…) are not allowed — use a path starting with “/” or a full https:// URL.');
  } else if (value.startsWith('/')) {
    if (/^\/[^/?#]*@/.test(value)) errors.push('Canonical paths cannot contain credentials (@).');
    if (value.startsWith('/\\') || value.includes('/\\/')) errors.push('Backslashes are not allowed in canonical URLs.');
  } else {
    errors.push('Use a path starting with “/” (e.g. /products/ring) or a full https:// URL.');
  }

  return { ok: errors.length === 0, value, errors, warnings };
}

// ---------------------------------------------------------------- robots

export const ROBOTS_OPTIONS = ['index,follow', 'noindex,follow', 'noindex,nofollow'] as const;
export type RobotsOption = (typeof ROBOTS_OPTIONS)[number];

export function isRobotsOption(v: string): v is RobotsOption {
  return (ROBOTS_OPTIONS as readonly string[]).includes(v);
}

/** Parses a robots directive string; unknown tokens are ignored, missing parts default to index/follow. */
export function parseRobots(v: string | null | undefined): ResolvedRobots | null {
  if (!v || !v.trim()) return null;
  const t = v.toLowerCase().split(',').map((x) => x.trim()).filter(Boolean);
  if (!t.length) return null;
  if (t.includes('none')) return { index: false, follow: false };
  return {
    index: !t.includes('noindex'),
    follow: !t.includes('nofollow'),
  };
}

export const formatRobots = (r: ResolvedRobots): string => `${r.index ? 'index' : 'noindex'},${r.follow ? 'follow' : 'nofollow'}`;

// ---------------------------------------------------------------- title composition

const firstNonEmpty = (...vals: (string | null | undefined)[]): string | null => {
  for (const v of vals) if (typeof v === 'string' && v.trim()) return v.trim();
  return null;
};

/**
 * Page titles are composed as `<title><separator><siteName>` unless the title already
 * IS or already ends with the site name. The global `defaultTitle` is a COMPLETE
 * document title (it replaces the layout default as-is).
 */
export function composeTitle(pageTitle: string | null | undefined, global: SeoGlobal): string | null {
  const page = firstNonEmpty(pageTitle);
  if (!page) return firstNonEmpty(global.defaultTitle);
  const site = global.siteName.trim();
  if (page === site || (site && page.endsWith(site))) return page;
  return `${page}${global.titleSeparator}${site}`;
}

// ---------------------------------------------------------------- resolver

const absolutize = (u: string, base: string): string => {
  try { return new URL(u, base).toString(); } catch { return u; }
};

/** True when any page-level or global open-graph/twitter input exists (otherwise the layout's OG tag is left alone). */
function hasOgInput(override: SeoOverride | null | undefined, auto: PageAuto | null | undefined, global: SeoGlobal): boolean {
  return !!(override?.ogTitle || override?.ogDescription || override?.ogImage || auto?.ogTitle || auto?.ogDescription || auto?.ogImage || global.defaultOgImage);
}

/**
 * Field-by-field precedence: SeoMeta > auto entity > seo:global > layout defaults.
 * `policy.noindex` (private path / parameter matrix) always wins and removes the canonical.
 * An invalid stored canonical falls through to the next layer instead of being emitted.
 */
export function resolveSeo(input: {
  path: string;
  auto?: PageAuto | null;
  override?: SeoOverride | null;
  global: SeoGlobal;
  policy?: SeoPolicy;
}): Metadata {
  const { path, auto = null, override = null, global, policy = {} } = input;
  const noindex = policy.noindex === true || isPrivatePath(path);

  // --- robots
  const robots: ResolvedRobots = noindex
    ? { index: false, follow: true }
    : parseRobots(firstNonEmpty(override?.robots, auto?.robots, global.defaultRobots)) ?? { index: true, follow: true };

  // --- title (absolute: the composed value already carries separator + site name)
  const composed = composeTitle(firstNonEmpty(override?.title, auto?.title), global);

  // --- description
  const description = firstNonEmpty(override?.description, auto?.description, global.defaultDescription);

  // --- canonical: policy suppresses it; otherwise override > auto > self, each layer
  // validated on read — an invalid stored value falls through to the next layer
  // instead of being emitted (or silently dropping the tag).
  let canonical: string | undefined;
  if (!noindex) {
    for (const candidate of [override?.canonical, auto?.canonical, path]) {
      const v = firstNonEmpty(candidate);
      if (v && validateCanonical(v, { baseUrl: global.baseUrl ?? undefined }).ok) { canonical = v; break; }
    }
  }

  // --- open graph / twitter (only when configured somewhere — untouched pages keep the layout's tags)
  const ogTitle = firstNonEmpty(override?.ogTitle, auto?.ogTitle) ?? composed ?? undefined;
  const ogDescription = firstNonEmpty(override?.ogDescription, auto?.ogDescription, description) ?? undefined;
  const ogImage = firstNonEmpty(override?.ogImage, auto?.ogImage, global.defaultOgImage);

  const meta: Metadata = {};
  if (composed) meta.title = { absolute: composed };
  if (description) meta.description = description;
  meta.robots = robots.index && robots.follow ? { index: true, follow: true } : { index: robots.index, follow: robots.follow };
  if (canonical) meta.alternates = { canonical };
  if (hasOgInput(override, auto, global)) {
    meta.openGraph = {
      type: 'website',
      siteName: global.siteName,
      ...(ogTitle ? { title: ogTitle } : {}),
      ...(ogDescription ? { description: ogDescription } : {}),
      ...(ogImage ? { images: [ogImage] } : {}),
    };
    meta.twitter = {
      card: global.defaultTwitterCard,
      ...(ogTitle ? { title: ogTitle } : {}),
      ...(ogDescription ? { description: ogDescription } : {}),
      ...(ogImage ? { images: [ogImage] } : {}),
    };
  }
  return meta;
}

/** metadataBase / sitemap / JSON-LD absolute-URL base: seo:global.baseUrl override, else SITE.url. */
export function resolveSiteBase(global: SeoGlobal): string {
  const b = firstNonEmpty(global.baseUrl);
  if (!b) return SITE.url;
  return b.replace(/\/+$/, '');
}

// ---------------------------------------------------------------- collections (shared predicate)

export type CollectionInfo = { slug: string; name: string; blurb: string };
export type MatchableProduct = { collection: string; stone: string };

/**
 * THE collection-membership predicate — the single source used by the jewellery page
 * rendering, its generateMetadata eligibility check, the sitemap and the collection
 * links on / and /collections. `brilliant` matches diamond stones, `bridal` matches
 * the "Bridal Edit" product collection; every other collection matches by name.
 */
export function matchCollection(p: MatchableProduct, col: { slug: string; name: string }): boolean {
  return (
    p.collection === col.name ||
    (col.slug === 'brilliant' && /diamond/i.test(p.stone)) ||
    (col.slug === 'bridal' && p.collection === 'Bridal Edit')
  );
}

export type JewelleryIndexing =
  | { indexing: 'index'; collection: CollectionInfo | null }
  | { indexing: 'noindex' }
  | { indexing: 'not-found' };

/**
 * Parameter indexing matrix for /jewellery (exactly as specified in Phase 3):
 *  - no params                    → index + self-canonical + sitemap-eligible
 *  - `?q=` / `?sort=`             → noindex,follow + NO canonical + not in sitemap
 *  - valid `?collection=`         → index + self-canonical + sitemap-eligible
 *  - collection + q/sort          → noindex,follow + NO canonical
 *  - unknown / empty collection   → 404
 * An empty `?collection=` value is treated as "no collection" (matches the pre-Phase-3 rendering).
 */
export function jewelleryIndexing(
  sp: Record<string, string | undefined>,
  collections: CollectionInfo[],
  products: MatchableProduct[],
): JewelleryIndexing {
  const hasQuery = !!sp.q?.trim();
  const hasSort = !!sp.sort?.trim();
  const colParam = sp.collection?.trim();
  if (colParam) {
    const col = collections.find((c) => c.slug === colParam);
    if (!col) return { indexing: 'not-found' };
    if (!products.some((p) => matchCollection(p, col))) return { indexing: 'not-found' };
    if (hasQuery || hasSort) return { indexing: 'noindex' };
    return { indexing: 'index', collection: col };
  }
  if (hasQuery || hasSort) return { indexing: 'noindex' };
  return { indexing: 'index', collection: null };
}

// ---------------------------------------------------------------- structured-data builders (pure)

const abs = (u: string, base: string) => absolutize(u, base);

/** BreadcrumbList with absolute URLs; the last item (current page) omits `item` per Google's spec. */
export function breadcrumbJsonLd(items: { name: string; href?: string }[], base: string = SITE.url): Record<string, unknown> {
  return {
    '@context': 'https://schema.org',
    '@type': 'BreadcrumbList',
    itemListElement: items.map((it, i) => ({
      '@type': 'ListItem',
      position: i + 1,
      name: it.name,
      ...(it.href && i < items.length - 1 ? { item: abs(it.href, base) } : {}),
    })),
  };
}

/**
 * Marketplace Organization — identity only. NEVER carries aggregateRating:
 * review aggregates are only eligible on pages describing the reviewed entity
 * itself, not on the marketplace that hosts those reviews.
 */
export function organizationJsonLd(global: SeoGlobal, base: string = SITE.url): Record<string, unknown> {
  const org = global.organization;
  return {
    '@context': 'https://schema.org',
    '@type': 'Organization',
    name: global.siteName,
    legalName: org.legalName.trim() || global.siteName,
    url: abs('/', base),
    ...(org.logo ? { logo: abs(org.logo, base) } : {}),
    ...(org.contactEmail ? { email: org.contactEmail } : {}),
    ...(org.contactPhone ? { telephone: org.contactPhone } : {}),
    ...(org.sameAs.length ? { sameAs: org.sameAs } : {}),
  };
}

export function websiteJsonLd(global: SeoGlobal, base: string = SITE.url): Record<string, unknown> {
  return { '@context': 'https://schema.org', '@type': 'WebSite', name: global.siteName, url: abs('/', base) };
}

export function itemListJsonLd(name: string, urls: string[], base: string = SITE.url): Record<string, unknown> {
  return {
    '@context': 'https://schema.org',
    '@type': 'ItemList',
    name,
    itemListElement: urls.map((u, i) => ({ '@type': 'ListItem', position: i + 1, url: abs(u, base) })),
  };
}
