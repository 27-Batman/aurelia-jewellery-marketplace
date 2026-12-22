/**
 * Metric definitions shared by the server-side aggregation (`admin-queries.ts`) and the
 * dashboard UI. Kept in its own module — no `server-only` — so client components can
 * render the rules alongside the numbers they describe.
 *
 * ONE rule set, used by every tile, admin and vendor alike:
 * - GMV / "Order value" excludes orders with status CANCELLED or REFUNDED, and is never
 *   labelled as collected revenue (payments are not connected until Phase 6).
 * - Every "recent" metric uses the same window: STATS_WINDOW_DAYS back including today,
 *   from a single shared midnight cutoff computed once per request.
 * - Low stock = stock <= LOW_STOCK_THRESHOLD.
 * - Vendor figures are attributed from that shop's own line items, not the full order total.
 */
export const GMV_EXCLUDED = ['CANCELLED', 'REFUNDED'] as ('CANCELLED' | 'REFUNDED')[];
export const STATS_WINDOW_DAYS = 30;
export const LOW_STOCK_THRESHOLD = 5;
export const COLLECTED_NOTE = 'Not connected until Phase 6';
