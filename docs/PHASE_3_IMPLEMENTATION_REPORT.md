# Phase 3 Implementation Report — Full SEO Management

**Project:** Aurelia Marketplace (`D:\Projects\Aurelia-marketplace`)
**Date:** 2026-12-20
**Authority:** Plan Revision 4 (+ Corrections 1–6), full written implementation authorization
**Status:** ✅ Code, tests and docs complete · ⛔ **Database migration NOT executed** — artifact delivered for review only

---

## A. What was delivered

### A1. SEO core (`src/lib/seo.ts`, pure, unit-tested)
- `resolveSeo()` with **field-by-field precedence**: `SeoMeta` override → auto entity values → `seo:global` → layout defaults. Invalid stored values (e.g. a bad canonical) fall through to the next layer instead of being dropped.
- Title composition `<title>…<separator><siteName>` via `title.absolute`; empty page title falls back to the complete `defaultTitle`; no duplicate site-name suffix.
- `validateCanonical()`: leading `/` required, `//` rejected, credentials/fragments/whitespace rejected, production HTTPS enforced (localhost dev exempt), **cross-host = warning, not error**.
- `parseRobots`/`formatRobots` (exactly `index,follow` | `noindex,follow` | `noindex,nofollow`, plus `none`), `isPrivatePath()` (6 hardcoded routes), `isSeoKey`/`parseSeoKey` (allowlisted key shapes).
- `jewelleryIndexing()` — the exact `/jewellery` parameter matrix: none → index+self+sitemap; `?q=`/`?sort=` → `noindex,follow` + **no canonical** + no sitemap; valid `?collection=` → index + collection canonical + sitemap; collection+q/sort → `noindex,follow` + no canonical; unknown → 404; empty → treated as absent; existing-but-empty collection → 404.
- `matchCollection()` — the single shared collection predicate (brilliant = diamond stone regex, bridal = `'Bridal Edit'`) used by page rendering, `generateMetadata`, sitemap eligibility and collection links.
- Structured-data builders: `organizationJsonLd` (identity only — **never** `aggregateRating`, self-serving rule), `websiteJsonLd`, `breadcrumbJsonLd` (absolute `item`, current item without `item`), `itemListJsonLd` (absolute URLs + positions).

### A2. Storage layer (`src/lib/seo-store.ts`, server-only)
- `seoFlags()` — one memoized `information_schema` probe per process: SeoMeta existence **and** per-table timestamp stamps (`updatedAt` else `createdAt` else none). Sample mode → flags off.
- `getGlobalSeo()` — `seo:global` SiteContent read with per-field defensive re-validation (a hand-edited row can never break rendering), cached 60 s on the `catalog` tag.
- `getSeoOverride()`/`listSeoOverrides()` — SeoMeta reads gated behind `flags.seoMeta` (empty/fallback before the migration).
- `seoPage()` — one call assembling metadata + global config + absolute base for a page's JSON-LD.
- `entityLastmods()` — truthful sitemap dates built **only** from columns that actually exist in the live schema; on failure the maps stay empty and the date is omitted. `new Date()` is forbidden (source-scanned).

### A3. API + auth
- `PUT/GET /api/admin/seo/global` — ADMIN only, Phase 2 media-reference lock, SiteContent upsert, `publish()`.
- `PUT/GET /api/admin/seo/meta` — one override per key with strict **validation order**: zod parse → key allowlist → server-side auth scope (static/category/collection = ADMIN; `shop:`/`product:` slug→id resolved then `canManageShop()`) → canonical validation (**422 even pre-migration**) → storage readiness (**503 until the migration is applied**). `clear: true` deletes the row. GET reports `{ ready, overrides }`.

