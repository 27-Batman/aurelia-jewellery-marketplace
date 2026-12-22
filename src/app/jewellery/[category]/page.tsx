import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { Breadcrumbs, JsonLd } from '@/components/ui';
import { Catalogue } from '@/components/catalogue';
import { type Category } from '@/lib/data';
import { listCategories, listProducts } from '@/lib/queries';
import { breadcrumbJsonLd, itemListJsonLd, type PageAuto } from '@/lib/seo';
import { seoPage } from '@/lib/seo-store';

export const revalidate = 60;


type Props = { params: Promise<{ category: string }> };

const categoryAuto = (c: Category): PageAuto => ({
  title: `${c.name} — Shop ${c.name} from Verified Jewellers`,
  description: `${c.blurb} Compare ${c.name.toLowerCase()} from trusted jewellery shops in Nepal.`,
  canonical: `/jewellery/${c.slug}`,
  ogTitle: `${c.name} | Aurelia`,
  ogDescription: c.blurb,
  ogImage: c.image,
});

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { category } = await params;
  const c = (await listCategories()).find((x) => x.slug === category);
  if (!c) return {};
  const { metadata } = await seoPage(`category:${c.slug}`, categoryAuto(c), `/jewellery/${c.slug}`);
  return metadata;
}

export default async function CategoryPage({ params }: Props) {
  const { category } = await params;
  const categories = await listCategories();
  const c = categories.find((x) => x.slug === category);
  if (!c) notFound();
  const [list, seo] = await Promise.all([
    listProducts({ category: { slug: c.slug } }),
    seoPage(`category:${c.slug}`, categoryAuto(c), `/jewellery/${c.slug}`),
  ]);

  return (
    <>
      <JsonLd data={itemListJsonLd(c.name, list.map((p) => `/products/${p.slug}`), seo.base)} />
      <JsonLd data={breadcrumbJsonLd([
        { name: 'Home', href: '/' }, { name: 'Jewellery', href: '/jewellery' }, { name: c.name },
      ], seo.base)} />
      <Breadcrumbs items={[{ name: 'Home', href: '/' }, { name: 'Jewellery', href: '/jewellery' }, { name: c.name }]} />
      <header className="wrap pb-8">
        <h1 className="text-4xl sm:text-5xl">{c.name}</h1>
        <p className="mt-2 max-w-xl text-sm text-muted">{c.blurb}</p>
        <div className="mt-5 flex flex-wrap gap-2">
          {categories.map((x) => (
            <Link key={x.slug} href={`/jewellery/${x.slug}`} className={`chip ${x.slug === c.slug ? 'chip-on' : ''}`}>{x.name}</Link>
          ))}
        </div>
      </header>
      <Catalogue products={list} categories={categories} initialCategory={c.slug} lockCategory emptyHint="No shops have listed this category yet." />
    </>
  );
}
