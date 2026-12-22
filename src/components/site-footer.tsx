'use client';
import Link from 'next/link';
import { useState } from 'react';
import { ArrowRight, Check } from 'lucide-react';
import type { Category } from '@/lib/data';

function Newsletter() {
  const [done, setDone] = useState(false);
  const [email, setEmail] = useState('');
  return (
    <div className="grid gap-8 border-b border-white/10 pb-14 lg:grid-cols-2 lg:items-end">
      <div>
        <p className="eyebrow flex items-center gap-3 !text-gold-light"><span className="h-px w-8 bg-gold" />The private list</p>
        <h3 className="mt-4 text-4xl leading-tight text-white sm:text-5xl">New shops, new collections, <em className="text-gold-light">first.</em></h3>
      </div>
      {done ? (
        <p className="flex items-center gap-2 text-gold-light" role="status"><Check size={18} aria-hidden /> Thank you, you are on the list.</p>
      ) : (
        <form onSubmit={(e) => { e.preventDefault(); setDone(true); }} className="group flex border-b border-white/30 focus-within:border-gold">
          <label htmlFor="nl" className="sr-only">Email address</label>
          <input id="nl" type="email" required autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="Your email address"
            className="min-h-[52px] flex-1 bg-transparent text-[15px] text-white outline-none placeholder:text-white/40" />
          <button aria-label="Subscribe" className="grid h-[52px] w-12 place-items-center text-gold-light transition-transform duration-300 hover:translate-x-1"><ArrowRight size={20} /></button>
        </form>
      )}
    </div>
  );
}

export function SiteFooter({ categories }: { categories: Category[] }) {
  const col = 'mb-5 text-[10.5px] font-medium uppercase tracking-[0.26em] text-gold-light';
  const link = 'block py-1.5 text-[13.5px] text-white/60 transition-colors duration-300 hover:text-white';
  return (
    <footer className="grain relative overflow-hidden bg-noir text-white">
      <div className="wrap pt-20">
        <Newsletter />
        <div className="grid gap-10 py-14 sm:grid-cols-2 lg:grid-cols-[1.4fr_1fr_1fr_1fr_1fr]">
          <div>
            <p className="max-w-xs text-[13.5px] leading-relaxed text-white/60">A marketplace connecting trusted jewellery shops with customers across Nepal. Every shop is verified before it goes live.</p>
          </div>
          <div>
            <h4 className={col}>Shop</h4>
            {categories.slice(0, 6).map((c) => <Link key={c.slug} href={`/jewellery/${c.slug}`} className={link}>{c.name}</Link>)}
          </div>
          <div>
            <h4 className={col}>Discover</h4>
            <Link href="/jewellery" className={link}>All Jewellery</Link>
            <Link href="/shops" className={link}>Jewellery Shops</Link>
            <Link href="/collections" className={link}>Collections</Link>
            <Link href="/categories" className={link}>Categories</Link>
          </div>
          <div>
            <h4 className={col}>Sell with us</h4>
            <Link href="/register-shop" className={link}>Register your shop</Link>
            <Link href="/vendor" className={link}>Vendor dashboard</Link>
            <Link href="/about" className={link}>About Aurelia</Link>
          </div>
          <div>
            <h4 className={col}>Customer care</h4>
            <Link href="/account" className={link}>My account</Link>
            <Link href="/cart" className={link}>Cart</Link>
            <Link href="/about#delivery" className={link}>Delivery and returns</Link>
            <Link href="/admin" className={link}>Admin</Link>
          </div>
        </div>
      </div>
      <p aria-hidden className="select-none text-center font-serif text-[22vw] leading-[0.8] tracking-[0.06em] text-transparent [-webkit-text-stroke:1px_rgba(198,161,91,0.35)]">
        AURELIA
      </p>
      <div className="wrap flex flex-col justify-between gap-2 border-t border-white/10 py-6 text-[12px] text-white/45 sm:flex-row">
        <p>© {new Date().getFullYear()} Aurelia Marketplace. Prices in NPR.</p>
        <p>Sample catalogue · Photography by Unsplash contributors</p>
      </div>
    </footer>
  );
}
