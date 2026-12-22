'use client';
import Link from 'next/link';
import { useState } from 'react';
import { AnimatePresence, motion, useScroll, useTransform, useReducedMotion } from 'framer-motion';
import { ArrowRight, ArrowUpRight, BadgeCheck } from 'lucide-react';
import clsx from 'clsx';
import { Photo } from './photo';
import { ProductCard } from './product-card';
import { Magnetic, SplitWords, Tilt } from './motion';
import { npr, type Product } from '@/lib/data';

const ease = [0.22, 1, 0.36, 1] as const;

export function Hero({ image, featured, stats }: { image: string; featured?: Product; stats: { shops: number; products: number } }) {
  const reduce = useReducedMotion();
  const { scrollY } = useScroll();
  const y = useTransform(scrollY, [0, 800], reduce ? [0, 0] : [0, 160]);
  const fade = useTransform(scrollY, [0, 500], [1, reduce ? 1 : 0]);

  return (
    <section className="grain relative isolate min-h-[100svh] overflow-hidden bg-noir text-white">
      <motion.div style={{ y }} className="absolute inset-0 -z-10">
        <div className="absolute inset-0 animate-kenburns">
          <Photo src={image} alt="Woman wearing layered gold necklaces" priority sizes="100vw" className="object-[60%_30%]" />
        </div>
      </motion.div>
      <div className="absolute inset-0 -z-10 bg-[radial-gradient(ellipse_at_70%_40%,transparent_0%,rgba(20,17,15,0.35)_45%,rgba(20,17,15,0.9)_100%)]" />
      <div className="absolute inset-0 -z-10 bg-gradient-to-r from-noir/85 via-noir/40 to-transparent" />

      <motion.div style={{ opacity: fade }} className="wrap flex min-h-[100svh] flex-col justify-end pb-16 pt-36 sm:pb-24">
        <div className="grid items-end gap-12 lg:grid-cols-[1.35fr_1fr]">
          <div>
            <motion.p initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.8, delay: 0.1, ease }}
              className="eyebrow flex items-center gap-3 !text-gold-light">
              <span className="h-px w-10 bg-gold" /> The jewellery marketplace of Nepal
            </motion.p>
            <h1 className="mt-6 text-[44px] leading-[0.98] sm:text-7xl lg:text-[88px]">
              <SplitWords text="Discover Jewellery That Defines Your Style." accent="Defines" delay={0.25} />
            </h1>
            <motion.p initial={{ opacity: 0, y: 16 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.9, delay: 0.9, ease }}
              className="mt-7 max-w-xl text-[15px] font-light leading-relaxed text-white/80 sm:text-base">
              Explore beautiful jewellery collections from trusted jewellery shops. Discover timeless designs, compare collections and find the perfect jewellery for every occasion.
            </motion.p>
            <motion.div initial={{ opacity: 0, y: 16 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.9, delay: 1.05, ease }}
              className="mt-10 flex flex-wrap gap-3">
              <Magnetic><Link href="/jewellery" className="btn-gold">Explore Jewellery <ArrowRight size={15} aria-hidden /></Link></Magnetic>
              <Magnetic><Link href="/shops" className="btn-ghost-light">Explore Jewellery Shops</Link></Magnetic>
            </motion.div>
            <motion.dl initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ duration: 1, delay: 1.3 }}
              className="mt-14 flex gap-10 border-t border-white/15 pt-6 text-white/70">
              <div><dt className="text-[10.5px] uppercase tracking-[0.24em]">Verified shops</dt><dd className="mt-1 font-serif text-3xl text-white">{stats.shops}</dd></div>
              <div><dt className="text-[10.5px] uppercase tracking-[0.24em]">Pieces listed</dt><dd className="mt-1 font-serif text-3xl text-white">{stats.products}</dd></div>
              <div className="hidden sm:block"><dt className="text-[10.5px] uppercase tracking-[0.24em]">Delivery</dt><dd className="mt-1 font-serif text-3xl text-white">Insured</dd></div>
            </motion.dl>
          </div>

          {featured && (
            <motion.div initial={{ opacity: 0, y: 40, scale: 0.96 }} animate={{ opacity: 1, y: 0, scale: 1 }} transition={{ duration: 1.1, delay: 0.8, ease }}
              className="hidden justify-self-end lg:block">
              <Tilt className="animate-float">
                <Link href={`/products/${featured.slug}`}
                  className="group block w-[300px] border border-white/20 bg-white/10 p-3 shadow-[0_30px_80px_-20px_rgba(0,0,0,0.6)] backdrop-blur-xl transition-colors hover:border-gold/60">
                  <div className="sheen relative aspect-square overflow-hidden bg-bone">
                    <Photo src={featured.images[0]} alt={featured.name} sizes="300px" className="transition-transform duration-1000 ease-lux group-hover:scale-110" />
                  </div>
                  <div className="flex items-end justify-between gap-3 px-1 pb-1 pt-4">
                    <div>
                      <p className="text-[10px] uppercase tracking-[0.24em] text-gold-light">Piece of the week</p>
                      <p className="mt-1 font-serif text-xl leading-tight">{featured.name}</p>
                      <p className="price mt-1 text-[13px] text-white/75">{npr(featured.price)} · {featured.shopName}</p>
                    </div>
                    <span className="grid h-10 w-10 shrink-0 place-items-center rounded-full border border-white/30 transition-all duration-500 group-hover:rotate-45 group-hover:border-gold group-hover:bg-gold group-hover:text-noir">
                      <ArrowUpRight size={16} aria-hidden />
                    </span>
                  </div>
                </Link>
              </Tilt>
            </motion.div>
          )}
        </div>
      </motion.div>

      <div aria-hidden className="absolute bottom-6 left-1/2 hidden -translate-x-1/2 flex-col items-center gap-2 text-[10px] uppercase tracking-[0.3em] text-white/60 sm:flex">
        Scroll
        <span className="relative h-10 w-px overflow-hidden bg-white/20"><span className="absolute inset-x-0 top-0 h-1/2 animate-scrollcue bg-gold" /></span>
      </div>
    </section>
  );
}

