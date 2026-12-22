export const dynamic = 'force-dynamic';
import type { MetadataRoute } from 'next';
import { listCategories, listCollections, listProducts, listShops } from '@/lib/queries';
import { matchCollection } from '@/lib/seo';
import { entityLastmods, getSiteBase } from '@/lib/seo-store';

/**
 * Phase 3 — truthful lastmod dates only:
 *  - entity entries carry their real database timestamp (updatedAt once the Phase 3
 *    migration columns exist, else createdAt — both come from entityLastmods());
 *  - static routes carry NO lastModified, because there is no truthful date to report;
 *  - on a lookup failure the map is empty and the date is omitted, never invented.
 * A request-time timestamp is forbidden in this file (source-scanned by
 * scripts/checks-phase3.ts).
 */
export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const [categories, products, shops, collections, base, lastmods] = await Promise.all([
    listCategories(), listProducts(), listShops(), listCollections(), getSiteBase(), entityLastmods(),
  ]);
  const entry = (path: string, priority: number, last?: Date): MetadataRoute.Sitemap[number] => ({
    url: base + path,
    priority,
    ...(last ? { lastModified: last } : {}),
  });

  // Only collections with at least one matching published product are listed — their
  // /jewellery?collection=… landing must not 404 (same predicate as the page links).
  const eligible = collections.filter((c) => products.some((p) => matchCollection(p, c)));

  return [
    // Static public routes — no lastModified (nothing truthful to report).
    ...['', '/jewellery', '/categories', '/shops', '/collections', '/about', '/register-shop']
      .map((p) => entry(p, p === '' ? 1 : 0.8)),
    // Indexable collection landings (the `?q=` / `?sort=` variants are noindex and
    // therefore deliberately absent — only canonical URLs belong here). lastmod only
    // once the collection has a real timestamp column value (post-migration, nullable).
    ...eligible.map((c) => entry(`/jewellery?collection=${c.slug}`, 0.8, lastmods.collection.get(c.slug))),
    ...categories.map((c) => entry(`/jewellery/${c.slug}`, 0.8, lastmods.category.get(c.slug))),
    ...shops.map((s) => entry(`/shops/${s.slug}`, 0.7, lastmods.shop.get(s.slug))),
    ...products.map((p) => entry(`/products/${p.slug}`, 0.6, lastmods.product.get(p.slug))),
  ];
}
