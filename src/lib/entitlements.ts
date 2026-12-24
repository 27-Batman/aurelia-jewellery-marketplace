/**
 * Subscription entitlement core — PURE (no database, no server-only, no Next imports).
 *
 * Everything here is deterministic and unit-testable: the stable key registry, the
 * plan/override merge, limit arithmetic and the subscription lifecycle state machine.
 * The DB-backed service that uses these lives in `./subscription.ts`.
 *
 * Design rules (see docs/SUBSCRIPTION_LIFECYCLE.md):
 *  - Plans are compared by STABLE KEYS, never by plan name/code in logic.
 *  - A missing feature row never grants more than Free: unknown keys fall back to
 *    the Free default below, so a hand-edited plan cannot accidentally unlock
 *    anything and can never lock a shop out of `products.manage` either.
 *  - Limits are write-time only: an expired/downgraded shop keeps every existing
 *    product, URL and media row — enforcement blocks NEW creates/publishes only.
 *  - Super Admin operations never consult entitlements (role gate in the service).
 *
 * The matrix below is the APPROVED plan matrix (v2, 2026-12-22) and is asserted
 * key-by-key by scripts/checks-subscriptions.ts — change both together.
 */

// ---------------------------------------------------------------- key registry

export const ENTITLEMENT_KEYS = [
  'storefront.basic',
  'storefront.advanced',
  'products.manage',
  'products.published_limit',
  'branches.limit',
  'landingpages.limit',
  'homepagesections.limit',
  'media.storage_limit',
  'seo.basic',
  'seo.advanced',
  'seo.pages_limit',
  'seo.redirects',
  'seo.redirect_limit',
  'analytics.basic',
  'analytics.advanced',
  'integrations.search_console',
  'staff.manage',
  'staff.seat_limit',
  'domains.custom',
] as const;

export type EntitlementKey = (typeof ENTITLEMENT_KEYS)[number];
export type LimitKey = Extract<
  EntitlementKey,
  | 'products.published_limit'
  | 'media.storage_limit'
  | 'seo.redirect_limit'
  | 'staff.seat_limit'
  | 'branches.limit'
  | 'landingpages.limit'
  | 'homepagesections.limit'
  | 'seo.pages_limit'
>;

/** Every *_limit and *.limit key is a numeric limit key (inclusive arithmetic). */
export const LIMIT_KEYS: readonly LimitKey[] = ENTITLEMENT_KEYS.filter(
  (k): k is LimitKey => k.endsWith('_limit') || k.endsWith('.limit'),
);

export const isEntitlementKey = (k: string): k is EntitlementKey =>
  (ENTITLEMENT_KEYS as readonly string[]).includes(k);

/** Human labels for the dashboards (stable keys stay the API contract). */
export const ENTITLEMENT_LABELS: Record<EntitlementKey, string> = {
  'storefront.basic': 'Storefront (basic)',
  'storefront.advanced': 'Storefront (advanced themes)',
  'products.manage': 'Product management',
  'products.published_limit': 'Published products',
  'branches.limit': 'Branches',
  'landingpages.limit': 'Custom landing pages',
  'homepagesections.limit': 'Homepage sections',
  'media.storage_limit': 'Media storage (MB)',
  'seo.basic': 'SEO essentials',
  'seo.advanced': 'SEO advanced (robots & canonical)',
  'seo.pages_limit': 'SEO-managed pages',
  'seo.redirects': 'SEO redirects',
  'seo.redirect_limit': 'Redirects',
  'analytics.basic': 'Analytics (basic)',
  'analytics.advanced': 'Analytics (advanced)',
  'integrations.search_console': 'Search Console integration',
  'staff.manage': 'Staff accounts',
  'staff.seat_limit': 'Staff seats',
  'domains.custom': 'Custom domain',
};

// ---------------------------------------------------------------- constants

/** One-time trial length (product decision: 14 days, Professional entitlements). */
export const TRIAL_DAYS = 14;
/** Seven-day FAILED-RENEWAL grace period (PAST_DUE / GRACE_PERIOD → EXPIRED). */
export const GRACE_DAYS = 7;
/** Length of one paid period (annual billing is deferred — months are always 1). */
export const PAID_PERIOD_DAYS = 30;

/** Plan codes are stable identifiers seeded by the migration artifact. */
export const FREE_PLAN_CODE = 'free';
export const TRIAL_PLAN_CODE = 'professional';

