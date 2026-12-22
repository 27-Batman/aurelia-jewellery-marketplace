import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { Breadcrumbs, JsonLd } from '@/components/ui';
import { Catalogue, type Sort } from '@/components/catalogue';
import { listCategories, listCollections, listProducts } from '@/lib/queries';
import { breadcrumbJsonLd, itemListJsonLd, jewelleryIndexing, matchCollection, type PageAuto } from '@/lib/seo';
import { seoPage } from '@/lib/seo-store';

export const revalidate = 60;


/**
 * /jewellery — the parameter indexing matrix lives in `jewelleryIndexing()` (seo.ts),
 * the SAME predicate the renderer, the sitemap and the collection links use:
 *   base            → index + self-canonical + sitemap
 *   ?q= / ?sort=    → noindex,follow + NO canonical + not in sitemap
 *   valid ?collection= → index + self-canonical + sitemap (distinct title/description)
 *   collection+q/sort  → noindex,follow + NO canonical
 *   unknown / empty collection → 404
 */
export async function generateMetadata({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }): Promise<Metadata> {
  const sp = await searchParams;
  const [collections, products] = await Promise.all([listCollections(), listProducts()]);
  const idx = jewelleryIndexing(sp, collections, products);

  const auto: PageAuto = {
    title: 'Jewellery — Gold, Diamond, Silver & Bridal',
    description: 'Browse jewellery from verified shops across Nepal. Filter by category, shop, material, gold purity, price, weight, stone and location.',
    canonical: '/jewellery',
  };
  if (idx.indexing === 'index' && idx.collection) {
    // Distinct metadata for a collection landing: never just the name/blurb.
    auto.title = `${idx.collection.name} Jewellery Collection`;
    auto.description = `${idx.collection.blurb} Explore ${idx.collection.name.toLowerCase()} pieces from verified jewellery shops across Nepal, with prices and purity compared side by side.`;
    auto.canonical = `/jewellery?collection=${idx.collection.slug}`;
  }

  const { metadata } = await seoPage('page:/jewellery', auto, '/jewellery', {
    noindex: idx.indexing !== 'index',
  });
  return metadata;
}

export default async function JewelleryPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const sp = await searchParams;
  const [products, categories, collections] = await Promise.all([listProducts(), listCategories(), listCollections()]);
  const idx = jewelleryIndexing(sp, collections, products);
  // Unknown or empty collection → 404 (never a 200 noindex stub).
  if (idx.indexing === 'not-found') notFound();
  const col = idx.indexing === 'index' ? idx.collection : null;
  const list = col ? products.filter((p) => matchCollection(p, col)) : products;
  const sort = (['popularity', 'newest', 'price-asc', 'price-desc', 'rating'].includes(sp.sort ?? '') ? sp.sort : 'popularity') as Sort;
  const { base } = await seoPage('page:/jewellery', null, '/jewellery');

  return (
    <>
      <JsonLd data={itemListJsonLd(
        col ? `${col.name} jewellery` : 'All jewellery',
        list.map((p) => `/products/${p.slug}`),
        base,
      )} />
      <JsonLd data={breadcrumbJsonLd([{ name: 'Home', href: '/' }, { name: 'Jewellery' }], base)} />
      <Breadcrumbs items={[{ name: 'Home', href: '/' }, { name: 'Jewellery' }]} />
      <header className="wrap pb-8">
        <h1 className="text-4xl sm:text-5xl">{col ? col.name : 'All Jewellery'}</h1>
        <p className="mt-2 max-w-xl text-sm text-muted">{col ? col.blurb : 'Rings, necklaces, earrings and more from verified jewellery shops.'}</p>
      </header>
      <Catalogue products={list} categories={categories} initialQuery={sp.q ?? ''} initialSort={sort} />
    </>
  );
}
