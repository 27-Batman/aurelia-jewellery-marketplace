# Aurelia — Subscription & Entitlement Lifecycle

> **Status:** implemented and unit-verified; database tables pending the
> review-only artifact `docs/migrations/PHASE_3A_SUBSCRIPTION_MIGRATION_REVIEW.sql`
> (migration execution requires **separate explicit approval**).
> Companion report: `docs/SUBSCRIPTION_IMPLEMENTATION_REPORT.md`.

This document is the operational reference for plans, entitlements, lifecycle
transitions, payment verification and enforcement points. It matches the code
(`src/lib/entitlements.ts`, `src/lib/subscription.ts`,
`src/lib/payment-webhook.ts`) and the seeded plan definitions in the migration
artifact — where they ever disagree, the checks suite fails.

---

## 1. Plans

| Plan | Code | Price | Period | Notes |
|---|---|---|---|---|
| Free | `free` | **NPR 0** | Permanent (`periodEnd = NULL`) | Every shop starts here (implicit row). |
| Growth | `growth` | **NPR 1,499 / month** | 30 days | 250 products, 3 branches, advanced SEO, redirects, 2 staff seats. |
| Professional | `professional` | **NPR 3,499 / month** | 30 days | Everything: 1,000 products, 10 branches, analytics, search console, custom domain, 10 seats. |
| Trial | uses `professional` | NPR 0 | **14 days, one per shop** | No auto-charge, no card stored. Ends → **Free automatically** (never through grace). |

Rules:
- **Annual billing is intentionally not modelled** (deferred). Every payment
  covers `coversMonths = 1`; the UI/API expose no yearly option.
- Prices are data (`Plan.priceMonthly`), editable by Super Admin. The Free
  plan's price is fixed at 0 at the service layer.
- No payment provider is hardcoded anywhere: `provider` is free-form data
  (`"manual"`, a configured gateway id). Logic only ever looks at the
  signature contract + amounts.

## 2. Entitlement keys (the stable contract)

19 keys in `ENTITLEMENT_KEYS` (v2 approved matrix). Plans compare **keys**,
never names. A missing `PlanFeature` row falls back to the Free default, so a
hand-edited plan can never grant *more* than designed by omission, and can
never lock a shop out of `products.manage`.

| Key | Free | Growth | Professional |
|---|---|---|---|
| `storefront.basic` | ✓ | ✓ | ✓ |
| `storefront.advanced` | – | – | ✓ |
| `products.manage` | ✓ | ✓ | ✓ |
| `products.published_limit` | 30 | 250 | 1,000 |
| `branches.limit` | 1 | 3 | 10 |
| `landingpages.limit` | 0 | 5 | 20 |
| `homepagesections.limit` | 4 | 10 | ∞ |
| `media.storage_limit` | 500 MB | 5 GB | 20 GB |
| `seo.basic` | ✓ | ✓ | ✓ |
| `seo.advanced` (robots/canonical) | – | ✓ | ✓ |
| `seo.pages_limit` (managed pages) | Basic | 250 | 1,000 |
| `seo.redirects` / `seo.redirect_limit` | – / 0 | ✓ / 50 | ✓ / 500 |
| `analytics.basic` | ✓ | ✓ | ✓ |
| `analytics.advanced` | – | – | ✓ |
| `integrations.search_console` | – | – | ✓ |
| `staff.manage` / `staff.seat_limit` | – / 0 | ✓ / 2 | ✓ / 10 |
| `domains.custom` (future feature) | – | – | ✓ |

Enabled counts: **Free 8 / Growth 15 / Professional 19** → the artifact seeds
57 `PlanFeature` rows (19 × 3). Prices are unchanged: **NPR 0 / 1,499 / 3,499**.

`enabled = true, limit = null` means **unlimited**. Keys with no product
surface yet (landing pages, redirects, staff seats, analytics, search console,
custom domain) are configured, seeded and displayed — enforcement lands with
each feature.