### A4. Admin/vendor UI
- `SeoPanel` + `SeoGlobalForm` + `SeoOverrideForm` in `admin-panels.tsx`: live preview, `(n/max)` character counters, fallback badges ("falls back to …"), stored-override table, migration-readiness banner.
- Admin dashboard module `SEO Management` **enabled** (no longer `soon: true`); vendor dashboard gained a scoped **Shop SEO** module (own shop only, no categories/collections).
- `loadAdminData()` populates `seo: { ready, global, overrides }` — and for vendors the override rows are **filtered server-side** to their own shops + selected-shop products (same rule as every other vendor list; the panel's client-side filter is defence in depth only).

### A5. Storefront metadata + JSON-LD
- Every public page builds metadata through `seoPage()`; layout `generateMetadata` reads `seo:global` (metadataBase, template, siteName). OG/twitter tags are emitted only when input exists — baseline `<head>` stays byte-identical when nothing is configured.
- New `robots: { index: false }` layouts for `/cart`, `/checkout`, `/account`; `register-shop` gets a real title/canonical; `/login`, `/admin`, `/vendor` already noindex.
- JSON-LD: Organization + WebSite on `/` only (no review aggregates), BreadcrumbList (absolute) on entity pages, Product/Offer genuine-only with **`brand` removed and no invented GTIN/MPN/ProductGroup**, JewelryStore on shop pages (real data only), ItemList on `/jewellery`, `/categories`, `/shops`, `/collections` (+ category pages).

### A6. Ratings — genuine only, 4 attachment points
- One shared grouped `getRealRatingsRaw()` (two `groupBy` calls) invoked inside `listProductsRaw`, `getProductRaw`, `listShopsRaw`, `getShopRaw`; sample mode → `null`; seeded `rating`/`reviewCount` never surface on any of the 5 public surfaces; `sort=rating` and directory rating filter are null-safe with unrated last; `Stars` renders nothing for `null`; JSON-LD `aggregateRating` only behind a `genuine` guard; `prisma/seed.ts` no longer writes meaningful ratings.

### A7. Sitemap / robots
- `sitemap.ts` rewritten: static entries carry **no** `lastModified` (nothing truthful to report), entity entries carry real DB timestamps (`updatedAt` post-migration, else `createdAt`), only **eligible** collection landings (exists + ≥1 matching visible product) are listed, `?q=`/`?sort=` variants absent, no `new Date()` anywhere (source-scanned).
- `robots.ts` **byte-identical** to Phase 2 (unit + E2E line-by-line check).

### A8. Cache invalidation contract (`src/lib/cache-invalidation.ts`)
- `invalidateCatalog()` / `invalidateReviewDerived()` → `revalidateTag('catalog')`, with the standing contract documented in the module header.
- Source-scan enforcement: `revalidateTag('catalog')` exists in exactly 4 allowlisted files (`admin-api.ts` publish, `cache-invalidation.ts`, both orders routes); every file writing Review rows imports the contract (`products/[id]/route.ts` DELETE added).
- **15-second invalidation regression (E2E, no 70 s waits):** a real rating appears on the public product page **2.3 s** after `publish()` and disappears **2.2 s** after removal.

---

## B. Files

**Created (12):**
| File | Purpose |
|---|---|
| `src/lib/seo.ts` | Pure SEO core (resolver, validation, matrix, predicate, JSON-LD builders) |
| `src/lib/seo-store.ts` | Capability probe, cached reads, `seoPage`, `entityLastmods` |
| `src/lib/cache-invalidation.ts` | Standing `catalog`-tag invalidation contract |
| `src/app/api/admin/seo/global/route.ts` | `seo:global` write/read (ADMIN) |
| `src/app/api/admin/seo/meta/route.ts` | SeoMeta override write/read (scoped) |
| `src/app/cart/layout.tsx`, `checkout/layout.tsx`, `account/layout.tsx` | Static `noindex` for private routes |
| `src/app/register-shop/layout.tsx` | Real metadata for the registration page |
| `scripts/checks-phase3.ts` | 108 unit/source checks (`checks:phase3`) |
| `docs/migrations/PHASE_3_SEO_MIGRATION_REVIEW.sql` | Migration artifact — **NOT executed** |
| `docs/PHASE_3_IMPLEMENTATION_REPORT.md` | This report |

**Modified (33):** `prisma/schema.prisma` (SeoMeta model), `prisma/seed.ts`, `package.json` (`checks:phase3`), `src/lib/{admin-schemas,admin-queries,queries,data}.ts`, `src/components/{admin-panels,admin-dashboard,vendor-dashboard,ui,product-card,product-view,shop-card,catalogue,shop-directory}.tsx`, all public pages (`layout.tsx`, home, `about`, `categories`, `collections`, `shops`, `shops/[slug]`, `jewellery`, `jewellery/[category]`, `products/[slug]`, `register-shop/page.tsx`), `src/app/sitemap.ts`, `src/app/api/admin/products/[id]/route.ts` (DELETE invalidation), `AURELIA_DEVELOPMENT_PLAN.md`.
`src/app/robots.ts` intentionally **unchanged** (byte-identity).

---

## C. Verification

| Gate | Result |
|---|---|
| `npx tsc --noEmit` | ✅ 0 errors |
| `npm run build` | ✅ clean (final code) |
| `npm run checks:phase0` | ✅ 19/19 |
| `npm run checks:phase2` | ✅ 99/99 |
| `npm run checks:phase3` | ✅ 108/108 (resolver precedence, canonical rules, matrix, predicate, JSON-LD rules, zod schemas, robots byte-identity, sitemap truthfulness, allowlist scans, private noindex, schema/migration shape) |
| E2E `run.ps1` (HTTP/SSR, production build) | ✅ **228/228** (three consecutive green runs on production builds) — incl. **50 new Phase 3 checks + 2 `?m=seo` deep-links**: robots byte-identity, sitemap dates/eligibility, full `/jewellery` matrix, 4 private noindex routes, JSON-LD rules on 6 surfaces, admin/vendor `?m=seo` deep-links, panel strings, SEO API auth/validation/503 order, seo:global round-trip (panel + `<title>`), 15 s invalidation regression both directions, cleanup to baseline |
| `npm run db:verify` (read-only) | ✅ baseline intact (see C1) |
| Secret scan | ✅ no secrets in any created/modified file |

### C1. Database state (verified, untouched by Phase 3)
Baseline exact after tests: users 7 · vendorUsers 6 · shops 6 · categories 12 · products 30 · collections 4 · orders 0 · mediaAssets 0 · **SiteContent 0 · reviews 0**. E2E temp data (1 review, 1 `seo:global` row, orders, accounts) created and removed within the run; `SeoMeta` never written (table absent; PUT answers 503 by design).

### C2. Browser verification
Playwright is available in this workspace (used for the Phase 1 browser pass), but Phase 3's observable behavior is entirely `<head>`/SSR/JSON-LD markup and admin form SSR strings — all asserted directly over HTTP against the production build (the same bytes a browser receives). No client-side JS affects SEO output; a click-through browser pass would add no assertion that the HTTP suite does not already make.

---

## D. Migration artifact — NOT EXECUTED

**Path:** `docs/migrations/PHASE_3_SEO_MIGRATION_REVIEW.sql`
**Status:** ⛔ **Never executed.** No `migrate deploy/dev`, `db push`, or manual SQL was run against the configured database at any point in Phase 3 (only read-only `information_schema` probes). The artifact has been through **two user review rounds**; corrections are applied in **version 3** (round-2 findings in the first block below, round-3 findings in the second) — review is still **not** approval to execute.

**Contents:**
1. §0 read-only pre-flight (runs cleanly pre-migration: `to_regclass`/`information_schema` only — no query references the absent `SeoMeta` table).
2. §A0 **precondition guards** — a `DO` block that `RAISE EXCEPTION`s (aborting the transaction) on unexpected existing tables/columns: foreign `SeoMeta` shape/types/PK, `Product`/`Shop.updatedAt` in the wrong form, missing `Product`/`Shop.createdAt` backfill source, or a **NOT NULL** `updatedAt` on Category/Collection/SiteContent (fabricated dates). A correctly applied schema is recognized → DDL no-ops → re-run safe.
3. §A `SeoMeta` table DDL (PK `key`, 7 nullable override columns, `createdAt`/`updatedAt`).
4. §B `updatedAt` columns: **Product/Shop** added → backfilled from `createdAt` → `SET NOT NULL`; **Category/Collection/SiteContent** added **nullable with no backfill** (see E1) — enforced by §A0 and re-verified by §D3/D4.
5. §C **Prisma schema reconciliation**: focused diff for Product/Shop/Category/Collection/SiteContent, exact final `SeoMeta`/`SiteContent` models verbatim, and a field-by-field SQL ↔ Prisma verification table (types/nullability/defaults/`@updatedAt`). Validated with `npm run db:validate` (the dotenv-loading wrapper — a bare `npx prisma validate` fails on missing `DATABASE_URL`; Prisma 6.19.3, incl. optional `@updatedAt`) on both the live schema and a patched §C copy + `npx prisma generate` step.
6. §D post-flight read-only verification (column shapes, backfill truthfulness `updatedAt = createdAt`, zero fabricated dates, empty `SeoMeta`).
7. §E **rollback with mandatory export/backup**: explicit `!! PERMANENT DATA LOSS !!` warning — dropping `SeoMeta` destroys every override saved after migration with no undo; a three-step export (`pg_dump --data-only` / `\copy` CSV / `jsonb_agg` JSON) plus a full DB backup must be completed and retained **before** any rollback statement runs once the feature has been used.
8. Apply procedure: backup → §0 → §A0+A+B in one transaction → schema patch + generate → §D → **restart the server** so `seoFlags()` re-probes.

**Pre-migration behavior (deliberate, tested):** the app runs identically — SeoMeta reads return null/empty, SeoMeta PUT answers 503 *after* validation/auth (422s still precise), sitemap uses `createdAt` where it exists, and SeoMeta-dependent E2E assertions are documented as migration-dependent.

**Review round-2 corrections (all six findings addressed in artifact version 2, 2026-12-20):**

1. **Pre-flight robustness (finding 1):** §A0 is now an explicit `DO` guard block that `RAISE EXCEPTION`s, aborting the whole transaction, instead of the old "silently skip" wording — on: a foreign `SeoMeta` column set/types/nullability/defaults or missing PK on `key`; `Product`/`Shop.updatedAt` present but not `TIMESTAMP(3) NOT NULL` default-less; missing `Product`/`Shop.createdAt` backfill source; `Category`/`Collection`/`SiteContent.updatedAt` present but **not NULLable** (a NOT NULL there would mean fabricated historical dates). `BEGIN` now opens the transaction **before** §A0 so guards and DDL commit/abort together, and the column-set comparison is collation-independent (COUNT + membership — a naive `ORDER BY`-concatenated string would false-abort under C vs en_US.UTF-8 collations). A correctly applied schema is recognized → DDL no-ops → re-run safe.
2. **Pre-flight query (finding 2):** §0 contains no statement that can fail pre-migration — `to_regclass('public."SeoMeta"')` returns NULL for the absent table, everything else reads `information_schema` or pre-existing tables (`Product`/`Shop`/`Category`/`Collection`/`SiteContent`, all present). Verified statically statement-by-statement; the expected pre-migration state (SeoMeta absent, `createdAt` only on Product/Shop, no `updatedAt` anywhere) is independently re-confirmed by the green `checks:phase3` probes run after this revision. Per instruction, none of the artifact's SQL was executed.
3. **Rollback warning (finding 3):** §E now leads with `!! PERMANENT DATA LOSS !!` — dropping `SeoMeta` destroys every override saved after migration with **no undo** — plus a mandatory three-step export/backup (`pg_dump --data-only`, `\copy` CSV, or `jsonb_agg` JSON, **and** a full DB backup) that must be completed and retained **before** any rollback statement runs once the feature has been used.
4. **Prisma reconciliation (finding 4):** new §C gives the focused diff for Product/Shop/Category/Collection/SiteContent, the exact final `SeoMeta`/`SiteContent` models verbatim, and a field-by-field SQL ↔ Prisma verification table (types, nullability, defaults, `@updatedAt` semantics). Both the live schema and a patched copy containing exactly §C's final state pass validation.
5. **Backfill safety (finding 5):** restated in the header and enforced by §A0 guards + post-flight §D3 (Product/Shop `updatedAt = createdAt` for every row, expected 0 mismatches) and §D4 (dated-row count on Category/Collection/SiteContent expected 0 immediately after application). Product/Shop backfill from `createdAt` only; Category/Collection/SiteContent nullable, **no fabricated timestamps**.
6. **Verification (finding 6):** after the corrections — `db:validate` (live schema + patched §C copy, exit 0), `tsc` 0, checks 19/99/108 all green, `db:verify` baseline exact. **No SQL executed, no `prisma migrate`/`db push`, no DB writes.**

**Review round-3 corrections (findings 7-9, artifact version 3, 2026-12-20):**

7. **Timestamp precision (finding 7):** every guard predicate that expects `TIMESTAMP(3)` now also requires `datetime_precision = 3` — SeoMeta `createdAt`/`updatedAt` (§A0.1), `Product`/`Shop.updatedAt` (§A0.2), `Category`/`Collection`/`SiteContent.updatedAt` (§A0.3). A stray `TIMESTAMP(6)`/`TIMESTAMP(0)` now stops the migration instead of passing on `data_type` alone; §0.2 pre-flight also displays `datetime_precision` so the operator can see it.
8. **Exact primary key (finding 8):** §A0.1 now counts primary-key columns and requires **exactly one**, named `key` (`pk_total = 1 AND pk_key = 1`, with `kcu.table_name = 'SeoMeta'` scoped) — a composite PK such as `(key, createdAt)`, or a PK on any other column, raises and aborts.
9. **Rollback export (finding 9):** §E step 1 now prefers client-side `pg_dump` / psql `\copy` (writes where you can read it) and explicitly warns that plain `COPY ... TO 'file'` targets the **database server's** filesystem — typically not writable, not visible, or not retrievable on managed hosts (Supabase/Neon/RDS/…). The JSON-snapshot alternative was rewritten as a client-side `\copy (...) TO '...'`.

Round-3 verification: the safe battery re-run green (`db:validate` on the live schema **and** a patched §C copy, `tsc` 0, checks 19/99/108, `db:verify` baseline exact); guard predicates cross-checked field-by-field against the §A/§C expected definitions (types, precision, nullability, defaults, exact PK). No artifact SQL was executed, no `prisma migrate`/`db push`, no DB writes.

---

## E. Decisions & deviations (found during implementation)

1. **Category and Collection have no `createdAt` at all** (live schema + `schema.prisma` confirmed by read-only probes) — the plan's "backfill `updatedAt` from `createdAt` for Product/Shop/Category/Collection" is impossible for those two tables. Backfilling with `now()` would fabricate a creation date, violating the truthful-lastmod rule. **Resolution:** Product/Shop get truthful backfills; Category/Collection get nullable `updatedAt` with **no backfill** (existing rows stay `NULL` = "date unknown" → sitemap omits `lastmod`; future writes get real dates). Documented prominently in the artifact header.
2. **Capability probe is per-table** (`stamps: table → updatedAt|createdAt|none`), not a single boolean: the live schema is uneven and a whole-table UNION previously failed silently, losing even Product/Shop dates. Fixed and regression-tested (36 truthful `lastmod` entries now emitted; categories correctly omitted pre-migration).
3. **One `seo:global` SiteContent key** instead of the plan's example per-page keys (`seo:home`, `seo:jewellery`, …): per-page/per-entity overrides are exactly what `SeoMeta` keys model; duplicating them in SiteContent would create two competing stores. Plan §5 text updated accordingly.
4. **Icons/assets (favicon, apple-icon, icon.svg, manifest) were not shipped** — no icon files existed in the baseline and inventing brand assets was out of this delivery; listed as an open checkbox in plan §5.
5. **E2E invalidation trigger is the `seo:global` save** (same `revalidateTag('catalog')` call the review contract makes): no public review-submission API exists yet (deferred to a later phase), so a temp Review row + `publish()` exercises the identical invalidation path end-to-end.
6. **No new dependencies** (plan §9.4 updated).

---

## F. Known limitations / deferred

- **SeoMeta persistence is not DB-verifiable until the migration is applied** (503 by design); the admin save round-trip, sitemap `updatedAt` lastmod path, and post-migration E2E flips (503→200) become live only after §D's procedure.
- Category/Collection `lastmod` stays absent until the migration + a real edit writes a date (truthful omission, not a bug).
- Deferred per plan: Merchant Center feed, GTIN/MPN/condition, structured hours, collection landing URL redesign, review submission UI, server-side pagination, GSC/Merchant setup, AI SEO (Phase 4).
- No git repository exists — all changes are uncommitted working-tree state.

---

## G. Next steps / approval asks

1. **Review rounds complete; execution still requires separate explicit approval.** The user reviewed `docs/migrations/PHASE_3_SEO_MIGRATION_REVIEW.sql` twice: round 1 returned six findings (pre-flight guards, pre-flight query safety, rollback data-loss warning, Prisma reconciliation, backfill safety, re-verification) → artifact version 2; round 2 returned three more (timestamp precision, exact single-column PK, client-side rollback export) → artifact **version 3**. All nine are addressed and re-verified read-only — Phase 3 did **not** and will **not** execute it. Approve execution separately when ready.
2. After execution: apply the companion schema patch → `npx prisma generate` → **restart the Next server** → re-run `checks:phase0/2/3` + E2E (SeoMeta PUT flips 503→200; override round-trip becomes assertable) → run the artifact's post-flight queries.
3. Optional follow-ups: icon/manifest assets (plan §5 open checkbox), browser click-through pass for the SEO forms if desired.
