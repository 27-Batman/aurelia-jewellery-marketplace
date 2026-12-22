/* Phase 3 unit checks: SEO resolver precedence, canonical validation, robots parsing,
   title composition, the /jewellery parameter matrix, the shared collection predicate,
   structured-data builders, the SEO zod schemas, plus source scans (robots byte-identity,
   truthful sitemap dates, no `brand`/GTIN/MPN in Product JSON-LD, genuine-rating wiring,
   the cache-invalidation contract, private-route noindex, module enablement, schema shape).
   Pure functions + file reads only — no database, no HTTP, no .env.local.
   Run: npx tsx scripts/checks-phase3.ts */
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import {
  PRIVATE_PATHS,
  ROBOTS_OPTIONS,
  SEO_GLOBAL_DEFAULT,
  SEO_STATIC_KEYS,
  breadcrumbJsonLd,
  composeTitle,
  formatRobots,
  isPrivatePath,
  isRobotsOption,
  isSeoKey,
  itemListJsonLd,
  jewelleryIndexing,
  matchCollection,
  organizationJsonLd,
  parseRobots,
  parseSeoKey,
  resolveSeo,
  resolveSiteBase,
  validateCanonical,
  websiteJsonLd,
  type SeoGlobal,
  type SeoOverride,
} from '../src/lib/seo';
import { seoGlobalSchema, seoOverrideSchema } from '../src/lib/admin-schemas';

type Result = { name: string; ok: boolean; detail: string };
const results: Result[] = [];
const check = (name: string, ok: boolean, detail = '') => results.push({ name, ok, detail });

const read = (rel: string) => readFileSync(join(process.cwd(), rel), 'utf8');
const norm = (s: string) => s.replace(/\r\n/g, '\n');

function walk(dir: string, out: string[] = []): string[] {
  for (const e of readdirSync(dir)) {
    const p = join(dir, e);
    if (e === 'node_modules' || e === '.next') continue;
    if (/\.(ts|tsx)$/.test(e)) out.push(p);
    else if (statSync(p).isDirectory()) walk(p, out);
  }
  return out;
}

// ---------------------------------------------------------------- fixtures

const G: SeoGlobal = {
  ...SEO_GLOBAL_DEFAULT,
  organization: { ...SEO_GLOBAL_DEFAULT.organization },
};
const OV = (o: Partial<SeoOverride>): SeoOverride => ({
  key: 'page:/jewellery', title: null, description: null, canonical: null, robots: null,
  ogImage: null, ogTitle: null, ogDescription: null, ...o,
});
const titleAbs = (m: { title?: unknown }): string | undefined =>
  typeof m.title === 'object' && m.title !== null ? (m.title as { absolute?: string }).absolute : undefined;

const COLLECTIONS = [
  { slug: 'bridal', name: 'Bridal Edit', blurb: 'Wedding rings.' },
  { slug: 'brilliant', name: 'Brilliant Diamonds', blurb: 'Diamond pieces.' },
  { slug: 'heritage', name: 'Heritage Gold', blurb: 'Traditional gold.' },
  { slug: 'lonely', name: 'Lonely Collection', blurb: 'No products yet.' },
];
const PRODUCTS = [
  { collection: 'Bridal Edit', stone: 'None' },
  { collection: 'Heritage Gold', stone: 'Diamond' },
  { collection: 'Everyday Fine', stone: 'Ruby' },
];

