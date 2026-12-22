import Link from 'next/link';
import type { Metadata } from 'next';
import { ArrowRight, ArrowUpRight, Gem, ShieldCheck, Truck, BadgeCheck, MapPin } from 'lucide-react';
import { Photo } from '@/components/photo';
import { Hero, Marquee, Showcase } from '@/components/home-sections';
import { CountUp, Magnetic, Parallax, Stagger, StaggerItem } from '@/components/motion';
import { Initials, JsonLd, Stars } from '@/components/ui';
import { npr, type Product } from '@/lib/data';
import { getHomeContent, listCategories, listCollections, listProducts, listShops } from '@/lib/queries';
import { organizationJsonLd, matchCollection, websiteJsonLd } from '@/lib/seo';
import { seoPage } from '@/lib/seo-store';

export const revalidate = 60;

export async function generateMetadata(): Promise<Metadata> {
  const { metadata } = await seoPage('page:/', null, '/');
  return metadata;
}

function Heading({ eyebrow, title, href, cta, light }: { eyebrow: string; title: React.ReactNode; href?: string; cta?: string; light?: boolean }) {
  return (
    <div className="mb-12 flex flex-wrap items-end justify-between gap-6">
      <div>
        <p className={`eyebrow flex items-center gap-3 ${light ? '!text-gold-light' : ''}`}><span className="h-px w-8 bg-gold" />{eyebrow}</p>
        <h2 className={`mt-4 text-4xl leading-[1.05] sm:text-5xl lg:text-6xl ${light ? 'text-white' : ''}`}>{title}</h2>
      </div>
      {href && (
        <Link href={href} className={`group inline-flex items-center gap-2 text-[11px] font-medium uppercase tracking-[0.22em] ${light ? 'text-white hover:text-gold-light' : 'hover:text-gold-dark'}`}>
          {cta ?? 'View all'} <ArrowRight size={14} className="transition-transform duration-300 group-hover:translate-x-1" aria-hidden />
        </Link>
      )}
    </div>
  );
}