// ---------------------------------------------------------------- shapes

export type EntitlementValue = { enabled: boolean; limit: number | null };
export type EntitlementMap = Record<EntitlementKey, EntitlementValue>;

/** Shape of a PlanFeature row (DB) as consumed by the pure resolver. */
export type PlanFeatureLike = { key: string; enabled: boolean; limitValue: number | null };
/** Shape of an EntitlementOverride row (DB); expiresAt null = permanent. */
export type OverrideLike = { key: string; enabled: boolean; limitValue: number | null; expiresAt: Date | null };

/**
 * The nine agreed lifecycle states (order below = migration enum order).
 *
 *  FREE          implicit: shop exists, no Subscription row (documented choice);
 *                also used explicitly after choose_free / a rejected payment.
 *  TRIALING      one-time 14-day Professional trial — ONE PER SHOP (an owner
 *                with two shops may trial each once); ends by the clock and
 *                returns automatically to FREE (never through grace/PAST_DUE).
 *  PENDING       a payment was submitted and is awaiting verification; the plan
 *                is NOT active yet, entitlements stay at the current plan.
 *  ACTIVE        paid and inside the current period.
 *  PAST_DUE      periodEnd lapsed with no successful renewal — the seven-day
 *                failed-renewal grace window is open (graceEnd = periodEnd + 7d).
 *                Full entitlements are RETAINED.
 *  GRACE_PERIOD  a renewal attempt FAILED (declined/rejected) while overdue — an
 *                explicit seven-day grace opened from the failure time. Entitlements
 *                RETAINED; distinct from PAST_DUE by cause (recorded failure).
 *  CANCELLED     vendor cancelled at period end and the period has lapsed.
 *  EXPIRED       grace/graceEnd passed — entitlements fall back to Free, data kept.
 *  SUSPENDED     Super Admin cut-off (abuse, non-payment, manual) — vendor writes
 *                blocked, reads and data untouched; leaves only by admin action.
 */
export type SubscriptionStatusName =
  | 'FREE'
  | 'TRIALING'
  | 'PENDING'
  | 'ACTIVE'
  | 'PAST_DUE'
  | 'GRACE_PERIOD'
  | 'CANCELLED'
  | 'EXPIRED'
  | 'SUSPENDED';

/** Order used by the migration artifact's enum type (asserted by checks). */
export const SUBSCRIPTION_STATUSES: readonly SubscriptionStatusName[] = [
  'FREE',
  'TRIALING',
  'PENDING',
  'ACTIVE',
  'PAST_DUE',
  'GRACE_PERIOD',
  'CANCELLED',
  'EXPIRED',
  'SUSPENDED',
];

// ---------------------------------------------------------------- Free fallback

const mk = (enabled: boolean, limit: number | null): EntitlementValue => ({ enabled, limit });

/** The unit `media.storage_limit` is stored and resolved in: MB — under
 *  **Aurelia's binary MB convention**, 1 MB = 1,048,576 bytes,
 *  GB = 1024 MB — the same binary MB every upload cap uses (see note). */
export const MB = 1_048_576;

/**
 * The Free plan's entitlements as hardcoded code defaults — the APPROVED matrix
 * row for Free. Used when the plan tables are missing (pre-migration), a key has
 * no PlanFeature row, or the shop is FREE/EXPIRED/CANCELLED with no `free` plan
 * row to read. Never exceeds what the seeded Free plan grants.
 *
 * UNIT NOTE: `media.storage_limit` is an MB count (500 / 5120 / 20480) — the
 * SINGLE storage unit used by the UI label, this registry, the migration seed
 * and the enforcement conversion — under **Aurelia's binary MB convention**
 * (1 MB = 1,048,576 bytes; GB = 1024 MB, so the
 * values are exactly the approved 500 MB / 5 GB / 20 GB matrix) — not bytes:
 * 20 GB expressed in bytes (21,474,836,480) overflows the INTEGER `limitValue`
 * column. `mediaStorageLimit()` in ./subscription.ts converts to bytes at the
 * enforcement point; every other *_limit key is a plain count.
 */
