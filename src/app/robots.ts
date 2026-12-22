import type { MetadataRoute } from 'next';
import { SITE } from '@/lib/data';

export default function robots(): MetadataRoute.Robots {
  return {
    rules: [{ userAgent: '*', allow: '/', disallow: ['/admin', '/vendor', '/account', '/cart', '/checkout', '/api'] }],
    sitemap: `${SITE.url}/sitemap.xml`,
  };
}