export default async function Home() {
  const [products, shops, categories, collections, home, seo] = await Promise.all([listProducts(), listShops(), listCategories(), listCollections(), getHomeContent(), seoPage('page:/', null, '/')]);
  const by = (f: (p: Product) => boolean, n = 4) => products.filter(f).slice(0, n);
  const trending = [...products].sort((a, b) => b.popularity - a.popularity);
  const tabs = [
    { id: 'trending', label: 'Trending', items: trending.slice(0, 8), href: '/jewellery' },
    { id: 'new', label: 'New Arrivals', items: [...products].sort((a, b) => b.order - a.order).slice(0, 8), href: '/jewellery?sort=newest' },
    { id: 'best', label: 'Best Sellers', items: [...products].sort((a, b) => (b.reviewCount ?? -1) - (a.reviewCount ?? -1)).slice(0, 8), href: '/jewellery?sort=rating' },
    { id: 'gold', label: 'Gold', items: by((p) => p.material === 'Gold' && p.purity === '22K', 8), href: '/jewellery?q=gold' },
    { id: 'diamond', label: 'Diamond', items: by((p) => /diamond/i.test(p.stone), 8), href: '/jewellery/diamond-rings' },
  ].filter((t) => t.items.length > 0);
  const bridal = by((p) => p.collection === 'Bridal Edit', 3);
  const featuredShops = shops.filter((s) => s.verified).slice(0, 3);
  // Only collections with at least one matching published product are linked (their
  // /jewellery?collection=… target must not 404) — same predicate as the sitemap.
  const linkedCollections = collections.filter((c) => products.some((p) => matchCollection(p, c))).slice(0, 4);
  const cities = new Set(shops.map((s) => s.city)).size;
  const [lead, ...restCats] = categories;

  return (
    <>
      {/* Marketplace identity only — never review aggregates (self-serving rule). */}
      <JsonLd data={organizationJsonLd(seo.global, seo.base)} />
      <JsonLd data={websiteJsonLd(seo.global, seo.base)} />
      <Hero image={home.heroImage} featured={trending[0]} stats={{ shops: shops.length, products: products.length }} />
      <Marquee items={['Hallmarked gold', 'Certified diamonds', 'Verified jewellers', 'Insured delivery', 'Lifetime care', '7-day exchange']} />

      {/* Categories — bento */}
      <section className="wrap py-24 sm:py-32">
        <Heading eyebrow="Browse by category" title={<>Find the piece <em className="text-gold-dark">made for you</em></>} href="/categories" cta="All categories" />
        <Stagger className="grid grid-flow-dense auto-rows-[200px] grid-cols-2 gap-3 sm:auto-rows-[240px] md:grid-cols-4 lg:gap-4">
          {lead && (
            <StaggerItem className="col-span-2 row-span-2">
              <CategoryTile c={lead} index={1} big />
            </StaggerItem>
          )}
          {restCats.slice(0, 8).map((c, i) => (
            <StaggerItem key={c.slug}>
              <CategoryTile c={c} index={i + 2} />
            </StaggerItem>
          ))}
        </Stagger>
        {restCats.length > 8 && (
          <div className="mt-6 flex flex-wrap gap-2">
            {restCats.slice(8).map((c) => <Link key={c.slug} href={`/jewellery/${c.slug}`} className="chip">{c.name}</Link>)}
          </div>
        )}
      </section>

      {/* Showcase tabs */}
      <section className="bg-ivory py-24 sm:py-32">
        <div className="wrap">
          <p className="eyebrow mb-6 flex items-center gap-3"><span className="h-px w-8 bg-gold" />The edit</p>
          <Showcase tabs={tabs} />
        </div>
      </section>

      {/* Editorial collections with parallax */}
      <section className="wrap py-24 sm:py-32">
        <Heading eyebrow="Curated collections" title={<>Stories told in <em className="text-gold-dark">gold</em></>} href="/collections" cta="All collections" />
        <div className="grid gap-4 md:grid-cols-12">
          {linkedCollections.map((c, i) => (
            <Link key={c.slug} href={`/jewellery?collection=${c.slug}`}
              className={`group relative block overflow-hidden bg-noir ${i === 0 ? 'md:col-span-7 md:row-span-2' : i === 1 ? 'md:col-span-5' : i === 2 ? 'md:col-span-5' : 'md:col-span-12'}`}>
              <Parallax className={i === 0 ? 'aspect-[4/5] md:aspect-auto md:h-full md:min-h-[640px]' : i === 3 ? 'aspect-[16/9] md:aspect-[21/7]' : 'aspect-[16/10]'} amount={40}>
                <Photo src={c.image} alt={c.name} sizes={i === 0 ? '60vw' : '40vw'} className="opacity-90 transition-transform duration-[1.4s] ease-lux group-hover:scale-105" />
              </Parallax>
              <div className="absolute inset-0 bg-gradient-to-t from-noir/85 via-noir/15 to-transparent" />
              <div className="absolute inset-x-0 bottom-0 flex items-end justify-between gap-4 p-6 text-white sm:p-9">
                <div>
                  <p className="text-[10.5px] uppercase tracking-[0.28em] text-gold-light">Collection 0{i + 1}</p>
                  <h3 className="mt-2 text-3xl sm:text-5xl">{c.name}</h3>
                  <p className="mt-2 max-w-sm text-[14px] font-light text-white/80">{c.blurb}</p>
                </div>
                <span className="grid h-12 w-12 shrink-0 place-items-center rounded-full border border-white/40 transition-all duration-500 group-hover:rotate-45 group-hover:border-gold group-hover:bg-gold group-hover:text-noir">
                  <ArrowUpRight size={18} aria-hidden />
                </span>
              </div>
            </Link>
          ))}
        </div>
      </section>

      {/* Stats band */}
      <section className="relative overflow-hidden bg-noir py-20 text-white grain">
        <div className="wrap grid grid-cols-2 gap-y-10 lg:grid-cols-4">
          {[
            { n: shops.length, l: 'Verified jewellers', I: BadgeCheck },
            { n: products.length, l: 'Pieces to explore', I: Gem },
            { n: cities, l: 'Cities across Nepal', I: MapPin },
            { n: categories.length, l: 'Jewellery categories', I: ShieldCheck },
          ].map(({ n, l, I }) => (
            <div key={l} className="flex flex-col items-center text-center">
              <I size={20} className="text-gold" aria-hidden />
              <p className="mt-4 font-serif text-6xl text-gold-shimmer sm:text-7xl"><CountUp to={n} /></p>
              <p className="mt-2 text-[11px] uppercase tracking-[0.24em] text-white/60">{l}</p>
            </div>
          ))}
        </div>
      </section>

      {/* Featured shops */}
      <section className="wrap py-24 sm:py-32">
        <Heading eyebrow="Trusted partners" title={<>Meet the <em className="text-gold-dark">jewellers</em></>} href="/shops" cta="All shops" />
        <Stagger className="grid gap-6 md:grid-cols-3">
          {featuredShops.map((s) => (
            <StaggerItem key={s.slug}>
              <Link href={`/shops/${s.slug}`} className="group block">
                <div className="sheen relative aspect-[4/5] overflow-hidden bg-bone">
                  <Photo src={s.cover} alt={`${s.name} jewellery`} sizes="33vw" className="transition-transform duration-[1.2s] ease-lux group-hover:scale-105" />
                  <div className="absolute inset-0 bg-gradient-to-t from-noir/80 via-transparent to-transparent" />
                  <div className="absolute left-5 top-5 flex items-center gap-1.5 rounded-full bg-white/90 px-2.5 py-1 text-[10px] font-medium uppercase tracking-[0.16em] text-gold-dark backdrop-blur"><BadgeCheck size={13} aria-hidden /> Verified</div>
                  <div className="absolute inset-x-0 bottom-0 p-6 text-white">
                    <Initials name={s.name} className="mb-4 h-12 w-12 border-white/60 bg-white/10 text-white backdrop-blur" />
                    <h3 className="text-3xl leading-tight">{s.name}</h3>
                    <p className="mt-1 flex items-center gap-1.5 text-[12px] text-white/75"><MapPin size={12} aria-hidden /> {s.city} · since {s.since}</p>
                  </div>
                </div>
                <div className="flex items-center justify-between border-b border-ink/10 py-4 text-[13px]">
                  <Stars value={s.rating} count={s.reviewCount} />
                  <span className="inline-flex items-center gap-1.5 text-[11px] uppercase tracking-[0.2em] transition-colors group-hover:text-gold-dark">View shop <ArrowRight size={13} className="transition-transform group-hover:translate-x-1" aria-hidden /></span>
                </div>
              </Link>
            </StaggerItem>
          ))}
        </Stagger>
      </section>

      {/* Bridal spotlight */}
      {bridal.length > 0 && (
        <section className="bg-bone">
          <div className="grid lg:grid-cols-2">
            <Parallax className="min-h-[420px] lg:min-h-[720px]" amount={70}>
              <Photo src={bridal[0].images[0]} alt="Bridal jewellery" sizes="50vw" />
            </Parallax>
            <div className="flex flex-col justify-center px-6 py-16 sm:px-14 lg:px-20">
              <p className="eyebrow flex items-center gap-3"><span className="h-px w-8 bg-gold" />Wedding season</p>
              <h2 className="mt-4 text-5xl leading-[1.02] sm:text-6xl">The Bridal <em className="text-gold-dark">Edit</em></h2>
              <p className="mt-6 max-w-md text-[15px] font-light leading-relaxed text-muted">Pearl, diamond and heritage gold sets from jewellers who have dressed brides for generations. Fitted, insured and delivered in time for the day.</p>
              <ul className="mt-10 divide-y divide-ink/10 border-y border-ink/10">
                {bridal.map((p) => (
                  <li key={p.slug}>
                    <Link href={`/products/${p.slug}`} className="group flex items-center gap-5 py-4">
                      <span className="relative h-16 w-14 shrink-0 overflow-hidden bg-white"><Photo src={p.images[0]} alt="" sizes="56px" className="transition-transform duration-700 group-hover:scale-110" /></span>
                      <span className="flex-1">
                        <span className="block font-serif text-xl transition-colors group-hover:text-gold-dark">{p.name}</span>
                        <span className="text-[12px] text-muted">{p.shopName}</span>
                      </span>
                      <span className="price text-[14px]">{npr(p.price)}</span>
                    </Link>
                  </li>
                ))}
              </ul>
              <div className="mt-10"><Link href="/jewellery/bridal-jewellery" className="btn-dark">Shop bridal <ArrowRight size={15} aria-hidden /></Link></div>
            </div>
          </div>
        </section>
      )}

      {/* Reviews */}
      <section className="wrap py-24 sm:py-32">
        <Heading eyebrow="Kind words" title={<>Loved across <em className="text-gold-dark">Nepal</em></>} />
        <Stagger className="grid gap-6 md:grid-cols-3">
          {home.reviews.map((r, i) => (
            <StaggerItem key={i}>
              <figure className="relative h-full border border-ink/10 bg-white p-8 transition-[border-color,box-shadow,transform] duration-500 ease-lux hover:-translate-y-1 hover:border-gold/50 hover:shadow-[0_24px_50px_-28px_rgba(20,17,15,0.4)]">
                <span aria-hidden className="absolute right-6 top-2 font-serif text-[96px] leading-none text-gold/20">&ldquo;</span>
                <Stars value={r.rating} />
                <blockquote className="mt-5 font-serif text-[22px] leading-snug">{r.text}</blockquote>
                <figcaption className="mt-7 flex items-center gap-3 border-t border-ink/10 pt-5">
                  <Initials name={r.name} className="h-10 w-10 text-sm" />
                  <span className="text-[12px] leading-tight"><span className="block font-medium text-ink">{r.name}</span><span className="text-muted">{r.shop} · {r.date}</span></span>
                </figcaption>
              </figure>
            </StaggerItem>
          ))}
        </Stagger>
      </section>

      {/* Partner CTA */}
      <section className="wrap pb-24 sm:pb-32">
        <div className="grain relative isolate overflow-hidden bg-noir px-6 py-20 text-center text-white sm:px-16 sm:py-28">
          <div className="absolute inset-0 -z-10 opacity-35"><Photo src={home.partnerImage} alt="" sizes="100vw" /></div>
          <div className="absolute inset-0 -z-10 bg-[radial-gradient(ellipse_at_center,rgba(20,17,15,0.55),rgba(20,17,15,0.95))]" />
          <p className="eyebrow flex items-center justify-center gap-3 !text-gold-light"><span className="h-px w-8 bg-gold" />For jewellers<span className="h-px w-8 bg-gold" /></p>
          <h2 className="mx-auto mt-5 max-w-3xl text-5xl leading-[1.02] sm:text-7xl">Become a <span className="text-gold-shimmer italic">Jewellery Partner</span></h2>
          <p className="mx-auto mt-6 max-w-xl text-[15px] font-light leading-relaxed text-white/75">Open your own storefront on Aurelia. List your collections, manage orders and reach customers across Nepal. Every shop is reviewed and verified before going live.</p>
          <div className="mt-10 flex flex-wrap justify-center gap-3">
            <Magnetic><Link href="/register-shop" className="btn-gold">Register your shop <ArrowRight size={15} aria-hidden /></Link></Magnetic>
            <Magnetic><Link href="/vendor" className="btn-ghost-light">Vendor dashboard</Link></Magnetic>
          </div>
          <ul className="mx-auto mt-14 grid max-w-3xl gap-6 text-left text-[13px] text-white/70 sm:grid-cols-3">
            {[[Truck, 'Insured delivery handled per shop'], [ShieldCheck, 'Verified, trusted storefront'], [Gem, 'Your own catalogue & orders']].map(([I, t], i) => {
              const Icon = I as typeof Truck;
              return <li key={i} className="flex items-center gap-3 border-t border-white/15 pt-4"><Icon size={16} className="shrink-0 text-gold" aria-hidden />{t as string}</li>;
            })}
          </ul>
        </div>
      </section>
    </>
  );
}