**Unit note:** `media.storage_limit` is stored in **MB** (500 / 5,120 /
20,480) — the SINGLE storage unit used by the UI label, the entitlement
registry, the migration seed and the enforcement conversion — under
**Aurelia's binary MB convention** (1 MB = 1,048,576 bytes, the same binary
MB every upload cap uses; GB = 1024 MB) —
because 20 GB in bytes (21,474,836,480) overflows the INTEGER
`limitValue` column. `mediaStorageLimit()` converts to bytes at the single
enforcement point; every other `*_limit` key is a plain count. Quota values
are unchanged.

Super Admin can grant/deny any key per shop via **overrides**
(`EntitlementOverride`, optional `expiresAt`). An override can both extend
**and deny** (e.g. comp a customer with `domains.custom`, or cut
`media.storage_limit` during abuse review).

## 3. Lifecycle states

Nine states, in the order stored in the `SubscriptionStatus` enum:

`FREE · TRIALING · PENDING · ACTIVE · PAST_DUE · GRACE_PERIOD · CANCELLED · EXPIRED · SUSPENDED`

```mermaid
stateDiagram-v2
    [*] --> FREE: shop exists, no Subscription row (implicit, never written)
    FREE --> TRIALING: start trial (one-time per shop)
    FREE --> PENDING: payment submitted
    FREE --> ACTIVE: admin assign / payment verified
    TRIALING --> TRIALING: payment submitted (status unchanged — §5)
    TRIALING --> ACTIVE: payment verified before period end
    TRIALING --> FREE: periodEnd lapsed (trial ends → Free, no grace)
    ACTIVE --> PENDING: payment submitted (re-purchase after lapse)
    ACTIVE --> PAST_DUE: periodEnd lapsed (7-day grace)
    ACTIVE --> CANCELLED: cancelAtPeriodEnd + period lapsed
    PENDING --> ACTIVE: payment verified
    PENDING --> FREE: payment rejected (free plan)
    PAST_DUE --> ACTIVE: payment verified within grace
    PAST_DUE --> GRACE_PERIOD: renewal payment failed
    PAST_DUE --> EXPIRED: graceEnd passed
    GRACE_PERIOD --> ACTIVE: payment verified within grace
    GRACE_PERIOD --> EXPIRED: graceEnd passed
    CANCELLED --> ACTIVE: new payment / admin assign
    EXPIRED --> ACTIVE: new payment / admin assign
    ACTIVE --> SUSPENDED: Super Admin suspend
    FREE --> SUSPENDED: Super Admin suspend
    SUSPENDED --> ACTIVE: Super Admin unsuspend (paid plan)
    SUSPENDED --> FREE: Super Admin unsuspend (free plan)
```

- **No cron job.** Clock transitions are computed lazily on read by the pure
  `nextSubscriptionState()` and persisted with a status-guarded `UPDATE`
  (`where: { id, status: current }`) so concurrent readers apply them exactly
  once, each writing a single `system` audit event.
- **FREE is implicit:** a shop with no `Subscription` row is FREE. The row is
  materialised only by an explicit action (trial, payment, admin assign,
  suspend) — shop-creation code paths were deliberately not touched. FREE is
  also the explicit state after `choose_free` / a rejected free-plan payment.
- **PENDING** = a payment is awaiting review. Entitlements and `planId` do not
  move until the payment is VERIFIED. Submitting a payment moves a non-live
  shop (first purchase, or re-purchase after lapse) to PENDING; a renewal of an
  in-period plan leaves the status alone so entitlements never flicker. A shop
  inside a trial is the one deliberate exception — a trial is **never** moved to
  PENDING (§5), so a payment can never turn a lapsed trial into a grace window.
- **TRIALING** = the one-time 14-day Professional trial, **one per SHOP** (an
  owner with two shops may trial each once — the trial path row-locks the
  `Shop` row and has no owner-wide query). When `periodEnd` lapses the clock
  moves the row **straight to FREE** — Free plan, Free entitlements,
  `graceEnd = NULL` — so Professional entitlements last exactly 14 days and
  the paid-renewal grace mechanism can never extend a trial.
