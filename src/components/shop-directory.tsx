'use client';
import { useMemo, useState } from 'react';
import { ShopCard } from './shop-card';
import type { Category, Shop } from '@/lib/data';

export function ShopDirectory({ shops, categories }: { shops: Shop[]; categories: Category[] }) {
  const [q, setQ] = useState('');
  const [city, setCity] = useState('');
  const [cat, setCat] = useState('');
  const [rating, setRating] = useState(0);
  const [verified, setVerified] = useState(false);
  const [sort, setSort] = useState<'popular' | 'newest' | 'az'>('popular');

  const cities = useMemo(() => [...new Set(shops.map((s) => s.city))].sort(), [shops]);
  const list = useMemo(() => {
    const n = q.trim().toLowerCase();
    const out = shops.filter((s) =>
      (!n || `${s.name} ${s.city} ${s.tagline}`.toLowerCase().includes(n)) &&
      (!city || s.city === city) && (!cat || s.categories.includes(cat)) &&
      (s.rating ?? -1) >= rating && (!verified || s.verified));
    // Unrated shops (null) sort last — ratings are genuine aggregates only.
    return out.sort((a, b) => sort === 'popular' ? (b.reviewCount ?? -1) - (a.reviewCount ?? -1) : sort === 'newest' ? b.since - a.since : a.name.localeCompare(b.name));
  }, [shops, q, city, cat, rating, verified, sort]);

  return (
    <section className="wrap pb-20">
      <div className="mb-8 grid gap-3 border border-ink/10 bg-ivory p-4 sm:grid-cols-2 lg:grid-cols-6">
        <div className="sm:col-span-2">
          <label className="label" htmlFor="sq">Search shops</label>
          <input id="sq" className="field" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Shop name or city" />
        </div>
        <div><label className="label" htmlFor="sc">Location</label>
          <select id="sc" className="field" value={city} onChange={(e) => setCity(e.target.value)}><option value="">All locations</option>{cities.map((c) => <option key={c}>{c}</option>)}</select></div>
        <div><label className="label" htmlFor="scat">Category</label>
          <select id="scat" className="field" value={cat} onChange={(e) => setCat(e.target.value)}><option value="">All categories</option>{categories.map((c) => <option key={c.slug} value={c.slug}>{c.name}</option>)}</select></div>
        <div><label className="label" htmlFor="sr">Rating</label>
          <select id="sr" className="field" value={rating} onChange={(e) => setRating(Number(e.target.value))}><option value={0}>Any rating</option><option value={4.5}>4.5 &amp; up</option><option value={4.8}>4.8 &amp; up</option></select></div>
        <div><label className="label" htmlFor="ss">Sort by</label>
          <select id="ss" className="field" value={sort} onChange={(e) => setSort(e.target.value as typeof sort)}><option value="popular">Popularity</option><option value="newest">Newest</option><option value="az">A – Z</option></select></div>
        <label className="flex items-center gap-2 text-[13px] sm:col-span-2 lg:col-span-6">
          <input type="checkbox" checked={verified} onChange={(e) => setVerified(e.target.checked)} className="h-4 w-4 accent-[#C6A15B]" /> Verified shops only
        </label>
      </div>
      <p className="mb-5 text-[12px] text-muted" aria-live="polite">{list.length} shop{list.length === 1 ? '' : 's'}</p>
      {list.length === 0 ? (
        <p className="py-20 text-center font-serif text-3xl">No shops match your search</p>
      ) : (
        <div className="grid gap-5 md:grid-cols-2 lg:grid-cols-3">{list.map((s) => <ShopCard key={s.slug} s={s} detailed />)}</div>
      )}
    </section>
  );
}
