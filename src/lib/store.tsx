'use client';
import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';

export type CartLine = { slug: string; size: string; qty: number };
export type OrderLine = { slug: string; name: string; shop: string; shopName?: string; size: string; qty: number; price: number };
export type Order = {
  id: string;
  date: string;
  lines: OrderLine[];
  total: number;
  payment: 'bank' | 'cod';
  status: string;
  customer: { name: string; phone: string; email: string; address: string; city: string };
};

type Ctx = {
  ready: boolean;
  cart: CartLine[];
  wishlist: string[];
  orders: Order[];
  cartCount: number;
  addToCart: (slug: string, size: string, qty?: number) => void;
  setQty: (slug: string, size: string, qty: number) => void;
  removeFromCart: (slug: string, size: string) => void;
  clearCart: () => void;
  toggleWish: (slug: string) => void;
  addOrder: (o: Order) => void;
  cancelOrder: (id: string) => void;
  syncOrders: (fresh: Order[]) => void;
  buyNow: (slug: string, size: string) => void;
};

const StoreCtx = createContext<Ctx | null>(null);

function usePersist<T>(key: string, initial: T): [T, (v: T | ((p: T) => T)) => void, boolean] {
  const [value, setValue] = useState<T>(initial);
  const [ready, setReady] = useState(false);
  useEffect(() => {
    try {
      const raw = localStorage.getItem(key);
      if (raw) setValue(JSON.parse(raw));
    } catch {}
    setReady(true);
  }, [key]);
  useEffect(() => {
    if (ready) localStorage.setItem(key, JSON.stringify(value));
  }, [key, value, ready]);
  return [value, setValue, ready];
}

export function StoreProvider({ children }: { children: React.ReactNode }) {
  const [cart, setCart, r1] = usePersist<CartLine[]>('aurelia.cart', []);
  const [wishlist, setWishlist] = usePersist<string[]>('aurelia.wishlist', []);
  const [orders, setOrders] = usePersist<Order[]>('aurelia.orders', []);

  const addToCart = useCallback((slug: string, size: string, qty = 1) => {
    setCart((c) => {
      const i = c.findIndex((l) => l.slug === slug && l.size === size);
      if (i >= 0) return c.map((l, j) => (j === i ? { ...l, qty: l.qty + qty } : l));
      return [...c, { slug, size, qty }];
    });
  }, [setCart]);
  const setQty = useCallback((slug: string, size: string, qty: number) => {
    setCart((c) => c.map((l) => (l.slug === slug && l.size === size ? { ...l, qty: Math.max(1, qty) } : l)));
  }, [setCart]);
  const removeFromCart = useCallback((slug: string, size: string) => {
    setCart((c) => c.filter((l) => !(l.slug === slug && l.size === size)));
  }, [setCart]);
  const clearCart = useCallback(() => setCart([]), [setCart]);
  const toggleWish = useCallback((slug: string) => {
    setWishlist((w) => (w.includes(slug) ? w.filter((s) => s !== slug) : [...w, slug]));
  }, [setWishlist]);
  const addOrder = useCallback((o: Order) => setOrders((x) => [o, ...x]), [setOrders]);
  const cancelOrder = useCallback((id: string) => setOrders((x) => x.map((o) => (o.id === id ? { ...o, status: 'Cancelled' } : o))), [setOrders]);
  const syncOrders = useCallback((fresh: Order[]) => setOrders((x) => x.map((o) => fresh.find((f) => f.id === o.id) ?? o)), [setOrders]);
  const buyNow = useCallback((slug: string, size: string) => {
    setCart([{ slug, size, qty: 1 }]);
  }, [setCart]);

  const value = useMemo<Ctx>(
    () => ({
      ready: r1, cart, wishlist, orders,
      cartCount: cart.reduce((n, l) => n + l.qty, 0),
      addToCart, setQty, removeFromCart, clearCart, toggleWish, addOrder, cancelOrder, syncOrders, buyNow,
    }),
    [r1, cart, wishlist, orders, addToCart, setQty, removeFromCart, clearCart, toggleWish, addOrder, cancelOrder, syncOrders, buyNow],
  );
  return <StoreCtx.Provider value={value}>{children}</StoreCtx.Provider>;
}

export function useStore() {
  const c = useContext(StoreCtx);
  if (!c) throw new Error('useStore outside StoreProvider');
  return c;
}

import type { Product } from './data';

/** Loads product details for the given slugs from the database through /api/products. */
export function useProducts(slugs: string[]) {
  const [map, setMap] = useState<Record<string, Product>>({});
  const [loading, setLoading] = useState(false);
  const key = [...new Set(slugs)].sort().join(',');
  useEffect(() => {
    if (!key) { setMap({}); return; }
    let live = true;
    setLoading(true);
    fetch('/api/products?slugs=' + encodeURIComponent(key))
      .then((r) => (r.ok ? r.json() : []))
      .then((list: Product[]) => { if (live) setMap(Object.fromEntries(list.map((p) => [p.slug, p]))); })
      .catch(() => {})
      .finally(() => live && setLoading(false));
    return () => { live = false; };
  }, [key]);
  return { map, loading };
}
