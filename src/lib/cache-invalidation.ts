/**
 * Phase 3 cache invalidation contract.
 *
 * All public reads share the `catalog` tag (60 s `unstable_cache` in queries.ts) and
 * `publish()` in admin-api.ts revalidates it after admin/vendor content writes.
 *
 * STANDING CONTRACT: no production route mutates the Review table yet, but when one is
 * added (review submission / moderation, later phases) it MUST call
 * `invalidateReviewDerived()` after every successful Review create/update/delete so the
 * genuine rating aggregates (getRealRatings) and every rating surface stay fresh.
 * `scripts/checks-phase3.ts` enforces this by source scan: a file that writes Review rows
 * must import this module, and `revalidateTag('catalog')` may only appear here or inside
 * the existing `publish()` helper.
 *
 * This module deliberately lives OUTSIDE admin-api.ts so the contract has one obvious,
 * importable home that does not drag in auth/session code.
 */
import 'server-only';
import { revalidateTag } from 'next/cache';

/** Clears every catalog-tagged cache entry (public pages, ratings, SEO reads). */
export async function invalidateCatalog(): Promise<void> {
  revalidateTag('catalog');
}

/** Standing contract for future Review mutations — see module doc. */
export async function invalidateReviewDerived(): Promise<void> {
  revalidateTag('catalog');
}
