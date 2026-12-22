'use client';
import Link from 'next/link';
import { useEffect, useState } from 'react';
import clsx from 'clsx';
import { Breadcrumbs } from '@/components/ui';
import { ProductCard } from '@/components/product-card';
import { useProducts, useStore } from '@/lib/store';
import { npr } from '@/lib/data';

const tabs = ['profile', 'orders', 'wishlist', 'addresses', 'notifications', 'reviews', 'settings'] as const;
type Tab = (typeof tabs)[number];

function useLocal<T>(key: string, initial: T) {
  const [v, setV] = useState<T>(initial);
  const [ok, setOk] = useState(false);
  useEffect(() => { try { const r = localStorage.getItem(key); if (r) setV(JSON.parse(r)); } catch {} setOk(true); }, [key]);
  useEffect(() => { if (ok) localStorage.setItem(key, JSON.stringify(v)); }, [key, v, ok]);
  return [v, setV] as const;
}

export default function AccountPage() {
  const [tab, setTab] = useState<Tab>('profile');
  const { orders, wishlist, cancelOrder, syncOrders } = useStore();
  const orderKey = orders.map((o) => o.id).join(',');
  // Refresh stored orders from the server. Lookup requires the checkout email for each
  // order, so requests are grouped by the email the order was placed with. The API returns
  // tracking data only (no PII), so the customer details already stored on this device are
  // re-attached to each synced order — they are what future lookups/cancels are keyed by.
  useEffect(() => {
    if (!orderKey) return;
    const groups = new Map<string, string[]>();
    for (const o of orders) {
      const e = o.customer?.email?.trim().toLowerCase();
      if (!e) continue;
      const list = groups.get(e) ?? [];
      list.push(o.id);
      groups.set(e, list);
    }
    if (!groups.size) return;
    const localById = new Map(orders.map((o) => [o.id, o]));
    Promise.all(
      [...groups.entries()].map(([email, ids]) =>
        fetch('/api/orders?numbers=' + ids.join(',') + '&email=' + encodeURIComponent(email))
          .then((r) => (r.ok ? r.json() : []))
          .catch(() => [] as never[]),
      ),
    )
      .then((all) => {
        const merged = all.flat().map((f) => ({ ...f, customer: localById.get(f.id)?.customer ?? f.customer }));
        syncOrders(merged);
      })
      .catch(() => {});
  }, [orderKey, syncOrders]);
  const cancel = async (id: string) => {
    const email = orders.find((o) => o.id === id)?.customer?.email ?? '';
    const r = await fetch('/api/orders/' + id + '?email=' + encodeURIComponent(email), { method: 'DELETE' });
    if (r.ok) cancelOrder(id); else alert((await r.json().catch(() => ({}))).error ?? 'Could not cancel this order.');
  };
  const [profile, setProfile] = useLocal('aurelia.profile', { name: '', email: '', phone: '' });
  const [addresses, setAddresses] = useLocal<string[]>('aurelia.addresses', []);
  const [newAddr, setNewAddr] = useState('');
  const [prefs, setPrefs] = useLocal('aurelia.prefs', { orderEmails: true, offers: false });
  const [saved, setSaved] = useState(false);

  useEffect(() => {
    const h = location.hash.slice(1) as Tab;
    if (tabs.includes(h)) setTab(h);
  }, []);
  const go = (t: Tab) => { setTab(t); history.replaceState(null, '', '#' + t); };
  const { map } = useProducts(wishlist);
  const wished = wishlist.map((s) => map[s]).filter((p): p is NonNullable<typeof p> => !!p);

  return (
    <>
      <Breadcrumbs items={[{ name: 'Home', href: '/' }, { name: 'My Account' }]} />
      <div className="wrap pb-20">
        <h1 className="text-4xl sm:text-5xl">My Account</h1>
        <p className="mt-2 text-[13px] text-muted">Sign-in is not connected yet. Your profile, orders and wishlist are saved on this device only.</p>
        <div className="mt-8 grid gap-8 lg:grid-cols-[220px_1fr]">
          <nav className="flex gap-1 overflow-x-auto lg:flex-col" aria-label="Account sections">
            {tabs.map((t) => (
              <button key={t} onClick={() => go(t)} aria-current={tab === t}
                className={clsx('whitespace-nowrap px-4 py-2.5 text-left text-[12px] uppercase tracking-[0.16em] transition-colors', tab === t ? 'bg-ink text-white' : 'hover:bg-bone')}>
                {t === 'orders' ? 'My orders' : t === 'profile' ? 'My profile' : t}
              </button>
            ))}
          </nav>
          <div id={tab} className="min-h-[320px]">
            {tab === 'profile' && (
              <form className="grid max-w-xl gap-4" onSubmit={(e) => { e.preventDefault(); setSaved(true); setTimeout(() => setSaved(false), 2000); }}>
                {(['name', 'email', 'phone'] as const).map((k) => (
                  <div key={k}><label className="label" htmlFor={k}>{k}</label><input id={k} className="field" value={profile[k]} onChange={(e) => setProfile({ ...profile, [k]: e.target.value })} /></div>
                ))}
                <button className="btn-dark w-fit">{saved ? 'Saved ✓' : 'Save profile'}</button>
              </form>
            )}
            {tab === 'orders' && (orders.length === 0 ? (
              <p className="text-muted">No orders yet. <Link href="/jewellery" className="underline">Start browsing</Link>.</p>
            ) : (
              <ul className="space-y-5">
                {orders.map((o) => (
                  <li key={o.id} className="border border-ink/10 p-5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <p className="font-serif text-xl">{o.id}</p>
                      <span className={clsx('text-[11px] uppercase tracking-[0.14em]', o.status === 'Cancelled' ? 'text-red-700' : 'text-gold-dark')}>{o.status}</span>
                    </div>
                    <p className="text-[12px] text-muted">{new Date(o.date).toLocaleDateString()} · {o.payment === 'bank' ? 'Bank transfer' : 'Cash on delivery'}</p>
                    <ul className="mt-3 divide-y divide-ink/10 text-[14px]">
                      {o.lines.map((l) => <li key={l.slug + l.size} className="flex justify-between py-2"><span>{l.name} × {l.qty} <span className="text-muted">— {l.shopName ?? l.shop}</span></span><span>{npr(l.price * l.qty)}</span></li>)}
                    </ul>
                    <div className="mt-3 flex items-center justify-between"><p className="text-[15px]">Total {npr(o.total)}</p>
                      {(o.status === 'Awaiting payment' || o.status === 'Confirmed') && <button onClick={() => cancel(o.id)} className="text-[11px] uppercase tracking-[0.14em] text-muted underline hover:text-ink">Cancel order</button>}</div>
                  </li>
                ))}
              </ul>
            ))}
            {tab === 'wishlist' && (wished.length === 0 ? <p className="text-muted">Your wishlist is empty. Tap the heart on any piece to save it.</p> : (
              <div className="grid grid-cols-2 gap-x-3 gap-y-8 md:grid-cols-3">{wished.map((p) => <ProductCard key={p.slug} p={p} />)}</div>
            ))}
            {tab === 'addresses' && (
              <div className="max-w-xl">
                <ul className="mb-4 space-y-2">{addresses.length === 0 && <li className="text-muted">No saved addresses.</li>}
                  {addresses.map((a, i) => <li key={i} className="flex justify-between border border-ink/10 p-3 text-sm">{a}<button onClick={() => setAddresses(addresses.filter((_, j) => j !== i))} className="text-[11px] uppercase text-muted hover:text-ink">Remove</button></li>)}</ul>
                <form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); if (newAddr.trim()) { setAddresses([...addresses, newAddr.trim()]); setNewAddr(''); } }}>
                  <input className="field" placeholder="Street, city" value={newAddr} onChange={(e) => setNewAddr(e.target.value)} aria-label="New address" /><button className="btn-dark">Add</button>
                </form>
              </div>
            )}
            {tab === 'notifications' && <p className="text-muted">{orders.length ? `You have ${orders.length} order update(s) in My orders.` : 'You are all caught up. Order updates will appear here.'}</p>}
            {tab === 'reviews' && <p className="text-muted">You can review a piece once an order is delivered. Nothing to review yet.</p>}
            {tab === 'settings' && (
              <div className="max-w-xl space-y-4 text-sm">
                <label className="flex items-center gap-3"><input type="checkbox" className="accent-[#C6A15B]" checked={prefs.orderEmails} onChange={(e) => setPrefs({ ...prefs, orderEmails: e.target.checked })} /> Email me about my orders</label>
                <label className="flex items-center gap-3"><input type="checkbox" className="accent-[#C6A15B]" checked={prefs.offers} onChange={(e) => setPrefs({ ...prefs, offers: e.target.checked })} /> Email me new collections and offers</label>
              </div>
            )}
          </div>
        </div>
      </div>
    </>
  );
}
