'use client';
import { useState } from 'react';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import clsx from 'clsx';
import { Heart, Mail } from 'lucide-react';
import { Photo } from './photo';
import { Stars, Verified } from './ui';
import { npr, type Product, type Shop } from '@/lib/data';
import { useStore } from '@/lib/store';

export function ProductView({ p, shop }: { p: Product; shop: Shop }) {
  const [img, setImg] = useState(0);
  const [size, setSize] = useState(p.sizes[0]);
  const [added, setAdded] = useState(false);
  const { addToCart, buyNow, wishlist, toggleWish } = useStore();
  const router = useRouter();
  const wished = wishlist.includes(p.slug);
  const out = p.stock === 0;

  return (
    <div className="wrap grid gap-8 pb-16 lg:grid-cols-[1.15fr_1fr] lg:gap-14">
      <div className="grid gap-3 sm:grid-cols-[80px_1fr]">
        <div className="order-2 flex gap-3 sm:order-1 sm:flex-col">
          {p.images.map((src, i) => (
            <button key={src} onClick={() => setImg(i)} aria-label={`Show image ${i + 1}`} aria-current={img === i}
              className={clsx('relative aspect-square w-20 overflow-hidden bg-bone ring-1 transition', img === i ? 'ring-ink' : 'ring-transparent hover:ring-ink/30')}>
              <Photo src={src} alt="" sizes="80px" />
            </button>
          ))}
        </div>
        <div className="relative order-1 aspect-[4/5] overflow-hidden bg-bone sm:order-2">
          <Photo src={p.images[img]} alt={`${p.name} — ${p.purity} ${p.material.toLowerCase()}`} priority sizes="(max-width:1024px) 100vw, 55vw" />
          {p.badge && <span className="absolute left-4 top-4 bg-white/95 px-2.5 py-1 text-[10px] uppercase tracking-[0.16em]">{p.badge}</span>}
        </div>
      </div>

      <div className="lg:pt-2">
        <Link href={`/shops/${shop.slug}`} className="eyebrow hover:text-gold-dark">{shop.name}</Link>
        <h1 className="mt-2 text-4xl sm:text-5xl">{p.name}</h1>
        {p.rating !== null && <div className="mt-3 flex items-center gap-4"><Stars value={p.rating} count={p.reviewCount} /></div>}
        <p className="mt-4 text-2xl">
          {npr(p.price)}
          {p.compareAt && <span className="ml-3 text-base text-muted line-through">{npr(p.compareAt)}</span>}
        </p>
        <p className="mt-1 text-[12px] text-muted">Final price confirmed at checkout. Gold items are priced against the shop’s rate on the day.</p>

        <dl className="mt-6 grid grid-cols-2 gap-y-2 border-y border-ink/10 py-5 text-[13px] sm:grid-cols-4">
          <div><dt className="eyebrow">Purity</dt><dd className="mt-1">{p.purity}</dd></div>
          <div><dt className="eyebrow">Weight</dt><dd className="mt-1">{p.weight} g</dd></div>
          <div><dt className="eyebrow">Material</dt><dd className="mt-1">{p.material}</dd></div>
          <div><dt className="eyebrow">Stone</dt><dd className="mt-1">{p.stone}</dd></div>
        </dl>

        <p className="mt-5 text-[14px] leading-relaxed text-muted">{p.description}</p>

        {p.sizes.length > 1 && (
          <div className="mt-6">
            <p className="label">Size</p>
            <div className="flex flex-wrap gap-2" role="radiogroup" aria-label="Size">
              {p.sizes.map((s) => (
                <button key={s} role="radio" aria-checked={size === s} onClick={() => setSize(s)} className={clsx('chip min-w-11 justify-center', size === s && 'chip-on')}>{s}</button>
              ))}
            </div>
          </div>
        )}

        <p className={clsx('mt-5 text-[13px]', out ? 'text-red-700' : p.stock <= 5 ? 'text-gold-dark' : 'text-emerald-800')}>
          {out ? 'Out of stock' : p.stock <= 5 ? `Only ${p.stock} left in stock` : 'In stock'}
        </p>

        <div className="mt-5 grid gap-3 sm:grid-cols-2">
          <button className="btn-dark" disabled={out} onClick={() => { addToCart(p.slug, size); setAdded(true); }}>{added ? 'Added ✓' : 'Add to cart'}</button>
          <button className="btn-gold" disabled={out} onClick={() => { buyNow(p.slug, size); router.push('/checkout'); }}>Buy now</button>
          <a className="btn-line" href={`mailto:${shop.email}?subject=${encodeURIComponent('Enquiry: ' + p.name)}`}><Mail size={14} /> Contact shop</a>
          <button className="btn-line" onClick={() => toggleWish(p.slug)} aria-pressed={wished}><Heart size={14} className={clsx(wished && 'fill-gold text-gold')} /> {wished ? 'In wishlist' : 'Add to wishlist'}</button>
        </div>
        {added && <p className="mt-3 text-[13px] text-gold-dark">Added to your cart. <Link href="/cart" className="underline">View cart</Link></p>}

        <div className="mt-8 grid gap-4 bg-ivory p-5 text-[13px]">
          <div className="flex items-center justify-between gap-3">
            <div><p className="eyebrow">Sold by</p><Link href={`/shops/${shop.slug}`} className="font-serif text-xl hover:text-gold-dark">{shop.name}</Link></div>
            {shop.verified && <Verified />}
          </div>
          <p className="text-muted">{shop.address}</p>
          <div className="border-t border-ink/10 pt-4">
            <p className="eyebrow mb-1">Delivery</p>
            <p className="text-muted">Insured delivery from {shop.city} in 2–5 working days. Free in-store pickup. 7-day exchange on unworn pieces.</p>
          </div>
        </div>
      </div>
    </div>
  );
}
