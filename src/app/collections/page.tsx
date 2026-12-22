import type { Metadata } from 'next';
import Link from 'next/link';
import { Breadcrumbs, JsonLd } from '@/components/ui';
import { Photo } from '@/components/photo';
import { listCollections, listProducts } from '@/lib/queries';
import { breadcrumbJsonLd, itemListJsonLd, matchCollection, type PageAuto } from '@/lib/seo';
import { seoPage } from '@/lib/seo-store';

const auto: PageAuto = {
  title: 'Jewellery Collections',
  description: 'Curated jewellery collections: Heritage Gold, Everyday Fine, Bridal Edit and Brilliant Diamonds.',
  canonical: '/collections',
};

export const revalidate = 60;

export async function generateMetadata(): Promise<Metadata> {
  const { metadata } = await seoPage('page:/collections', auto, '/collections');
  return metadata;
}

export default async function CollectionsPage() {
  const [collections, products, seo] = await Promise.all([listCollections(), listProducts(), seoPage('page:/collections', auto, '/collections')]);
  // A collection only gets a link (and a sitemap entry) when it exists AND has at least
  // one matching published product of an approved shop — otherwise its target would 404.
  const eligible = collections.filter((c) => products.some((p) => matchCollection(p, c)));
  return (
    <>
      <JsonLd data={itemListJsonLd('Jewellery collections', eligible.map((c) => `/jewellery?collection=${c.slug}`), seo.base)} />
      <JsonLd data={breadcrumbJsonLd([{ name: 'Home', href: '/' }, { name: 'Collections' }], seo.base)} />
      <Breadcrumbs items={[{ name: 'Home', href: '/' }, { name: 'Collections' }]} />
      <header className="wrap pb-8"><h1 className="text-4xl sm:text-5xl">Collections</h1></header>
      <div className="wrap grid gap-4 pb-20 md:grid-cols-2">
        {collections.map((c) => {
          const card = (
            <>
              <Photo src={c.image} alt={c.name} className="transition-transform duration-700 group-hover:scale-105" />
              <div className="absolute inset-0 bg-gradient-to-t from-ink/70 via-ink/10 to-transparent" />
              <div className="absolute bottom-0 p-6 text-white sm:p-8">
                <h2 className="text-3xl sm:text-4xl">{c.name}</h2>
                <p className="mt-1 text-[13px] text-white/85">{c.blurb}</p>
              </div>
            </>
          );
          return eligible.some((e) => e.slug === c.slug) ? (
            <Link key={c.slug} href={`/jewellery?collection=${c.slug}`} className="group relative block aspect-[16/10] overflow-hidden bg-bone">{card}</Link>
          ) : (
            // Not (yet) linkable: no published products match, so /jewellery?collection=… would 404.
            <div key={c.slug} className="group relative block aspect-[16/10] overflow-hidden bg-bone opacity-60" aria-disabled="true">{card}</div>
          );
        })}
      </div>
    </>
  );
}
