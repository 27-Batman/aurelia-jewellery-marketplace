import type { Metadata } from 'next';
import { Breadcrumbs, JsonLd } from '@/components/ui';
import { ShopDirectory } from '@/components/shop-directory';
import { listCategories, listShops } from '@/lib/queries';
import { breadcrumbJsonLd, itemListJsonLd, type PageAuto } from '@/lib/seo';
import { seoPage } from '@/lib/seo-store';

export const revalidate = 60;


const auto: PageAuto = {
  title: 'Jewellery Shops in Nepal',
  description: 'Discover verified jewellery shops. Search by name, location, category and rating, and explore each shop’s collections.',
  canonical: '/shops',
};

export async function generateMetadata(): Promise<Metadata> {
  const { metadata } = await seoPage('page:/shops', auto, '/shops');
  return metadata;
}

export default async function ShopsPage() {
  const [shops, categories, seo] = await Promise.all([listShops(), listCategories(), seoPage('page:/shops', auto, '/shops')]);
  return (
    <>
      <JsonLd data={itemListJsonLd('Jewellery shops in Nepal', shops.map((s) => `/shops/${s.slug}`), seo.base)} />
      <JsonLd data={breadcrumbJsonLd([{ name: 'Home', href: '/' }, { name: 'Jewellery Shops' }], seo.base)} />
      <Breadcrumbs items={[{ name: 'Home', href: '/' }, { name: 'Jewellery Shops' }]} />
      <header className="wrap pb-8">
        <h1 className="text-4xl sm:text-5xl">Jewellery Shops</h1>
        <p className="mt-2 max-w-xl text-sm text-muted">Every shop is reviewed by our team. Open a storefront to see its collections, policies and reviews.</p>
      </header>
      <ShopDirectory shops={shops} categories={categories} />
    </>
  );
}
