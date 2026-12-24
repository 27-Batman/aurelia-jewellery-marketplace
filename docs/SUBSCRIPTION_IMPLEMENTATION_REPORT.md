# Aurelia — Subscription & Entitlement System: Implementation Report

**Date:** 2026-12-20 (v2 revisions: 2026-12-22; v3 + round-4 corrections: 2026-12-23)
**Scope:** full subscription & entitlement system per the approved spec —
plans, entitlement keys, trial, payments, lifecycle, dashboards, tests, docs.
**Companion document:** `docs/SUBSCRIPTION_LIFECYCLE.md` (operational reference).
**Change log:** §8 (all seven v2 review corrections, the four round-3
findings and two latent guard bugs fixed in v3, and the five round-4
corrections folded into v3).

---

## 1. Verdict

The system is **built, type-clean, unit-verified and regression-verified**
pre-migration. The database schema ships as Prisma models + a **review-only**
migration artifact (**v3**) that has **not been executed** — migration
execution requires your separate explicit approval, and the 30 behavioural
scenarios (concurrency/trial-expiry/duplicate-callback/downgrade/suspend) are
**pending** that approval by design ("build first, approve later"). The
database itself is untouched: read-only `information_schema` probe confirms
0 subscription tables and 0 subscription enums.

---

## 2. What was delivered (10 items)

1. **Schema** — `prisma/schema.prisma`: `Plan`, `PlanFeature`, `Subscription`,
   `SubscriptionPayment`, `SubscriptionEvent`, `EntitlementOverride` +
   `SubscriptionStatus` (**9 labels**: FREE, TRIALING, PENDING, ACTIVE,
   PAST_DUE, GRACE_PERIOD, CANCELLED, EXPIRED, SUSPENDED) / `PaymentStatus`
   enums, with the unique keys that carry correctness (`Plan.code`,
   `Subscription.shopId`, `SubscriptionPayment.externalEventId` +
   `idempotencyKey`, `PlanFeature(planId,key)`, `EntitlementOverride(shopId,key)`),
   and the payment↔subscription link (`subscriptionId` nullable FK
   `ON DELETE SET NULL` + `periodStart`/`periodEnd` snapshot columns).
   `db:validate` 🚀; client regenerated.
2. **Pure entitlement core** — `src/lib/entitlements.ts`: 19 stable keys
   (v3 approved matrix), labels, `APPROVED_PLAN_MATRIX` + `APPROVED_PRICES`
   exported as test literals, Free defaults, `resolveEntitlements()` (plan →
   overrides, missing key → Free, unknown key ignored), inclusive limit
   arithmetic, role gate, and the **nine-state** lifecycle machine:
   `nextSubscriptionState()` (clock: lapsed **TRIALING → FREE immediately**;
   paid ACTIVE/PENDING → PAST_DUE → EXPIRED, cancel → CANCELLED, SUSPENDED
   never moves) plus
   `openFailedRenewalGrace()` (the only way into GRACE_PERIOD — never from
   TRIALING),
   `isFallbackStatus()` / `isSuspended()` / `blocksVendorWrites()`.
3. **Server service** — `src/lib/subscription.ts`: memoized capability probe
   (`information_schema`, six tables), effective read with lazy, status-guarded
   transitions + `system` audit events, one-time trial **per shop**
   (row-locks the **Shop** row; an owner with two shops may trial each once —
   no owner-wide query anywhere), plan assignment (paid →
   ACTIVE, free → explicit FREE), manual payment submission (idempotency-key
   aware; non-live shop → PENDING), shared `applyPaymentActivation()` used by
   admin verify **and** the webhook — which now stamps `subscriptionId` +
   `periodStart`/`periodEnd` onto the payment, reject (PENDING → FREE/ACTIVE,
   or `GRACE_PERIOD` when it was a failed renewal — never for TRIALING), shared
   `openGraceForFailedRenewal()` helper used by admin reject **and** the
   gateway `failed` callback (TRIALING-guarded), `setSuspended()`/`unsuspend`, cancel-at-period-end,
   overrides, plan editing, `entitlementGate()` (SUSPENDED check first),
   `vendorWriteAllowed()` (media uploads), `mediaStorageLimit()` (MB → bytes
   conversion at the single enforcement point), and `assertPublishedCapacity()`
   — an in-transaction Shop-row `FOR UPDATE` gate that makes concurrent
   publishes exact.
