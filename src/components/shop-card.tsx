import Link from 'next/link';
import { MapPin } from 'lucide-react';
import { Photo } from './photo';
import { Initials, Stars, Verified } from './ui';
import type { Shop } from '@/lib/data';

export function ShopCard({ s, detailed }: { s: Shop; detailed?: boolean }) {
  const count = s.productCount ?? 0;
  return (
    <article className="group flex flex-col border border-ink/10 bg-white transition-shadow duration-500 hover:shadow-[0_18px_40px_-24px_rgba(37,37,37,0.35)]">
      <Link href={`/shops/${s.slug}`} className="relative block aspect-[16/9] overflow-hidden bg-bone" aria-label={`${s.name} storefront`}>
        <Photo src={s.cover} alt={`${s.name} jewellery`} sizes="(max-width:768px) 100vw, 33vw" className="transition-transform duration-700 group-hover:scale-105" />
      </Link>
      <div className="relative flex flex-1 flex-col px-5 pb-5 pt-9">
        <Initials name={s.name} className="absolute -top-7 left-5 h-14 w-14 border-2 border-white text-lg shadow-sm" />
        <div className="flex items-start justify-between gap-3">
          <h3 className="text-2xl leading-tight">{s.name}</h3>
          {s.verified && <Verified />}
        </div>
        <p className="mt-1 flex items-center gap-1 text-[12px] text-muted"><MapPin size={12} aria-hidden /> {s.city}{detailed && ` · ${s.address}`}</p>
        {detailed && <p className="mt-3 text-[13px] leading-relaxed text-muted">{s.tagline}. {s.about.split('. ')[0]}.</p>}
        <div className="mt-3 flex items-center gap-4 text-[12px]">
          {s.rating !== null && <Stars value={s.rating} count={s.reviewCount} />}
          <span className="text-muted">{count} products</span>
        </div>
        <Link href={`/shops/${s.slug}`} className="btn-line mt-5 w-full !py-2.5">View shop</Link>
      </div>
    </article>
  );
}
