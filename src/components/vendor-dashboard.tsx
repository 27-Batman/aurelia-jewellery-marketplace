'use client';
import Link from 'next/link';
import { useEffect } from 'react';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { Dashboard, Stat, Table, type Module } from '@/components/dashboard';
import { BranchesPanel, InventoryPanel, MediaLibraryPanel, OrdersPanel, ProductsPanel, RatesPanel, SeoPanel, ShopProfile, SignOut } from '@/components/admin-panels';
import { VendorBillingPanel } from '@/components/subscription-panels';
import { npr } from '@/lib/data';
import type { AAdminData, AShop } from '@/lib/admin-queries';
import { GMV_EXCLUDED, LOW_STOCK_THRESHOLD } from '@/lib/metrics';

const STORAGE_KEY = 'aurelia.vendorShop';

/**
 * Shop switcher for multi-shop vendors. The choice lives in the URL (`?shop=`) so it is
 * deep-linkable and survives refresh, and is mirrored to localStorage so the last shop
 * is restored on the next visit. Every module's data is re-scoped server-side on change —
 * the server validates the id against this account, so the selector is a convenience,
 * never the access control. Hidden for single-shop accounts.
 */
function ShopSelector({ shops, currentId }: { shops: AShop[]; currentId: string }) {
  const router = useRouter();
  const pathname = usePathname();
  const sp = useSearchParams();

  // Restore the last shop from localStorage when the URL doesn't carry ?shop= yet.
  useEffect(() => {
    if (sp.get('shop')) return;
    try {
      const stored = localStorage.getItem(STORAGE_KEY);
      if (stored && stored !== currentId && shops.some((s) => s.id === stored)) {
        const p = new URLSearchParams(sp.toString());
        p.set('shop', stored);
        router.replace(`${pathname}?${p.toString()}`, { scroll: false });
      }
    } catch { /* storage unavailable — keep the server's default shop */ }
  }, [sp, router, pathname, shops, currentId]);

  if (shops.length < 2) return null;
  return (
    <select aria-label="Select shop" className="field !py-2" value={currentId}
      onChange={(e) => {
        try { localStorage.setItem(STORAGE_KEY, e.target.value); } catch { /* ignore */ }
        const p = new URLSearchParams(sp.toString());
        p.set('shop', e.target.value);
        router.push(`${pathname}?${p.toString()}`, { scroll: false });
      }}>
      {shops.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
    </select>
  );
}

const statusBadge = (status: string, count: number) => (
  <span key={status} className="border border-ink/15 bg-ivory px-2 py-1 text-[12px]">{status[0] + status.slice(1).toLowerCase()} · <strong>{count}</strong></span>
);

/** Shop Manager modules, grouped; every built module is addressable via `?m=` (and `?shop=`). */
const makeModules = (shop: AShop, d: AAdminData): Module[] => {
  const s = d.stats;
  return [
    { id: 'overview', label: 'Dashboard Overview', group: 'Overview', render: () => (
      <div className="space-y-8">
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
          <Stat label="Order value (GMV)" value={npr(s.gmvAllTime)} note={`This shop's items · all time · excludes ${GMV_EXCLUDED.join(' & ')}`} />
          <Stat label={`Order value · last ${s.windowDays} days`} value={npr(s.gmvWindow)} note="Same status rule as all-time GMV" />
          <Stat label={`Orders · last ${s.windowDays} days`} value={String(s.ordersWindow)} note={`${s.ordersTotal} containing this shop's items, all time`} />
          <Stat label="Products" value={String(s.products.total)} note={`${s.products.published} published · ${s.products.lowStock} low stock (≤ ${LOW_STOCK_THRESHOLD})`} />
        </div>
        <div>
          <p className="eyebrow">Orders by status · all time</p>
          <div className="mt-2 flex flex-wrap gap-2">
            {s.byStatus.length ? s.byStatus.map((x) => statusBadge(x.status, x.count)) : <span className="text-[13px] text-muted">No orders yet.</span>}
          </div>
        </div>
        {shop.status === 'PENDING' && <p className="border border-gold/40 bg-ivory p-3 text-[13px]">Your shop is awaiting admin approval. You can already add branches and products; they appear publicly once approved.</p>}
        <p className="text-[13px] text-muted">Shop status: <strong>{shop.status}</strong>{shop.verified ? ' · Verified' : ''}. <Link href={`/shops/${shop.slug}`} className="underline">View public storefront</Link></p>
      </div>) },
    { id: 'profile', label: 'Shop Profile', group: 'Store', render: () => <ShopProfile shop={shop} admin={false} media={d.media} /> },
    { id: 'branches', label: 'Shop Branches', group: 'Store', render: () => <BranchesPanel shopId={shop.id} branches={d.branches} /> },
    { id: 'products', label: 'Product Management', group: 'Store', render: () => <ProductsPanel products={d.products} shops={[shop]} branches={d.branches} categories={d.categories} collections={d.collections} showShop={false} media={d.media} uploadShopId={shop.id} /> },
    { id: 'inventory', label: 'Inventory & Prices', group: 'Store', render: () => <InventoryPanel products={d.products} /> },
    { id: 'rates', label: 'Metal Rate Management', group: 'Store', render: () => <RatesPanel shopId={shop.id} rates={d.rates[shop.id] ?? {}} /> },
    { id: 'media', label: 'Media Library', group: 'Store', render: () => <MediaLibraryPanel items={d.media.filter((m) => m.shopId === shop.id)} uploadShopId={shop.id} /> },
    // Phase 3: vendors edit SEO only for their own shop page and products —
    // the API re-checks every key with canManageShop() server-side.
    { id: 'seo', label: 'Shop SEO', group: 'Store', render: () => (
      <SeoPanel seo={d.seo} shops={[shop]} products={d.products} categories={[]} collections={[]} media={d.media} scope="vendor" /> ) },
    { id: 'orders', label: 'Orders', group: 'Sales', render: () => <OrdersPanel orders={d.orders} /> },
    { id: 'reviews', label: 'Reviews', group: 'Sales', render: () => d.reviews.length
      ? <Table head={['Reviewer', 'About', 'Rating', 'Review']} rows={d.reviews.map((r) => [r.who, r.target, `${r.rating}/5`, r.text])} />
      : <p className="py-6 text-center text-muted">No customer reviews yet.</p> },
    // Subscription & Billing: plan, usage, entitlements, trial, manual payments,
    // cancellation — all server-scoped to this shop (see subscription-panels.tsx).
    { id: 'subscription', label: 'Subscription & Billing', group: 'Operations', render: () => (
      <VendorBillingPanel sub={d.subscription} shopId={shop.id} /> ) },
    { id: 'promo', label: 'Promotions', group: 'Operations', soon: true },
    { id: 'reports', label: 'Sales Reports', group: 'Operations', soon: true },
    { id: 'staff', label: 'Staff Management', group: 'Operations', soon: true },
  ];
};

export function VendorDashboard({ shop, data }: { shop: AShop; data: AAdminData }) {
  return (
    <Dashboard title="Shop Manager" who={shop.name} modules={makeModules(shop, data)} scopeKey={shop.id}
      actions={<div className="flex flex-wrap items-center gap-3"><ShopSelector shops={data.shops} currentId={shop.id} /><SignOut /></div>} />
  );
}