export function Marquee({ items }: { items: string[] }) {
  const row = [...items, ...items];
  return (
    <div className="group relative overflow-hidden border-y border-gold/25 bg-noir py-5 text-gold-light" aria-label={items.join(', ')}>
      <div aria-hidden className="flex w-max animate-marquee gap-12 whitespace-nowrap group-hover:[animation-play-state:paused]">
        {[...row, ...row].map((t, i) => (
          <span key={i} className="flex items-center gap-12 font-serif text-2xl italic">
            {t}<span className="text-sm not-italic text-gold">◆</span>
          </span>
        ))}
      </div>
    </div>
  );
}

type Tab = { id: string; label: string; items: Product[]; href: string };

export function Showcase({ tabs }: { tabs: Tab[] }) {
  const [id, setId] = useState(tabs[0].id);
  const cur = tabs.find((t) => t.id === id)!;
  return (
    <div>
      <div className="mb-10 flex flex-wrap items-end justify-between gap-6">
        <div role="tablist" aria-label="Featured jewellery" className="-mx-3 flex max-w-full gap-1 overflow-x-auto overflow-y-hidden pb-1 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
          {tabs.map((t) => (
            <button key={t.id} role="tab" aria-selected={id === t.id} aria-controls="showcase-panel" onClick={() => setId(t.id)}
              className={clsx('relative min-h-[44px] whitespace-nowrap px-3 font-serif text-2xl transition-colors lg:text-[28px]', id === t.id ? 'text-ink' : 'text-ink/35 hover:text-ink/70')}>
              {t.label}
              {id === t.id && <motion.span layoutId="tab-underline" className="absolute inset-x-3 bottom-0 h-px bg-gold" transition={{ type: 'spring', stiffness: 380, damping: 32 }} />}
            </button>
          ))}
        </div>
        <Link href={cur.href} className="group inline-flex items-center gap-2 text-[11px] font-medium uppercase tracking-[0.22em] hover:text-gold-dark">
          View all <ArrowRight size={14} className="transition-transform duration-300 group-hover:translate-x-1" aria-hidden />
        </Link>
      </div>
      <div id="showcase-panel" role="tabpanel" aria-label={cur.label} className="min-h-[420px]">
        <AnimatePresence mode="wait">
          <motion.div key={id} initial={{ opacity: 0, y: 18 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -10, transition: { duration: 0.2 } }} transition={{ duration: 0.5, ease }}
            className="grid grid-cols-2 gap-x-4 gap-y-12 lg:grid-cols-4">
            {cur.items.map((p) => <ProductCard key={p.slug} p={p} />)}
          </motion.div>
        </AnimatePresence>
      </div>
    </div>
  );
}

export function VerifiedPill() {
  return <span className="inline-flex items-center gap-1.5 rounded-full bg-white/90 px-2.5 py-1 text-[10px] font-medium uppercase tracking-[0.16em] text-gold-dark backdrop-blur"><BadgeCheck size={13} aria-hidden /> Verified</span>;
}