export const FREE_ENTITLEMENTS: EntitlementMap = {
  'storefront.basic': mk(true, null),
  'storefront.advanced': mk(false, null),
  'products.manage': mk(true, null),
  'products.published_limit': mk(true, 30),
  'branches.limit': mk(true, 1),
  'landingpages.limit': mk(false, 0), // Free = 0 landing pages
  'homepagesections.limit': mk(true, 4),
  'media.storage_limit': mk(true, 500), // 500 MB (stored in MB)
  'seo.basic': mk(true, null),
  'seo.advanced': mk(false, null),
  // Free = "Basic" SEO only: no managed-page budget (seo.basic covers the rest).
  'seo.pages_limit': mk(false, 0),
  'seo.redirects': mk(false, null),
  'seo.redirect_limit': mk(false, 0),
  'analytics.basic': mk(true, null),
  'analytics.advanced': mk(false, null),
  'integrations.search_console': mk(false, null),
  'staff.manage': mk(false, null),
  'staff.seat_limit': mk(false, 0),
  'domains.custom': mk(false, null),
};

/** Fresh copy of the Free map (never share mutable references). */
export const freeEntitlements = (): EntitlementMap =>
  Object.fromEntries(ENTITLEMENT_KEYS.map((k) => [k, { ...FREE_ENTITLEMENTS[k] }])) as EntitlementMap;

/**
 * The APPROVED matrix (v2) as data — seeds the migration artifact and is the
 * literal the checks suite compares against. `null` = unlimited.
 */
export const APPROVED_PLAN_MATRIX: Record<string, Partial<EntitlementMap>> = {
  free: FREE_ENTITLEMENTS,
  growth: {
    'storefront.basic': mk(true, null),
    'storefront.advanced': mk(false, null),
    'products.manage': mk(true, null),
    'products.published_limit': mk(true, 250),
    'branches.limit': mk(true, 3),
    'landingpages.limit': mk(true, 5),
    'homepagesections.limit': mk(true, 10),
    'media.storage_limit': mk(true, 5_120), // 5 GB (stored in MB)
    'seo.basic': mk(true, null),
    'seo.advanced': mk(true, null),
    'seo.pages_limit': mk(true, 250),
    'seo.redirects': mk(true, null),
    'seo.redirect_limit': mk(true, 50),
    'analytics.basic': mk(true, null),
    'analytics.advanced': mk(false, null),
    'integrations.search_console': mk(false, null),
    'staff.manage': mk(true, null),
    'staff.seat_limit': mk(true, 2),
    'domains.custom': mk(false, null),
  },
  professional: {
    'storefront.basic': mk(true, null),
    'storefront.advanced': mk(true, null),
    'products.manage': mk(true, null),
    'products.published_limit': mk(true, 1_000),
    'branches.limit': mk(true, 10),
    'landingpages.limit': mk(true, 20),
    'homepagesections.limit': mk(true, null), // unlimited
    'media.storage_limit': mk(true, 20_480), // 20 GB (stored in MB)
    'seo.basic': mk(true, null),
    'seo.advanced': mk(true, null),
    'seo.pages_limit': mk(true, 1_000),
    'seo.redirects': mk(true, null),
    'seo.redirect_limit': mk(true, 500),
    'analytics.basic': mk(true, null),
    'analytics.advanced': mk(true, null),
    'integrations.search_console': mk(true, null),
    'staff.manage': mk(true, null),
    'staff.seat_limit': mk(true, 10),
    'domains.custom': mk(true, null),
  },
};

/** Approved monthly prices (NPR) — never changed by this revision. */
export const APPROVED_PRICES: Record<string, number> = {
  free: 0,
  growth: 1_499,
  professional: 3_499,
};

// ---------------------------------------------------------------- resolution

/**
 * Effective entitlements = plan features → admin overrides (only unexpired ones).
 * Unknown keys in either source are ignored; keys absent from the plan fall back
 * to the Free default (see module header).
 */
export function resolveEntitlements(
  features: PlanFeatureLike[],
  overrides: OverrideLike[] = [],
  now: Date = new Date(),
): EntitlementMap {
  const map = freeEntitlements();
  for (const f of features) {
    if (!isEntitlementKey(f.key)) continue;
    map[f.key] = { enabled: f.enabled, limit: f.limitValue };
  }
  for (const o of overrides) {
    if (!isEntitlementKey(o.key)) continue;
    if (o.expiresAt && o.expiresAt.getTime() <= now.getTime()) continue;
    map[o.key] = { enabled: o.enabled, limit: o.limitValue };
  }
  return map;
}

/** Boolean entitlement check. */
export const hasEntitlement = (map: EntitlementMap, key: EntitlementKey): boolean => map[key].enabled;

