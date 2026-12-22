import Link from 'next/link';
import { Star, BadgeCheck, ChevronRight } from 'lucide-react';
import { jsonLdHtml } from '@/lib/jsonld';

export function Stars({ value, count, size = 13 }: { value: number | null; count?: number | null; size?: number }) {
  // Phase 3: ratings are genuine-only — with no real reviews the surface renders nothing
  // (no fabricated stars, no seeded numbers).
  if (value === null || value === undefined) return null;
  return (
    <span className="inline-flex items-center gap-1 text-[12px] text-ink/80">
      <Star size={size} className="fill-gold text-gold" aria-hidden />
      <span className="font-medium">{value.toFixed(1)}</span>
      {count !== undefined && <span className="text-muted">({count})</span>}
    </span>
  );
}

export function Verified({ label = true }: { label?: boolean }) {
  return (
    <span className="inline-flex items-center gap-1 text-[11px] uppercase tracking-[0.12em] text-gold-dark" title="Verified shop">
      <BadgeCheck size={14} aria-hidden />
      {label && 'Verified'}
    </span>
  );
}

export function Breadcrumbs({ items }: { items: { name: string; href?: string }[] }) {
  return (
    <nav aria-label="Breadcrumb" className="wrap py-5 text-[11px] uppercase tracking-[0.16em] text-muted">
      <ol className="flex flex-wrap items-center gap-1.5">
        {items.map((it, i) => (
          <li key={i} className="flex items-center gap-1.5">
            {it.href ? <Link href={it.href} className="hover:text-ink">{it.name}</Link> : <span className="text-ink">{it.name}</span>}
            {i < items.length - 1 && <ChevronRight size={12} aria-hidden />}
          </li>
        ))}
      </ol>
    </nav>
  );
}

export function SectionHead({ eyebrow, title, href, cta }: { eyebrow?: string; title: string; href?: string; cta?: string }) {
  return (
    <div className="mb-8 flex items-end justify-between gap-4">
      <div>
        {eyebrow && <p className="eyebrow mb-2">{eyebrow}</p>}
        <h2 className="text-3xl sm:text-4xl">{title}</h2>
      </div>
      {href && (
        <Link href={href} className="shrink-0 border-b border-ink/40 pb-0.5 text-[11px] uppercase tracking-[0.18em] hover:border-gold hover:text-gold-dark">
          {cta ?? 'View all'}
        </Link>
      )}
    </div>
  );
}

export function JsonLd({ data }: { data: unknown }) {
  return <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: jsonLdHtml(data) }} />;
}

export function Initials({ name, className = '' }: { name: string; className?: string }) {
  const t = name.split(' ').slice(0, 2).map((w) => w[0]).join('');
  return (
    <span className={`inline-flex items-center justify-center rounded-full border border-gold/50 bg-ivory font-serif text-gold-dark ${className}`} aria-hidden>
      {t}
    </span>
  );
}
