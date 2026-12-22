'use client';
import Link from 'next/link';
import { Minus, Plus, X } from 'lucide-react';
import { Breadcrumbs } from '@/components/ui';
import { Photo } from '@/components/photo';
import { useProducts, useStore } from '@/lib/store';
import { npr, type Product } from '@/lib/data';

export default function CartPage() {
  const { cart, ready, setQty, removeFromCart } = useStore();
  const { map } = useProducts(cart.map((l) => l.slug));
  const lines = cart.flatMap((l) => { const p = map[l.slug]; return p ? [{ ...l, p }] : []; });
  const byShop = new Map<string, typeof lines>();
  lines.forEach((l) => byShop.set(l.p.shop, [...(byShop.get(l.p.shop) ?? []), l]));
  const total = lines.reduce((n, l) => n + l.p.price * l.qty, 0);

  return (
    <>
      <Breadcrumbs items={[{ name: 'Home', href: '/' }, { name: 'Cart' }]} />
      <div className="wrap pb-20">
        <h1 className="text-4xl sm:text-5xl">Your Cart</h1>
        {!ready ? null : lines.length === 0 ? (
          <div className="py-20 text-center">
            <p className="font-serif text-3xl">Your cart is empty</p>
            <Link href="/jewellery" className="btn-dark mt-6">Explore jewellery</Link>
          </div>
        ) : (
          <div className="mt-8 grid gap-10 lg:grid-cols-[1fr_360px]">
            <div className="space-y-8">
              {[...byShop.entries()].map(([slug, ls]) => (
                <section key={slug}>
                  <p className="eyebrow mb-3">Sold by <Link href={`/shops/${slug}`} className="text-ink hover:text-gold-dark">{ls[0].p.shopName}</Link> · ships as a separate parcel</p>
                  <ul className="divide-y divide-ink/10 border-y border-ink/10">
                    {ls.map((l) => <Line key={l.slug + l.size} p={l.p} size={l.size} qty={l.qty} onQty={(q) => setQty(l.slug, l.size, q)} onRemove={() => removeFromCart(l.slug, l.size)} />)}
                  </ul>
                </section>
              ))}
            </div>
            <aside className="h-fit bg-ivory p-6">
              <h2 className="text-2xl">Order summary</h2>
              <dl className="mt-4 space-y-2 text-[14px]">
                {[...byShop.entries()].map(([slug, ls]) => (
                  <div key={slug} className="flex justify-between"><dt className="text-muted">{ls[0].p.shopName}</dt><dd>{npr(ls.reduce((n, l) => n + l.p.price * l.qty, 0))}</dd></div>
                ))}
                <div className="flex justify-between"><dt className="text-muted">Delivery</dt><dd>Free</dd></div>
                <div className="flex justify-between border-t border-ink/15 pt-3 text-lg"><dt>Total</dt><dd>{npr(total)}</dd></div>
              </dl>
              <Link href="/checkout" className="btn-dark mt-6 w-full">Checkout</Link>
            </aside>
          </div>
        )}
      </div>
    </>
  );
}

function Line({ p, size, qty, onQty, onRemove }: { p: Product; size: string; qty: number; onQty: (q: number) => void; onRemove: () => void }) {
  return (
    <li className="flex gap-4 py-5">
      <Link href={`/products/${p.slug}`} className="relative h-28 w-24 shrink-0 bg-bone"><Photo src={p.images[0]} alt={p.name} sizes="96px" /></Link>
      <div className="flex flex-1 flex-col">
        <div className="flex justify-between gap-3">
          <div><Link href={`/products/${p.slug}`} className="text-[15px] hover:text-gold-dark">{p.name}</Link><p className="text-[12px] text-muted">{p.purity} {p.material} · {p.weight} g · Size {size}</p></div>
          <button onClick={onRemove} aria-label={`Remove ${p.name}`} className="h-fit p-1 text-muted hover:text-ink"><X size={16} /></button>
        </div>
        <div className="mt-auto flex items-center justify-between pt-3">
          <div className="inline-flex items-center border border-ink/20">
            <button aria-label="Decrease" onClick={() => onQty(qty - 1)} className="p-2"><Minus size={14} /></button>
            <span className="w-8 text-center text-sm" aria-live="polite">{qty}</span>
            <button aria-label="Increase" onClick={() => onQty(Math.min(p.stock, qty + 1))} className="p-2"><Plus size={14} /></button>
          </div>
          <p className="text-[15px]">{npr(p.price * qty)}</p>
        </div>
      </div>
    </li>
  );
}
