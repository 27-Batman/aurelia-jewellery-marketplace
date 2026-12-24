/* Subscription & entitlement unit checks: key registry, plan/override resolution,
   limit arithmetic, the lifecycle state machine, webhook signature verification,
   the subscription zod schemas, plus source scans (schema shape vs the migration
   artifact, route guards, enforcement gates, dashboards wiring, review-only
   artifact, no hardcoded payment provider, no secret values, no vendor-data
   deletion, no annual billing).
   Pure functions + file reads only — no database, no HTTP, no .env.local.
   Run: npx tsx scripts/checks-subscriptions.ts */
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import {
  APPROVED_PLAN_MATRIX,
  APPROVED_PRICES,
  ENTITLEMENT_KEYS,
  ENTITLEMENT_LABELS,
  FREE_ENTITLEMENTS,
  FREE_PLAN_CODE,
  GRACE_DAYS,
  LIMIT_KEYS,
  PAID_PERIOD_DAYS,
  SUBSCRIPTION_STATUSES,
  TRIAL_DAYS,
  TRIAL_PLAN_CODE,
  checkLimit,
  entitlementApplies,
  freeEntitlements,
  gateAllows,
  hasEntitlement,
  isEntitlementKey,
  isFallbackStatus,
  isSuspended,
  nextSubscriptionState,
  openFailedRenewalGrace,
  paidPeriodFor,
  periodEndFrom,
  resolveEntitlements,
  trialEnd,
  type EntitlementMap,
  type SubscriptionStatusName,
} from '../src/lib/entitlements';
import {
  MIN_WEBHOOK_SECRET_LENGTH,
  autoActivates,
  paymentWebhookSchema,
  signPayload,
  verifyWebhookSignature,
} from '../src/lib/payment-webhook';
import { adminSubscriptionSchema, vendorSubscriptionSchema, planUpdateSchema } from '../src/lib/admin-schemas';

type Result = { name: string; ok: boolean; detail: string };
const results: Result[] = [];
const check = (name: string, ok: boolean, detail = '') => results.push({ name, ok, detail });

const read = (rel: string) => readFileSync(join(process.cwd(), rel), 'utf8');

// ---------------------------------------------------------------- fixtures

const D0 = new Date('2026-01-01T00:00:00.000Z');
const days = (n: number) => new Date(D0.getTime() + n * 86_400_000);

const proFeatures = () =>
  ENTITLEMENT_KEYS.map((key) => ({
    key,
    enabled: true,
    limitValue: LIMIT_KEYS.includes(key as never)
      ? key === 'media.storage_limit' ? 20_480 : 100
      : null,
  }));

const overrides = (
  rows: { key: string; enabled: boolean; limitValue: number | null; expiresAt: Date | null }[],
) => rows;