- **PAST_DUE** = `periodEnd` lapsed **on a paid plan**, within
  `graceEnd = periodEnd + 7 days`.
  Full paid entitlements are retained; the UI shows a warning.
- **GRACE_PERIOD** = a renewal payment **failed** while overdue. Entered only
  by `openFailedRenewalGrace()` (gateway `failed` callback or admin rejection
  via the shared `openGraceForFailedRenewal()` helper): a 7-day window from the
  failure time that never shortens an existing later `graceEnd`. The clock
  carries it forward to EXPIRED only. **Never from TRIALING** — both helpers
  no-op on a trial.
- **EXPIRED / CANCELLED / FREE → entitlements fall back to Free**
  (`isFallbackStatus`); period dates stay for history and no data is touched.
- **SUSPENDED** = Super Admin cut-off (abuse, non-payment beyond terms,
  manual). Admin-set only — the lifecycle clock never enters or leaves it.
  It blocks **vendor writes only** (`blocksVendorWrites`, checked in
  `entitlementGate()` and `vendorWriteAllowed()` for media uploads); reads,
  existing rows, URLs and files stay untouched. Only an admin action leaves it.

## 4. Data preservation (invariant)

**Subscription restrictions are not tenant isolation, and never delete data.**

- Downgrade, expiry and cancellation change **plan + limits only**. No product,
  media, URL/slug, branch or order row is ever deleted or unpublished because
  of subscription state (asserted by unit scan + live behavioural test).
- Enforcement is **write-time**: only *new* creates/publishes/uploads are
  blocked while over the cap. Existing overage (e.g. after a downgrade from
  Professional to Free) is tolerated — nothing is force-removed.
- Removing vendor data is only ever part of independent flows (owner-requested
  deletion, moderation), never of subscription logic.

## 5. Payments

Activation **always** flows through a verified `SubscriptionPayment` row.
There is no code path that activates from a browser callback.

### Manual (vendor self-service)
1. Vendor picks a plan and submits a reference (`submit_payment`) with an
   optional idempotency key — amount must equal the plan price exactly (422).
   A non-live shop (first purchase / re-purchase after lapse) moves to
   `PENDING`; the entitlements and `planId` stay put until verification. A shop
   inside a live trial is **left `TRIALING`** — see the rule below.
2. Row lands `PENDING`; Super Admin reviews it under
   *Subscriptions & Payments* → **Verify & activate** (extends `periodEnd` by
   30 days from the current end if still future, otherwise from now) or
   **Reject** (with reason). Both actions are idempotent (`already: true`).
3. On activation the payment is stamped with **who it belongs to and what it
   bought**: `subscriptionId` (backfilled, `ON DELETE SET NULL`) plus a
   `periodStart`/`periodEnd` snapshot of the exact billing period it covered.
   `planId` remains a plan *snapshot*, so renewals and plan changes stay
   auditable. A rejected payment never leaves the shop stuck in `PENDING`
   (→ `FREE` on a free plan, → `ACTIVE` on a paid one) — unless it was a
   **failed renewal** of an overdue paid shop, which opens `GRACE_PERIOD`
   instead (§3).
4. DB-level CHECK constraints back this up in the artifact (not expressible
   in Prisma): non-negative `amount`, `coversMonths` in 1..12,
   `periodStart <= periodEnd`.

### Trial expiry with a payment pending — the deterministic rule

A trial grants Professional entitlements for **exactly 14 days**, and money
never moves that clock in either direction. This is the implemented rule
(`src/lib/subscription.ts` + `paidPeriodFor()` in `src/lib/entitlements.ts`),
covering the five cases in order:

