'use client';
import { useMemo, useState } from 'react';
import { SlidersHorizontal, X } from 'lucide-react';
import clsx from 'clsx';
import { ProductCard } from './product-card';
import { stoneMatches, stoneTypes, type Category, type Product } from '@/lib/data';

export type Sort = 'popularity' | 'newest' | 'price-asc' | 'price-desc' | 'rating';

const priceBuckets: { label: string; min: number; max: number }[] = [
  { label: 'Under Rs. 25,000', min: 0, max: 25000 },
  { label: 'Rs. 25,000 – 75,000', min: 25000, max: 75000 },
  { label: 'Rs. 75,000 – 150,000', min: 75000, max: 150000 },
  { label: 'Rs. 150,000 – 300,000', min: 150000, max: 300000 },
  { label: 'Over Rs. 300,000', min: 300000, max: Infinity },
];
const weightBuckets = [
  { label: 'Under 5 g', min: 0, max: 5 },
  { label: '5 – 10 g', min: 5, max: 10 },
  { label: '10 – 20 g', min: 10, max: 20 },
  { label: 'Over 20 g', min: 20, max: Infinity },
];

function toggle<T>(arr: T[], v: T) { return arr.includes(v) ? arr.filter((x) => x !== v) : [...arr, v]; }

function Group({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <fieldset>
      <legend className="eyebrow mb-3">{title}</legend>
      <div className="flex flex-wrap gap-2">{children}</div>
    </fieldset>
  );
}
function Chip({ on, onClick, children }: { on: boolean; onClick: () => void; children: React.ReactNode }) {
  return <button type="button" aria-pressed={on} onClick={onClick} className={clsx('chip', on && 'chip-on')}>{children}</button>;
}