4. **Webhook contract** — `src/lib/payment-webhook.ts` (pure: zod payload,
   `signPayload`/`verifyWebhookSignature` timing-safe HMAC-SHA256,
   `autoActivates` amount rule) + `src/app/api/webhooks/payments/route.ts`
   (server-to-server only: 503 when unconfigured, 401 on bad signature,
   idempotent on `event_id` incl. the concurrent `P2002` race, amount rule
   enforced — underpayments land PENDING for review, never activated).
5. **APIs (5 new routes)** — `api/vendor/subscription` (GET + trial/cancel/
   choose_free/submit_payment), `api/admin/plans` (GET/PUT),
   `api/admin/subscriptions` (overview), `api/admin/subscriptions/[shopId]`
   (assign_plan/suspend/unsuspend/verify_payment/reject_payment/set_override/
   clear_override), `api/webhooks/payments`.
6. **Enforcement wired into existing routes** — products POST/PATCH/DELETE
   (`products.manage` + in-transaction `products.published_limit`), media POST
   (`media.storage_limit`: disabled → 403, byte cap tightens the platform cap
   inside the existing atomic reservation; `vendorWriteAllowed()` refuses new
   uploads while SUSPENDED), vendor SEO PUT (`seo.basic`, robots/canonical
   additionally `seo.advanced`). **Super Admin bypasses every entitlement/limit
   gate** (independent of vendor state).
7. **Dashboards** — `admin-queries.ts` gains a server-scoped
   `subscription` block (vendor: selected shop + usage; admin: platform);
   `subscription-panels.tsx` ships **Subscription & Billing** (vendor) and
   **Subscription Plans** + **Subscriptions & Payments** (admin) with a
   pre-migration readiness banner; modules enabled in both dashboards.
8. **Migration artifact (v3)** — `docs/migrations/PHASE_3A_SUBSCRIPTION_MIGRATION_REVIEW.sql`:
   §0 read-only pre-flight outside the transaction → `BEGIN;` in Section A →
   **exact guards** (per-table column arrays incl. `timestamp(3)` precision,
   defaults, PKs, unique indexes, FKs validated against referenced
   table/columns/update+delete actions — not constraint names, CHECK names,
   enum labels **and order**) with FRESH/APPLIED/FOREIGN/PARTIAL
   classification (foreign/partial rejected outright; an existing enum is
   accepted on the fresh path only after exact definition verification) →
   idempotent DDL (2 enums, 6 tables, 14 indexes, 8 existence-guarded FKs,
   **7 DB CHECK constraints**) → seed (3 plans @ 0/1499/3499 + **57 feature
   rows** on the approved matrix) → explicit **`COMMIT;`** → Section D
   post-flight (**two-tier**: always-on exact schema/integrity rows +
   first-install seed rows that report `ok (re-run: …)` on an
   already-applied database) → Section E
   commented rollback. **Review-only — never executed;** the Phase 3 SEO
   artifact (v3) is untouched and independent.
9. **Tests** — `scripts/checks-subscriptions.ts`: **142/142 green** (registry,
   approved matrix + prices, resolution, limits, the nine-state machine
   incl. every transition, HMAC, zod + source scans for transaction
   boundaries, exact guards, FK validation, DB CHECKs, route guards, gates,
   artifact hygiene, no provider hardcoding, no secrets, no data deletion, no
   annual billing, round-3 guard/unit findings, round-4 trial/post-flight/D20
   findings, final-pass trial×payment rule + operator-instruction checks).
   `scripts/checks-subscriptions-live.ts`: **30 behavioural
   scenarios, currently all PENDING** (gated on the migration; pre-migration
   it reports PENDING and exits 0 — it never applies anything). Both wired
   into `package.json`.