1. **Payment submitted during a live trial → status unchanged.** The row stays
   `TRIALING` with its original `periodEnd` (trial start + 14 days); the
   payment exists only as a `SubscriptionPayment` row in `PENDING`. There is
   deliberately **no `TRIALING → PENDING` transition**: a lapsed trial sitting
   in `PENDING` would fall into the paid-renewal grace window (`PAST_DUE`,
   `graceEnd = periodEnd + 7 days`) and hand out seven extra days of
   Professional entitlements. `submitManualPayment()` applies the lifecycle
   clock *first* — so a trial that has already expired resolves to `FREE`
   before anything is decided — and then refuses to write `PENDING` over a
   `TRIALING` row.
2. **Still pending when the trial expires** → the clock moves the row straight
   to `FREE` (Free plan, `periodEnd = NULL`, `graceEnd = NULL`) exactly as it
   would with no payment at all. The payment row stays `PENDING` for review: it
   grants nothing and extends nothing.
3. **Verified before the trial expires** → `ACTIVE`, and the paid period starts
   where the trial ends: `[trialEnd, trialEnd + 30 days]`. The trial's 14 days
   are neither shortened nor extended.
4. **Verified after the trial expired** → the row is already `FREE` with
   `periodEnd = NULL`, so the paid period starts at verification time:
   `[now, now + 30 days]`. Money is never applied retroactively.
5. **Rejected** → nothing moves: the grace helper no-ops on `TRIALING` and on
   a Free plan, and the `PENDING` restore only fires when the subscription
   status is really `PENDING`. Payment history and every audit event are kept.

**Concurrency:** every lifecycle write is guarded by `where: { id, status }`
(exactly one writer, one `system` event) and the payment row is locked
`FOR UPDATE`, so duplicate verification is idempotent (`already: true`). A
caller that loses the race re-reads the row instead of reporting its stale
snapshot, so a read racing a payment never answers with a status — or a plan —
the database no longer has.

### Automatic (gateway → server webhook)
`POST /api/webhooks/payments` — server-to-server only:

- **Auth:** HMAC-SHA256 over the **raw body**, header
  `x-payment-signature: sha256=<hex>`, compared timing-safe against
  `PAYMENT_WEBHOOK_SECRET`. Secret unset/short → `503` (feature off); bad
  signature → generic `401`. The env var is referenced by name only — no value
  is ever logged, echoed or embedded.
- **Idempotency:** `event_id` → unique `SubscriptionPayment.externalEventId`.
  A duplicate callback returns `{ duplicate: true }` with zero side effects;
  a concurrent duplicate loses the unique race and is reported the same way
  (`P2002`), so `periodEnd` is extended exactly once.
- **Amount rule:** only `status = succeeded` **and** `amount >= plan price`
  (price > 0) auto-activates. Succeeded-but-not-payable (Free plan,
  underpayment) is recorded `PENDING` for manual review; `failed` is recorded
  `REJECTED` **and** opens `GRACE_PERIOD` when the shop is an overdue paid
  subscription (a failed renewal — shared `openGraceForFailedRenewal()` helper,
  no-op otherwise). A signed-but-wrong callback therefore still cannot grant
  more than was paid for.

## 6. Authorization model

Every protected vendor operation verifies, in order:

1. **Authentication** — `guard()` (401 when signed out),
2. **Shop membership/ownership** — `canManageShop()` server-side (403),
3. **Role** — `guard('ADMIN')` for Super Admin surfaces (403),
4. **Entitlement** — `entitlementGate()` (403 with plan name + module hint),
5. **Resource limit** — inside the write transaction (`FOR UPDATE`), so
   concurrent requests cannot both take the last slot (403).

**Super Admin is independent of vendor entitlements** (product rule): the role
gate short-circuits before any entitlement or limit is consulted — including
the published-product capacity gate (`entitlementApplies('ADMIN') === false`)
and the media byte cap (shop-scoped uploads only happen for vendors).

## 7. Enforcement points (live today)

