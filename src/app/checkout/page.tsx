'use client';
import Link from 'next/link';
import { useState } from 'react';
import clsx from 'clsx';
import { CheckCircle2 } from 'lucide-react';
import { Breadcrumbs } from '@/components/ui';
import { useProducts, useStore, type Order } from '@/lib/store';
import { npr } from '@/lib/data';

const COD_CITIES = ['Kathmandu', 'Lalitpur', 'Bhaktapur'];

export default function CheckoutPage() {
  const { cart, ready, clearCart, addOrder } = useStore();
  const [pay, setPay] = useState<'bank' | 'cod'>('bank');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [placed, setPlaced] = useState<Order | null>(null);
  const [f, setF] = useState({ name: '', phone: '', email: '', address: '', city: 'Kathmandu' });

  const { map } = useProducts(cart.map((l) => l.slug));
  const lines = cart.flatMap((l) => { const p = map[l.slug]; return p ? [{ ...l, p }] : []; });
  const shopSlugs = [...new Set(lines.map((l) => l.p.shop))];
  const total = lines.reduce((n, l) => n + l.p.price * l.qty, 0);
  const codOk = COD_CITIES.includes(f.city);
  const method = pay === 'cod' && !codOk ? 'bank' : pay;

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true); setError('');
    try {
      const r = await fetch('/api/orders', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ customer: f, payment: method, lines: lines.map((l) => ({ slug: l.slug, size: l.size, qty: l.qty })) }),
      });
      const data = await r.json();
      if (!r.ok) { setError(data.error ?? 'Could not place the order.'); return; }
      addOrder(data as Order); clearCart(); setPlaced(data as Order);
    } catch { setError('Network problem. Please try again.'); } finally { setBusy(false); }
  };
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => setF({ ...f, [k]: e.target.value });

  if (placed) {
    return (
      <div className="wrap max-w-2xl py-20 text-center">
        <CheckCircle2 className="mx-auto text-gold" size={44} />
        <h1 className="mt-4 text-4xl">Thank you, {placed.customer.name.split(' ')[0]}</h1>
        <p className="mt-2 text-muted">Order <strong className="text-ink">{placed.id}</strong> has been placed.</p>
        <div className="mt-8 bg-ivory p-6 text-left text-[14px]">
          {placed.payment === 'bank'
            ? <p>Please complete your bank transfer for <strong>{npr(placed.total)}</strong> using the order number as the reference. Each shop will confirm and dispatch once payment is received. The shop will share its bank details with you directly.</p>
            : <p>Pay <strong>{npr(placed.total)}</strong> in cash when your parcel arrives. Each shop will confirm your order shortly.</p>}
          <p className="mt-3 text-muted">Your items ship as {new Set(placed.lines.map((l) => l.shop)).size} separate parcel(s), one per shop.</p>
        </div>
        <div className="mt-8 flex justify-center gap-3"><Link href="/account#orders" className="btn-dark">Track order</Link><Link href="/jewellery" className="btn-line">Keep shopping</Link></div>
      </div>
    );
  }

  return (
    <>
      <Breadcrumbs items={[{ name: 'Home', href: '/' }, { name: 'Cart', href: '/cart' }, { name: 'Checkout' }]} />
      <div className="wrap pb-20">
        <h1 className="text-4xl sm:text-5xl">Checkout</h1>
        {ready && lines.length === 0 ? (
          <div className="py-16 text-center"><p className="font-serif text-3xl">Nothing to check out</p><Link href="/jewellery" className="btn-dark mt-6">Explore jewellery</Link></div>
        ) : (
          <form onSubmit={submit} className="mt-8 grid gap-10 lg:grid-cols-[1fr_380px]">
            <div className="space-y-10">
              <section>
                <h2 className="mb-4 text-2xl">Delivery details</h2>
                <div className="grid gap-4 sm:grid-cols-2">
                  <div><label className="label" htmlFor="n">Full name</label><input id="n" required className="field" value={f.name} onChange={set('name')} autoComplete="name" /></div>
                  <div><label className="label" htmlFor="p">Phone</label><input id="p" required className="field" value={f.phone} onChange={set('phone')} autoComplete="tel" inputMode="tel" /></div>
                  <div className="sm:col-span-2"><label className="label" htmlFor="e">Email</label><input id="e" required type="email" className="field" value={f.email} onChange={set('email')} autoComplete="email" /></div>
                  <div><label className="label" htmlFor="a">Address</label><input id="a" required className="field" value={f.address} onChange={set('address')} autoComplete="street-address" /></div>
                  <div><label className="label" htmlFor="c">City</label>
                    <select id="c" className="field" value={f.city} onChange={set('city')}>{['Kathmandu', 'Lalitpur', 'Bhaktapur', 'Pokhara', 'Birgunj', 'Biratnagar', 'Other'].map((c) => <option key={c}>{c}</option>)}</select></div>
                </div>
              </section>
              <section>
                <h2 className="mb-4 text-2xl">Payment</h2>
                <div className="space-y-3">
                  {[['esewa', 'eSewa'], ['khalti', 'Khalti']].map(([k, n]) => (
                    <div key={k} className="flex items-center justify-between border border-ink/10 p-4 opacity-60">
                      <span className="text-sm">{n}</span><span className="text-[11px] uppercase tracking-[0.14em] text-muted">Not yet available — gateway not connected</span>
                    </div>
                  ))}
                  <button type="button" onClick={() => setPay('bank')} aria-pressed={method === 'bank'} className={clsx('w-full border p-4 text-left', method === 'bank' ? 'border-ink bg-ivory' : 'border-ink/20 hover:border-ink')}>
                    <span className="text-sm font-medium">Bank transfer</span><span className="mt-1 block text-[13px] text-muted">Order is held until your transfer is received. The shop shares its bank details with you after you place the order.</span>
                  </button>
                  <button type="button" disabled={!codOk} onClick={() => setPay('cod')} aria-pressed={method === 'cod'} className={clsx('w-full border p-4 text-left disabled:cursor-not-allowed disabled:opacity-50', method === 'cod' ? 'border-ink bg-ivory' : 'border-ink/20 hover:border-ink')}>
                    <span className="text-sm font-medium">Cash on delivery</span><span className="mt-1 block text-[13px] text-muted">{codOk ? 'Pay when your parcel arrives.' : 'Available in Kathmandu, Lalitpur and Bhaktapur only.'}</span>
                  </button>
                </div>
              </section>
            </div>
            <aside className="h-fit bg-ivory p-6">
              <h2 className="text-2xl">Order summary</h2>
              <ul className="mt-4 divide-y divide-ink/10 text-[14px]">
                {lines.map((l) => <li key={l.slug + l.size} className="flex justify-between gap-3 py-2.5"><span>{l.p.name} <span className="text-muted">× {l.qty}</span></span><span>{npr(l.p.price * l.qty)}</span></li>)}
              </ul>
              <p className="mt-4 text-[12px] text-muted">Ships from {[...new Set(lines.map((l) => l.p.shopName))].join(', ')} as {shopSlugs.length} parcel(s).</p>
              <div className="mt-4 flex justify-between border-t border-ink/15 pt-3 text-lg"><span>Total</span><span>{npr(total)}</span></div>
              <button className="btn-dark mt-6 w-full" disabled={busy}>{busy ? 'Placing order…' : 'Place order'}</button>
              {error && <p className="mt-3 text-sm text-red-700" role="alert">{error}</p>}
            </aside>
          </form>
        )}
      </div>
    </>
  );
}