10. **Docs** — `docs/SUBSCRIPTION_LIFECYCLE.md` (this report's companion) +
    this report; npm scripts `checks:subscriptions` / `checks:subscriptions:live`.

## 3. Files

**New:** `src/lib/entitlements.ts`, `src/lib/subscription.ts`,
`src/lib/payment-webhook.ts`, `src/components/subscription-panels.tsx`,
5 API routes (§2.5), `scripts/checks-subscriptions.ts`,
`scripts/checks-subscriptions-live.ts`,
`docs/migrations/PHASE_3A_SUBSCRIPTION_MIGRATION_REVIEW.sql`,
`docs/SUBSCRIPTION_LIFECYCLE.md`, this report.

**Modified:** `prisma/schema.prisma` (additive), `src/lib/admin-schemas.ts`
(3 subscription schemas), `src/lib/admin-queries.ts` (`ASubscriptionBlock`),
`src/app/api/admin/products/route.ts` + `[id]/route.ts` (gates),
`src/app/api/media/route.ts` (storage cap), `src/app/api/admin/seo/meta/route.ts`
(vendor entitlement gates), `src/components/vendor-dashboard.tsx` +
`admin-dashboard.tsx` (modules), `package.json` (2 scripts),
`scripts/verify-database.ts` (baseline note, §6).

**Untouched:** `docs/migrations/PHASE_3_SEO_MIGRATION_REVIEW.sql` (v3), all
tenant-isolation code, shop-creation paths, existing business rules.

## 4. Verification results (this build)

| Gate | Result |
|---|---|
| `npx tsc --noEmit` | ✅ clean |
| `npm run db:validate` | ✅ schema valid 🚀 |
| `npm run checks:phase0` | ✅ 19/19 |
| `npm run checks:phase2` | ✅ 99/99 |
| `npm run checks:phase3` | ✅ 108/108 |
| `npm run checks:subscriptions` | ✅ 142/142 |
| `npm run checks:subscriptions:live` | ⏳ 30 PENDING (gated on migration approval) |
| `npm run db:verify` | ✅ baseline (see §6 note) |
| `npm run build` | ✅ compiled, all 5 new routes present |
| E2E suite | ✅ **227/227 passed, 0 failed** (the 228th check is conditional on zero pending applications and correctly skipped today because your own "Gorkha Jewelers" application is pending — §6). Pages, auth matrices, shop isolation, orders, concurrency, SEO and cleanup all green against the new build. |

**Spec compliance scan (all asserted by checks):** no annual billing; no
hardcoded payment provider; no payment credential/secret values anywhere in
source; no activation from browser callbacks; no vendor-data deletion in any
subscription path; subscription restrictions ≠ tenant isolation (audit R1–R14
remains its own workstream); Phase 3 SEO migration untouched; every gate has
Super Admin bypass.

## 5. Pending: approval-gated work

1. **Review** `docs/migrations/PHASE_3A_SUBSCRIPTION_MIGRATION_REVIEW.sql`
   (v3: §0 pre-flight → Section A `BEGIN;` + exact guards → B/C seed →
   explicit `COMMIT;` → D post-flight (two-tier) → **restart the server**; never
   `prisma migrate` / `db push`).
2. **Run** `npm run checks:subscriptions:live` — the 30 behavioural scenarios:
   API authorization (401/403 matrices incl. cross-shop), one-time trial per
   shop,
   trial expiry → **FREE immediately** (no grace; entitlements + Free plan
   restored), **3 simultaneous publishes at the limit
   boundary → exactly 1 succeeds**, media 403/413 caps, manual payment verify
   idempotency, **signed duplicate webhook → periodEnd extended exactly once**,
   downgrade/cancel with full data preservation, suspend → writes blocked (403)
   → unsuspend → restored, overrides, Super Admin independence, and a
   start-vs-end database baseline restore.
3. Re-run the E2E suite post-migration (subscription panels flip from the
   readiness banner to live data).

## 6. Notes & limitations

- **Baseline drift (not corruption):** at 14:54 today a real vendor
  registered through the app (`avinash092@gmail.com` → "Gorkha Jewelers",
  application PENDING). Legitimate user data → `verify-database.ts`
  expectations updated 7/6/6 → **8/7/7** with a comment; categories 12,
  products 30, collections 4, orders 0 unchanged. Nothing was deleted.
- **Storage unit:** `media.storage_limit` is stored in **MB** (500 / 5,120 /
  20,480) under **Aurelia's binary MB convention** — 1 MB = 1,048,576 bytes,
  GB = 1024 MB (20 GB in bytes overflows the INTEGER column). The only byte
  conversion is inside `mediaStorageLimit()`; the UI displays `MB` directly.
  Quota values are unchanged.
- **Keys without a feature surface yet** are configured and displayed but
  not enforceable: landing pages, home-page sections, redirects, staff seats,
  analytics, search console, custom domain, `storefront.advanced`.
- **Deferred:** annual billing; outbound gateway initiation (the inbound
  signed-callback contract is ready and provider-agnostic).
- **Audit findings R1 (seo/meta GET cross-tenant read) and R2/R3 (draft
  application ticket reissue)** predate this spec and remain open in
  `docs/AURELIA_MULTI_TENANT_ARCHITECTURE_AUDIT.md` — out of scope here.
- Shops with no `Subscription` row stay implicitly **FREE** — no
  shop-creation code was modified.

## 7. How to run

```bash
npm run checks:subscriptions        # 142 pure unit + source checks (green now)
npm run checks:subscriptions:live   # behavioural suite — PENDING until the
                                    # artifact is applied and approved
npm run build && npm run start -p 3100
```

## 8. Change log — review corrections (v1 → v2, 2026-12-22; v2 → v3, 2026-12-23; round-4 corrections folded into v3, 2026-12-23)

Every item from your review, and where it landed:

1. **Approved plan matrix + new stable keys** — 19 keys (added
   `branches.limit`, `landingpages.limit`, `homepagesections.limit`,
   `seo.pages_limit`); `APPROVED_PLAN_MATRIX`/`APPROVED_PRICES` exported from
   `src/lib/entitlements.ts` as test literals; registry, Free defaults, seed
   (57 rows), UI and docs all carry the same numbers; **prices unchanged**
   (0 / 1,499 / 3,499 NPR). Asserted by `matrix:` checks in the unit suite.
2. **Nine-state lifecycle** — `SubscriptionStatus` enum in the exact order
   FREE…SUSPENDED; FREE documented as the implicit (never-written) state;
   7-day failed-renewal grace as an explicit GRACE_PERIOD entered only via
   `openFailedRenewalGrace()`; PAST_DUE vs GRACE_PERIOD vs EXPIRED vs
   CANCELLED vs SUSPENDED distinctions written into
   `docs/SUBSCRIPTION_LIFECYCLE.md` §3 and enforced by the state-machine
   checks (every transition asserted).
3. **Transaction boundaries** — the artifact now opens `BEGIN;` in Section A
   and closes with an explicit **`COMMIT;`** right after the seed (v1 was
   missing it); §0 pre-flight and Section D/E stay outside the transaction;
   asserted by a dedicated `artifact: transaction boundaries` check.
4. **Exact guards** — per-table column arrays (names, types, nullability,
   `timestamp(3)` precision, defaults), PKs, unique indexes, CHECK names **and
   full definitions** (v3), enum labels **and ordering**;
   FRESH/APPLIED/FOREIGN/PARTIAL classification; an existing enum on the
   fresh path is accepted only after exact definition verification; foreign
   or partial schema is rejected with `RAISE EXCEPTION`, never "adopted".
5. **FK validation by shape, not name** — every FK guard compares referenced
   table, referenced columns, `confupdtype` and `confdeltype` (e.g.
   `SubscriptionPayment_subscriptionId_fkey|Subscription|id|subscriptionId|c|n`
   — update-action first, then delete-action, per the helper's documented
   order); 8 FKs total (the new payment→subscription link included).
6. **Payment↔Subscription relationship** — assessed and implemented:
   `SubscriptionPayment.subscriptionId` (nullable, `ON DELETE SET NULL`,
   backfilled on activation) + `periodStart`/`periodEnd` snapshot columns so
   each payment records the exact billing period it covered; `shopId` kept
   for the lazy first-payment path, `planId` kept as an auditable plan
   snapshot. Billing periods are never rewritten by later plan changes.
7. **DB-level CHECK constraints** — 7 of them (artifact-only; Prisma cannot
   express them), each existence-guarded in Section B: `Plan_priceMonthly_ck`
   (`priceMonthly >= 0`), `PlanFeature_limitValue_ck` and
   `EntitlementOverride_limitValue_ck` (`limitValue IS NULL OR >= 0`),
   `SubscriptionPayment_amount_ck` (`amount >= 0`),
   `SubscriptionPayment_coversMonths_ck` (`1..12`),
   `SubscriptionPayment_period_ck` (`periodStart <= periodEnd`),
   `Subscription_graceEnd_ck` (`graceEnd` requires a `periodEnd`) — all
   asserted by the unit suite. v3 upgraded the guard from names to full
   `pg_get_constraintdef` + `convalidated` comparison.
8. **Everything updated together** — schema + artifact + registry + state
   machine + unit checks (93 → **121** in v2 → **124** in v3 → **134** after
   the round-4 corrections → **142** after the final engineering pass,
   asserting the
   exact matrix and all nine-state transitions) + live scenarios (29 →
   **30**, incl. suspend/unsuspend write blocking) + both docs + this change
   log.

### v2 → v3 (2026-12-23) — round-3 findings

Artifact + tests + docs only; **no DB change, no migration executed** (the
execution decision is still yours). All four findings plus two latent bugs
found while validating:

1. **A2 partial-enum detection (Critical)** — the classifier now has a
   dedicated branch: **0 tables ∧ exactly 1 of 2 enums → RAISE "This is NOT
   a fresh database"** before any DDL, alongside the existing (0,2) enum-only
   and generic PARTIAL/FOREIGN rejections. Only (0/0 → FRESH) and (6/2 →
   APPLIED) proceed. Verified against a live PostgreSQL 17.5 instance: all
   four states classified correctly, (0,1) and (0,2) exit 3.
2. **CHECK definition validation (High)** — `ph3a_checks(tbl)` now returns
   `name | pg_get_constraintdef | convalidated` for all 7 constraints;
   `ph3a_assert_checks()` / `ph3a_checks_ok()` compare full definitions in
   A3.5 (APPLIED guard), **B5.1** (post-ADD) and **D5** (post-flight). A
   same-named CHECK with the wrong definition or added `NOT VALID` is
   rejected, never skipped.
3. **All 8 secondary indexes verified (Medium)** — new `ph3a_idxs()` /
   `ph3a_assert_idxs()` / `ph3a_idxs_ok()` compare name, table, ordered
   columns, uniqueness, validity and `pg_get_indexdef` for every secondary
   index; enforced in **A3.7** (APPLIED guard), **B3.1** (post-create) and
   **D21** (post-flight). A same-named wrong-shape index is rejected instead
   of accepted via `IF NOT EXISTS`.
4. **Storage unit terminology** — `media.storage_limit` is **MB
   everywhere** (UI label, registry, artifact, enforcement) with one
   documented conversion (1 MB = 1,048,576 bytes, GB = 1024 MB); stray
   "MEBIBYTES" wording removed from `entitlements.ts`, `subscription.ts` and
   the artifact. **Values unchanged** (500 / 5,120 / 20,480).
5. **Two latent v2 guard bugs found by actually executing the guards** (in
   an ephemeral throwaway PostgreSQL 17.5 cluster — the project database was
   never touched):
   - `ph3a_fks` concatenated pg_catalog `"char"` action codes without a
     cast → ambiguous operator on PG17, so A1's `CREATE FUNCTION` failed;
     `confupdtype`/`confdeltype` are now cast to `::text`.
   - A3.4's expected action letters were transposed (`del|upd`) for the
     three asymmetric FKs, so the guard would have rejected its own correct
     DDL; they are now `upd|del` per the helper's documented order
     (`Subscription_planId c|r`, `SubscriptionPayment_planId c|r`,
     `SubscriptionPayment_subscriptionId c|n`), matching both the DDL and
     `prisma/schema.prisma`.
   - Also fixed: two `planId` index expectation strings were missing their
     identifier quotes in `pg_get_indexdef` output.
   - New guards sort their expected arrays with `COLLATE "C"` so order never
     depends on server collation; D5/D21 degrade to `SKIP` if run in a
     session that didn't create the helpers (Section A).
6. **Validation evidence** — helpers extracted verbatim from the artifact and
   run against the scratch cluster: positive path green (`checks_ok` +
   `idxs_ok` both true on the applied schema); negative tests all reject
   (wrong-definition CHECK, `NOT VALID` CHECK, wrong-column index, missing
   index, `indisvalid=false` index); A2 verified across all four states;
   B4 + A3.4 FK guards pass end-to-end. Suite totals after the change:
   **124/124** unit, phase0/2/3, `db:validate`, `db:verify`, `build` all
   green; live suite **30/30 PENDING** (exit 0, migration not applied).

### v3 corrections (round 4, 2026-12-23) — folded into the v3 artifact (no version bump)

Five required corrections; artifact + code + tests + docs together. **No DB
change, no migration executed, approved prices/quotas untouched:**

1. **D20 independence from Phase 3 SEO** — D20 used to assert that the
   *Phase 3 SEO* artifact's `SeoMeta` table existed: a dependency on a
   separate, unexecuted migration that silently returned no row on every
   database today (including all review databases). D20 now verifies Phase
   3A's **own six unique indexes** (name + ordered columns, `COLLATE "C"`
   ordering) and no SQL in the artifact references any Phase 3 SEO object.
   Both migrations stay independent; neither probes the other; the Phase 3
   SEO file remains untouched/unexecuted.
