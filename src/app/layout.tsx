import type { Metadata } from 'next';
import { Cormorant_Garamond, Montserrat } from 'next/font/google';
import './globals.css';
import { StoreProvider } from '@/lib/store';
import { SiteHeader } from '@/components/site-header';
import { SiteFooter } from '@/components/site-footer';
import { MotionProvider, ScrollProgress } from '@/components/motion';
import { SITE } from '@/lib/data';
import { listCategories } from '@/lib/queries';
import { getGlobalSeo } from '@/lib/seo-store';

// Pages read the live database, so they render per request instead of at build time
// (the build machine has no database access and would otherwise fail while prerendering).
export const dynamic = 'force-dynamic';

const serif = Cormorant_Garamond({ subsets: ['latin'], weight: ['400', '500', '600'], style: ['normal', 'italic'], variable: '--font-serif', display: 'swap' });
const sans = Montserrat({ subsets: ['latin'], weight: ['300', '400', '500', '600'], variable: '--font-sans', display: 'swap' });

/**
 * Layout-default SEO layer (Phase 3): values come from `seo:global` in SiteContent and
 * fall back to the original hardcoded metadata while the table is empty, so the rendered
 * output is byte-identical until an admin configures the site. Pages that resolve their
 * own title return it as an absolute value (separator + site name already composed).
 */
export async function generateMetadata(): Promise<Metadata> {
  const g = await getGlobalSeo();
  const base = g.baseUrl || SITE.url;
  return {
    metadataBase: new URL(base),
    title: { default: g.defaultTitle, template: `%s${g.titleSeparator}${g.siteName}` },
    description: g.defaultDescription,
    openGraph: { type: 'website', siteName: g.siteName, title: g.defaultTitle, description: SITE.tagline },
  };
}

export default async function RootLayout({ children }: { children: React.ReactNode }) {
  const categories = await listCategories();
  return (
    <html lang="en" className={`${serif.variable} ${sans.variable}`}>
      <body>
        <a href="#main" className="sr-only z-[70] bg-ink px-4 py-2 text-white focus:not-sr-only focus:fixed focus:left-3 focus:top-3">Skip to content</a>
        <MotionProvider>
        <StoreProvider>
          <ScrollProgress />
          <SiteHeader />
          <main id="main">{children}</main>
          <SiteFooter categories={categories} />
        </StoreProvider>
        </MotionProvider>
      </body>
    </html>
  );
}
