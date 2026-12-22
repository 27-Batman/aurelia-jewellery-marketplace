import type { Metadata } from 'next';
import { AdminDashboard } from '@/components/admin-dashboard';
import { requireStaff } from '@/lib/auth';
import { loadAdminData } from '@/lib/admin-queries';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = { title: 'Super Admin', robots: { index: false } };

export default async function AdminPage() {
  const staff = await requireStaff('ADMIN');
  return <AdminDashboard data={await loadAdminData(staff)} />;
}