2. **Approved trial rules restored** — one trial **per SHOP** (the `startTrial`
   row-lock moved from the owner's `User` row to the `Shop` row; the
   owner-wide `usedElsewhere` query and `ownerId` lookups are gone from
   `subscription.ts`; the 409 message is now shop-worded), Professional
   entitlements for **exactly 14 days**, and a lapsed trial **returns to FREE
   immediately** (`nextSubscriptionState`: TRIALING → FREE, graceEnd NULL —
   no PAST_DUE, no EXPIRED) with the row moved back to the Free plan. The
   paid-renewal grace mechanism **never extends a trial**:
   `openFailedRenewalGrace()` no-ops on TRIALING and
   `openGraceForFailedRenewal()` refuses it (plus `TRIALING` added to the
   guarded `updateMany` `notIn` list). Lifecycle doc §3/§10, the panel copy
   and the live scenarios updated to match.
3. **Post-flight: first-install vs re-run** — Section D is now **two-tier**.
   Always-on rows (D1–D8, D18–D21: exact schema, FKs, CHECK definitions,
   seed *shape*, integrity, unique + secondary indexes) print explicit
   `ok`/`FAIL` on every run. First-install rows (D9–D15 approved prices /
   enabled counts / matrix values, D16–D17 "the seed created no rows")
   assert the approved seed exactly when this run classified the database
   **FRESH**; on a re-run (**APPLIED**) they print
   `ok (re-run: seed values not re-verified — plan prices/entitlements may
   have been edited by Super Admin)` instead of failing, and D16/D17 report
   that live rows may exist. The run state comes from `pg_temp.ph3a_state`,
   which is now session-persistent (the `ON COMMIT DROP` that Section C's
   `COMMIT` would have eaten is gone); Section D run in a separate session
   reports `SKIP` for the gated rows (same convention as D5/D21). Exact
   schema verification is preserved verbatim.