/**
 * Limit check: `used + incoming` must fit under the plan's limit.
 *  - disabled key → blocked (remaining 0)
 *  - limit null (unlimited) → always allowed
 *  - boundary is inclusive: used+incoming === limit passes, one more fails
 */
export function checkLimit(
  map: EntitlementMap,
  key: LimitKey,
  used: number,
  incoming = 1,
): { allowed: boolean; used: number; limit: number | null; remaining: number | null } {
  const v = map[key];
  if (!v.enabled) return { allowed: false, used, limit: 0, remaining: 0 };
  if (v.limit === null) return { allowed: true, used, limit: null, remaining: null };
  const remaining = Math.max(0, v.limit - used);
  return { allowed: used + incoming <= v.limit, used, limit: v.limit, remaining };
}

/**
 * Entitlements apply to vendor operations only — Super Admin is independent of
 * vendor subscription state by product rule.
 */
export const entitlementApplies = (role: 'ADMIN' | 'VENDOR'): boolean => role === 'VENDOR';

// ---------------------------------------------------------------- state machine

export type SubscriptionClockState = {
  status: SubscriptionStatusName;
  periodEnd: Date | null;
  graceEnd: Date | null;
  cancelAtPeriodEnd: boolean;
};

export type SubscriptionClockResult = { status: SubscriptionStatusName; graceEnd: Date | null };

const addDays = (d: Date, days: number) => new Date(d.getTime() + days * 86_400_000);

/** States the clock never moves on its own (admin- or payment-driven only). */
const IMMUTABLE: ReadonlySet<SubscriptionStatusName> = new Set([
  'FREE',
  'CANCELLED',
  'EXPIRED',
  'SUSPENDED',
]);

/** The seven-day failed-renewal grace window boundary for a lapsed period. */
export const graceEndFrom = (periodEnd: Date, graceDays: number = GRACE_DAYS): Date =>
  addDays(periodEnd, graceDays);

/**
 * Pure lifecycle transition. Idempotent and total: run it as often as you like
 * (reads do, to keep state truthful without a cron job).
 *
 *  - FREE / CANCELLED / EXPIRED / SUSPENDED → never move (explicit action only).
 *  - periodEnd NULL (permanent Free) → never move.
 *  - period in the future → unchanged (TRIALING / ACTIVE / PENDING stay).
 *  - period lapsed + TRIALING → FREE immediately, graceEnd NULL: the trial
 *    ends by the clock and returns to Free automatically — NO PAST_DUE, no
 *    grace window, no EXPIRED (round-4 correction: a trial is never extended
 *    by the paid-renewal grace mechanism; it also returns to Free before the
 *    cancelAtPeriodEnd branch, which a trial never sets).
 *  - period lapsed + cancelAtPeriodEnd → CANCELLED (terminal).
 *  - period lapsed (paid), within graceEnd → PAST_DUE (entitlements RETAINED, grace clock
 *    materialised as periodEnd + 7 days).
 *  - PAST_DUE / GRACE_PERIOD past graceEnd → EXPIRED (entitlements → Free, data kept).
 *  - GRACE_PERIOD is entered only by openFailedRenewalGrace() after a recorded
 *    renewal failure; the clock only carries it forward to EXPIRED — and never
 *    from TRIALING.
 */
export function nextSubscriptionState(
  s: SubscriptionClockState,
  now: Date,
  graceDays: number = GRACE_DAYS,
): SubscriptionClockResult {
  if (!s.periodEnd) return { status: s.status, graceEnd: s.graceEnd };
  if (IMMUTABLE.has(s.status)) return { status: s.status, graceEnd: s.graceEnd };

  if (s.status === 'PAST_DUE' || s.status === 'GRACE_PERIOD') {
    const graceEnd = s.graceEnd ?? graceEndFrom(s.periodEnd, graceDays);
    return now.getTime() > graceEnd.getTime()
      ? { status: 'EXPIRED', graceEnd }
      : { status: s.status, graceEnd };
  }

  // TRIALING | ACTIVE | PENDING
  if (now.getTime() < s.periodEnd.getTime()) return { status: s.status, graceEnd: s.graceEnd };
  // The 14-day trial ends by the clock → automatic return to Free (see above).
  if (s.status === 'TRIALING') return { status: 'FREE', graceEnd: null };
  if (s.cancelAtPeriodEnd) return { status: 'CANCELLED', graceEnd: s.graceEnd };
  const graceEnd = graceEndFrom(s.periodEnd, graceDays);
  return now.getTime() <= graceEnd.getTime()
    ? { status: 'PAST_DUE', graceEnd }
    : { status: 'EXPIRED', graceEnd };
}

