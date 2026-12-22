import type { Metadata } from 'next';

// Phase 3: private routes are hardcoded noindex — never configurable, never in the sitemap.
export const metadata: Metadata = { robots: { index: false } };

export default function CheckoutLayout({ children }: { children: React.ReactNode }) {
  return <>{children}</>;
}