4. **Report v2 → v3 sync** — every stale "(v2)" artifact reference in this
   report now says v3 (the artifact itself stays **Version 3**; this
   subsection is its round-4 changelog).
5. **Storage-unit terminology** — **"Aurelia's binary MB convention"** is
   now named explicitly in the artifact (C2 unit note + changelog),
   `entitlements.ts` (`MB` + UNIT NOTE) and `subscription.ts`
   (`mediaStorageLimit()` doc): MB always means the binary megabyte
   (1 MB = 1,048,576 bytes), GB = 1024 MB. **Quota values unchanged**
   (500 / 5,120 / 20,480); no MiB/GiB relabelling.

**Tests:** unit suite **134/134** (new checks: trial→FREE state path,
TRIALING grace no-op, per-shop trial lock with no owner-wide query, D20
independence, two-tier post-flight rows + `ok (re-run: …)` counts, exact
schema rows without escape, no WHERE-style silent rows, `ph3a_state`
persistence + Section D prologue, binary-MB wording); live suite **30/30
PENDING** with scenarios 7/8 rewritten to trial → FREE. Validation of the
two-tier post-flight ran against an ephemeral scratch PostgreSQL 17.5 cluster
(the project database was never touched): FRESH run → all 21 rows `ok`
(exact assertions); APPLIED re-run after simulated Super Admin edits (growth
price 1,499 → 1,599, published cap 250 → 300, one live `Subscription` row) →
exit 0, D9–D17 `ok (re-run: …)`, D1–D8/D18–D21 still enforced; dropping
`Plan_code_key` → the APPLIED guard rejects the run; Section D alone in a
separate session → the 11 gated rows `SKIP`, always-on rows still checked.
Executing Section D end-to-end also caught and fixed unquoted camelCase
column references (`priceMonthly`, `sortOrder`, `planId`, `shopId`) in the
D-rows that PostgreSQL rejects at plan time.

