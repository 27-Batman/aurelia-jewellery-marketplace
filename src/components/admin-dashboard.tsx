'use client';
import { Dashboard, Stat, Table, type Module } from '@/components/dashboard';
import { ApplicationsPanel, HomepagePanel, MediaLibraryPanel, OrdersPanel, ProductsPanel, SeoPanel, ShopsPanel, SignOut, TaxonomyPanel } from '@/components/admin-panels';
import { PlansPanel, SubscriptionsPanel } from '@/components/subscription-panels';
import { npr } from '@/lib/data';
import type { AAdminData } from '@/lib/admin-queries';
import { GMV_EXCLUDED, LOW_STOCK_THRESHOLD } from '@/lib/metrics';

const statusBadge = (status: string, count: number) => (
  <span key={status} className="border border-ink/15 bg-ivory px-2 py-1 text-[12px]">{status[0] + status.slice(1).toLowerCase()} · <strong>{count}</strong></span>
);

/**
 * Super Admin modules, grouped for navigation. Every built module is addressable via
 * `?m=<id>`; deferred modules are listed but disabled ("soon") until their phase —
 * they are never clickable dead ends, and no tile shows a fabricated number.
 */
const makeModules = (d: AAdminData): Module[] => {
  const s = d.stats;
  return [
    { id: 'analytics', label: 'Dashboard Analytics', group: 'Overview', render: () => (
      <div className="space-y-7">
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
          <Stat label="Order value (GMV)" value={npr(s.gmvAllTime)} note={`All time · excludes ${GMV_EXCLUDED.join(' & ')} · not collected revenue`} />
          <Stat label="Collected payments" value="Not connected" note={s.collected} />
          <Stat label={`Orders · last ${s.windowDays} days`} value={String(s.ordersWindow)} note={`${s.ordersTotal} orders all time`} />
          <Stat label={`Order value · last ${s.windowDays} days`} value={npr(s.gmvWindow)} note="Same status rule as all-time GMV" />
        </div>
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
          <Stat label="Shops" value={String(s.shops.total)} note={`${s.shops.approved} approved · ${s.shops.pending} pending · ${s.shops.suspended} suspended · ${s.shops.rejected} rejected`} />
          <Stat label="Vendors" value={String(s.vendors ?? 0)} note="Vendor accounts" />
          <Stat label="Products" value={String(s.products.total)} note={`${s.products.published} published · ${s.products.lowStock} low stock (≤ ${LOW_STOCK_THRESHOLD})`} />
          <Stat label="Applications awaiting review" value={String(s.applications?.pending ?? 0)} note={`${s.applications?.total ?? 0} applications all time`} />
        </div>

        <div>
          <p className="eyebrow">Orders by status · all time</p>
          <div className="mt-2 flex flex-wrap gap-2">
            {s.byStatus.length ? s.byStatus.map((x) => statusBadge(x.status, x.count)) : <span className="text-[13px] text-muted">No orders yet.</span>}
          </div>
        </div>

        <div>
          <p className="eyebrow">Orders per day · last {s.windowDays} days</p>
          <div className="mt-3 flex h-28 items-end gap-[2px]" role="img"
            aria-label={`Orders per day over the last ${s.windowDays} days: ${s.perDay.reduce((n, d) => n + d.count, 0)} orders total`}>
            {s.perDay.map((d) => (
              <div key={d.date} title={`${d.date}: ${d.count} order${d.count === 1 ? '' : 's'}`}
                className="min-w-[3px] flex-1 bg-ink/70" style={{ height: `${d.count ? Math.max(8, (d.count / Math.max(1, ...s.perDay.map((x) => x.count))) * 100) : 3}%` }} />
            ))}
          </div>
          <div className="mt-1 flex justify-between text-[10.5px] text-muted"><span>{s.perDay[0]?.date}</span><span>{s.perDay[s.perDay.length - 1]?.date}</span></div>
        </div>

        <div>
          <p className="eyebrow">Top products · last {s.windowDays} days</p>
          <div className="mt-2">
            {s.topProducts.length
              ? <Table head={['Product', 'Units sold']} rows={s.topProducts.map((p) => [p.name, String(p.qty)])} />
              : <p className="py-4 text-[13px] text-muted">No sales in this window.</p>}
          </div>
        </div>

        <p className="border border-ink/10 bg-ivory p-3 text-[12px] leading-relaxed text-muted">
          Definitions — <strong>Order value (GMV)</strong>: sum of order totals excluding {GMV_EXCLUDED.join(' and ')} orders; a value moved, not money collected.
          <strong> Collected payments</strong> appear only once payment gateways connect (Phase 6). All “last {s.windowDays} days” figures share one daily cutoff, computed server-side from the full order table.
        </p>
      </div>) },

    { id: 'approvals', label: `Shop Approvals${s.applications?.pending ? ` (${s.applications.pending})` : ''}`, group: 'Marketplace', render: () => <ApplicationsPanel apps={d.applications} /> },
    { id: 'shops', label: 'Jewellery Shop Management', group: 'Marketplace', render: () => <ShopsPanel shops={d.shops} media={d.media} /> },
    { id: 'orders', label: 'Order Management', group: 'Marketplace', render: () => <OrdersPanel orders={d.orders} /> },
    { id: 'reviews', label: 'Reviews Management', group: 'Marketplace', render: () => d.reviews.length
      ? <Table head={['Reviewer', 'About', 'Rating', 'Review']} rows={d.reviews.map((r) => [r.who, r.target, `${r.rating}/5`, r.text])} />
      : <p className="py-6 text-center text-muted">No customer reviews yet.</p> },

    { id: 'products', label: 'Product Management', group: 'Catalogue', render: () => <ProductsPanel products={d.products} shops={d.shops} categories={d.categories} collections={d.collections} showShop media={d.media} /> },
    { id: 'categories', label: 'Category Management', group: 'Catalogue', render: () => <TaxonomyPanel kind="categories" items={d.categories} media={d.media} /> },
    { id: 'collections', label: 'Homepage Collections', group: 'Catalogue', render: () => <TaxonomyPanel kind="collections" items={d.collections} media={d.media} /> },

    { id: 'home', label: 'Homepage Management', group: 'Content', render: () => <HomepagePanel home={d.home} about={d.about} media={d.media} /> },
    { id: 'media', label: 'Media Library', group: 'Content', render: () => <MediaLibraryPanel items={d.media} shops={d.shops} /> },

    { id: 'customers', label: 'Customer Management', group: 'Customers', soon: true },
    { id: 'payments', label: 'Payment Management', group: 'Finance', soon: true },
    { id: 'commission', label: 'Commission Management', group: 'Finance', soon: true },
    { id: 'banners', label: 'Banner Management', group: 'Marketing', soon: true },
    // Subscriptions: plan definitions (prices + entitlement keys) and the
    // per-shop lifecycle controls (assign, verify/reject payments, overrides).
    { id: 'plans', label: 'Subscription Plans', group: 'Marketing', render: () => <PlansPanel sub={d.subscription} /> },
    { id: 'subscriptions', label: 'Subscriptions & Payments', group: 'Marketing', render: () => <SubscriptionsPanel sub={d.subscription} /> },
    { id: 'seo', label: 'SEO Management', group: 'SEO & Reports', render: () => (
      <SeoPanel seo={d.seo} shops={d.shops} products={d.products} categories={d.categories} collections={d.collections} media={d.media} scope="admin" /> ) },
    { id: 'reports', label: 'Reports', group: 'SEO & Reports', soon: true },
    { id: 'settings', label: 'Platform Settings', group: 'Settings', soon: true },
  ];
};

export function AdminDashboard({ data }: { data: AAdminData }) {
  return <Dashboard title="Super Admin" who="Aurelia platform" modules={makeModules(data)} actions={<SignOut />} />;
}
