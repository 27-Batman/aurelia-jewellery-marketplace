import type { Metadata } from 'next';
import { VendorDashboard } from '@/components/vendor-dashboard';
import { requireStaff } from '@/lib/auth';
import { loadAdminData } from '@/lib/admin-queries';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = { title: 'Shop Manager', robots: { index: false } };

export default async function VendorPage({ searchParams }: { searchParams: Promise<{ shop?: string }> }) {
  const staff = await requireStaff('VENDOR');
  const { shop: want } = await searchParams;
  // Server-side shop selection: loadAdminData validates `want` against THIS account's
  // shop ids and falls back to their first shop otherwise, so a manipulated ?shop= can
  // never select — or read — another vendor's shop. Everything returned below (orders,
  // reviews, rates, branches, products, stats) is already scoped to that validated id.
  const data = await loadAdminData(staff, { shopId: want });
  const shop = data.shops.find((s) => s.id === data.selectedShopId) ?? data.shops[0];
  if (!shop) return <div className="wrap py-16 text-center text-muted">No shop is assigned to your account yet. Please contact the Aurelia admin.</div>;
  return <VendorDashboard shop={shop} data={data} />;
}
