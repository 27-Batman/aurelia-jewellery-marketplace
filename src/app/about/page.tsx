import type { Metadata } from 'next';
import Link from 'next/link';
import { Breadcrumbs, JsonLd } from '@/components/ui';
import { Photo } from '@/components/photo';
import { getAbout, getHomeContent } from '@/lib/queries';
import { breadcrumbJsonLd } from '@/lib/seo';
import { seoPage } from '@/lib/seo-store';

// Global CMS (Phase 2 Step 13): copy comes from SiteContent `page:about` with
// the original hardcoded text as fallbacks — an empty table renders as before.
// Phase 3: SeoMeta `page:/about` overrides sit above the CMS meta fields.
export const revalidate = 60;

export async function generateMetadata(): Promise<Metadata> {
  const a = await getAbout();
  const { metadata } = await seoPage('page:/about', {
    title: a.metaTitle,
    description: a.metaDescription,
    canonical: '/about',
  }, '/about');
  return metadata;
}

export default async function AboutPage() {
  const [a, home, seo] = await Promise.all([getAbout(), getHomeContent(), seoPage('page:/about', null, '/about')]);
  return (
    <>
      <JsonLd data={breadcrumbJsonLd([{ name: 'Home', href: '/' }, { name: 'About Us' }], seo.base)} />
      <Breadcrumbs items={[{ name: 'Home', href: '/' }, { name: 'About Us' }]} />
      <section className="wrap grid gap-10 pb-16 md:grid-cols-2 md:items-center">
        <div>
          <p className="eyebrow">{a.eyebrow}</p>
          <h1 className="mt-3 text-4xl sm:text-5xl">{a.heading}</h1>
          {a.story.map((p, i) => (
            <p key={i} className={`${i === 0 ? 'mt-5' : 'mt-4'} text-[15px] leading-relaxed text-muted`}>{p}</p>
          ))}
          <div className="mt-7 flex gap-3"><Link href="/shops" className="btn-dark">Explore shops</Link><Link href="/register-shop" className="btn-line">Become a partner</Link></div>
        </div>
        <div className="relative aspect-[4/3] bg-bone"><Photo src={home.partnerImage} alt="Gold rings on a presentation box" /></div>
      </section>
      <section id="delivery" className="bg-ivory py-16">
        <div className="wrap grid gap-8 md:grid-cols-3">
          {a.features.map((f, i) => (
            <div key={i}><h2 className="text-2xl">{f.title}</h2><p className="mt-2 text-[14px] leading-relaxed text-muted">{f.body}</p></div>
          ))}
        </div>
      </section>
    </>
  );
}