### Final engineering closeout pass (2026-12-24) — still Version 3, still not executed

Four corrections, no schema change, no new version number, no approved value
touched:

1. **Trial expiry × pending payment — now an explicit, tested rule (code +
   docs + tests).** The lifecycle doc claimed `TRIALING → PENDING` on payment
   submission; the service deliberately never did that, and doing it would be
   **wrong**: a lapsed trial sitting in `PENDING` falls into the paid-renewal
   grace window (`PAST_DUE`, `graceEnd = trialEnd + 7d`) and would hand out
   seven extra days of Professional entitlements — violating "exactly 14 days"
   and "never paid-renewal grace". The rule is now deterministic and
   implemented:
   - `submitManualPayment()` applies the lifecycle clock **first** (so a
     trial that already expired resolves to `FREE` + Free plan before any
     decision) and then refuses to write `PENDING` over a `TRIALING` row — the
     pending `SubscriptionPayment` row IS the record; the Subscription status
     never moves.
   - `getEffectiveSubscription()` shares the extracted
     `applyLifecycleClock()` helper (guarded `where: { id, status }` write, one
     `system` event) and **re-reads the row whenever it loses the write race**,
     so a read racing a payment never reports a status or plan the database no
     longer has.
   - New pure helper `paidPeriodFor(previousEnd, now, coversMonths)` computes
     the EXACT period a payment buys (`[currentEnd, +30d]` while a period or
     trial is still live; `[now, +30d]` otherwise) and now feeds the
     `SubscriptionPayment.periodStart/periodEnd` snapshot — the snapshot is
     the period the money covered, not the shop's whole billing history.
   - `docs/SUBSCRIPTION_LIFECYCLE.md` corrected (mermaid `TRIALING --> TRIALING:
     payment submitted`, §5.1 five-case rule) and the artifact's changelog
     records it (item 7).
   - **6 new checks** (`trial×payment 1–5` + a doc-consistency check) assert
     all five scenarios: verify before expiry, pending at expiry, verify after
     expiry, reject after expiry, duplicate verification + concurrent
     expiry/payment.
