import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { currentStaff } from '@/lib/auth';
import { LoginForm } from '@/components/login-form';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = { title: 'Staff sign in', robots: { index: false } };

export default async function LoginPage() {
  const s = await currentStaff();
  if (s) redirect(s.role === 'ADMIN' ? '/admin' : '/vendor');
  return (
    <div className="wrap py-16">
      <div className="mx-auto max-w-sm bg-white p-7">
        <p className="eyebrow">Aurelia</p>
        <h1 className="mt-1 text-3xl">Staff sign in</h1>
        <p className="mt-2 text-[13px] text-muted">For super admins and shop managers.</p>
        <LoginForm />
      </div>
    </div>
  );
}
