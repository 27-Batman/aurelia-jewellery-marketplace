import type { Metadata } from 'next';
import { seoPage } from '@/lib/seo-store';

// The register-shop page is a client component (real file uploads), so its metadata
// lives in this layout: SeoMeta `page:/register-shop` > auto > seo:global > layout.
const auto = {
  title: 'Register Your Shop',
  description: 'Open your own jewellery storefront on Aurelia. Apply with your business details, list your pieces and reach customers across Nepal.',
  canonical: '/register-shop',
};

export async function generateMetadata(): Promise<Metadata> {
  const { metadata } = await seoPage('page:/register-shop', auto, '/register-shop');
  return metadata;
}

export default function RegisterShopLayout({ children }: { children: React.ReactNode }) {
  return <>{children}</>;
}