export function Catalogue({
  products, categories, initialQuery = '', initialCategory = '', initialSort = 'popularity', lockCategory = false, lockShop = false, emptyHint,
}: {
  products: Product[]; categories: Category[]; initialQuery?: string; initialCategory?: string; initialSort?: Sort; lockCategory?: boolean; lockShop?: boolean; emptyHint?: string;
}) {
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState(initialQuery);
  const [cat, setCat] = useState(initialCategory);
  const [shopSel, setShopSel] = useState<string[]>([]);
  const [mat, setMat] = useState<string[]>([]);
  const [purity, setPurity] = useState<string[]>([]);
  const [stone, setStone] = useState<string[]>([]);
  const [city, setCity] = useState<string[]>([]);
  const [price, setPrice] = useState<number | null>(null);
  const [weight, setWeight] = useState<number | null>(null);
  const [inStock, setInStock] = useState(false);
  const [sort, setSort] = useState<Sort>(initialSort);

  const materials = useMemo(() => [...new Set(products.map((p) => p.material))], [products]);
  const purities = useMemo(() => [...new Set(products.map((p) => p.purity))].filter((x) => /^(24K|22K|18K|14K|925|PT950)$/.test(x)), [products]);
  const cities = useMemo(() => [...new Set(products.map((p) => p.shopCity ?? ''))].sort(), [products]);
  const shopList = useMemo(() => [...new Map(products.map((p) => [p.shop, { slug: p.shop, name: p.shopName ?? p.shop }])).values()], [products]);
  const catList = useMemo(() => categories.filter((c) => products.some((p) => p.category === c.slug)), [products, categories]);

  const list = useMemo(() => {
    const needle = q.trim().toLowerCase();
    let out = products.filter((p) => {
      if (needle && !`${p.name} ${p.material} ${p.purity} ${p.stone} ${p.category} ${p.shopName} ${p.collection}`.toLowerCase().includes(needle)) return false;
      if (cat && p.category !== cat) return false;
      if (shopSel.length && !shopSel.includes(p.shop)) return false;
      if (mat.length && !mat.includes(p.material)) return false;
      if (purity.length && !purity.includes(p.purity)) return false;
      if (stone.length && !stone.some((t) => stoneMatches(p, t))) return false;
      if (city.length && !city.includes(p.shopCity ?? '')) return false;
      if (price !== null && !(p.price >= priceBuckets[price].min && p.price < priceBuckets[price].max)) return false;
      if (weight !== null && !(p.weight >= weightBuckets[weight].min && p.weight < weightBuckets[weight].max)) return false;
      if (inStock && p.stock === 0) return false;
      return true;
    });
    const by: Record<Sort, (a: Product, b: Product) => number> = {
      popularity: (a, b) => b.popularity - a.popularity,
      newest: (a, b) => b.order - a.order,
      'price-asc': (a, b) => a.price - b.price,
      'price-desc': (a, b) => b.price - a.price,
      // Genuine ratings only: unrated products sort last (Phase 3).
      rating: (a, b) => ((b.rating ?? -1) - (a.rating ?? -1)) || ((b.reviewCount ?? -1) - (a.reviewCount ?? -1)),
    };
    out = [...out].sort(by[sort]);
    return out;
  }, [products, q, cat, shopSel, mat, purity, stone, city, price, weight, inStock, sort]);

  const activeCount = shopSel.length + mat.length + purity.length + stone.length + city.length + (price !== null ? 1 : 0) + (weight !== null ? 1 : 0) + (inStock ? 1 : 0) + (!lockCategory && cat ? 1 : 0);
  const clear = () => { setShopSel([]); setMat([]); setPurity([]); setStone([]); setCity([]); setPrice(null); setWeight(null); setInStock(false); if (!lockCategory) setCat(''); setQ(''); };

  return (
    <section className="wrap pb-20">
      <div className="mb-5 flex flex-wrap items-center gap-3 border-b border-ink/10 pb-4">
        <button onClick={() => setOpen((o) => !o)} aria-expanded={open} className="inline-flex items-center gap-2 border border-ink/30 px-4 py-2.5 text-[11px] uppercase tracking-[0.16em] hover:border-ink">
          <SlidersHorizontal size={14} /> Filters{activeCount > 0 && ` (${activeCount})`}
        </button>
        <label className="sr-only" htmlFor="cq">Search products</label>
        <input id="cq" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search in results…" className="field !w-48 sm:!w-64" />
        <p className="ml-auto text-[12px] text-muted" aria-live="polite">Showing {list.length} product{list.length === 1 ? '' : 's'}</p>
        <label className="sr-only" htmlFor="sort">Sort by</label>
        <select id="sort" value={sort} onChange={(e) => setSort(e.target.value as Sort)} className="field !w-auto">
          <option value="popularity">Popularity</option>
          <option value="newest">Newest</option>
          <option value="price-asc">Price: low to high</option>
          <option value="price-desc">Price: high to low</option>
          <option value="rating">Best rated</option>
        </select>
      </div>

      {open && (
        <div className="mb-8 grid gap-7 border border-ink/10 bg-ivory p-5 sm:p-7 md:grid-cols-2 xl:grid-cols-3">
          {!lockCategory && catList.length > 1 && (
            <Group title="Category">
              {catList.map((c) => <Chip key={c.slug} on={cat === c.slug} onClick={() => setCat(cat === c.slug ? '' : c.slug)}>{c.name}</Chip>)}
            </Group>
          )}
          {!lockShop && shopList.length > 1 && (
            <Group title="Shop">
              {shopList.map((s) => <Chip key={s.slug} on={shopSel.includes(s.slug)} onClick={() => setShopSel(toggle(shopSel, s.slug))}>{s.name}</Chip>)}
            </Group>
          )}
          <Group title="Material">{materials.map((m) => <Chip key={m} on={mat.includes(m)} onClick={() => setMat(toggle(mat, m))}>{m}</Chip>)}</Group>
          <Group title="Gold purity / metal grade">{purities.map((m) => <Chip key={m} on={purity.includes(m)} onClick={() => setPurity(toggle(purity, m))}>{m}</Chip>)}</Group>
          <Group title="Price">{priceBuckets.map((b, i) => <Chip key={b.label} on={price === i} onClick={() => setPrice(price === i ? null : i)}>{b.label}</Chip>)}</Group>
          <Group title="Weight">{weightBuckets.map((b, i) => <Chip key={b.label} on={weight === i} onClick={() => setWeight(weight === i ? null : i)}>{b.label}</Chip>)}</Group>
          <Group title="Stone">{stoneTypes.map((t) => <Chip key={t} on={stone.includes(t)} onClick={() => setStone(toggle(stone, t))}>{t}</Chip>)}</Group>
          {!lockShop && <Group title="Location">{cities.map((c) => <Chip key={c} on={city.includes(c)} onClick={() => setCity(toggle(city, c))}>{c}</Chip>)}</Group>}
          <Group title="Availability"><Chip on={inStock} onClick={() => setInStock(!inStock)}>In stock only</Chip></Group>
          <div className="flex items-end md:col-span-2 xl:col-span-3">
            <button onClick={clear} className="inline-flex items-center gap-1.5 text-[11px] uppercase tracking-[0.16em] text-muted hover:text-ink"><X size={13} /> Clear all filters</button>
          </div>
        </div>
      )}

      {list.length === 0 ? (
        <div className="py-24 text-center">
          <p className="font-serif text-3xl">No jewellery matches these filters</p>
          <p className="mt-2 text-sm text-muted">{emptyHint ?? 'Try removing a filter or searching for something else.'}</p>
          <button onClick={clear} className="btn-line mt-6">Clear filters</button>
        </div>
      ) : (
        <div className="grid grid-cols-2 gap-x-3 gap-y-9 sm:gap-x-4 md:grid-cols-3 xl:grid-cols-4">
          {list.map((p, i) => <ProductCard key={p.slug} p={p} priority={i < 4} />)}
        </div>
      )}
    </section>
  );
}