/**
 * A renewal attempt FAILED (gateway `failed` / admin rejection) while the shop is
 * already overdue: open the explicit seven-day failed-renewal grace from the
 * failure time. The window never shortens an existing later graceEnd.
 * NO-OP for TRIALING: the paid-renewal grace never extends a trial.
 */
export function openFailedRenewalGrace(
  s: SubscriptionClockState,
  failedAt: Date,
  graceDays: number = GRACE_DAYS,
): SubscriptionClockResult {
  if (s.status === 'TRIALING') return { status: s.status, graceEnd: s.graceEnd };
  const proposed = addDays(failedAt, graceDays);
  const graceEnd =
    s.graceEnd && s.graceEnd.getTime() > proposed.getTime() ? s.graceEnd : proposed;
  return { status: 'GRACE_PERIOD', graceEnd };
}

/**
 * FREE / EXPIRED / CANCELLED resolve to the Free plan's entitlements. SUSPENDED
 * keeps its plan (access is cut by the write gate, not by downgrading limits) and
 * PENDING keeps the current plan until the payment is verified.
 */
export const isFallbackStatus = (status: SubscriptionStatusName): boolean =>
  status === 'FREE' || status === 'EXPIRED' || status === 'CANCELLED';

/** SUSPENDED blocks every vendor write; reads and data stay untouched. */
export const isSuspended = (status: SubscriptionStatusName): boolean => status === 'SUSPENDED';

/** States a vendor write is refused in (SUSPENDED only — expiry never blocks writes). */
export const blocksVendorWrites = (status: SubscriptionStatusName): boolean => status === 'SUSPENDED';

/** Terminal states: only a payment or a Super Admin action leaves them. */
export const isTerminalStatus = (status: SubscriptionStatusName): boolean =>
  status === 'CANCELLED' || status === 'EXPIRED';

/** Grace/period helpers shared by the service and the UI. */
export const trialEnd = (start: Date): Date => addDays(start, TRIAL_DAYS);
export const periodEndFrom = (from: Date, days: number = PAID_PERIOD_DAYS): Date => addDays(from, days);

/**
 * The EXACT billing period a verified payment buys — the pure half of the
 * trial-expiry / payment-pending rule (docs/SUBSCRIPTION_LIFECYCLE.md §5.1).
 *
 *  - `previousEnd` in the future (a live paid period, or a trial that has not
 *    expired yet) → the paid period starts where the current one ends: paying
 *    on day 3 of a 14-day trial buys [trialEnd, trialEnd + 30d], so the trial's
 *    14 Professional days are neither shortened nor extended.
 *  - `previousEnd` null or in the past (first purchase, a lapsed trial that has
 *    already returned to Free, an expired/cancelled period) → it starts NOW:
 *    money verified after expiry never retroactively covers time that was Free.
 *  - `coversMonths` × 30 days from that start (annual billing is deferred, so
 *    this is always 1 in the UI/API; the schema allows 1..12).
 *
 * Pure and total — used by `applyPaymentActivation` for BOTH the Subscription
 * period end and the `SubscriptionPayment.periodStart`/`periodEnd` snapshot, so
 * the snapshot is the period the payment actually covered rather than the
 * shop's whole billing history.
 */
export function paidPeriodFor(
  previousEnd: Date | null,
  now: Date,
  coversMonths: number = 1,
): { start: Date; end: Date } {
  const start = previousEnd && previousEnd.getTime() > now.getTime() ? previousEnd : now;
  return { start, end: periodEndFrom(start, coversMonths * PAID_PERIOD_DAYS) };
}

// ---------------------------------------------------------------- role gate helper

/**
 * Admin bypass used by every gate: Super Admin operations never consult vendor
 * entitlements (product rule; also asserted by the checks suite).
 */
export function gateAllows(role: 'ADMIN' | 'VENDOR', map: EntitlementMap | null, key: EntitlementKey): boolean {
  if (!entitlementApplies(role)) return true;
  if (!map) return true; // capability unavailable (pre-migration) → pass-through
  return hasEntitlement(map, key);
}