function main() {
  // ------------------------------------------------------------ registry
  check('registry: exactly 19 stable entitlement keys (v2 approved matrix)',
    ENTITLEMENT_KEYS.length === 19 && new Set(ENTITLEMENT_KEYS).size === 19);
  check('registry: 8 limit keys (*_limit or *.limit)', LIMIT_KEYS.length === 8 &&
    LIMIT_KEYS.every((k) => k.endsWith('_limit') || k.endsWith('.limit')) &&
    ['products.published_limit', 'media.storage_limit', 'seo.redirect_limit', 'staff.seat_limit',
     'branches.limit', 'landingpages.limit', 'homepagesections.limit', 'seo.pages_limit']
      .every((k) => LIMIT_KEYS.includes(k as never)));
  check('registry: isEntitlementKey accepts known / rejects unknown',
    isEntitlementKey('seo.advanced') && isEntitlementKey('branches.limit') &&
    !isEntitlementKey('seo.robotstxt') && !isEntitlementKey(''));
  check('registry: every key has a human label',
    ENTITLEMENT_KEYS.every((k) => ENTITLEMENT_LABELS[k]?.length > 0));
  check('registry: free/growth codes + trial plan constants',
    FREE_PLAN_CODE === 'free' && TRIAL_PLAN_CODE === 'professional' &&
    TRIAL_DAYS === 14 && GRACE_DAYS === 7 && PAID_PERIOD_DAYS === 30);

  // ------------------------------------------- the APPROVED plan matrix (v2)
  const MATRIX_EXPECTED: Record<string, Record<string, [boolean, number | null]>> = {
    free: {
      'products.published_limit': [true, 30], 'branches.limit': [true, 1],
      'landingpages.limit': [false, 0], 'homepagesections.limit': [true, 4],
      'media.storage_limit': [true, 500], 'seo.pages_limit': [false, 0],
      'seo.redirect_limit': [false, 0], 'staff.seat_limit': [false, 0],
      'seo.advanced': [false, null], 'domains.custom': [false, null],
      'analytics.advanced': [false, null], 'integrations.search_console': [false, null],
      'storefront.advanced': [false, null],
    },
    growth: {
      'products.published_limit': [true, 250], 'branches.limit': [true, 3],
      'landingpages.limit': [true, 5], 'homepagesections.limit': [true, 10],
      'media.storage_limit': [true, 5_120], 'seo.pages_limit': [true, 250],
      'seo.redirect_limit': [true, 50], 'staff.seat_limit': [true, 2],
      'seo.advanced': [true, null], 'domains.custom': [false, null],
      'analytics.advanced': [false, null], 'integrations.search_console': [false, null],
      'storefront.advanced': [false, null],
    },
    professional: {
      'products.published_limit': [true, 1_000], 'branches.limit': [true, 10],
      'landingpages.limit': [true, 20], 'homepagesections.limit': [true, null],
      'media.storage_limit': [true, 20_480], 'seo.pages_limit': [true, 1_000],
      'seo.redirect_limit': [true, 500], 'staff.seat_limit': [true, 10],
      'seo.advanced': [true, null], 'domains.custom': [true, null],
      'analytics.advanced': [true, null], 'integrations.search_console': [true, null],
      'storefront.advanced': [true, null],
    },
  };
  const matrixBad: string[] = [];
  type MatrixCell = { enabled: boolean; limit: number | null };
  const matrixRow = (plan: string): Record<string, MatrixCell | undefined> =>
    (APPROVED_PLAN_MATRIX[plan] ?? {}) as Record<string, MatrixCell | undefined>;
  for (const [plan, keys] of Object.entries(MATRIX_EXPECTED)) {
    const row = matrixRow(plan);
    if (!APPROVED_PLAN_MATRIX[plan]) { matrixBad.push(`${plan}: missing`); continue; }
    for (const [key, [enabled, limit]] of Object.entries(keys)) {
      const v = row[key];
      if (!v || v.enabled !== enabled || v.limit !== limit) {
        matrixBad.push(`${plan}.${key}: expected ${enabled}/${limit}, got ${JSON.stringify(v)}`);
      }
    }
  }
  check('matrix: approved values (published/branches/staff/media/landing/homepage/SEO pages/redirects)',
    matrixBad.length === 0, matrixBad.join('; '));
  check('matrix: approved monthly prices unchanged (0 / 1499 / 3499)',
    APPROVED_PRICES.free === 0 && APPROVED_PRICES.growth === 1_499 && APPROVED_PRICES.professional === 3_499);
  check('matrix: every plan row covers all 19 keys',
    Object.keys(APPROVED_PLAN_MATRIX).sort().join(',') === 'free,growth,professional' &&
    Object.values(APPROVED_PLAN_MATRIX).every((row) => Object.keys(row).length === 19));
  check('matrix: enabled counts per plan = 8 / 15 / 19',
    (() => {
      const c = Object.fromEntries(Object.entries(APPROVED_PLAN_MATRIX).map(
        ([code, row]) => [code, Object.values(row).filter((v) => v.enabled).length]));
      return c.free === 8 && c.growth === 15 && c.professional === 19;
    })());
  check('matrix: approved feature access preserved (SEO basic+advanced, analytics, search console, storefront, custom domain)',
    ['seo.basic', 'analytics.basic'].every((k) => ['free', 'growth', 'professional']
      .every((p) => matrixRow(p)[k]?.enabled === true)) &&
    matrixRow('growth')['seo.advanced']?.enabled === true &&
    matrixRow('professional')['analytics.advanced']?.enabled === true &&
    matrixRow('professional')['integrations.search_console']?.enabled === true &&
    matrixRow('professional')['storefront.advanced']?.enabled === true &&
    matrixRow('professional')['domains.custom']?.enabled === true);

  // ------------------------------------------------------------ free fallback + resolution
  check('free: freeEntitlements() returns a deep copy (mutations cannot poison defaults)',
    (() => { const a = freeEntitlements(); a['products.published_limit'].limit = 999;
      return freeEntitlements()['products.published_limit'].limit === 30; })());
  check('free: FREE_ENTITLEMENTS covers every registered key',
    ENTITLEMENT_KEYS.every((k) => k in FREE_ENTITLEMENTS));
  check('free: Free row = approved matrix (30 published / 500 MB / 1 branch / 4 sections, no advanced)',
    FREE_ENTITLEMENTS['products.published_limit'].limit === 30 &&
    FREE_ENTITLEMENTS['media.storage_limit'].limit === 500 && // stored in MB
    FREE_ENTITLEMENTS['branches.limit'].limit === 1 &&
    FREE_ENTITLEMENTS['homepagesections.limit'].limit === 4 &&
    FREE_ENTITLEMENTS['landingpages.limit'].enabled === false &&
    FREE_ENTITLEMENTS['seo.pages_limit'].enabled === false &&
    !FREE_ENTITLEMENTS['seo.advanced'].enabled && !FREE_ENTITLEMENTS['domains.custom'].enabled &&
    FREE_ENTITLEMENTS['products.manage'].enabled);

  const empty = resolveEntitlements([], [], D0);
  check('resolve: no features → exactly the Free defaults',
    JSON.stringify(empty) === JSON.stringify(FREE_ENTITLEMENTS));

  const pro = resolveEntitlements(proFeatures(), [], D0);
  check('resolve: plan features replace Free defaults',
    pro['products.published_limit'].limit === 100 && pro['seo.advanced'].enabled);

  const partial = resolveEntitlements([{ key: 'products.published_limit', enabled: true, limitValue: 50 }], [], D0);
  check('resolve: keys missing from the plan fall back to Free (never grant more)',
    partial['products.published_limit'].limit === 50 && partial['media.storage_limit'].limit === 500);

  const unknown = resolveEntitlements(
    [{ key: 'evil.key', enabled: true, limitValue: null }, { key: 'products.manage', enabled: false, limitValue: null }],
    [], D0);
  check('resolve: unknown feature keys are ignored (cannot unlock anything)',
    !('evil.key' in unknown) && unknown['products.manage'].enabled === false &&
    unknown['storefront.basic'].enabled === true);

  const withOv = resolveEntitlements([], overrides([
    { key: 'domains.custom', enabled: true, limitValue: null, expiresAt: null },
    { key: 'products.published_limit', enabled: true, limitValue: 500, expiresAt: null },
  ]), D0);
  check('resolve: permanent overrides grant + raise limits',
    withOv['domains.custom'].enabled && withOv['products.published_limit'].limit === 500);

  const expiredOv = resolveEntitlements([], overrides([
    { key: 'domains.custom', enabled: true, limitValue: null, expiresAt: days(-1) },
    { key: 'seo.advanced', enabled: true, limitValue: null, expiresAt: days(1) },
  ]), D0);
  check('resolve: expired overrides ignored, unexpired applied',
    !expiredOv['domains.custom'].enabled && expiredOv['seo.advanced'].enabled);

  const denyOv = resolveEntitlements(proFeatures(), overrides([
    { key: 'products.manage', enabled: false, limitValue: null, expiresAt: null },
  ]), D0);
  check('resolve: an admin can DENY a granted key via override',
    !denyOv['products.manage'].enabled && denyOv['seo.advanced'].enabled);

  // ------------------------------------------------------------ limits
  const limited: EntitlementMap = resolveEntitlements(
    ENTITLEMENT_KEYS.map((key) => ({ key, enabled: true, limitValue: key === 'products.published_limit' ? 10 : null })),
    [], D0);
  check('limit: disabled key blocks', (() => {
    const r = checkLimit(resolveEntitlements([], [], D0), 'seo.redirect_limit', 0);
    return !r.allowed && r.remaining === 0;
  })());
  check('limit: unlimited (null) always allows', checkLimit(limited, 'media.storage_limit', 999_999).allowed);
  check('limit: boundary is inclusive (9+1=10 passes)', checkLimit(limited, 'products.published_limit', 9, 1).allowed);
  check('limit: one past the boundary fails (10+1)', !checkLimit(limited, 'products.published_limit', 10, 1).allowed);
  check('limit: incoming bulk counted (8+3 > 10 fails)', !checkLimit(limited, 'products.published_limit', 8, 3).allowed);
  check('limit: remaining math clamps at 0', checkLimit(limited, 'products.published_limit', 50).remaining === 0);

  // ------------------------------------------------------------ role gate
  check('gate: Super Admin never consults vendor entitlements',
    !entitlementApplies('ADMIN') && gateAllows('ADMIN', null, 'domains.custom') &&
    gateAllows('ADMIN', resolveEntitlements([], [], D0), 'domains.custom'));
  check('gate: vendor honours the map', entitlementApplies('VENDOR') &&
    gateAllows('VENDOR', limited, 'products.manage') &&
    !gateAllows('VENDOR', resolveEntitlements([], [], D0), 'domains.custom'));
  check('gate: pre-migration (null map) passes through for vendors', gateAllows('VENDOR', null, 'seo.advanced'));
  check('gate: hasEntitlement reads enabled only',
    hasEntitlement(limited, 'products.manage') && !hasEntitlement(resolveEntitlements([], [], D0), 'staff.manage'));

  // ------------------------------------------------------------ state machine (9 agreed states)
  check('lifecycle: exactly 9 states in the agreed order',
    SUBSCRIPTION_STATUSES.length === 9 &&
    SUBSCRIPTION_STATUSES.join(',') === 'FREE,TRIALING,PENDING,ACTIVE,PAST_DUE,GRACE_PERIOD,CANCELLED,EXPIRED,SUSPENDED');

  const st = (over: Partial<{
    status: SubscriptionStatusName; periodEnd: Date | null; graceEnd: Date | null; cancelAtPeriodEnd: boolean;
  }>) => ({ status: 'ACTIVE' as SubscriptionStatusName, periodEnd: days(30), graceEnd: null, cancelAtPeriodEnd: false, ...over });

  check('state: periodEnd null (Free) never moves',
    JSON.stringify(nextSubscriptionState(st({ status: 'FREE', periodEnd: null }), days(999))) ===
    JSON.stringify({ status: 'FREE', graceEnd: null }));
  check('state: terminal CANCELLED / EXPIRED never move',
    nextSubscriptionState(st({ status: 'CANCELLED', periodEnd: days(-99) }), days(0)).status === 'CANCELLED' &&
    nextSubscriptionState(st({ status: 'EXPIRED', periodEnd: days(-99), graceEnd: days(-92) }), days(0)).status === 'EXPIRED');
  check('state: SUSPENDED never moves (admin-set only, clock ignores it)',
    nextSubscriptionState(st({ status: 'SUSPENDED', periodEnd: days(-999), graceEnd: days(-990) }), days(0)).status === 'SUSPENDED' &&
    isSuspended('SUSPENDED') && !isSuspended('EXPIRED'));
  check('state: future period unchanged (ACTIVE / TRIALING / PENDING stay)',
    nextSubscriptionState(st({}), days(29)).status === 'ACTIVE' &&
    nextSubscriptionState(st({ status: 'TRIALING' }), days(29)).status === 'TRIALING' &&
    nextSubscriptionState(st({ status: 'PENDING', periodEnd: null }), days(29)).status === 'PENDING');
  check('state: lapsed + cancelAtPeriodEnd → CANCELLED (no grace)',
    nextSubscriptionState(st({ periodEnd: days(-1), cancelAtPeriodEnd: true }), days(0)).status === 'CANCELLED');
  check('state: lapsed within the 7-day grace → PAST_DUE with graceEnd = periodEnd+7d',
    (() => { const r = nextSubscriptionState(st({ periodEnd: days(-1) }), days(3));
      return r.status === 'PAST_DUE' && r.graceEnd?.getTime() === days(6).getTime(); })());
  check('state: PENDING with a lapsed period also falls into grace → EXPIRED',
    nextSubscriptionState(st({ status: 'PENDING', periodEnd: days(-1) }), days(0)).status === 'PAST_DUE' &&
    nextSubscriptionState(st({ status: 'PENDING', periodEnd: days(-30) }), days(0)).status === 'EXPIRED');
  check('state: lapsed past grace → EXPIRED',
    nextSubscriptionState(st({ periodEnd: days(-30) }), days(0)).status === 'EXPIRED');
  check('state: PAST_DUE inside grace stays PAST_DUE',
    nextSubscriptionState(st({ status: 'PAST_DUE', periodEnd: days(-2), graceEnd: days(5) }), days(0)).status === 'PAST_DUE');
  check('state: PAST_DUE past graceEnd → EXPIRED',
    nextSubscriptionState(st({ status: 'PAST_DUE', periodEnd: days(-2), graceEnd: days(-1) }), days(0)).status === 'EXPIRED');
  check('state: failed renewal opens GRACE_PERIOD (7 days from the failure)',
    (() => { const r = openFailedRenewalGrace(st({ status: 'PAST_DUE', periodEnd: days(-2), graceEnd: null }), days(0));
      return r.status === 'GRACE_PERIOD' && r.graceEnd?.getTime() === days(7).getTime(); })());
  check('state: GRACE_PERIOD keeps entitlements until graceEnd, then EXPIRED',
    nextSubscriptionState(st({ status: 'GRACE_PERIOD', periodEnd: days(-3), graceEnd: days(4) }), days(0)).status === 'GRACE_PERIOD' &&
    nextSubscriptionState(st({ status: 'GRACE_PERIOD', periodEnd: days(-3), graceEnd: days(-1) }), days(0)).status === 'EXPIRED');
  check('state: an existing later graceEnd is never shortened by a new failure',
    openFailedRenewalGrace(st({ status: 'PAST_DUE', periodEnd: days(-2), graceEnd: days(20) }), days(0)).graceEnd?.getTime() ===
    days(20).getTime());
  check('state: trial expiry → FREE immediately (no PAST_DUE, no grace, no EXPIRED) (round 4)',
    (() => { const t = nextSubscriptionState(st({ status: 'TRIALING', periodEnd: days(-1) }), days(0));
      const late = nextSubscriptionState(st({ status: 'TRIALING', periodEnd: days(-99) }), days(0));
      const cancelled = nextSubscriptionState(st({ status: 'TRIALING', periodEnd: days(-1), cancelAtPeriodEnd: true }), days(0));
      return t.status === 'FREE' && t.graceEnd === null &&
             late.status === 'FREE' && late.graceEnd === null &&
             cancelled.status === 'FREE'; })());
  check('state: paid-renewal grace NEVER opens for a trial (round 4)',
    (() => { const r = openFailedRenewalGrace(st({ status: 'TRIALING', periodEnd: days(-1) }), days(0));
      return r.status === 'TRIALING' && r.graceEnd === null; })() &&
    // a lapsed trial also never re-enters PAST_DUE via the clock
    nextSubscriptionState(st({ status: 'TRIALING', periodEnd: days(-2), graceEnd: days(5) }), days(0)).status === 'FREE');
  check('state: idempotent (second run on its own output changes nothing)',
    (() => { const a = nextSubscriptionState(st({ periodEnd: days(-30) }), days(0));
      const b = nextSubscriptionState({ ...st({ periodEnd: days(-30) }), ...a }, days(0));
      return a.status === 'EXPIRED' && b.status === 'EXPIRED'; })());
  check('state: FREE / EXPIRED / CANCELLED fall back to Free (data preserved rule)',
    isFallbackStatus('FREE') && isFallbackStatus('EXPIRED') && isFallbackStatus('CANCELLED') &&
    !isFallbackStatus('ACTIVE') && !isFallbackStatus('PAST_DUE') && !isFallbackStatus('GRACE_PERIOD') &&
    !isFallbackStatus('TRIALING') && !isFallbackStatus('PENDING') && !isFallbackStatus('SUSPENDED'));

  check('dates: trial = +14 days, paid period = +30 days (second arg = extra days)',
    trialEnd(D0).getTime() === days(14).getTime() &&
    periodEndFrom(D0).getTime() === days(30).getTime() &&
    periodEndFrom(D0, 60).getTime() === days(60).getTime());

  // ------------------------------------- trial expiry × pending payment (final pass)
  // Deterministic rule (docs/SUBSCRIPTION_LIFECYCLE.md §5): money never moves
  // the 14-day trial clock. A payment submitted during a trial does NOT change
  // the Subscription status — the PENDING SubscriptionPayment row is the record.
  const subSrc = read('src/lib/subscription.ts');
  const lifeDoc = read('docs/SUBSCRIPTION_LIFECYCLE.md');
  const lapsedTrial = st({ status: 'TRIALING', periodEnd: days(14) });

  // (1) payment submitted during the trial, VERIFIED before it expires
  check('trial×payment 1: verified BEFORE expiry buys [trialEnd, +30d]; the trial keeps running to day 14 and submission never flips its status (1)',
    (() => { const p = paidPeriodFor(days(14), days(3)); // verified on day 3
      return p.start.getTime() === days(14).getTime() && p.end.getTime() === days(44).getTime(); })() &&
    nextSubscriptionState(lapsedTrial, days(13)).status === 'TRIALING' &&
    subSrc.includes('sub.periodEnd.getTime() > now.getTime()') &&
    subSrc.includes("(sub.status === 'ACTIVE' || sub.status === 'TRIALING')") &&
    subSrc.includes('if (live) return;'));

  // (2) payment submitted during the trial, STILL PENDING when it expires
  check('trial×payment 2: still pending at expiry → FREE with graceEnd NULL; TRIALING is never written to PENDING (2)',
    (() => { const at = nextSubscriptionState(lapsedTrial, days(15));
      const far = nextSubscriptionState(lapsedTrial, days(999));
      return at.status === 'FREE' && at.graceEnd === null &&
             far.status === 'FREE' && far.graceEnd === null; })() &&
    subSrc.includes("if (sub.status === 'TRIALING') return;") && // explicit refusal
    subSrc.includes("status: { in: ['FREE', 'PAST_DUE', 'GRACE_PERIOD', 'EXPIRED', 'CANCELLED'] }") &&
    !/status: \{ in: \[[^\]]*TRIALING/.test(subSrc) && // no PENDING write may ever include TRIALING
    // the Free plan it returns to has periodEnd NULL, so a PENDING payment
    // recorded afterwards can never derive a grace window from a lapsed period
    subSrc.includes('planId: freePlan.id, periodEnd: null, cancelAtPeriodEnd: false') &&
    nextSubscriptionState({ status: 'PENDING', periodEnd: null, graceEnd: null, cancelAtPeriodEnd: false },
      days(999)).status === 'PENDING');

  // (3) payment VERIFIED after the trial expired
  check('trial×payment 3: verified AFTER expiry starts a fresh period at verification time, and the snapshot is that exact period (3)',
    (() => { const p = paidPeriodFor(null, days(20)); // row already back on Free (periodEnd NULL)
      return p.start.getTime() === days(20).getTime() && p.end.getTime() === days(50).getTime(); })() &&
    subSrc.includes('paidPeriodFor(row?.periodEnd ?? null, now, payment.coversMonths)') &&
    subSrc.includes('periodStart: paid.start') && subSrc.includes('periodEnd: paid.end') &&
    // verification gates on PAYMENT state only — never on the trial
    subSrc.includes("if (payment.status === 'VERIFIED') return { already: true };"));

  // (4) payment REJECTED after the trial expired
  check('trial×payment 4: rejection after expiry moves nothing — no grace, no stuck PENDING, history and audit kept (4)',
    subSrc.includes('const graceOpened = await openGraceForFailedRenewal(tx, payment.shopId, new Date());') &&
    subSrc.includes("if (!graceOpened && sub && sub.status === 'PENDING')") &&
    subSrc.includes("sub.plan.priceMonthly === 0) return false") &&
    subSrc.includes("sub.status === 'TRIALING') return false") &&
    subSrc.includes("data: { status: 'REJECTED', rejectedAt: new Date(), verifiedBy: adminId }") &&
    subSrc.includes("'payment_rejected'") &&
    !/payment\.(delete|deleteMany)/.test(subSrc));

  // (5) duplicate verification + concurrent expiry/payment
  check('trial×payment 5: duplicate verification is idempotent and a lost expiry race re-reads instead of answering stale (5)',
    subSrc.includes('SELECT id FROM "SubscriptionPayment" WHERE id = ${paymentId} FOR UPDATE') &&
    subSrc.includes("if (payment.status === 'VERIFIED') return { already: true };") &&
    subSrc.includes("if (payment.status === 'REJECTED') return { already: true };") &&
    subSrc.includes("if (u.count !== 1) return 'lost';") &&
    subSrc.includes('const outcome = await db.$transaction((tx) => applyLifecycleClock(tx, snapshot, now));') &&
    subSrc.includes("if (outcome !== 'unchanged')") &&
    subSrc.includes('row = (await db.subscription.findUnique({'));

  // documentation must match the implementation
  check('trial×payment: lifecycle doc states the implemented rule and no longer claims TRIALING → PENDING (docs)',
    !lifeDoc.includes('TRIALING --> PENDING') &&
    lifeDoc.includes('TRIALING --> TRIALING: payment submitted') &&
    lifeDoc.includes('no `TRIALING → PENDING` transition') &&
    /applies the lifecycle\s+clock \*first\*/.test(lifeDoc) &&
    lifeDoc.includes('never moves that clock in either direction'));

  // ------------------------------------------------------------ webhook (pure)
  const secret = 'test-secret-value-0123456789';
  const body = JSON.stringify({ event_id: 'evt_12345678', shop_id: 's1', plan_code: 'growth', amount: 1499, currency: 'NPR', provider: 'gateway-x', status: 'succeeded' });
  const sig = signPayload(body, secret);
  check('webhook: signature format sha256=<hex>',
    /^sha256=[0-9a-f]{64}$/.test(sig));
  check('webhook: valid signature accepted', verifyWebhookSignature(body, sig, secret));
  check('webhook: tampered body rejected', !verifyWebhookSignature(body + ' ', sig, secret));
  check('webhook: wrong secret rejected', !verifyWebhookSignature(body, sig, 'another-secret-value-999999'));
  check('webhook: missing header / missing secret / short secret rejected',
    !verifyWebhookSignature(body, null, secret) && !verifyWebhookSignature(body, sig, null) &&
    !verifyWebhookSignature(body, sig, 'short') &&
    MIN_WEBHOOK_SECRET_LENGTH >= 16);
  check('webhook: truncated header of same prefix rejected (length guard before timingSafeEqual)',
    !verifyWebhookSignature(body, sig.slice(0, 20), secret));

  const parsed = paymentWebhookSchema.safeParse(JSON.parse(body));
  check('webhook: payload schema accepts a valid callback', parsed.success);
  check('webhook: payload schema rejects bad currency / missing event id / bad status',
    !paymentWebhookSchema.safeParse({ ...JSON.parse(body), currency: 'npr' }).success &&
    !paymentWebhookSchema.safeParse({ ...JSON.parse(body), event_id: 'x' }).success &&
    !paymentWebhookSchema.safeParse({ ...JSON.parse(body), status: 'processing' }).success &&
    !paymentWebhookSchema.safeParse({ ...JSON.parse(body), amount: -1 }).success);

  check('webhook: only succeeded + amount >= paid price auto-activates',
    autoActivates({ status: 'succeeded', amount: 1499 }, 1499) &&
    autoActivates({ status: 'succeeded', amount: 2000 }, 1499) &&
    !autoActivates({ status: 'succeeded', amount: 1498 }, 1499) &&
    !autoActivates({ status: 'failed', amount: 1499 }, 1499) &&
    !autoActivates({ status: 'succeeded', amount: 500 }, 0));

  // ------------------------------------------------------------ zod schemas
  check('schema: vendor actions = trial | cancel | choose_free | submit_payment (no annual option)',
    vendorSubscriptionSchema.options.length === 4 &&
    vendorSubscriptionSchema.options.every((o) => 'action' in o.shape));
  check('schema: submit_payment requires idempotency key ≥ 8 chars when present',
    vendorSubscriptionSchema.safeParse({ action: 'submit_payment', shopId: 's', planCode: 'growth', amount: 1499, idempotencyKey: 'abc' }).success === false &&
    vendorSubscriptionSchema.safeParse({ action: 'submit_payment', shopId: 's', planCode: 'growth', amount: 1499, idempotencyKey: 'abcdefgh' }).success);
  check('schema: admin actions = assign_plan | suspend | unsuspend | verify_payment | reject_payment | set_override | clear_override',
    adminSubscriptionSchema.options.length === 7);
  check('schema: plan update accepts price 0 (Free) and rejects negative prices',
    planUpdateSchema.safeParse({ code: 'free', priceMonthly: 0, features: [{ key: 'seo.basic', enabled: true, limit: null }] }).success &&
    !planUpdateSchema.safeParse({ code: 'growth', priceMonthly: -1, features: [{ key: 'seo.basic', enabled: true, limit: null }] }).success);

  // ------------------------------------------------------------ source scans: schema + artifact
  const schemaSrc = read('prisma/schema.prisma');
  const modelBlock = (name: string): string => {
    const m = schemaSrc.match(new RegExp(`model ${name} \\{([\\s\\S]*?)\\n\\}`));
    return m ? m[1] : '';
  };
  const scalarCount = (name: string): number =>
    modelBlock(name).split('\n').filter((l) => {
      const m = l.match(/^  \w+\s+\S+/);
      if (!m) return false;
      const type = (l.match(/^  \w+\s+(\S+)/) ?? [])[1] ?? '';
      return !type.endsWith('[]') && !l.includes('@relation'); // skip relations
    }).length;

  check('schema: 6 subscription models present',
    ['Plan', 'PlanFeature', 'Subscription', 'SubscriptionPayment', 'SubscriptionEvent', 'EntitlementOverride']
      .every((m) => schemaSrc.includes(`model ${m} {`)));
  check('schema: unique keys (plan code, shopId, externalEventId, idempotencyKey, planId+key, shopId+key)',
    /code\s+String\s+@unique/.test(modelBlock('Plan')) &&
    /shopId\s+String\s+@unique/.test(modelBlock('Subscription')) &&
    /externalEventId String\?\s+@unique/.test(modelBlock('SubscriptionPayment')) &&
    /idempotencyKey\s+String\?\s+@unique/.test(modelBlock('SubscriptionPayment')) &&
    modelBlock('PlanFeature').includes('@@unique([planId, key])') &&
    modelBlock('EntitlementOverride').includes('@@unique([shopId, key])'));
  check('schema: enums carry the 9 agreed lifecycle states in order',
    (() => {
      const m = schemaSrc.match(/enum SubscriptionStatus \{([\s\S]*?)\n\}/);
      const labels = (m?.[1] ?? '').split('\n').map((l) => l.trim()).filter(Boolean);
      return labels.join(',') === 'FREE,TRIALING,PENDING,ACTIVE,PAST_DUE,GRACE_PERIOD,CANCELLED,EXPIRED,SUSPENDED';
    })() &&
    schemaSrc.includes('enum PaymentStatus') &&
    ['PENDING', 'VERIFIED', 'REJECTED'].every((s) => schemaSrc.includes(s)));
  check('schema: column counts = 10/7/11/21/6/9 (match the artifact column signatures)',
    scalarCount('Plan') === 10 && scalarCount('PlanFeature') === 7 && scalarCount('Subscription') === 11 &&
    scalarCount('SubscriptionPayment') === 21 && scalarCount('SubscriptionEvent') === 6 &&
    scalarCount('EntitlementOverride') === 9,
    `got ${['Plan', 'PlanFeature', 'Subscription', 'SubscriptionPayment', 'SubscriptionEvent', 'EntitlementOverride'].map(scalarCount).join('/')}`);
  check('schema: payment keeps its Subscription link + the billing period it covered',
    /subscriptionId\s+String\?/.test(modelBlock('SubscriptionPayment')) &&
    /subscription\s+Subscription\?\s+@relation/.test(modelBlock('SubscriptionPayment')) &&
    /periodStart\s+DateTime\?/.test(modelBlock('SubscriptionPayment')) &&
    /periodEnd\s+DateTime\?/.test(modelBlock('SubscriptionPayment')) &&
    modelBlock('Subscription').includes('payments SubscriptionPayment[]'));

  const artifact = read('docs/migrations/PHASE_3A_SUBSCRIPTION_MIGRATION_REVIEW.sql');
  // Banner-anchored section positions. The operator-instruction block QUOTES
  // section names (`-v b="SECTION E"`), so a raw indexOf would match the header
  // mention first; ` * SECTION X ` only matches a real section banner.
  const bannerAt = (sec: string): number => artifact.indexOf(`\n * SECTION ${sec} `);
  check('artifact: marked review-only / not executed / separate approval',
    artifact.includes('NOT EXECUTED') && artifact.includes('SEPARATE') && artifact.includes('Review is NOT approval to execute'));
  check('artifact: transaction boundaries explicit — BEGIN in Section A, COMMIT right after the seed',
    artifact.includes('BEGIN;') && artifact.includes('COMMIT;') &&
    artifact.indexOf('BEGIN;', bannerAt('A')) < artifact.indexOf('COMMIT;', bannerAt('A')) &&
    artifact.indexOf('COMMIT;', bannerAt('A')) < bannerAt('D') &&
    artifact.includes('transaction opened in Section A ends here'));
  check('artifact: guards compare exact column names/types/nullability/precision/defaults',
    artifact.includes('ph3a_cols') && artifact.includes('timestamp(3)') &&
    artifact.includes("'updatedAt|timestamp(3)|NO|<none>'") &&
    artifact.includes("'SubscriptionPayment columns'"));
  check('artifact: guards verify primary keys and unique indexes',
    artifact.includes('ph3a_pk') && artifact.includes('ph3a_uqs') &&
    artifact.includes("'SubscriptionPayment_externalEventId_key|externalEventId'"));
  check('artifact: guards validate FKs against referenced table + columns + actions (not just names)',
    artifact.includes('ph3a_fks') && artifact.includes('confupdtype') && artifact.includes('confdeltype') &&
    artifact.includes("'SubscriptionPayment_subscriptionId_fkey|Subscription|id|subscriptionId|c|n'") &&
    artifact.includes("'Subscription_planId_fkey|Plan|id|planId|c|r'") &&
    artifact.includes('confupdtype::text')); // action letters are cast ("char" || text is ambiguous on PG17)
  check('artifact: guards check exact enum labels AND ordering',
    artifact.includes('ph3a_enum') && artifact.includes('enumsortorder') &&
    artifact.includes("'FREE','TRIALING','PENDING','ACTIVE','PAST_DUE','GRACE_PERIOD','CANCELLED','EXPIRED','SUSPENDED'"));
  check('artifact: A2 accepts ONLY (0 tables, 0 enums) = FRESH and (6 tables, 2 enums) = APPLIED',
    artifact.includes('v_tables = 0 AND v_enums = 0') &&
    artifact.includes('v_tables = 6 AND v_enums = 2') &&
    artifact.includes('FOREIGN/PARTIAL') && artifact.includes('PARTIAL — tables='));
  check('artifact: zero tables + exactly one enum is explicitly rejected as NOT fresh before DDL (round-3 finding 1)',
    /v_tables = 0 AND v_enums = 1 THEN\s*\n\s*RAISE EXCEPTION/.test(artifact) &&
    artifact.includes('exactly one of the two subscription enum types does') &&
    artifact.includes('This is NOT a fresh database'));
  check('artifact: FOREIGN and PARTIAL states are rejected outright',
    artifact.includes('FOREIGN/PARTIAL') && artifact.includes('PARTIAL — tables=') &&
    artifact.includes('RAISE EXCEPTION'));
  check('artifact: CHECK guards compare FULL pg_get_constraintdef + convalidated, all 7 definitions (round-3 finding 2)',
    artifact.includes('pg_get_constraintdef') && artifact.includes('convalidated::text') &&
    artifact.includes('ph3a_assert_checks') && artifact.includes('ph3a_checks_ok') &&
    artifact.includes('Plan_priceMonthly_ck|CHECK (("priceMonthly" >= 0))|true') &&
    artifact.includes('SubscriptionPayment_coversMonths_ck|CHECK ((("coversMonths" >= 1) AND ("coversMonths" <= 12)))|true') &&
    artifact.includes('B5.1') && artifact.includes('A3.5'));
  check('artifact: all 8 secondary indexes verified (name/table/cols/unique/valid/pg_get_indexdef) in A3.7 + B3.1 + D21 (round-3 finding 3)',
    artifact.includes('ph3a_idxs') && artifact.includes('ph3a_assert_idxs') &&
    artifact.includes('ph3a_idxs_ok') && artifact.includes('pg_get_indexdef') &&
    artifact.includes('indisvalid') && artifact.includes('A3.7') &&
    artifact.includes('B3.1') && artifact.includes('D21') &&
    artifact.includes('SubscriptionEvent_shopId_createdAt_idx|SubscriptionEvent|shopId,createdAt|false|true|CREATE INDEX "SubscriptionEvent_shopId_createdAt_idx" ON public."SubscriptionEvent" USING btree ("shopId", "createdAt")') &&
    artifact.includes('CREATE INDEX IF NOT EXISTS "SubscriptionEvent_type_idx"'));

  // ---------------------------------------------- round-4 corrections (v3)
  check('artifact: D20 checks Phase 3A unique indexes — NO SeoMeta / Phase 3 SEO dependency (round 4)',
    artifact.includes("D20 6 unique indexes: name + ordered columns (Phase 3A objects only)") &&
    artifact.includes('EntitlementOverride_shopId_key_key|shopId,key,PlanFeature_planId_key_key|planId,key,Plan_code_key|code,SubscriptionPayment_externalEventId_key|externalEventId,SubscriptionPayment_idempotencyKey_key|idempotencyKey,Subscription_shopId_key|shopId') &&
    !/'SeoMeta'/.test(artifact) && !/table_name\s*=\s*'SeoMeta'/.test(artifact) && // only the changelog may name it
    artifact.includes('probes the Phase 3 SEO migration'));
  check('artifact: post-flight is two-tier — always-on schema rows + first-install seed rows (round 4)',
    artifact.includes('TWO TIERS') &&
    artifact.includes('FIRST-INSTALL (the approved seed VALUES)') &&
    artifact.includes("D9 prices 0/1499/3499 (approved seed — first-install check)") &&
    artifact.includes("D16 no Subscription rows created by the seed (first-install check)"));
  check('artifact: seed-value rows report ok (re-run: …) on an APPLIED DB instead of failing (round 4)',
    (artifact.match(/ok \(re-run: /g) ?? []).length >= 9 &&
    artifact.includes('plan prices/entitlements may have been edited by Super Admin'));
  check('artifact: exact SCHEMA rows stay enforced on every run — no first-install escape (round 4)',
    artifact.includes("D1 all 6 tables exist") && artifact.includes("D5 7 CHECK constraints") &&
    artifact.includes("D18 every PlanFeature references a real plan") &&
    artifact.includes("D21 8 secondary indexes") &&
    !/D1 all 6 tables exist'[\s\S]{0,120}?re-run/.test(artifact));
  check('artifact: every Section D row prints explicit ok/FAIL — no WHERE-style silent rows (round 4)',
    !/, 'ok' WHERE/.test(artifact) && !/,\s*'ok'\s*\r?\n\s*WHERE/.test(artifact) &&
    artifact.includes("THEN 'ok' ELSE 'FAIL' END"));
  check('artifact: ph3a_state survives the Section C COMMIT (no ON COMMIT DROP) and is re-stamped safely (round 4)',
    !/CREATE TEMP TABLE ph3a_state ON COMMIT DROP/.test(artifact) &&
    artifact.includes('DROP TABLE IF EXISTS pg_temp.ph3a_state;') &&
    artifact.includes('kept for the whole session (NOT ON COMMIT DROP)'));
  check('artifact: Section D prologue makes a split session plan-able and SKIP-safe (round 4)',
    /D0 . session prologue/.test(artifact) && // dash-agnostic: the artifact uses an em dash
    artifact.includes("CREATE TEMP TABLE ph3a_state AS SELECT ''UNKNOWN'' AS state") &&
    artifact.includes('CREATE FUNCTION pg_temp.ph3a_checks_ok()') &&
    artifact.includes('CREATE FUNCTION pg_temp.ph3a_idxs_ok()') &&
    artifact.includes("(SELECT state FROM pg_temp.ph3a_state) = 'UNKNOWN'") &&
    // exactly the 11 gated rows inside Section D carry the SKIP branch (the
    // header quotes the same message when documenting the split flow)
    (artifact.slice(bannerAt('D'), bannerAt('E')).match(/SKIP \(run Sections A-D in one session\)/g) ?? []).length === 11);
  check('storage unit: "Aurelia\'s binary MB convention" documented in artifact + code, values unchanged (round 4)',
    artifact.includes("Aurelia's binary MB convention") &&
    artifact.includes('1 MB = 1,048,576 bytes') &&
    read('src/lib/entitlements.ts').includes("Aurelia's binary MB convention") &&
    read('src/lib/subscription.ts').includes("Aurelia's binary MB convention") &&
    artifact.includes('APPROVED VALUES UNCHANGED (500 / 5120 / 20480)'));

  // --------------------------------- final pass: operator instructions (§3)
  const psqlCmds = artifact.split('\n').filter((l) => l.includes('psql "$DATABASE_URL"'));
  const slicerSrc = read('docs/migrations/ph3a-slice.awk');
  check('artifact: operator instructions unambiguous — this file owns its transaction, no --single-transaction on any command, ON_ERROR_STOP everywhere (final pass)',
    psqlCmds.length === 4 &&
    psqlCmds.every((l) => l.includes('-v ON_ERROR_STOP=1') && !l.includes('--single-transaction')) &&
    artifact.includes('DO NOT pass --single-transaction to psql') &&
    artifact.includes('THIS FILE OWNS ITS OWN') &&
    artifact.includes('a partially committed schema is not'));
  check('artifact: exact pre-flight / migration / post-flight commands slice Sections 0, A-C and D, and never Section E (final pass)',
    artifact.includes('-v a="SECTION 0" -v b="SECTION A"') &&
    artifact.includes('-v a="SECTION A" -v b="SECTION D"') &&
    artifact.includes('-v a="SECTION D" -v b="SECTION E"') &&
    !psqlCmds.some((l) => l.includes('a="SECTION E"')) &&
    artifact.includes('ph3a-slice.awk') &&
    slicerSrc.includes('index($0, " * SECTION ") == 1') &&
    slicerSrc.includes('if (f && index($0, b)) { exit }') &&
    slicerSrc.includes('index($0, "/*") == 1') &&
    slicerSrc.includes('print "/*"') &&
    slicerSrc.includes('Section E (rollback) is deliberately not sliceable'));

  const seedValues = (key: string): string[] => {
    const re = new RegExp(`'${key.replace(/\./g, '\\.')}\\s*'\\s*,\\s*(true|false)\\s*,\\s*(NULL::int|\\d+)`, 'g');
    return Array.from(artifact.matchAll(re), (m) => `${m[1]}/${m[2]}`);
  };
  const featureRows = (code: string): number => {
    const idx = artifact.indexOf(`WHERE p."code" = '${code}'`);
    if (idx < 0) return -1;
    const start = artifact.lastIndexOf('CROSS JOIN (VALUES', idx);
    const block = artifact.slice(start, idx);
    return (block.match(/^\s*\('[a-z_.]+',\s+(true|false),\s+(NULL::int|\d+)\),?(?:\s*--.*)?$/gm) ?? []).length;
  };
  check('artifact: seed has approved prices 0 / 1499 / 3499 (unchanged) and 57 feature rows (19 per plan)',
    /'plan_free'[\s\S]{0,300},\s+0,\s+'NPR',\s*true,\s*0,\s*CURRENT_TIMESTAMP\)/.test(artifact) &&
    /,\s+1499,\s+'NPR',\s*true,\s*1,\s*CURRENT_TIMESTAMP\)/.test(artifact) &&
    /,\s+3499,\s+'NPR',\s*true,\s*2,\s*CURRENT_TIMESTAMP\)/.test(artifact) &&
    featureRows('free') === 19 && featureRows('growth') === 19 && featureRows('professional') === 19,
    `rows free=${featureRows('free')} growth=${featureRows('growth')} pro=${featureRows('professional')}`);
  check('artifact: seed carries the approved matrix (30/250/1000, 1/3/10, 0/2/10, 500/5120/20480 MB, 0/5/20, 4/10/unlimited, Basic/250/1000, 0/50/500)',
    JSON.stringify(seedValues('products.published_limit')) === JSON.stringify(['true/30', 'true/250', 'true/1000']) &&
    JSON.stringify(seedValues('branches.limit')) === JSON.stringify(['true/1', 'true/3', 'true/10']) &&
    JSON.stringify(seedValues('staff.seat_limit')) === JSON.stringify(['false/0', 'true/2', 'true/10']) &&
    JSON.stringify(seedValues('media.storage_limit')) === JSON.stringify(['true/500', 'true/5120', 'true/20480']) &&
    JSON.stringify(seedValues('landingpages.limit')) === JSON.stringify(['false/0', 'true/5', 'true/20']) &&
    JSON.stringify(seedValues('homepagesections.limit')) === JSON.stringify(['true/4', 'true/10', 'true/NULL::int']) &&
    JSON.stringify(seedValues('seo.pages_limit')) === JSON.stringify(['false/0', 'true/250', 'true/1000']) &&
    JSON.stringify(seedValues('seo.redirect_limit')) === JSON.stringify(['false/0', 'true/50', 'true/500']),
    `published=${seedValues('products.published_limit')} media=${seedValues('media.storage_limit')} homepage=${seedValues('homepagesections.limit')}`);
  check('artifact: storage limit stored in MB (20 GB in bytes overflows INTEGER) + converted at the enforcement point',
    artifact.includes('20480') && artifact.includes('overflows the INTEGER') &&
    artifact.includes('converts to bytes at the enforcement'));
  const unitFiles = {
    body: artifact.slice(bannerAt('B'), bannerAt('E')),
    header: artifact.slice(0, bannerAt('B')),
    registry: read('src/lib/entitlements.ts'),
    enforcement: read('src/lib/subscription.ts'),
    ui: read('src/components/subscription-panels.tsx'),
  };
  const noMiB = (src: string): boolean => !/MEBIBYTE|mebibyte|\bMiB\b/.test(src);
  check('storage unit: MB everywhere (UI, registry, migration, enforcement) — no MEBIBYTE/MiB wording, one documented conversion (round-3 finding 4)',
    noMiB(unitFiles.body) && noMiB(unitFiles.registry) &&
    noMiB(unitFiles.enforcement) && noMiB(unitFiles.ui) &&
    unitFiles.body.includes('1 MB = 1,048,576 bytes') &&
    unitFiles.body.includes('the SINGLE storage') &&
    unitFiles.registry.includes('1 MB = 1,048,576 bytes') &&
    unitFiles.enforcement.includes('stored in MB') &&
    unitFiles.ui.includes('stored in MB') &&
    unitFiles.registry.includes('export const MB = 1_048_576'));
  check('artifact: seed INSERTs supply updatedAt (NOT NULL, no default in DDL)',
    /INSERT INTO "Plan" \([^)]*"updatedAt"/.test(artifact) &&
    artifact.includes('"limitValue", "updatedAt"') &&
    artifact.includes('CURRENT_TIMESTAMP)'));
  check('artifact: DB CHECKs reject negative prices/amounts/limits and bad billing durations',
    artifact.includes('Plan_priceMonthly_ck') && artifact.includes('"priceMonthly" >= 0') &&
    artifact.includes('"amount" >= 0') &&
    artifact.includes('"coversMonths" >= 1 AND "coversMonths" <= 12') &&
    artifact.includes('"limitValue" IS NULL OR "limitValue" >= 0') &&
    artifact.includes('"periodStart" <= "periodEnd"'));
  check('artifact: idempotent DDL (IF NOT EXISTS / ON CONFLICT / duplicate_object / existence-guarded ADDs)',
    artifact.includes('CREATE TABLE IF NOT EXISTS') && artifact.includes('ON CONFLICT') &&
    artifact.includes('WHEN duplicate_object') && artifact.includes('ph3a_has_con'));
  const preRollback = artifact.slice(0, bannerAt('E')).replace(/^--.*$/gm, '');
  const newTableRe = /ALTER TABLE "(Plan|PlanFeature|Subscription|SubscriptionPayment|SubscriptionEvent|EntitlementOverride)"/;
  const badWriteLine = preRollback.split('\n').find((l) =>
    /^\s*(DELETE|UPDATE)\b/.test(l) ||
    (/^\s*ALTER TABLE "/.test(l) && !newTableRe.test(l)));
  check('artifact: no writes to pre-existing tables (only CREATE/INSERT into new ones)',
    !badWriteLine, badWriteLine ?? '');
  check('artifact: rollback section warns data loss + demands export',
    artifact.includes('THERE IS NO UNDO') && artifact.includes('pg_dump') &&
    artifact.includes('DROPS EVERY OBJECT'));

  const seoArtifact = read('docs/migrations/PHASE_3_SEO_MIGRATION_REVIEW.sql');
  check('artifact: Phase 3 SEO migration untouched (still Version 3, still review-only)',
    seoArtifact.includes('Version: 3') && seoArtifact.includes('NOT EXECUTED'));

  // ------------------------------------------------------------ source scans: routes + gates
  const vendorRoute = read('src/app/api/vendor/subscription/route.ts');
  check('api: vendor subscription route guards auth + shop membership',
    vendorRoute.includes('await guard()') && vendorRoute.includes('canManageShop'));
  const plansRoute = read('src/app/api/admin/plans/route.ts');
  check('api: admin plans route requires ADMIN (GET and PUT)',
    (plansRoute.match(/guard\('ADMIN'\)/g) ?? []).length === 2);
  const subsRoute = read('src/app/api/admin/subscriptions/route.ts') + read('src/app/api/admin/subscriptions/[shopId]/route.ts');
  check('api: admin subscription routes require ADMIN',
    (subsRoute.match(/guard\('ADMIN'\)/g) ?? []).length >= 2);
  const webhookRoute = read('src/app/api/webhooks/payments/route.ts');
  check('api: webhook verifies the HMAC signature and 503s when unconfigured',
    webhookRoute.includes('verifyWebhookSignature') && webhookRoute.includes(', 503)') &&
    webhookRoute.includes(', 401)'));
  check('api: webhook idempotent on externalEventId + P2002 race',
    webhookRoute.includes('externalEventId: d.event_id') && webhookRoute.includes("e.code === 'P2002'") &&
    webhookRoute.includes('duplicate: true'));
  check('api: webhook never activates from amount/price mismatch',
    webhookRoute.includes('autoActivates(d, plan.priceMonthly)') && webhookRoute.includes("status: 'PENDING'"));

  const productsPost = read('src/app/api/admin/products/route.ts');
  check('gate: product create checks products.manage + published capacity in-transaction',
    productsPost.includes("entitlementGate(s, shopId, 'products.manage')") &&
    productsPost.includes('assertPublishedCapacity(tx, shopId, entitlementApplies(s.role))') &&
    productsPost.includes('EntitlementLimitError'));
  const productPatch = read('src/app/api/admin/products/[id]/route.ts');
  check('gate: product update/delete check products.manage; publish transition enforces the limit',
    (productPatch.match(/entitlementGate\(/g) ?? []).length === 2 &&
    productPatch.includes('d.published === true && !cur.published') &&
    productPatch.includes('assertPublishedCapacity(tx, cur.shopId, entitlementApplies(s.role))'));
  const mediaRoute = read('src/app/api/media/route.ts');
  check('gate: media upload enforces media.storage_limit (disabled → 403, cap tightened)',
    mediaRoute.includes('mediaStorageLimit(shopId)') && mediaRoute.includes('!storage.enabled') &&
    mediaRoute.includes('Math.min(MEDIA_CAPS.maxShopBytes, storage.limit)'));
  const metaRoute = read('src/app/api/admin/seo/meta/route.ts');
  check('gate: vendor SEO needs seo.basic; robots/canonical need seo.advanced',
    metaRoute.includes("entitlementGate(s, scopeShopId, 'seo.basic')") &&
    metaRoute.includes("entitlementGate(s, scopeShopId, 'seo.advanced')") &&
    metaRoute.includes('touchesAdvanced'));
  check('gate: super admin bypasses the SEO entitlement gates (role check in the gate)',
    metaRoute.includes("s.role === 'VENDOR' && scopeShopId"));

  const svc = read('src/lib/subscription.ts');
  check('service: capacity gate honours Super Admin independence (applies flag)',
    svc.includes('if (!flags.tables || !applies) return;'));
  check('gate: media storage limit only ever scoped to vendor uploads (admin = platform media)',
    (mediaRoute.match(/if \(s\.role === 'VENDOR'\)/g) ?? []).length >= 1 &&
    mediaRoute.includes('} else if (wantShop)') &&
    mediaRoute.indexOf('mediaStorageLimit(shopId)') > mediaRoute.indexOf('if (shopId)'));
  check('service: capability probe memoized per process (information_schema, all 6 tables)',
    svc.includes('flagsMemo') && svc.includes('information_schema') && svc.includes('=== 6'));
  check('service: lifecycle writes guarded by status match (single transition wins)',
    svc.includes('where: { id: row.id, status: row.status }') && svc.includes("actor: 'system'"));
  check('service: trial row-locks the SHOP — one trial per SHOP, no owner-wide rule (round 4)',
    svc.includes('SELECT id FROM "Shop" WHERE id = ${shopId} FOR UPDATE') &&
    !svc.includes('SELECT id FROM "User" WHERE id = ${shop.ownerId} FOR UPDATE') &&
    !svc.includes('usedElsewhere') &&
    !/trialUsed:\s*true,\s*shop:\s*\{\s*ownerId/.test(svc) &&
    svc.includes('This shop has already used its one-time 14-day trial.') &&
    !svc.includes('This account has already used its one-time 14-day trial.'));
  check('service: returning to FREE puts the row back on the Free plan (trial expiry) (round 4)',
    svc.includes('const toFree = next.status === \'FREE\' && row.status !== \'FREE\' && row.plan.priceMonthly > 0') &&
    svc.includes('where: { code: FREE_PLAN_CODE }, select: { id: true }') &&
    svc.includes('planId: freePlan.id, periodEnd: null, cancelAtPeriodEnd: false') &&
    read('src/components/subscription-panels.tsx').includes('one trial per shop, 14 days'));
  check('service: published-capacity gate locks the Shop row inside the caller transaction',
    svc.includes('SELECT id FROM "Shop" WHERE id = ${shopId} FOR UPDATE') &&
    svc.includes('Prisma.TransactionClient'));
  check('service: payment activation only via verified rows (admin verify + signed gateway share one path)',
    svc.includes('applyPaymentActivation') && svc.includes("status: 'VERIFIED'"));
  check('service: SUSPENDED blocks vendor writes; only an admin action leaves it',
    svc.includes('isSuspended(eff.status)') && svc.includes("status: 'SUSPENDED'") &&
    svc.includes("row.plan.priceMonthly === 0 ? 'FREE' : 'ACTIVE'"));
  check('service: media storage limit converted MB → bytes at the single enforcement point',
    svc.includes('v.limit * MB'));
  check('service: verified payment records its subscription + the billing period it covered',
    svc.includes('subscriptionId: subscriptionId ?? null') && svc.includes('periodStart,') &&
    svc.includes('periodEnd,'));
  check('service: submitting a payment moves a non-live shop to PENDING (in-period renewals never flicker)',
    svc.includes("status: { in: ['FREE', 'PAST_DUE', 'GRACE_PERIOD', 'EXPIRED', 'CANCELLED'] }"));
  check('service: a rejected payment never leaves the shop stuck in PENDING',
    svc.includes("sub.status === 'PENDING'") && svc.includes("sub.plan.priceMonthly === 0 ? 'FREE' : 'ACTIVE'"));
  check('service: failed renewal (admin reject + gateway failed) opens GRACE_PERIOD in one shared helper',
    svc.includes('openGraceForFailedRenewal') && svc.includes("status: 'GRACE_PERIOD'") &&
    svc.includes('openFailedRenewalGrace') &&
    webhookRoute.includes('openGraceForFailedRenewal(tx, d.shop_id') &&
    webhookRoute.includes("status: 'REJECTED'"));
  check('service: grace helper no-ops on Free plans, running periods, TRIALING and IMMUTABLE states',
    svc.includes('sub.plan.priceMonthly === 0) return false') &&
    svc.includes("sub.status === 'TRIALING') return false") &&
    svc.includes('sub.periodEnd.getTime() > failedAt.getTime()) return false') &&
    svc.includes('isFallbackStatus(sub.status) || isSuspended(sub.status)) return false') &&
    svc.includes("notIn: ['TRIALING', 'FREE', 'CANCELLED', 'EXPIRED', 'SUSPENDED']"));

  // ------------------------------------------------------------ policy scans
  const allSubSources = [
    'src/lib/subscription.ts', 'src/lib/payment-webhook.ts', 'src/lib/entitlements.ts',
    'src/app/api/webhooks/payments/route.ts', 'src/app/api/vendor/subscription/route.ts',
    'src/app/api/admin/plans/route.ts', 'src/app/api/admin/subscriptions/route.ts',
    'src/app/api/admin/subscriptions/[shopId]/route.ts',
  ].map(read).join('\n');
  check('policy: no payment provider hardcoded in subscription logic',
    !/(esewa|khalti|imepay|paypal|stripe|braintree|checkout\.com|paytm)/i.test(allSubSources),
    'gateway names must only ever appear as data (`provider` column), never in code');
  check('policy: no secret VALUES anywhere (env name referenced by identifier only)',
    !/PAYMENT_WEBHOOK_SECRET\s*=\s*['"][^'"]/.test(allSubSources) &&
    !/process\.env\.PAYMENT_WEBHOOK_SECRET\s*===/.test(allSubSources));
  check('policy: no annual/yearly billing option (no `year` anywhere in subscription schemas)',
    !/year/i.test(read('src/lib/admin-schemas.ts').split('// ---------- Subscriptions')[1] ?? '') &&
    vendorSubscriptionSchema.options.length === 4);
  check('policy: expiry/downgrade never deletes vendor data (no product/media deletes in subscription code)',
    !/mediaAsset\.(delete|deleteMany)|product\.(delete|deleteMany)/.test(allSubSources));
  check('policy: no activation from unverified browser callbacks (webhook needs signature; vendor route has no activation action)',
    webhookRoute.includes('verifyWebhookSignature') &&
    !vendorRoute.includes('activate') &&
    !/action: z\.literal\('(activate|verify)'/.test(read('src/lib/admin-schemas.ts')));
  check('policy: webhook is not cookie-authenticated (no guard import)', !/guard\(/.test(webhookRoute));

  // ------------------------------------------------------------ dashboards wiring
  const vendorDash = read('src/components/vendor-dashboard.tsx');
  check('ui: vendor dashboard exposes Subscription & Billing with the billing panel',
    vendorDash.includes("id: 'subscription'") && vendorDash.includes('VendorBillingPanel'));
  const adminDash = read('src/components/admin-dashboard.tsx');
  check('ui: admin dashboard has Subscription Plans + Subscriptions modules enabled',
    adminDash.includes("id: 'plans'") && adminDash.includes("id: 'subscriptions'") &&
    adminDash.includes('PlansPanel') && adminDash.includes('SubscriptionsPanel') &&
    !/id: 'plans'.*soon/.test(adminDash));
  const queries = read('src/lib/admin-queries.ts');
  check('data: admin-queries ships a server-scoped subscription block (vendor=selected shop, admin=all)',
    queries.includes('loadSubscriptionBlock') && queries.includes('subscription: await loadSubscriptionBlock') &&
    queries.includes('ASubscriptionBlock'));
  const panels = read('src/components/subscription-panels.tsx');
  check('ui: panels show readiness banner pre-migration + never decide access themselves',
    panels.includes('NotReady') && panels.includes('PHASE_3A_SUBSCRIPTION_MIGRATION_REVIEW.sql') &&
    !panels.includes("localStorage") && panels.includes('useApi'));

  // ------------------------------------------------------------ artifact hygiene (repo-wide)
  const srcFiles: string[] = [];
  (function walk(dir: string) {
    for (const e of readdirSync(join(process.cwd(), dir))) {
      const p = join(dir, e);
      if (e === 'node_modules' || e === '.next') continue;
      if (/\.(ts|tsx)$/.test(e)) srcFiles.push(p);
      else if (statSync(join(process.cwd(), p)).isDirectory()) walk(p);
    }
  })('src');
  const allSrc = srcFiles.map(read).join('\n');
  check('hygiene: no prisma migrate / db push invoked from application code',
    !/(prisma (migrate|db push)|migrate deploy)/.test(allSrc));
  check('hygiene: no console logging of webhook secrets or signatures',
    !/console\.(log|info|warn|error)\([^)]*(PAYMENT_WEBHOOK|signature)/i.test(allSrc));

  console.log(JSON.stringify(results));
  if (results.some((r) => !r.ok)) process.exitCode = 1;
}

main();