function CategoryTile({ c, index, big }: { c: { slug: string; name: string; image: string; blurb: string }; index: number; big?: boolean }) {
  return (
    <Link href={`/jewellery/${c.slug}`} className="group relative block h-full overflow-hidden bg-bone">
      <div className="sheen absolute inset-0">
        <Photo src={c.image} alt={`${c.name} collection`} sizes={big ? '(max-width:768px) 100vw, 50vw' : '(max-width:768px) 50vw, 25vw'}
          className="transition-transform duration-[1.2s] ease-lux group-hover:scale-110" />
      </div>
      <div className="absolute inset-0 bg-gradient-to-t from-noir/80 via-noir/5 to-transparent transition-opacity duration-500 group-hover:opacity-90" />
      <span className="absolute left-4 top-4 text-[11px] font-medium tracking-[0.2em] text-white/80">{String(index).padStart(2, '0')}</span>
      <div className="absolute inset-x-0 bottom-0 p-4 text-white sm:p-6">
        <h3 className={big ? 'text-4xl sm:text-5xl' : 'text-xl sm:text-2xl'}>{c.name}</h3>
        {big && <p className="mt-2 max-w-sm text-[14px] font-light text-white/80">{c.blurb}</p>}
        <p className="mt-2 flex translate-y-2 items-center gap-1.5 text-[10.5px] uppercase tracking-[0.22em] text-gold-light opacity-0 transition-all duration-500 ease-lux group-hover:translate-y-0 group-hover:opacity-100 max-md:translate-y-0 max-md:opacity-100">
          Shop now <ArrowRight size={12} aria-hidden />
        </p>
      </div>
    </Link>
  );
}