2. **Operator instructions (§3) — conflicting `--single-transaction` advice
   removed.** The artifact owns its own `BEGIN;` (Section A) and `COMMIT;`
   (end of Section C); wrapping it in psql's `--single-transaction` would add a
   second transaction, report "already a transaction in progress", and issue
   its own COMMIT **before** Section D — which must stay outside the
   transaction. The header now states the ownership explicitly and gives the
   **exact three commands** (pre-flight / migration / post-flight), each
   `psql -v ON_ERROR_STOP=1`, using `docs/migrations/ph3a-slice.awk` (ships
   beside the artifact) to slice Sections 0, A–C and D at their banners; a
   one-session variant is documented too. An error still aborts Sections A–C as
   one unit (server rolls back on abort), so a partially committed schema is
   impossible; rollback stays commented and inert. **2 new checks** assert the
   command set (4 commands, all with `ON_ERROR_STOP=1`, none with
   `--single-transaction`, never slicing Section E).
3. **Check harness hardened.** The new header *quotes* section names
   (`-v b="SECTION E"`), which would have hijacked raw `indexOf('SECTION E')`
   slicing in three existing checks — they now anchor on real banners
   (`\n * SECTION X `), keeping their original meaning.
4. **No approved value moved:** matrix, prices (0 / 1,499 / 3,499 NPR), 19 × 3
   = 57 rows, quotas, limits and all nine states unchanged; Phase 3 SEO
   artifact untouched; tenant-isolation findings R1–R14 remain disclosed, not
   resolved.

**Tests:** unit suite **142/142** (the 8 new checks above); live suite **30/30
PENDING** (gated on migration approval, unchanged); `tsc` clean; `db:validate`
🚀; `checks:phase0/2/3` exit 0; `build` green; `db-unchanged-probe` reports
`unchanged: true`. The three-command pre-flight/migration/post-flight flow was
exercised on an ephemeral scratch PostgreSQL 17 cluster (fresh apply → all rows
`ok`, APPLIED re-run → exit 0, negative guard → rejected, split-session
post-flight → gated rows `SKIP`); **the project database was never touched and
no migration was executed against it.**