function main() {
  // ------------------------------------------------------------ defaults + composition
  check('defaults: site name / separator match the original layout',
    SEO_GLOBAL_DEFAULT.siteName === 'Aurelia' && SEO_GLOBAL_DEFAULT.titleSeparator === ' | ');
  check('defaults: defaultTitle is the original document title',
    SEO_GLOBAL_DEFAULT.defaultTitle === 'Aurelia — Jewellery Marketplace');
  check('defaults: defaultDescription is the original layout description',
    SEO_GLOBAL_DEFAULT.defaultDescription.startsWith('Discover jewellery from trusted jewellery shops'));
  check('static keys: 7 page keys (home, jewellery, categories, shops, collections, about, register-shop)',
    SEO_STATIC_KEYS.length === 7 && SEO_STATIC_KEYS.includes('page:/') && SEO_STATIC_KEYS.includes('page:/register-shop'));
  check('private paths: 6 hardcoded noindex routes',
    PRIVATE_PATHS.length === 6 && isPrivatePath('/cart') && isPrivatePath('/admin') && isPrivatePath('/vendor'));

  check('composeTitle: page title gets separator + site name',
    composeTitle('Rings', G) === 'Rings | Aurelia', composeTitle('Rings', G) ?? 'null');
  check('composeTitle: empty page title falls back to the complete defaultTitle',
    composeTitle('', G) === G.defaultTitle);
  check('composeTitle: title already ending in the site name is not duplicated',
    composeTitle('Handmade by Aurelia', G) === 'Handmade by Aurelia');

  // ------------------------------------------------------------ resolver precedence
  const base = resolveSeo({ path: '/jewellery', auto: { title: 'Auto', description: 'Auto desc', canonical: '/jewellery' }, global: G });
  check('resolve: auto title composed as absolute', titleAbs(base) === 'Auto | Aurelia', String(titleAbs(base)));
  check('resolve: auto description used', base.description === 'Auto desc');
  check('resolve: self canonical emitted', (base.alternates as { canonical?: string })?.canonical === '/jewellery');
  check('resolve: default index,follow', JSON.stringify(base.robots) === JSON.stringify({ index: true, follow: true }));

  const ov = resolveSeo({
    path: '/jewellery',
    auto: { title: 'Auto', description: 'Auto desc', canonical: '/jewellery' },
    override: OV({ title: 'Override', description: 'Override desc', canonical: '/custom', robots: 'noindex,follow' }),
    global: G,
  });
  check('resolve: override title beats auto', titleAbs(ov) === 'Override | Aurelia', String(titleAbs(ov)));
  check('resolve: override description beats auto', ov.description === 'Override desc');
  check('resolve: override canonical beats auto', (ov.alternates as { canonical?: string })?.canonical === '/custom');
  check('resolve: override robots wins (noindex,follow)', JSON.stringify(ov.robots) === JSON.stringify({ index: false, follow: true }));

  const partial = resolveSeo({
    path: '/jewellery',
    auto: { title: 'Auto', description: 'Auto desc', canonical: '/jewellery' },
    override: OV({ title: null, description: null, canonical: null, robots: null }),
    global: G,
  });
  check('resolve: null override fields fall through to auto (field-by-field)',
    titleAbs(partial) === 'Auto | Aurelia' && partial.description === 'Auto desc');

  const noInput = resolveSeo({ path: '/about', auto: { title: 'About', canonical: '/about' }, global: G });
  check('resolve: no OG input anywhere → no openGraph/twitter tags (baseline head unchanged)',
    noInput.openGraph === undefined && noInput.twitter === undefined);

  const withOg = resolveSeo({ path: '/about', auto: { title: 'About', canonical: '/about', ogTitle: 'About us' }, global: G });
  check('resolve: page OG input emits openGraph + twitter',
    !!withOg.openGraph && !!withOg.twitter && (withOg.openGraph as { title?: string }).title === 'About us');

  const noindexPolicy = resolveSeo({
    path: '/jewellery',
    auto: { title: 'Auto', description: 'Auto desc', canonical: '/jewellery' },
    global: G,
    policy: { noindex: true },
  });
  check('resolve: policy.noindex → noindex,follow', JSON.stringify(noindexPolicy.robots) === JSON.stringify({ index: false, follow: true }));
  check('resolve: policy.noindex suppresses the canonical entirely', noindexPolicy.alternates === undefined);

  const privatePage = resolveSeo({ path: '/cart', global: G });
  check('resolve: private path noindex without any policy',
    JSON.stringify(privatePage.robots) === JSON.stringify({ index: false, follow: true }) && privatePage.alternates === undefined);

  const badCanonical = resolveSeo({
    path: '/products/x',
    auto: { title: 'P', canonical: '/products/x' },
    override: OV({ canonical: '//evil.example' }),
    global: G,
  });
  check('resolve: invalid stored canonical falls through to the auto layer',
    (badCanonical.alternates as { canonical?: string })?.canonical === '/products/x',
    JSON.stringify(badCanonical.alternates));

  const globalRobots = resolveSeo({ path: '/about', auto: { title: 'About', canonical: '/about' }, global: { ...G, defaultRobots: 'noindex,nofollow' } });
  check('resolve: seo:global defaultRobots honoured when no override',
    JSON.stringify(globalRobots.robots) === JSON.stringify({ index: false, follow: false }));

  // ------------------------------------------------------------ canonical validation
  check('canonical: valid path accepted', validateCanonical('/products/x').ok);
  check('canonical: empty value valid (means no canonical)', validateCanonical('').ok && validateCanonical('').value === '');
  check('canonical: protocol-relative //host rejected', !validateCanonical('//evil.example').ok);
  check('canonical: missing leading slash rejected', !validateCanonical('products/x').ok);
  check('canonical: fragment rejected', !validateCanonical('/a#frag').ok);
  check('canonical: whitespace rejected', !validateCanonical('/a b').ok);
  check('canonical: credentials rejected', !validateCanonical('https://user:pass@x.example/y').ok);
  check('canonical: production http rejected', !validateCanonical('http://aurelia.example/x', { production: true }).ok);
  check('canonical: production https accepted', validateCanonical('https://aurelia.example/x', { production: true }).ok);
  check('canonical: production localhost http accepted (dev host)',
    validateCanonical('http://localhost:3000/x', { production: true }).ok);
  const cross = validateCanonical('https://other.example/x', { production: true });
  check('canonical: cross-host is a WARNING, not an error', cross.ok && cross.warnings.length === 1, JSON.stringify(cross.warnings));

  // ------------------------------------------------------------ robots
  check('robots: parse index,follow', JSON.stringify(parseRobots('index,follow')) === JSON.stringify({ index: true, follow: true }));
  check('robots: parse noindex,nofollow', JSON.stringify(parseRobots('noindex,nofollow')) === JSON.stringify({ index: false, follow: false }));
  check('robots: `none` maps to noindex,nofollow', JSON.stringify(parseRobots('none')) === JSON.stringify({ index: false, follow: false }));
  check('robots: empty/unknown → null (inherit)', parseRobots('') === null && parseRobots(null) === null);
  check('robots: format round-trip', formatRobots({ index: false, follow: true }) === 'noindex,follow');
  check('robots: exactly the three allowed options', ROBOTS_OPTIONS.length === 3 && isRobotsOption('noindex,follow') && !isRobotsOption('index'));

  // ------------------------------------------------------------ keys
  check('keys: all 7 static keys valid', SEO_STATIC_KEYS.every((k) => isSeoKey(k)));
  check('keys: product/shop/category/collection slugs valid',
    isSeoKey('product:22k-gold-ring') && isSeoKey('shop:kanchan-jewellers') && isSeoKey('category:gold-rings') && isSeoKey('collection:bridal'));
  check('keys: malformed slugs rejected', !isSeoKey('product:Has Space') && !isSeoKey('product:a--b') && !isSeoKey('blog:post') && !isSeoKey('product:'));
  check('keys: parse identifies kind + slug',
    JSON.stringify(parseSeoKey('product:22k-gold-ring')) === JSON.stringify({ kind: 'product', slug: '22k-gold-ring' })
    && JSON.stringify(parseSeoKey('page:/')) === JSON.stringify({ kind: 'static' })
    && parseSeoKey('nope:x') === null);

  // ------------------------------------------------------------ /jewellery parameter matrix
  check('matrix: no params → index + collection null',
    JSON.stringify(jewelleryIndexing({}, COLLECTIONS, PRODUCTS)) === JSON.stringify({ indexing: 'index', collection: null }));
  check('matrix: ?q= → noindex', jewelleryIndexing({ q: 'ring' }, COLLECTIONS, PRODUCTS).indexing === 'noindex');
  check('matrix: ?sort= → noindex', jewelleryIndexing({ sort: 'price-asc' }, COLLECTIONS, PRODUCTS).indexing === 'noindex');
  check('matrix: valid ?collection= → index with the collection',
    JSON.stringify(jewelleryIndexing({ collection: 'bridal' }, COLLECTIONS, PRODUCTS)) === JSON.stringify({ indexing: 'index', collection: COLLECTIONS[0] }));
  check('matrix: collection + ?q= → noindex', jewelleryIndexing({ collection: 'bridal', q: 'x' }, COLLECTIONS, PRODUCTS).indexing === 'noindex');
  check('matrix: collection + ?sort= → noindex', jewelleryIndexing({ collection: 'brilliant', sort: 'rating' }, COLLECTIONS, PRODUCTS).indexing === 'noindex');
  check('matrix: unknown collection → 404', jewelleryIndexing({ collection: 'does-not-exist' }, COLLECTIONS, PRODUCTS).indexing === 'not-found');
  check('matrix: existing but empty collection → 404 (no matching products)',
    jewelleryIndexing({ collection: 'lonely' }, COLLECTIONS, PRODUCTS).indexing === 'not-found');
  check('matrix: empty ?collection= treated as absent', jewelleryIndexing({ collection: '' }, COLLECTIONS, PRODUCTS).indexing === 'index');
  check('matrix: empty ?collection= + ?q= still noindex', jewelleryIndexing({ collection: '', q: 'x' }, COLLECTIONS, PRODUCTS).indexing === 'noindex');

  // ------------------------------------------------------------ shared collection predicate
  check('match: Bridal Edit by name', matchCollection(PRODUCTS[0], COLLECTIONS[0]));
  check('match: brilliant matches any diamond stone', matchCollection(PRODUCTS[1], COLLECTIONS[1]));
  check('match: brilliant does NOT match non-diamond', !matchCollection(PRODUCTS[2], COLLECTIONS[1]));
  check('match: heritage matches by collection name', matchCollection(PRODUCTS[1], COLLECTIONS[2]));
  check('match: stone alone never matches a non-special collection', !matchCollection(PRODUCTS[1], { slug: 'lonely', name: 'Lonely Collection' }));

  // ------------------------------------------------------------ structured data
  const bc = breadcrumbJsonLd([{ name: 'Home', href: '/' }, { name: 'Jewellery', href: '/jewellery' }, { name: 'Rings' }], 'https://x.example') as {
    itemListElement: { position: number; name: string; item?: string }[];
  };
  check('breadcrumb: positions 1..3 with absolute items',
    bc.itemListElement.length === 3 && bc.itemListElement[0].item === 'https://x.example/' && bc.itemListElement[1].item === 'https://x.example/jewellery');
  check('breadcrumb: last (current) item omits `item`', bc.itemListElement[2].item === undefined);

  const org = organizationJsonLd(G, 'https://x.example');
  check('organization: identity only — NEVER aggregateRating',
    org['@type'] === 'Organization' && !('aggregateRating' in org));
  const orgFull = organizationJsonLd({ ...G, organization: { ...G.organization, sameAs: ['https://fb.com/a'] } }, 'https://x.example');
  check('organization: sameAs emitted when configured',
    JSON.stringify(orgFull.sameAs) === JSON.stringify(['https://fb.com/a']));

  const site = websiteJsonLd(G, 'https://x.example');
  check('website: WebSite on absolute base', site['@type'] === 'WebSite' && site.url === 'https://x.example/');

  const list = itemListJsonLd('All', ['/products/a', '/products/b'], 'https://x.example') as { itemListElement: { position: number; url: string }[] };
  check('itemlist: absolute urls + positions',
    list.itemListElement[0].url === 'https://x.example/products/a' && list.itemListElement[1].position === 2);

  check('site base: seo:global.baseUrl overrides SITE.url and trims the slash',
    resolveSiteBase({ ...G, baseUrl: 'https://custom.example/' }) === 'https://custom.example');
  check('site base: null baseUrl → SITE.url', resolveSiteBase(G).length > 0);

  // ------------------------------------------------------------ zod schemas
  const validGlobal = seoGlobalSchema.safeParse({
    siteName: 'Aurelia', defaultTitle: 'Aurelia — Jewellery Marketplace', titleSeparator: ' | ',
    defaultDescription: 'Discover jewellery.', defaultRobots: 'index,follow', defaultTwitterCard: 'summary_large_image',
  });
  check('schema: seoGlobalSchema accepts a minimal valid payload', validGlobal.success);
  check('schema: seoGlobalSchema rejects an empty title',
    !seoGlobalSchema.safeParse({ ...(validGlobal.success ? validGlobal.data : {}), defaultTitle: '' }).success);
  check('schema: seoGlobalSchema rejects a bad robots value',
    !seoGlobalSchema.safeParse({ ...(validGlobal.success ? validGlobal.data : {}), defaultRobots: 'index' }).success);
  check('schema: seoGlobalSchema rejects a non-url defaultOgImage',
    !seoGlobalSchema.safeParse({ ...(validGlobal.success ? validGlobal.data : {}), defaultOgImage: 'not-a-url' }).success);

  const validOverride = seoOverrideSchema.safeParse({ key: 'page:/jewellery', title: 'Jewellery' });
  check('schema: seoOverrideSchema accepts a minimal override (clear defaults false)',
    validOverride.success && validOverride.data.clear === false);
  check('schema: seoOverrideSchema rejects a short/unknown-shape key', !seoOverrideSchema.safeParse({ key: 'x' }).success);
  check('schema: seoOverrideSchema rejects an unknown robots option',
    !seoOverrideSchema.safeParse({ key: 'page:/', robots: 'index' }).success);

  // ------------------------------------------------------------ source scans
  const robotsSrc = norm(read('src/app/robots.ts'));
  const expectedRobots = norm(`import type { MetadataRoute } from 'next';
import { SITE } from '@/lib/data';

export default function robots(): MetadataRoute.Robots {
  return {
    rules: [{ userAgent: '*', allow: '/', disallow: ['/admin', '/vendor', '/account', '/cart', '/checkout', '/api'] }],
    sitemap: \`\${SITE.url}/sitemap.xml\`,
  };
}`);
  check('robots.ts: byte-identical to the pre-Phase-3 file', norm(robotsSrc.trimEnd()) === expectedRobots.trimEnd());

  const sitemapSrc = read('src/app/sitemap.ts');
  check('sitemap: no new Date() anywhere (no fabricated lastmod)', !/new Date\s*\(/.test(sitemapSrc));
  check('sitemap: uses the truthful entityLastmods() helper', sitemapSrc.includes('entityLastmods'));
  check('sitemap: collection entries filtered by the shared matchCollection predicate',
    sitemapSrc.includes('matchCollection') && sitemapSrc.includes('eligible'));
  check('sitemap: static entries carry no lastModified', !/lastModified:\s*now/.test(sitemapSrc));

  const productSrc = read('src/app/products/[slug]/page.tsx');
  check('product JSON-LD: no brand field', !/brand\s*:/.test(productSrc));
  check('product JSON-LD: no invented GTIN/MPN',
    !/['"]gtin['"]\s*:/i.test(productSrc) && !/['"]mpn['"]\s*:/i.test(productSrc));
  check('product JSON-LD: aggregateRating only behind the genuine guard',
    productSrc.includes('aggregateRating') && productSrc.includes('genuine'));

  const shopSrc = read('src/app/shops/[slug]/page.tsx');
  check('shop JSON-LD: JewelryStore with genuine-only aggregate',
    shopSrc.includes('JewelryStore') && shopSrc.includes('genuine') && !/brand\s*:/.test(shopSrc));

  const homeSrc = read('src/app/page.tsx');
  check('home: Organization + WebSite JSON-LD present', homeSrc.includes('organizationJsonLd') && homeSrc.includes('websiteJsonLd'));
  check('home: NO aggregateRating on the marketplace Organization (self-serving rule)',
    !homeSrc.includes('aggregateRating'));

  const queriesSrc = read('src/lib/queries.ts');
  check('ratings: one shared getRealRatingsRaw called at all 4 attachment points',
    (queriesSrc.match(/getRealRatingsRaw\(/g) ?? []).length === 5); // 1 definition + 4 call sites
  check('ratings: seeded rating/reviewCount columns never read into entities',
    !queriesSrc.includes('rating: r.rating, reviewCount: r.reviewCount')
    && !queriesSrc.includes('rating: s.rating, reviewCount: s.reviewCount')
    && (queriesSrc.match(/agg\?\.rating \?\? null/g) ?? []).length === 2);
  check('ratings: sample mode nulls the seeded numbers',
    queriesSrc.includes('rating: null, reviewCount: null'));

  const seedSrc = read('prisma/seed.ts');
  check('seed: never writes seeded rating numbers again',
    !/rating:\s*s\.rating/.test(seedSrc) && !/rating:\s*p\.rating/.test(seedSrc) && (seedSrc.match(/rating: 0/g) ?? []).length === 2);

  const uiSrc = read('src/components/ui.tsx');
  check('Stars: renders nothing for a null (unrated) value',
    uiSrc.includes('value === null || value === undefined'));

  // --- cache-invalidation contract (source scan)
  const cacheSrc = read('src/lib/cache-invalidation.ts');
  check('cache: invalidateReviewDerived exists on the catalog tag',
    cacheSrc.includes('export async function invalidateReviewDerived') && cacheSrc.includes("revalidateTag('catalog')"));
  const revalidateFiles = walk(join(process.cwd(), 'src'))
    .map((p) => [p.replace(/\\/g, '/'), readFileSync(p, 'utf8')] as const)
    .filter(([, body]) => body.includes("revalidateTag('catalog')"))
    .map(([p]) => p.replace(/^.*\/src\//, 'src/'));
  const allowedRevalidate = [
    'src/lib/admin-api.ts', 'src/lib/cache-invalidation.ts',
    'src/app/api/orders/route.ts', 'src/app/api/orders/[number]/route.ts',
  ];
  check('cache: revalidateTag(\'catalog\') only in the allowlist (publish + standing contract + stock routes)',
    allowedRevalidate.every((f) => revalidateFiles.includes(f)) && revalidateFiles.every((f) => allowedRevalidate.includes(f)),
    JSON.stringify(revalidateFiles));
  const reviewWriters = walk(join(process.cwd(), 'src'))
    .map((p) => [p.replace(/\\/g, '/'), readFileSync(p, 'utf8')] as const)
    .filter(([, body]) => /review\.(create|update|upsert|delete|deleteMany|updateMany|createMany)\(/.test(body))
    .map(([p]) => p.replace(/^.*\/src\//, 'src/'));
  const reviewWritersHonour = reviewWriters.every((f) => readFileSync(join(process.cwd(), f), 'utf8').includes('cache-invalidation'));
  check('cache: every Review writer imports the standing invalidation contract',
    reviewWriters.length > 0 && reviewWritersHonour, JSON.stringify(reviewWriters));

  // --- private routes hardcoded noindex
  const privateFiles: [string, boolean][] = [
    ['src/app/cart/layout.tsx', read('src/app/cart/layout.tsx').includes('index: false')],
    ['src/app/checkout/layout.tsx', read('src/app/checkout/layout.tsx').includes('index: false')],
    ['src/app/account/layout.tsx', read('src/app/account/layout.tsx').includes('index: false')],
    ['src/app/login/page.tsx', read('src/app/login/page.tsx').includes('index: false')],
    ['src/app/admin/page.tsx', read('src/app/admin/page.tsx').includes('index: false')],
    ['src/app/vendor/page.tsx', read('src/app/vendor/page.tsx').includes('index: false')],
  ];
  check('private routes: all 6 hardcoded noindex', privateFiles.every(([, ok]) => ok),
    JSON.stringify(privateFiles.filter(([, ok]) => !ok).map(([f]) => f)));

  // --- dashboards
  const adminDash = read('src/components/admin-dashboard.tsx');
  const seoEntry = adminDash.split("{ id: 'seo'")[1]?.split('},')[0] ?? '';
  check('admin: SEO Management module enabled (no longer "soon")',
    seoEntry.includes('render:') && !seoEntry.includes('soon'), seoEntry.slice(0, 120));
  const vendorDash = read('src/components/vendor-dashboard.tsx');
  check('vendor: Shop SEO module present and scoped', vendorDash.includes("id: 'seo', label: 'Shop SEO'"));
  const panels = read('src/components/admin-panels.tsx');
  check('admin UI: SeoPanel has preview + char counts + fallback badges + readiness banner',
    panels.includes('Site-wide SEO') && panels.includes('Preview') && panels.includes('fallbacks') && panels.includes('Phase 3 migration'));

  // --- schema shape (migration NOT applied)
  const schema = read('prisma/schema.prisma');
  check('schema: SeoMeta model exists', /model SeoMeta \{/.test(schema));
  const blockOf = (model: string) => (new RegExp(`model ${model} \\{[\\s\\S]*?\\n\\}`).exec(schema)?.[0] ?? '');
  const noUpdatedAt = ['Product', 'Shop', 'Category', 'Collection', 'SiteContent']
    .filter((m) => !/updatedAt/.test(blockOf(m)));
  check('schema: entity updatedAt columns NOT added pre-migration (companion patch lives in the artifact)',
    noUpdatedAt.length === 5, `missing blocks: ${noUpdatedAt.join(',')}`);
  const migrationDirs = readdirSync(join(process.cwd(), 'prisma/migrations'));
  check('migrations: no Phase 3 migration directory (artifact is review-only, never executed)',
    !migrationDirs.some((d) => /seo|phase.?3/i.test(d)), JSON.stringify(migrationDirs));

  // --- storage layer
  const storeSrc = read('src/lib/seo-store.ts');
  check('store: capability probe memoized per process (information_schema)',
    storeSrc.includes('flagsMemo') && storeSrc.includes('information_schema') && storeSrc.includes('seoFlags'));
  check('store: SeoMeta reads gated behind the probe', storeSrc.includes('if (!flags.seoMeta) return null'));

  const globalRoute = read('src/app/api/admin/seo/global/route.ts');
  check('api: global SEO requires ADMIN', globalRoute.includes("guard('ADMIN')"));
  const metaRoute = read('src/app/api/admin/seo/meta/route.ts');
  const putBody = metaRoute.slice(metaRoute.indexOf('export async function PUT'));
  check('api: meta route validates canonical BEFORE the 503 readiness check',
    putBody.indexOf('validateCanonical') > -1 && putBody.indexOf('validateCanonical') < putBody.indexOf(', 503)'));
  check('api: meta route scopes shop keys via canManageShop', metaRoute.includes('canManageShop'));

  const jewellerySrc = read('src/app/jewellery/page.tsx');
  check('jewellery page: uses the shared matrix + predicate + 404',
    jewellerySrc.includes('jewelleryIndexing') && jewellerySrc.includes('matchCollection') && jewellerySrc.includes('notFound()'));

  const adminApi = read('src/lib/admin-api.ts');
  check('publish(): still the single admin write hook on the catalog tag',
    /export const publish = \(\) => \{[^}]*revalidateTag\('catalog'\)/.test(adminApi));

  console.log(JSON.stringify(results));
  if (results.some((r) => !r.ok)) process.exitCode = 1;
}

main();
