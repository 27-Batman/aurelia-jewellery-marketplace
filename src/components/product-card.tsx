'use client';
import Link from 'next/link';
import { useEffect, useState } from 'react';
import { Eye, Heart, X } from 'lucide-react';
import clsx from 'clsx';
import { Photo } from './photo';
import { Stars } from './ui';
import { npr, type Product } from '@/lib/data';
import { useStore } from '@/lib/store';

export function ProductCard({ p, priority }: { p: Product; priority?: boolean }) {
  const { wishlist, toggleWish } = useStore();
  const [quick, setQuick] = useState(false);
  const wished = wishlist.includes(p.slug);

  return (
    <article className="group">
      <div className="sheen relative aspect-[4/5] overflow-hidden bg-bone">
        <Link href={`/products/${p.slug}`} aria-label={p.name} className="absolute inset-0">
          <Photo src={p.images[0]} alt={`${p.name} — ${p.purity} ${p.material.toLowerCase()} ${p.category.replace('-', ' ')}`} priority={priority}
            sizes="(max-width:640px) 50vw, (max-width:1280px) 33vw, 25vw"
            className="transition-[transform,opacity] duration-[1.1s] ease-lux group-hover:scale-[1.06]" />
          {p.images[1] && (
            <Photo src={p.images[1]} alt="" sizes="(max-width:640px) 50vw, (max-width:1280px) 33vw, 25vw"
              className="opacity-0 transition-[transform,opacity] duration-[1.1s] ease-lux group-hover:scale-[1.03] group-hover:opacity-100 max-md:hidden" />
          )}
        </Link>
        {p.badge && <span className="pointer-events-none absolute left-3 top-3 z-[3] bg-white/90 px-2.5 py-1 text-[9.5px] font-medium uppercase tracking-[0.2em] backdrop-blur">{p.badge}</span>}
        <button
          onClick={() => toggleWish(p.slug)}
          aria-label={wished ? `Remove ${p.name} from wishlist` : `Add ${p.name} to wishlist`} aria-pressed={wished}
          className="absolute right-2 top-2 z-[3] grid h-11 w-11 place-items-center rounded-full bg-white/85 backdrop-blur transition-[transform,color] duration-300 hover:scale-110 hover:text-gold-dark active:scale-90"
        >
          <Heart size={16} className={clsx('transition-transform duration-300', wished && 'scale-110 fill-gold text-gold')} />
        </button>
        <button
          onClick={() => setQuick(true)}
          className="absolute inset-x-3 bottom-3 z-[3] flex min-h-[44px] items-center justify-center gap-2 bg-white/90 text-[10.5px] font-medium uppercase tracking-[0.2em] backdrop-blur transition-all duration-500 ease-lux hover:bg-noir hover:text-white md:translate-y-[calc(100%+12px)] md:group-hover:translate-y-0 md:focus-visible:translate-y-0"
        >
          <Eye size={14} aria-hidden /> Quick view
        </button>
      </div>
      <div className="pt-4">
        <p className="text-[10.5px] uppercase tracking-[0.2em] text-muted">
          <Link href={`/shops/${p.shop}`} className="transition-colors hover:text-gold-dark">{p.shopName}</Link>
        </p>
        <Link href={`/products/${p.slug}`} className="mt-1.5 block font-serif text-[19px] leading-snug transition-colors hover:text-gold-dark">{p.name}</Link>
        <div className="mt-1.5 flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
          <p className="price text-[14px] font-medium">{npr(p.price)}</p>
          <p className="text-[11.5px] text-muted">{p.purity} {p.material} · {p.weight} g</p>
        </div>
        <Link href={`/products/${p.slug}`} className="group/v mt-3 inline-flex items-center gap-1.5 text-[10.5px] font-medium uppercase tracking-[0.2em] text-ink/70 hover:text-gold-dark">
          View product <span aria-hidden className="transition-transform duration-300 group-hover/v:translate-x-1">→</span>
        </Link>
      </div>
      {quick && <QuickView p={p} onClose={() => setQuick(false)} />}
    </article>
  );
}

function QuickView({ p, onClose }: { p: Product; onClose: () => void }) {
  const { addToCart } = useStore();
  const [size, setSize] = useState(p.sizes[0]);
  const [added, setAdded] = useState(false);

  useEffect(() => {
    const k = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    document.addEventListener('keydown', k);
    document.body.style.overflow = 'hidden';
    return () => { document.removeEventListener('keydown', k); document.body.style.overflow = ''; };
  }, [onClose]);

  return (
    <div className="fixed inset-0 z-50 grid place-items-center p-4" role="dialog" aria-modal="true" aria-label={`Quick view ${p.name}`}>
      <div className="absolute inset-0 bg-noir/60 backdrop-blur-sm" onClick={onClose} />
      <div className="relative grid max-h-[90vh] w-full max-w-3xl overflow-auto bg-white md:grid-cols-2">
        <button onClick={onClose} aria-label="Close" className="absolute right-3 top-3 z-10 grid h-9 w-9 place-items-center rounded-full bg-white"><X size={18} /></button>
        <div className="relative aspect-square bg-bone md:aspect-auto md:min-h-[420px]">
          <Photo src={p.images[0]} alt={p.name} sizes="400px" />
        </div>
        <div className="flex flex-col p-6 sm:p-8">
          <p className="eyebrow">{p.shopName}</p>
          <h3 className="mt-2 text-3xl">{p.name}</h3>
          {p.rating !== null && <div className="mt-2"><Stars value={p.rating} count={p.reviewCount} /></div>}
          <p className="mt-3 text-xl">{npr(p.price)}</p>
          <dl className="mt-4 grid grid-cols-2 gap-y-1 text-[13px]">
            <dt className="text-muted">Purity</dt><dd>{p.purity}</dd>
            <dt className="text-muted">Weight</dt><dd>{p.weight} g</dd>
            <dt className="text-muted">Stone</dt><dd>{p.stone}</dd>
          </dl>
          <p className="mt-4 text-[13px] leading-relaxed text-muted">{p.description}</p>
          {p.sizes.length > 1 && (
            <div className="mt-4 flex flex-wrap gap-2" role="radiogroup" aria-label="Size">
              {p.sizes.map((s) => (
                <button key={s} role="radio" aria-checked={size === s} onClick={() => setSize(s)} className={clsx('chip !px-3', size === s && 'chip-on')}>{s}</button>
              ))}
            </div>
          )}
          <div className="mt-auto grid gap-2 pt-6">
            <button className="btn-dark" disabled={p.stock === 0} onClick={() => { addToCart(p.slug, size); setAdded(true); }}>
              {added ? 'Added to cart ✓' : 'Add to cart'}
            </button>
            <Link href={`/products/${p.slug}`} className="btn-line">View full details</Link>
          </div>
        </div>
      </div>
    </div>
  );
}