| Route | Enforces |
|---|---|
| `POST/PATCH/DELETE /api/admin/products…` | `products.manage` (vendor) + `products.published_limit` **inside the write transaction** (Shop row `FOR UPDATE`) |
| `POST /api/media` (vendor) | `media.storage_limit` → disabled = 403, byte cap tightens the platform cap before the existing atomic reservation; `vendorWriteAllowed()` refuses uploads while `SUSPENDED` |
| `PUT /api/admin/seo/meta` (vendor) | `seo.basic`; robots/canonical additionally require `seo.advanced` |
| `POST /api/vendor/subscription` | trial eligibility, cancellation, free downgrade, payment submission |
| `POST /api/admin/subscriptions/[shopId]` | Super Admin only: assign_plan, suspend/unsuspend, verify/reject payment, overrides |

Draft products are always allowed (the cap applies to *published*).

## 8. Migration gating (capability probe)

The six tables don't exist yet, so `subscriptionFlags()` probes
`information_schema` **once per process**:

- **Pre-migration (now):** all gates pass through → behaviour is byte-for-byte
  today's behaviour; subscription APIs answer `503` with the artifact name;
  dashboards show a readiness banner.
- **Post-migration:** apply the artifact (see its §Application Procedure),
  run `npm run db:generate` only if needed (**never** `prisma migrate` /
  `db push` for this), then **restart the server** so the probe re-runs.

The Phase 3 SEO artifact (`PHASE_3_SEO_MIGRATION_REVIEW.sql`, v3) is untouched
and independent; both are executed only on separate approval.

## 9. Dashboards

- **Vendor → Subscription & Billing:** current plan + status badge, billing
  period, trial eligibility, usage meters (published products, media storage),
  full entitlement table, start-trial / cancel / switch-to-Free actions,
  manual payment submission, payment history, activity log.
- **Admin → Subscription Plans:** edit prices, names, activeness and the full
  19-key feature matrix per plan.
- **Admin → Subscriptions & Payments:** every shop's row (implicit Free
  included), pending payments with Verify/Reject, per-shop plan assignment,
  per-shop entitlement overrides, full audit log.

All panel data is server-scoped in `loadAdminData()` (vendor: selected shop;
admin: platform) — the UI never decides access.

## 10. Testing strategy

- **Now (green):** `npm run checks:subscriptions` — 142 pure unit checks
  (registry, the approved plan matrix + prices, resolution, limits, the
  nine-state lifecycle machine incl. the trial→FREE path, the
  trial-expiry × pending-payment rule (all five scenarios), HMAC verification,
  zod schemas) + source
  scans (schema ↔ artifact column counts, transaction boundaries, exact
  guards, FK validation, DB CHECKs, route guards, gates, review-only
  artifacts, two-tier post-flight + D20 independence, operator
  instructions / section slicing, no provider
  hardcoding, no secret values, no data deletion, no
  annual billing, dashboard wiring).
- **Gated (pending approval):** `npm run checks:subscriptions:live` — 30
  behavioural scenarios against a running server: API authorization, one-time
  trial per shop, trial expiry → **FREE (no grace)**, **concurrent** publish limits,
  media caps, manual payment verification, **duplicate signed webhooks**,
  downgrade with data preservation, suspend/unsuspend write blocking,
  overrides, Super Admin independence, plus a start-vs-end baseline restore
  check. Pre-migration it reports every scenario `PENDING` and exits 0 — it
  never applies the migration.

## 11. Deferred / limitations

- Annual billing (schema field `coversMonths` exists; UI/API fixed to 1).
- Enforcing keys without a feature surface yet: `seo.redirects`,
  `seo.redirect_limit`, `staff.*`, `analytics.*`,
  `integrations.search_console`, `domains.custom`, `storefront.advanced`.
- Gateway-specific integration (outbound payment initiation) — the inbound
  contract is ready and provider-agnostic.
- Subscription restrictions are unrelated to the multi-tenant isolation gaps
  recorded in `docs/AURELIA_MULTI_TENANT_ARCHITECTURE_AUDIT.md` (R1–R14); that
  audit's Phase 3A/3B/3C sequence is a separate workstream.
