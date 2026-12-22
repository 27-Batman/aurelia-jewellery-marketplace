import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { Clock, Mail, MapPin, Phone } from 'lucide-react';
import { Breadcrumbs, Initials, JsonLd, Stars, Verified } from '@/components/ui';
import { Photo } from '@/components/photo';
import { Catalogue } from '@/components/catalogue';
import { SITE, type Shop } from '@/lib/data';
import { getShop, listCategories, listProducts, listReviews } from '@/lib/queries';
import { breadcrumbJsonLd, type PageAuto } from '@/lib/seo';
import { seoPage } from '@/lib/seo-store';

export const revalidate = 60;


type Props = { params: Promise<{ slug: string }> };

/** Automatic (entity-derived) meta — the layer below any SeoMeta override. */
const shopAuto = (s: Shop): PageAuto => ({
  title: `${s.name} — Jewellery in ${s.city}`,
  description: `${s.tagline}. ${s.about.split('. ')[0]}.`,
  canonical: `/shops/${s.slug}`,
  ogTitle: `${s.name} | ${SITE.name}`,
  ogDescription: s.tagline,
  ogImage: s.cover,
});

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const s = await getShop((await params).slug);
  if (!s) return {};
  const { metadata } = await seoPage(`shop:${s.slug}`, shopAuto(s), `/shops/${s.slug}`);
  return metadata;
}

export default async function ShopPage({ params }: Props) {
  const s = await getShop((await params).slug);
  if (!s) notFound();
  const [list, categories, reviews, seo] = await Promise.all([
    listProducts({ shop: { slug: s.slug } }),
    listCategories(),
    listReviews({ shopSlug: s.slug }),
    seoPage(`shop:${s.slug}`, shopAuto(s), `/shops/${s.slug}`),
  ]);
  const genuine = s.rating !== null && (s.reviewCount ?? 0) > 0;

  return (
    <>
      <JsonLd data={breadcrumbJsonLd([
        { name: 'Home', href: '/' }, { name: 'Shops', href: '/shops' }, { name: s.name },
      ], seo.base)} />
      <JsonLd data={{
        '@context': 'https://schema.org', '@type': 'JewelryStore', name: s.name, image: s.cover, url: `${seo.base}/shops/${s.slug}`,
        telephone: s.phone, email: s.email,
        address: { '@type': 'PostalAddress', streetAddress: s.address, addressLocality: s.city, addressCountry: 'NP' },
        // Phase 3: built only from the real shop record; AggregateRating only when
        // genuine Review rows exist (seeded columns are never emitted).
        ...(genuine ? { aggregateRating: { '@type': 'AggregateRating', ratingValue: s.rating, reviewCount: s.reviewCount } } : {}),
      }} />
      <div className="relative h-56 bg-bone sm:h-72 lg:h-80">
        <Photo src={s.cover} alt={`${s.name} storefront cover`} priority sizes="100vw" />
        <div className="absolute inset-0 bg-gradient-to-t from-ink/50 to-transparent" />
      </div>
      <div className="wrap">
        <div className="relative -mt-12 flex flex-col gap-5 sm:-mt-14 sm:flex-row sm:items-end">
          <Initials name={s.name} className="h-24 w-24 shrink-0 border-4 border-white text-3xl shadow-md sm:h-28 sm:w-28" />
          <div className="pb-1">
            <div className="flex flex-wrap items-center gap-3"><h1 className="text-4xl sm:text-5xl">{s.name}</h1>{s.verified && <Verified />}</div>
            <p className="mt-1 text-sm text-muted">{s.tagline} · Since {s.since}</p>
            <div className="mt-2 flex items-center gap-4">{s.rating !== null && <Stars value={s.rating} count={s.reviewCount} />}<span className="text-[12px] text-muted">{list.length} products</span></div>
          </div>
        </div>
        <Breadcrumbs items={[{ name: 'Home', href: '/' }, { name: 'Shops', href: '/shops' }, { name: s.name }]} />

        <div className="grid gap-10 pb-12 lg:grid-cols-[1.4fr_1fr]">
          <div>
            <h2 className="text-2xl">About the shop</h2>
            <p className="mt-3 max-w-2xl text-[14px] leading-relaxed text-muted">{s.about}</p>
            <h3 className="mt-8 text-xl">Categories</h3>
            <div className="mt-3 flex flex-wrap gap-2">
              {s.categories.map((c) => <Link key={c} href={`/jewellery/${c}`} className="chip">{categories.find((x) => x.slug === c)?.name}</Link>)}
            </div>
            <h3 className="mt-8 text-xl">Collections</h3>
            <div className="mt-3 flex flex-wrap gap-2">{s.collections.map((c) => <span key={c} className="chip">{c}</span>)}</div>
          </div>
          <aside className="space-y-3 bg-ivory p-6 text-[13px]">
            <h2 className="text-2xl">Visit or contact</h2>
            <p className="flex gap-2.5"><MapPin size={16} className="mt-0.5 shrink-0 text-gold-dark" />{s.address}</p>
            <p className="flex gap-2.5"><Phone size={16} className="mt-0.5 shrink-0 text-gold-dark" /><a href={`tel:${s.phone.replace(/\s/g, '')}`} className="hover:text-gold-dark">{s.phone}</a></p>
            <p className="flex gap-2.5"><Mail size={16} className="mt-0.5 shrink-0 text-gold-dark" /><a href={`mailto:${s.email}`} className="hover:text-gold-dark">{s.email}</a></p>
            <div className="flex gap-2.5"><Clock size={16} className="mt-0.5 shrink-0 text-gold-dark" /><div>{s.hours.map((h) => <p key={h}>{h}</p>)}</div></div>
          </aside>
        </div>
      </div>

      <div id="products" className="wrap pb-6"><h2 className="text-3xl">All products</h2></div>
      <Catalogue products={list} categories={categories} lockShop emptyHint="This shop has no products listed yet." />

      <section className="bg-bone py-16">
        <div className={`wrap grid gap-12 ${reviews.length ? 'md:grid-cols-2' : ''}`}>
          {reviews.length > 0 && (
            <div>
              <h2 className="text-3xl">Customer reviews</h2>
              <div className="mt-6 space-y-5">
                {reviews.map((r) => (
                  <figure key={r.id} className="bg-white p-5">
                    <div className="flex items-center justify-between"><figcaption className="text-sm font-medium">{r.name}</figcaption><span className="text-[12px] text-muted">{r.date}</span></div>
                    <div className="mt-1"><Stars value={r.rating} /></div>
                    <blockquote className="mt-2 text-[14px] leading-relaxed text-muted">{r.text}</blockquote>
                  </figure>
                ))}
              </div>
            </div>
          )}
          <div>
            <h2 className="text-3xl">Shop policies</h2>
            <ul className="mt-6 space-y-3 text-[14px] text-muted">{s.policies.map((p) => <li key={p} className="flex gap-3 border-b border-ink/10 pb-3"><span className="text-gold-dark">◆</span>{p}</li>)}</ul>
          </div>
        </div>
      </section>
    </>
  );
}
