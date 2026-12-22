# Aurelia — Development Plan

Master plan for the Aurelia multi-vendor jewellery marketplace (`D:\Projects\Aurelia-marketplace`).
**Created:** 2026-12-14 · **Status legend:** ⬜ not started · 🟦 in progress · ✅ complete · ⏸ deferred

> Update this file at the end of every phase (and after any material change).
> Never write credentials, API keys or connection strings into this file.

---

## 0. Ground rules (client-approved constraints)

1. **Preserve the stack:** Next.js 15 App Router, React 19, TypeScript, Tailwind, Prisma 6, PostgreSQL (Supabase), custom auth (`guard()` / `canManageShop()` / `requireStaff()`). No framework, ORM or auth-provider swaps.
2. **No fake functionality:** every feature needs UI + backend + validation + auth + loading/empty/error states. No fabricated scores, stats or analytics. Never label uncollected COD / bank-transfer order value as revenue (GMV ≠ collected).
3. **Incremental workflow:** inspect → plan → implement → test → `npx tsc --noEmit` → `npm run build` → summarize → update this file.
4. **Database safety:** versioned migrations only (`prisma/migrations`); no reset / drop / force-reset / destructive migrations; no altering existing production rows outside agreed seed/test cleanup. Schema changes must be listed in §9.1 before being applied.
5. **Deferred until Phase 6:** customer accounts, wishlists, addresses, payment gateways (eSewa/Khalti/Stripe), refunds, settlements, commission, subscriptions. No fake payment data in dashboards.
6. **Security first (Phase 0 precedes all dashboard work):** order-lookup PII protection (entropy **and** a knowledge-factor checkout email — *not* OTP verification until Phase 6; responses carry tracking data only), rate limiting on login + order lookup, JSON-LD XSS escaping, dedicated `SESSION_SECRET` **enforced in production (no fallback)**, production sample-data fallback disabled, honest review content, working shop-application intake → approval workflow, atomic/idempotent order cancellation.
7. **Access control:** preserve all existing boundaries — `guard('ADMIN')` for admin-only, `guard()` + `canManageShop()` for shop-scoped, vendor data always filtered by `s.shopIds`, public reads limited to `APPROVED` shops / `published` products.
8. **AI rules (Phase 4+):** raw provider API keys live only in server-side environment variables — **never** in `SiteContent` JSON, never in client bundles, never logged. AI-generated content is saved as **draft** and requires explicit admin/vendor approval before publication. No invented SEO scores — either real generated content or an honest "not configured" state.
9. **Dependencies:** do not install packages unless a phase explicitly lists them below.
10. **Testing:** a phase is complete only when functionality, persistence, authorization and tests are verified (see per-phase acceptance tests). Stop after each phase for client review.

---

## 1. Phase sequence overview

| # | Phase | Goal | Status |
|---|-------|------|--------|
| 0 | Security & data integrity fixes | Close PII/brute-force/XSS/config risks; fix sample-data & review honesty; repair shop-application workflow | ✅ complete (2026-12-15) |
| 1 | Super Admin & Vendor dashboard restructuring + accurate analytics | Grouped nav, URL-addressable modules, DB-aggregated metrics, GMV vs collected, multi-shop selector with full scoping | ⬜ |
| 2 | CMS & media management | Real file uploads + storage, media library, CMS pages, fix register-shop file handling | ⬜ |
| 3 | Complete SEO management | Per-entity meta editing, icons, cards, JSON-LD hardening, sitemap accuracy, admin SEO module | ✅ complete (2026-12-20, migration pending) |
| 4 | AI SEO for Admin & Vendor | Provider-agnostic AI service (server-side secrets), draft→approve→publish workflow, usage log | ⬜ |
| 5 | Marketplace operations | Reports, banners, promotions, staff, reviews wiring, platform settings | ⬜ |
| 6 | Customer accounts & payment integration | CUSTOMER auth, wishlist/address/order history, eSewa/Khalti/Stripe, refunds, commission (deferred) | ⏸ |

**Dependency chain:** 0 → 1 → 2 → 3 → 4 → 5 → 6. Phase 0 is a hard gate for Phase 1 (client requirement). Phases 3 and 4 depend on Phase 2 only for media pickers (OG images); they can start after Phase 1 if re-sequenced by the client.

---

## 2. Phase 0 — Security & data integrity ✅ (complete 2026-12-15)

*No schema changes, no new dependencies, no payment code.*

### 2.1 Order reference entropy + knowledge-factor email match (PII)
**Problem:** order references are `AUR-` + 8 hex chars (32 bits, `api/orders/route.ts:27`) and unlock full customer PII (name/phone/address) via `GET /api/orders?numbers=` and allow **cancellation** via `DELETE /api/orders/[number]` with no other proof.

**Tasks:**
- [x] Generate references with `randomBytes(8)` → `AUR-` + 16 hex chars (64 bits). Shared regex constant `ORDER_NUMBER_RE` exported from `src/lib/orders.ts`, used by both order routes. *(DB currently has 0 orders — no data migration.)*
- [x] `GET /api/orders`: require an `email` query parameter (validated email format → else 422). Return only orders whose `address.email` matches case-insensitively. Unknown number + wrong email are indistinguishable (both → empty array). Absent email → 422 with a clear message.
- [x] `DELETE /api/orders/[number]`: require `?email=` with the same match rule; mismatch → 404 (identical to unknown number, no existence oracle). Mismatched requests must not cancel or return any order data.
- [x] `src/app/account/page.tsx`: status sync groups stored orders by `customer.email` and requests each group with its email; cancel sends the order's email. Sync results are **tracking-only**, so locally stored customer details are re-attached to each synced order (they are what future lookups/cancels are keyed by).
- [x] Checkout confirmation already displays the reference — no change (`checkout/page.tsx:47`).
- [x] **PII minimisation (review correction P0.2):** guest lookup (`GET`) and cancellation (`DELETE`) responses use the new `toPublicOrder()` — reference, status, line items (product/shop, size, qty, price), total, payment method, timestamp **only**. No name, phone, email, address or city leaves the server on these routes. `POST /api/orders` still echoes the submitter their own details for the confirmation screen; admin/vendor views are unchanged and stay behind `guard('ADMIN')`/`canManageShop()`. The email match is documented in code as a **knowledge match, not email verification** (no OTP/link is sent until Phase 6).
- [x] **Atomic, idempotent cancellation (review correction P0.3):** the eligible→`CANCELLED` transition is claimed with a conditional `updateMany({ where: { id, status: { in: ['PENDING','CONFIRMED'] } }, data: { status: 'CANCELLED' } })` inside `db.$transaction`; stock is restored **only when `claimed.count === 1`**; order items are cancelled in the same transaction; a second/concurrent request sees `count === 0` → **409**, no stock change. Pre-transaction read is now only for auth (email match) — eligibility is enforced atomically at the row level.

**Files:** `src/app/api/orders/route.ts`, `src/app/api/orders/[number]/route.ts`, `src/lib/orders.ts`, `src/app/account/page.tsx`.
**Security note:** entropy removes brute force; the checkout email is a **knowledge factor** the customer already knows (collected at checkout, `orderInputSchema.customer.email`) — it is *not* email verification, and nothing is sent to the customer until the Phase 6 notifications work. Rate limiting (2.2) adds defense in depth, and responses carry tracking data only (no PII).

**Acceptance tests:**
1. New order number matches `^AUR-[0-9A-F]{16}$`; response/lookup/cancel flows use it.
2. `GET /api/orders?numbers=X` (no email) → 422. With wrong email → `[]`. With correct email → the order's **tracking data only** (asserted: no `customer`/`phone`/`email`/`address` keys anywhere in the raw body).
3. `DELETE` with wrong email → 404 and order status/stock unchanged; with correct email → cancelled + stock restored.
4. **Two concurrent `DELETE`s** against the same order → exactly one 200 and one 409, stock restored exactly once; a **repeated** cancel after success → 409 with stock unchanged; cancelled order remains trackable with status `Cancelled`.
5. Account page sync/cancel still work (customer details preserved locally through tracking-only sync).

### 2.2 Rate limiting (login + order lookup)
**Problem:** no throttling anywhere (brute force on `/api/auth/login`; enumeration on order lookup/cancel).

**Tasks:**
- [x] New `src/lib/rate-limit.ts`: in-memory **fixed-window** limiter (Map; expired buckets pruned when the map exceeds 5,000 entries), zero dependencies. API: `rateLimit(key, limit, windowMs) → { ok, retryAfter }`, plus `clientIp(req)` helper (x-forwarded-for first hop → x-real-ip → `local`). *(Review correction P0.4: the original "sliding-window" wording was wrong — a bucket resets `windowMs` after its first hit, so a burst can straddle a boundary; corrected here and in code comments.)*
- [x] `/api/auth/login`: per-IP **20 attempts / 5 min**, per-email **5 attempts / 15 min**; successful login clears the email bucket; 429 + `Retry-After` header + `{ error }` body (login form already renders `j.error`).
- [x] `GET /api/orders` and `DELETE /api/orders/[number]`: per-IP **10 requests / minute** each → 429.
- [x] **Single-instance scope documented explicitly** (code + this plan): the store lives in one Node process — correct for the current single `next start` deployment; on serverless/multi-instance each instance keeps its own buckets (limits multiply, cold starts wipe them), so a shared store (e.g. Upstash) is required before any scale-out. No new dependency added.
- [x] **X-Forwarded-For verified against the actual deployment (review P0.4):** the app runs as a direct `next start` process (no reverse proxy in front today), so ordinary local requests carry no proxy header and share the `local` bucket; `X-Real-IP` is honoured if a proxy sets it. Behind Vercel/platform proxies the first XFF hop is platform-overwritten and trustworthy. The header is trusted first-hop only — if the Node process were ever exposed directly, a client could spoof it to evade *per-IP* limits (the per-email login limit is unaffected). Unit-checked: first XFF hop wins, then `X-Real-IP`, then `local`.

**Files:** `src/lib/rate-limit.ts` (new), `src/app/api/auth/login/route.ts`, `src/app/api/orders/route.ts`, `src/app/api/orders/[number]/route.ts`.

**Acceptance tests:**
1. 6 rapid failed logins with one email → 6th returns 429 with `Retry-After`; other emails still succeed.
2. 11 rapid order lookups from one IP → 11th returns 429; window expiry verified by unit test with a short window.
3. E2E suite still passes (its login/lookup volume stays under the limits).

### 2.3 JSON-LD XSS
**Problem:** `JsonLd` serializes with `JSON.stringify` and injects via `dangerouslySetInnerHTML` without escaping `<` (`src/components/ui.tsx:54-56`), so a vendor-supplied name containing `</script>` can break out of the script tag on public pages.

**Tasks:**
- [x] New `src/lib/jsonld.ts` with `jsonLdHtml(data)` = `JSON.stringify(data).replace(/</g, '\\u003c')`.
- [x] `JsonLd` component uses it.

**Files:** `src/lib/jsonld.ts` (new), `src/components/ui.tsx`.
**Acceptance tests:** unit test — payload `</script><img src=x onerror=alert(1)>` produces no raw `</script>`; product page still emits a valid `<script type="application/ld+json">` block.

### 2.4 Dedicated `SESSION_SECRET` (production-enforced)
**Problem:** `.env.local` had no `SESSION_SECRET`; auth silently derived one from `DATABASE_URL` (`src/lib/auth.ts`).

**Tasks:**
- [x] Generate a 32-byte base64url secret into `.env.local` (never printed/committed).
- [x] **Review correction P0.1:** new `src/lib/session-secret.ts` with `resolveSessionSecret(env)` — in **production**, a missing or too-short (< 16 chars) `SESSION_SECRET` **throws a clear configuration error**; the `DATABASE_URL`-derived fallback was **removed from production entirely**. The derived fallback exists only behind the `NODE_ENV !== 'production'` guard (development convenience, one-time warning).
- [x] `src/lib/auth.ts` delegates every key derivation to `resolveSessionSecret()` (no inline fallback left).
- [x] `.env.example`: documents production enforcement (server refuses to sign sessions without it), ≥16 chars, generation command, rotation signs everyone out.
- [x] Production configuration verified **separately from `.env.local`**: unit checks pass explicit synthetic env objects (`NODE_ENV: 'production'` with missing / short / valid secret), so the production path is tested without touching the real environment.

**Files:** `.env.local`, `.env.example`, `src/lib/session-secret.ts` (new), `src/lib/auth.ts`, `scripts/checks-phase0.ts`.
**Acceptance tests:** 6 session-secret unit checks (production missing → throws config error; production short → throws; production valid → used unchanged; development fallback → stable 64-hex key; development valid → used; development without secret *and* `DATABASE_URL` → throws); admin + vendor login still work; no secret value appears in any log or file besides `.env.local`.

### 2.5 Production sample-data fallback
**Problem:** every public query returns hard-coded sample data when `DATABASE_URL` is missing — a misconfigured production instance would silently serve a fake catalogue (`src/lib/queries.ts`, 7 sites).

**Tasks:**
- [x] New `src/lib/db-url.ts` exporting `usingSampleData()` — throws a clear error when `NODE_ENV === 'production'` and `DATABASE_URL` is absent; returns `true` only for non-production.
- [x] Replace all 7 `!process.env.DATABASE_URL` guards in `queries.ts` with it.

**Files:** `src/lib/db-url.ts` (new), `src/lib/queries.ts`.
**Acceptance tests:** unit test — production+no URL throws, production+URL ok, development+no URL returns samples; `npm run build` still passes (build never executes these paths — all routes are `force-dynamic`).

### 2.6 Honest reviews (remove misleading sample content)
**Problem:** product and shop pages render `Shop.sampleReviews` (seeded JSON) under "Customer reviews" with the claim "from this shop's verified customers", while the real `Review` table is empty and unreachable.

**Tasks:**
- [x] `queries.ts`: add `listReviews({ productSlug } | { shopSlug })` — real `Review` rows joined with `User` (display name, fallback to email), newest first, max 10, cached under tag `catalog`. *(slugs, not ids: the public `Product`/`Shop` types hide `id`.)*
- [x] `products/[slug]/page.tsx`: render real product reviews; **omit the whole reviews section when there are none**; delete the "verified customers" caption.
- [x] `shops/[slug]/page.tsx`: same for shop reviews (policies column stays).
- [x] Leave untouched: admin-editable homepage testimonials (CMS content), seeded aggregate `rating`/`reviewCount` numbers (flagged for Phase 6 recomputation), `sampleReviews` seed column (now unused by the UI).

**Files:** `src/lib/queries.ts`, `src/app/products/[slug]/page.tsx`, `src/app/shops/[slug]/page.tsx`.
**Acceptance tests:** public product/shop pages contain no seeded review text and no "verified customers" claim; sections absent while `Review` table is empty; admin/vendor dashboards unchanged.

### 2.7 Shop application intake → approval workflow
**Problem:** register-shop posts to `/api/vendor/signup` (immediate account + `PENDING` shop) so `ShopApplication` rows are never created, leaving the fully-built Approvals panel permanently empty; `/api/vendor-applications` has no caller; the form claims file names are saved but the signup schema strips them; `ShopsPanel` has **no Approve action for PENDING shops** (its only toggle is Suspend/Reinstate).

**Tasks:**
- [x] `/api/vendor/signup`: accept optional `files` (`{ logo?, cover?, documents? }`, same shape as `vendorApplicationSchema.files`) and, in the same transaction, create a `ShopApplication` (status `PENDING`, all form fields + file names). Immediate login and `PENDING` shop behaviour are preserved.
- [x] `PATCH /api/admin/shops/[id]` (admin `status` change to `APPROVED`/`REJECTED`): also update matching `PENDING` applications for that shop's email — keeps both approval surfaces consistent.
- [x] `POST /api/admin/applications/[id]`: make approve/reject idempotent — if a shop with that email already exists, transition it instead of creating a duplicate; otherwise keep current creation logic (incl. one-time password).
- [x] `ShopsPanel`: status-aware actions — `PENDING → [Approve][Reject]`, `REJECTED → [Reinstate]`, `APPROVED → [Suspend]`, `SUSPENDED → [Reinstate]`.
- [x] `ApplicationsPanel`: show attached document file names (extend `AApp` + `loadAdminData`).
- [x] Test cleanup: E2E-created applications are deleted by the test cleanup script.

**Files:** `src/app/api/vendor/signup/route.ts`, `src/app/api/admin/shops/[id]/route.ts`, `src/app/api/admin/applications/[id]/route.ts`, `src/lib/admin-queries.ts`, `src/components/admin-panels.tsx`, temp E2E scripts.
**Schema:** none (reuses `ShopApplication.files Json`).
**Access control:** all touched routes keep `guard('ADMIN')` / `canManageShop()` exactly as-is; signup remains public.

**Acceptance tests:**
1. Signup with file names → one `ShopApplication` (`PENDING`) exists with `files` recorded; vendor can log in immediately (unchanged).
2. Admin approves via Applications panel when a shop already exists → shop becomes `APPROVED`, **shop count unchanged (no duplicate)**.
3. Admin approves via Shops panel (`PATCH status`) → shop `APPROVED` **and** its pending application auto-marked `APPROVED`.
4. Reject paths set `REJECTED` on both surfaces; public catalogue excludes non-approved shops (existing filter).
5. E2E suite passes with cleanup leaving zero test rows (users/shops/applications/orders).

### Phase 0 exit criteria
`tsc --noEmit` clean · production build clean · full E2E suite green (**91 checks** after review corrections: 45 baseline + 46 Phase 0) · unit checks **19/19** · `db:verify` unchanged baseline · no schema migration · no dependency added · this file updated to ✅.

---

## 3. Phase 1 — Dashboard restructuring & accurate analytics ✅ (complete 2026-12-15)

**Goal:** grouped, URL-addressable navigation for Super Admin and Vendor exactly per the MASTER DEVELOPMENT PROMPT nav structure; metrics computed in the database; honest GMV vs collected distinction; a real multi-shop selector with every vendor query scoped to the selected shop.

### Tasks
- [x] `Dashboard` shell (`src/components/dashboard.tsx`): grouped sidebar sections (group labels + items per prompt), keep "soon" badges for deferred modules, active state synced to the URL (`?m=`) so sections are deep-linkable, refresh keeps the module, and back/forward work (navigation via `router.push` inside `useTransition`, skeleton while the next module's server render arrives). Unknown or deferred `?m=` ids fall back to the first built module; deferred modules render as **disabled** items (`aria-disabled`, "soon" badge) — never clickable dead ends. Dead `usePersisted` hook removed. New shared `ConfirmButton` (styled dialog) and `Pagination`/`usePaging` helpers live here.
- [x] Admin modules regrouped (`admin-dashboard.tsx`) — exact labels from the master prompt; deferred modules (Customers, Payments, Commission, Plans, Banners, SEO, Reports, Settings… until their phase) stay visible with "soon" and are disabled.
- [x] **Accurate analytics** — implemented as server-side aggregation inside `loadAdminData()` (new `stats: AStats` field; **no** `GET /api/admin/stats` endpoint — the dashboards are server-rendered, so no extra round-trip is needed): order counts by status (`groupBy` over the whole table), GMV (sum of non-cancelled/non-refunded order totals — labelled *Order value (GMV)*), orders-per-day bars over one shared 30-day cutoff (zero-filled), top products by units in that window, low-stock count (≤ 5), pending approvals, products/shops/vendors totals. **Metric rules are defined once in `src/lib/metrics.ts`** (`GMV_EXCLUDED`, `STATS_WINDOW_DAYS = 30`, `LOW_STOCK_THRESHOLD = 5`, `COLLECTED_NOTE`) and rendered next to the numbers they describe. Never shows GMV as revenue; the "Collected payments" tile states *Not connected until Phase 6* (no fabricated collected amounts). The 200-row `take` list remains only as the display list for tables — no metric reads it.
- [x] Vendor analytics: same aggregation server-scoped to the selected shop (GMV = that shop's own line items in eligible orders, not the full order total).
- [x] **Multi-shop selector:** `ShopSelector` in the vendor header (choice in URL `?shop=` + localStorage mirror for the next visit), defaulting to the first shop; after switching, *everything* — products, branches, orders, reviews, rates, stats — is re-scoped **server-side**: `loadAdminData` validates the id against `staff.shopIds` (foreign/garbage id → first own shop), fixing the old `vendor/page.tsx` behaviour where orders/reviews mixed shops. `vendor/page.tsx` resolves `?shop` server-side and passes the validated id to the loader.
- [x] Tables: search input + pagination on admin Products, Orders, Shops; styled `ConfirmButton` dialogs replacing all 4 bare `confirm()` calls; `Msg` became an auto-dismissing toast (same `{ok,text}` contract, `useApi` untouched); skeleton loading states for module switches.
- [x] Applications review workflow (`ApplicationsPanel`): **Status column** for all applications (fetched with all statuses, not PENDING-only), owner phone shown, actions only while `PENDING`, and an explicit note that document rows are **file names only — uploads are not implemented (media phase)**; approve/reject remain idempotent server-side (Phase 0).
- [x] Keep all existing panel behaviour and API contracts working (no rewrites of working panels beyond nav/scoping changes).

### Schema / env / deps
- Schema: none. Env: none. Deps: none. (Metric constants moved to `src/lib/metrics.ts` so client components can import them without pulling `server-only`.)

### Acceptance tests
1. ✅ Every admin (9) and vendor (8) built module reachable via `?m=` (E2E deep-link checks); refresh keeps the module; back/forward works via `router.push` history entries — and was **exercised for real in a browser** (see "Browser interaction verification" below); unknown/deferred ids fall back to the first built module (tested).
2. ✅ Admin stats match direct DB aggregation: E2E `state.ts stats` recomputes every figure from the raw tables with the same documented rules and each tile/badge/chart-total is compared against it; `take: 200` is not read by any metric path (display lists only).
3. ✅ GMV tile labelled *Order value (GMV)* with "not collected revenue" note; "Collected payments — Not connected until Phase 6" tile with **no number**; the unfiltered sum (including the cancelled test order) is proven absent from the page.
4. ✅ Vendor with 2 shops (created via `POST /api/admin/managers` on test shops): switching `?shop=` changes every module's data (products/orders/stats each asserted with per-shop fixtures); API-level: foreign `PATCH /api/admin/shops/<id>` → 403; manipulated `?shop=` (foreign + garbage) falls back to an owned shop.
5. ✅ Existing checks still green: E2E **166/166** (91 Phase 0 + 75 Phase 1), `npx tsc --noEmit` 0 errors, `npm run build` clean, `scripts/checks-phase0.ts` 19/19, `db:verify` baseline intact, zero leftover E2E rows.

### Browser interaction verification (2026-12-15)
Real-browser pass (Playwright-driven Chromium) over temporary fixtures — 11 `e2e-br-*` signups through the real signup flow, 3 products, 16 COD orders, branches/reviews/rates; every row removed afterwards and `baseline.ts` re-printed the original snapshot exactly (users 7, vendors 6, shops 6 APPROVED, apps 0, products 30, orders 0, reviews 0, categories 12, collections 4, branches 0).

- **Admin shell:** all 9 modules click through with `aria-current` + heading + `?m=` in sync; deep-link URL reloads into the same module; browser back/forward walks module history; unknown (`?m=no-such-module`) and deferred (`?m=payments`) ids fall back to analytics; the 8 deferred sidebar items are `aria-disabled` spans that ignore clicks.
- **Dialogs & toasts:** product Delete and shop Reject — cancel path leaves the row untouched with no toast, confirm path fires the success toast ("Product removed." / "Shop rejected.") and the row updates; approvals fire "Shop approved and published." / "Application rejected." (≈4 s auto-dismiss measured); error toasts: duplicate category → red "That name already exists." (form stays open, no row created), stale second tab repeating a reviewed application → red "Application not found or already reviewed." (404).
- **Search & pagination (results actually change):** products 15/15/3 across 3 pages, order-number/customer/city searches narrow 16 → 1/1/4, shops 15/2 across 2 pages with name/status/city searches, empty states render, clearing restores page 1; order status selects wrote CANCELLED and DELIVERED (verified in DB, items synced).
- **Applications:** approve flips shop+application to Approved and drops the buttons; reject settles both surfaces; repeated action from a stale tab → 404, no double mutation.
- **Vendor multi-shop:** selector switches both directions with URL/localStorage/refresh/back-forward all preserving the choice; every module re-scoped per shop (products/branches/orders/reviews/rates/inventory/overview — 13 vs 3 orders, per-shop GMV Rs. 12,000 vs Rs. 6,000); foreign and garbage `?shop=` fall back to the first own shop with **zero foreign data in the HTML/RSC payload** (only the URL-echo of the user's own query param); rates saved for one shop never appear under the other; bare `/vendor` restores the last shop from localStorage; deferred vendor items disabled.
- **Analytics:** zero-state ("No orders yet.", GMV Rs. 0, "No sales in this window.") and populated state both compared to `state.ts stats`: GMV Rs. 18,000 (the Rs. 1,000 cancelled order proven excluded — unfiltered sum 19,000), badges Confirmed 14 / Cancelled 1 / Delivered 1, one shared cutoff (chart axis 2026-11-16 → 2026-12-15), top products 12/3 from real rows, 12 low stock (≤ 5), "not collected revenue" + "Not connected until Phase 6" notes present, no bare "Revenue" label.
- **Bug found & fixed:** panel client state survived a shop switch — `RatesPanel` seeds `useState` only on mount (shop A's rates stayed prefilled under shop B and could be saved onto it) and an open product Edit form kept showing the previous shop's product. Fix: `Dashboard` gained an optional `scopeKey` and keys its module-content `Fragment` by `scopeKey:module` (admin passes none → unchanged), `VendorDashboard` passes `scopeKey={shop.id}` — panels now remount on shop switch (rates re-seed, drafts/search reset). Verified in the browser both ways; `tsc` 0, build clean, E2E 166/166 after the fix.
- **Final state:** E2E **166/166**, `checks-phase0` 19/19, `tsc` 0, build clean, `db:verify` green, leftovers scan 0, baseline restored. Screenshots captured for zero-state analytics, populated analytics, populated orders and the vendor multi-shop dashboard.

---

## 4. Phase 2 — CMS & media management ✅ (Steps 1–14 complete)

### Tasks
- [x] Storage decision at phase start: **Supabase Storage** (REST via `fetch`, no new dependency — preferred) vs `@vercel/blob` (would require client approval to install).
- [x] `MediaAsset` model (id, kind, url, width, height, bytes, uploadedBy, createdAt) — migration listed in §9.1 before applying.
- [x] `POST /api/admin/media` (auth, MIME/size validation, image-only, unique names), `GET` library listing, delete; serve via storage URL with `next.config` `remotePatterns` updated to the storage host.
- [x] Admin media library UI (grid, upload, copy URL, delete).
- [x] Replace pasted-URL-only inputs with media pickers (products, categories, collections, homepage hero/partner, shop cover) while keeping URL paste as an advanced option.
- [x] Register-shop: real file upload for logo/cover/documents (documents stay private to admins), remove the "not connected yet" notice.
- [x] CMS pages: editable public pages via `SiteContent` keys — **About is implemented** (`page:about` key, admin editor in Homepage Management, `publish()` cache invalidation, fallbacks render the original copy when the table is empty). **Services and Jewellery Types pages remain unimplemented** — those routes do not currently exist anywhere in the app (`/services` and `/jewellery-types` are absent; the nav links only Home, Jewellery, Categories, Jewellery Shops, Collections, About Us), so there was no page content to make editable; creating those pages is out of Phase 2 scope. Per-page SEO via a `Page` model is deferred to Phase 3 per the plan.
- [x] `remotePatterns`: allow storage host only; keep Unsplash.

### Schema / env / deps
- Migration `20261218000000_phase2_media`: `MediaStatus` enum; `MediaAsset` table (bucket/path unique, `promotedFromId` unique, shop/application/uploader FKs `ON DELETE SET NULL`, status/shop/application/uploader indexes); `UploadReservation` table (ticket hashes + expiry, application/shop FKs + expiry index); `ShopApplication` gains `submittedAt`, `uploadTicketHash`, `uploadTicketExpiresAt`. Additive only — no drops, no destructive changes; existing rows untouched.
- Env: `SUPABASE_STORAGE_BUCKET` (public bucket), `SUPABASE_STORAGE_DOCS_BUCKET` (private bucket), `SUPABASE_STORAGE_URL` (origin), `SUPABASE_SERVICE_ROLE_KEY` (**server-side only**, never logged or bundled), optional `RECONCILE_ORPHAN_GRACE_MS`.
- Deps: none (Supabase Storage REST) — alternative `@vercel/blob` needs approval.

### Acceptance tests
1. Upload → persisted → visible in library → renders on the public page → delete removes it.
2. Vendor can upload only into own-shop context; admin-only routes stay `guard('ADMIN')`.
3. Oversized/non-image files rejected with clear errors; no path traversal; filenames sanitized.
4. Existing URL-based content keeps working (backwards compatible).

---

## 5. Phase 3 — Complete SEO management ✅ (implemented 2026-12-20; DB migration NOT applied)

### Tasks
- [x] Per-entity SEO fields — **`SeoMeta` table chosen** (`key` PK + nullable title/description/canonical/robots/OG fields; keys `product:<slug>`, `shop:<slug>`, `category:<slug>`, `collection:<slug>`, `page:<route>`). Model is in `prisma/schema.prisma`; the physical table is created only by `docs/migrations/PHASE_3_SEO_MIGRATION_REVIEW.sql` (**review artifact — NOT executed**), and all reads/writes are capability-guarded by the memoized `information_schema` probe in `src/lib/seo-store.ts` (app behaves identically pre-migration; SeoMeta PUT answers 503 until applied). Migration listed in §9.1.
- [x] Site-wide defaults stored server-side in `SiteContent` under one `seo:global` key (siteName, defaultTitle, titleSeparator, defaultDescription, defaultOgImage, defaultRobots, defaultTwitterCard, baseUrl, organization identity) — per-field defensive re-validation on read; precedence `SeoMeta` → auto entity values → `seo:global` → layout defaults, resolved field-by-field in `src/lib/seo.ts`.
- [x] Admin **SEO Management** module (no longer "soon"): Site-wide SEO form + per-page/entity override editor with live preview, `(n/max)` character counters, fallback badges, stored-override table and migration-readiness banner (`src/components/admin-panels.tsx` `SeoPanel`); vendor dashboard gained a scoped **Shop SEO** module (`canManageShop()` enforced server-side in `PUT /api/admin/seo/meta`).
- [x] Metadata gaps: `register-shop` title/canonical, `cart`/`checkout`/`account` static `noindex` layouts, home `Organization`/`WebSite` JSON-LD (no self-serving review aggregates), `BreadcrumbList` (absolute), Twitter/OG tags emitted only when input exists (baseline head preserved). Private routes (`/cart /checkout /account /login /admin /vendor`) are hardcoded noindex.
- [ ] Assets: favicon, `apple-icon`, `icon.svg`, `manifest.webmanifest` — **not part of this delivery** (no icon files shipped in Phase 3; unchanged from baseline).
- [x] Sitemap: truthful `lastmod` from real DB timestamps only (`entityLastmods()` — `updatedAt` post-migration, else `createdAt` where the table has one; Category/Collection/SiteContent have no creation timestamp today, so their entries carry **no** lastmod rather than an invented date; static routes carry none). Non-canonical `?q=`/`?sort=` variants excluded; only eligible collection landings listed. `robots.ts` byte-identical to Phase 2.
- [x] JSON-LD hardening extended with validation tests (`scripts/checks-phase3.ts`: no `brand`/GTIN/MPN invention, genuine-only `aggregateRating`, Organization never carries review aggregates, breadcrumb/itemlist absolutes).

### Schema / env / deps
- Migration: `SeoMeta` + `updatedAt` columns — artifact only, `docs/migrations/PHASE_3_SEO_MIGRATION_REVIEW.sql` (**NOT executed**; includes companion `schema.prisma` patch and before/after verification queries). Deps: none added.

### Acceptance tests
1. ✅ Editing a product meta in admin changes `<title>`/`description`/canonical on the public page after `publish()` — implemented end-to-end (API + resolver + cache tag); **SeoMeta round-trip becomes DB-verifiable only after the migration is applied** (pre-migration the PUT answers 503 by design; validation/auth/canonical paths are E2E-tested now).
2. ✅ Sitemap contains only published entities with accurate lastmod (real timestamps only); robots unchanged for private areas (byte-identity check).
3. ✅ All public pages emit valid escape-safe JSON-LD, correct OG tags (only when configured), one H1 (unchanged); ratings/`aggregateRating` appear only from genuine reviews (4 shared attachment points, one grouped `getRealRatingsRaw()`).
4. ✅ Route inventory spot-check: every public route emits a composed `<title>` (E2E + `checks:phase3`).

---

## 6. Phase 4 — AI SEO for Admin & Vendor ⬜

### Tasks
- [ ] `src/lib/ai/` provider-agnostic service (plain `fetch` to the provider's HTTP API — no SDK dependency): `generate({ system, prompt, schema })`, timeouts, retries, typed errors, model configurable via env.
- [ ] **Secrets:** `AI_PROVIDER`, `AI_API_KEY`, `AI_MODEL` live only in server environment variables. Never persisted to `SiteContent`, never exposed to the client, never logged (redact). Settings UI shows configured/not-configured state only.
- [ ] Endpoints: `POST /api/ai/seo` (meta generation), `POST /api/ai/descriptions` (product descriptions), vendor-scoped by `canManageShop`.
- [ ] **Draft → approve → publish:** generated text is returned as a draft and/or saved with `status: DRAFT`; an explicit Approve action (existing `publish()` path) makes it public. Never auto-publish.
- [ ] `AiUsageLog` model (kind, entity, model, promptTokens/completionTokens, createdAt, userId) — migration in §9.1; visible in an admin usage panel (real numbers only).
- [ ] Rate limiting on AI endpoints (reuse `rate-limit.ts`), zod-validated inputs, prompt-injection-safe templates (content passed as data, not instructions).
- [ ] Honest empty state when no key configured ("AI is not configured — set AI_API_KEY").

### Schema / env / deps
- Migration: `AiUsageLog`. Env: `AI_PROVIDER`, `AI_API_KEY`, `AI_MODEL` (server-side). Deps: none.

### Acceptance tests
1. Without key: every AI endpoint returns a clear "not configured" error; UI shows honest state; no crashes.
2. With key: generation returns draft; draft is invisible publicly until approved; approval updates the real entity and public page.
3. Vendor AI calls are scoped to own shops (403 otherwise); admin-only AI calls guarded.
4. Usage log rows match actual calls; no secret material in DB rows, responses or logs.
5. Rate limit + timeout paths tested (mock/forced failure — no real spend in tests).

---

## 7. Phase 5 — Marketplace operations ⬜

### Tasks
- [ ] **Reports:** server-side aggregations (sales by shop/status/period, top products, low-stock, order funnel) with CSV export; no fabricated data; empty states when `orders = 0`.
- [ ] **Banners:** `Banner` model (title, image, href, placement, active window, sortOrder) + homepage/footer placements + admin CRUD.
- [ ] **Promotions:** `Promotion` model (% or fixed, product/collection/shop scope, validity window) applied at order total computation (server-side pricing — never trust client).
- [ ] **Staff management (vendor):** multiple users per shop (relation table), invite/reset flow, permission kept to VENDOR role initially.
- [ ] **Reviews wiring:** customer write path (gated to delivered orders in Phase 6; interim admin-entered reviews for shops), moderation (approve/hide), recompute `rating`/`reviewCount` aggregates from the `Review` table (replaces seeded numbers).
- [ ] **Platform Settings module:** `SiteContent` keys (contact info, footer text, feature toggles) with validation; values affect public pages via `publish()`.
- [ ] Payment/Commission/Plans modules stay "Coming soon" until Phase 6.

### Schema / env / deps
- Migrations: `Banner`, `Promotion`, `Staff`(or m:n), review status column (see §9.1). Deps: none.

### Acceptance tests
1. Report numbers reconcile with direct SQL for the same period; CSV opens with correct columns.
2. Promotion changes the price server-side (API test with a code) and cannot be bypassed by a crafted cart.
3. Banner/promotion/settings edits persist and appear publicly; inactive ones don't.
4. Vendor staff cannot exceed VENDOR scope; cross-shop access still 403.

---

## 8. Phase 6 — Customer accounts & payment integration ⏸ (deferred)

- CUSTOMER auth (register/login reusing the session module), profile, addresses, wishlist sync (server-side), order history by account (order `userId` already exists).
- Review writing gated to `DELIVERED` orders; then aggregate recomputation.
- Payment gateways: eSewa / Khalti / Stripe — server-side creation, webhook/signature verification, idempotent confirmation, status mapping to `OrderStatus`; **only then** does "Collected" revenue become real.
- Refunds/settlements, commission & subscription plans (the currently-placeholder admin modules).
- Acceptance: sandbox-mode integration tests, webhook replay protection, no secret leakage, finance numbers reconciled with gateway reports.

---

## 9. Registries

### 9.1 Migrations log (append before applying anything)
| Date | Migration | Phase | Status |
|------|-----------|-------|--------|
| 2026-12-11 | `20261211000000_init` (baseline: all current models) | pre-plan | ✅ applied to Supabase |
| — | *Phase 0: none* | 0 | — |
| 2026-12-18 | `20261218000000_phase2_media` (`MediaStatus`, `MediaAsset`, `UploadReservation`, `ShopApplication` upload columns) | 2 | ✅ applied to Supabase |
| 2026-12-20 | `docs/migrations/PHASE_3_SEO_MIGRATION_REVIEW.sql` (`SeoMeta` table + `updatedAt` on Product/Shop backfilled from createdAt, Category/Collection/SiteContent nullable **no backfill** — no createdAt exists there; companion `schema.prisma` patch inside) | 3 | ⬜ **NOT EXECUTED** (review artifact only — apply manually after review + backup, then restart the server) |
| pending | `AiUsageLog` | 4 | ⬜ |
| pending | `Banner`, `Promotion`, staff relation, review status | 5 | ⬜ |

### 9.2 Environment variables
| Var | Where | Phase | Notes |
|-----|-------|-------|-------|
| `DATABASE_URL` | `.env.local` / host | existing | Required in production (now enforced by 2.5). **Current form:** the Supabase *session pooler* endpoint (`aws-0-ap-northeast-2.pooler.supabase.com:5432`, project region Seoul) with `sslmode=require`, `connect_timeout=30`, `connection_limit=5` — the direct `db.<ref>` endpoint is AAAA-only and unreachable from this IPv4-only host. |
| `SUPABASE_POOLER_HOST/PORT`, `SUPABASE_DIRECT` | `.env.local` | existing | Optional pooler rewrite in `resolveDatabaseUrl()`; **inert while `DATABASE_URL` already targets the pooler** (hostname no longer matches `db.<ref>`). |
| `NEXT_PUBLIC_SITE_URL` | `.env.local` | existing | Canonical base URL |
| `SUPER_ADMIN_EMAIL/PASSWORD` | `.env.local` | existing | Seed-only admin credentials |
| `SESSION_SECRET` | `.env.local` | **0** | 32-byte random; ≥16 chars; rotation signs everyone out |
| `SUPABASE_STORAGE_*` | server env | 2 | If Supabase Storage chosen |
| `AI_PROVIDER`, `AI_API_KEY`, `AI_MODEL` | server env only | 4 | **Never** in `SiteContent`, never client-side |

### 9.3 API routes
**Existing (unchanged contracts unless noted):**
`POST /api/auth/login` *(+rate limit, Phase 0)* · `POST /api/auth/logout` ·
`POST /api/orders` *(16-hex refs, Phase 0)* · `GET /api/orders?numbers=&email=` *(+email required, +rate limit)* · `DELETE /api/orders/[number]?email=` *(+email, +rate limit)* · `GET /api/products?slugs=` ·
`POST /api/vendor/signup` *(+files → ShopApplication, Phase 0)* · `POST /api/vendor-applications` *(orphaned; kept)* ·
`GET/PATCH/DELETE /api/admin/products[/{id}]` · `PATCH /api/admin/orders/[id]` · `PATCH /api/admin/shops/[id]` *(+application sync, Phase 0)* · `POST/PATCH/DELETE /api/admin/branches[/{id}]` · `PUT /api/admin/rates` · `POST /api/admin/managers` · `POST /api/admin/applications/[id]` *(idempotent, Phase 0)* · `PUT /api/admin/content` · `POST/DELETE/PATCH /api/admin/taxonomy/[kind][/{id}]` · `PUT/GET /api/admin/seo/global` *(Phase 3: `seo:global` SiteContent, ADMIN-only)* · `PUT/GET /api/admin/seo/meta` *(Phase 3: SeoMeta override per key; validation → auth scope → 503 readiness order; vendor allowed for own `shop:`/`product:` keys)*

**Planned:** ~~`GET /api/admin/stats` (Phase 1)~~ — done as server-computed `stats` inside `loadAdminData()` (no endpoint needed) · `POST/GET/DELETE /api/admin/media` (Phase 2) · `POST /api/ai/seo`, `POST /api/ai/descriptions` (Phase 4) · reports/banners/promotions/settings endpoints (Phase 5).

### 9.4 Dependencies
None added in Phase 0. Existing: next 15.5, react 19, prisma 6.19, zod 3.24, tailwind, framer-motion, lucide-react, clsx, server-only. Candidates requiring approval: `@vercel/blob` (Phase 2), AI SDK (Phase 4 — currently planned as plain `fetch`, no dependency). **Phase 3 added no dependencies.**

### 9.5 Known risks & issues (living list)
1. ~~Order PII exposure~~ → Phase 0. 2. ~~No rate limiting~~ → Phase 0. 3. ~~JSON-LD XSS~~ → Phase 0. 4. ~~SESSION_SECRET fallback~~ → Phase 0. 5. ~~Sample data in production~~ → Phase 0. 6. ~~Fake sample reviews~~ → Phase 0. 7. ~~Broken application workflow~~ → Phase 0.
8. ~~**Open:** seeded aggregate `rating`/`reviewCount` numbers still shown until Phase 5/6 recompute.~~ **Resolved 2026-12-20 (Phase 3)** — all five public surfaces now read genuine reviews only via one shared grouped `getRealRatingsRaw()` (sample mode → null; unrated sort last; `Stars` renders nothing for null; JSON-LD `aggregateRating` only behind a genuine-count guard; seeded numbers no longer surface anywhere). 9. **Open:** `Shop.logoUrl` unsettable (Phase 2 media picker). 10. **Open:** in-memory rate limiter is **single-instance only and fixed-window** (documented in code + §2.2); `X-Forwarded-For` trusted first-hop — correct behind platform proxies, spoofable if the Node process is ever exposed directly. 11. ~~**Open:** `usePersisted` dead code in `dashboard.tsx` (remove in Phase 1 refactor).~~ **Resolved 2026-12-15** — removed in the Phase 1 shell rewrite (URL `?m=` is now the source of truth). 12. **Open:** `vercel.json` region `syd1` — latency review for Nepal audience. 13. **Evaluated in Phase 1:** no `middleware.ts`/security headers added — out of the client's Phase 1 priority list and would touch every route; keep as a Phase 5 hardening item (no dependency required either way). 14. Orphan `/api/vendor-applications` (kept; may become API-only intake in Phase 2). 15. **Open:** guest order lookup is a **knowledge match** (checkout email), not email verification — no OTP/link exists until Phase 6; PII is minimised to tracking fields meanwhile. 16. **Open:** production `SESSION_SECRET` misconfiguration now fails **at first session use** (clear thrown error), not at process boot — fail-loud, not fail-fast.

---

## 10. Verification & test log

**Recipe (every phase):** stop server → `npx tsc --noEmit` → `npm run build` → `npx next start -p 3100` → E2E suite → `npm run db:verify` → update this file.
E2E harness lives outside the project: `C:\Users\anura\AppData\Local\Temp\aurelia-e2e\` (`run.ps1`, `state.ts`, `cleanup.ts`, `concurrent-cancel.ts`) and must leave the DB exactly as found.

| Date | Phase | Checks | Result |
|------|-------|--------|--------|
| 2026-12-14 | pre-plan baseline | build, 45/45 E2E (pages, authz, isolation, order flow), `db:verify` | ✅ |
| 2026-12-15 | 0 | `npx tsc --noEmit` (0 errors) · `npm run build` (clean) · `npx tsx scripts/checks-phase0.ts` 10/10 (JSON-LD escaping incl. round-trip, production sample-data guard ×3, rate-limit window + expiry) · E2E **79/79** (45 baseline + 34 Phase 0: 16-hex refs, lookup/cancel email 422/404/200 flows, stock unchanged on failed cancel, JSON-LD no raw `<` + valid JSON, no seeded review text / no "verified customers" caption, signup → `ShopApplication` with files, approve via Applications (no duplicate) + sync, approve via Shops → application sync, reject via Applications → shop sync, login 429 + `Retry-After` + per-email isolation, order-lookup 429) · `npm run db:verify` baseline intact (orders 0, users 7, shops 6, products 30) · zero leftover E2E rows (users/shops/applications) · no migration, no dependency | ✅ |
| 2026-12-15 | 0 (review corrections P0.1–P0.4) | `npx tsc --noEmit` (0 errors) · `npm run build` (clean, 14 pages) · `npx tsx scripts/checks-phase0.ts` **19/19** (10 original + 6 SESSION_SECRET: production missing→throws / short→throws / valid→used unchanged, dev fallback→stable 64-hex / dev valid→used / dev no-secret-no-DB→throws + 3 client-IP: XFF first hop / `X-Real-IP` fallback / `local` fallback) · E2E **91/91** on a freshly restarted production server (79 previous + 12 new: lookup response carries tracking fields and **no customer PII** — raw body free of `customer`/`phone`/`email`/`address` keys; **two concurrent cancels → exactly one 200 + one 409, stock restored exactly once**; repeated cancel → 409 with stock unchanged; cancelled order still trackable as `Cancelled`; repeated shop status change idempotent — one APPROVED shop + consistent application; retry-approve on a reviewed application → 404 with no duplicate shop; retry-reject → 404, application stays REJECTED with exactly one shop) · `npm run db:verify` baseline intact (users 7, shops 6, categories 12, products 30, collections 4, orders 0, admin password verifies) · zero leftover E2E rows (applications 0, users 0, shops 0) · no migration, no dependency, no production record touched | ✅ |
| 2026-12-15 | 1 (browser interaction verification) | Real-browser pass (Playwright-driven Chromium) on a production build over temp `e2e-br-*` fixtures (11 signups via the real signup flow, 4→3 products, 16 COD orders, branches, 2 reviews, 4 metal rates — all removed afterwards, `baseline.ts` re-printed the original snapshot exactly, leftovers scan 0): **admin** — all 9 modules with `aria-current`/heading/`?m=` in sync, deep-link reload keeps the module, browser back/forward walks module history, unknown + deferred `?m=` fall back to analytics, 8 deferred items are `aria-disabled` spans that ignore clicks, confirm dialogs cancel-then-confirm paths on product Delete and shop Reject (cancel = row intact + no toast; confirm = toast + row update), success toasts measured at ≈4 s auto-dismiss, error toasts: duplicate category → red "That name already exists." (no row created, form stays open) and a stale second tab repeating a reviewed application → red 404 "Application not found or already reviewed.", products/orders/shops **search + pagination with real result changes** (15/15/3 pages; order search 16→1 by number, →1 by customer, →4 by city; shop search by name/status/city; empty states; clear restores), order status selects wrote CANCELLED + DELIVERED (DB-verified, items synced), application approve (shop + application + buttons) and reject (both surfaces) incl. stale-tab repeat → 404 no double mutation; **vendor** — selector switches both directions with URL/localStorage/refresh/back-forward preserving the choice, all 8 modules re-scoped per shop (13 vs 3 orders, GMV Rs. 12,000 vs Rs. 6,000, per-shop products/branches/reviews/inventory/rates), foreign **and** garbage `?shop=` fall back to the first own shop with zero foreign data in the HTML/RSC payload (only the user's own query-param echo), rates saved for one shop never appear under the other, bare `/vendor` restores the last shop from localStorage, deferred items disabled; **analytics** — zero-state and populated state both matched `state.ts stats` (GMV 18,000 excludes the cancelled 1,000 vs unfiltered 19,000; badges 14/1/1; chart axis 2026-11-16→12-15 single cutoff; top products 12/3; 12 low stock ≤5; "not collected revenue" + "Not connected until Phase 6"; no bare *Revenue*); **bug found & fixed** — panel client state (rate inputs, open edit form) survived shop switches → `Dashboard` keys its module-content `Fragment` by new optional `scopeKey` (`VendorDashboard` passes `shop.id`, admin unchanged), re-verified in the browser both directions; then `npx tsc --noEmit` (0) · `npm run build` (clean) · E2E **166/166** on a freshly restarted server · `checks-phase0` **19/19** · `db:verify` intact · leftovers 0 · baseline exact · no migration, no dependency, no production record touched | ✅ |
| 2026-12-15 | 1 | `npx tsc --noEmit` (0 errors) · `npm run build` (clean, 14 pages) · E2E **166/166** on a freshly restarted production server (91 previous + 75 new: **17 module deep-links** — every built admin `?m=` and vendor `?m=` server-renders its own heading; deferred (`?m=payments`) and unknown (`?m=no-such-module`) ids fall back to the first built module; deferred entries render **disabled** with `aria-disabled`, no "not built yet" dead ends on either dashboard; grouped sidebar labels; honest analytics wording — *Order value (GMV)* + "not collected revenue", *Collected payments* = "Not connected until Phase 6" with no number, no "latest 200" note, no bare *Revenue* label on admin **or** vendor; multi-shop fixture built with `POST /api/admin/managers` on test shops only — single-shop account shows no selector, after the grant the selector lists both shops; `?shop=` switch scopes products/orders/stats to the selected shop in **both** directions (per-shop fixtures asserted present/absent); foreign **and** garbage `?shop=` fall back to an owned shop (before and after the grant); foreign-shop `PATCH /api/admin/shops/<id>` → 403 "not your shop"; vendor orders module shows the own-shop order and **not** the other shop's; every analytics tile/badge/chart-total compared against `state.ts stats` (raw-table recomputation with the same rules) — including proof the **unfiltered** GMV sum (incl. the cancelled test order) is absent; vendor overview compared against `state.ts vstats` (non-zero own-line-item GMV); applications Status column + "file names only — uploads not implemented" note + no Approve buttons while nothing is pending; SSR search boxes on Orders/Shops and products pagination "Showing 15 of N") · `npx tsx scripts/checks-phase0.ts` **19/19** (Phase 0 regression intact) · `npm run db:verify` baseline intact (users 7, shops 6, categories 12, products 30, collections 4, orders 0) · zero leftover E2E rows (e2e users/shops/applications/products/orders all 0) · no migration, no dependency, no production record touched | ✅ |
| 2026-12-20 | 3 | `npx tsc --noEmit` (0 errors) · `npm run build` (clean) · `checks:phase0` **19/19** · `checks:phase2` **99/99** · `checks:phase3` **108/108** (new suite: resolver precedence incl. invalid-canonical fall-through, canonical validation rules, robots parse/format, title composition, full `/jewellery` matrix, shared `matchCollection` predicate, JSON-LD builders (Organization never carries aggregates, absolute breadcrumbs/itemlists), seo zod schemas, robots.ts byte-identity, sitemap no-`new Date()` + eligibility scans, no brand/GTIN/MPN in Product JSON-LD, genuine-rating wiring + sample-null + seed `rating: 0`, `revalidateTag('catalog')` 4-file allowlist + Review-writer import scan, 6 private noindex layouts, SEO module enabled, `SeoMeta` in schema + no phase-3 dir under `prisma/migrations`, capability-probe/API-order source checks) · E2E **228/228** on a freshly restarted production server — **three consecutive green runs** (50 new Phase 3 checks + 2 `?m=seo` deep-links: robots.txt line-identical to Phase 2, sitemap truthful lastmod (36 dated entity entries, static entries undated, exactly the 4 eligible collection landings, no `?q=`/`?sort=` variants), full `/jewellery` parameter matrix incl. unknown→404 and empty→absent, 4 private routes noindex + register-shop indexable, JSON-LD rules on 6 surfaces (home Organization+WebSite without aggregates, product no brand/gtin/mpn + absolute BreadcrumbList, JewelryStore genuine-only, ItemList×4), SeoPanel "Site-wide SEO" + readiness banner, SEO API 401/422-before-503/503-names-artifact, seo:global round-trip rendered in admin panel **and** home `<title>`, **15-second invalidation regression: real rating in 1.9–4.9 s / removed in 2.0–3.6 s** via temp Review row with guaranteed cleanup, SiteContent 0 + reviews 0 restored) · `npm run db:verify` baseline exact (users 7, vendorUsers 6, shops 6, categories 12, products 30, collections 4, orders 0) · secret scan 0 leaks · **no migration executed** — `docs/migrations/PHASE_3_SEO_MIGRATION_REVIEW.sql` delivered as a review artifact only, no dependency added, no production record touched | ✅ |

## 11. Change log

| Date | Change |
|------|--------|
| 2026-12-11 | Baseline migration, seed, portability docs, build/E2E green |
| 2026-12-14 | Full read-only audit (STEP 1) delivered; roadmap approved with modifications |
| 2026-12-14 | This plan created (Phases 0–6, client ground rules) |
| 2026-12-15 | Phase 0 implemented and verified (79/79 E2E, 10/10 unit checks, build + `db:verify` green) |
| 2026-12-15 | `.env.local` repair: the `SUPER_ADMIN_PASSWORD` line had a stray duplicate `SESSION_SECRET=…` appended after its closing quote (botched Phase 0 edit), so the harness parsed a different password than the seeded hash; line restored to `SUPER_ADMIN_PASSWORD="…"` — DB hash and logins verified, no secret values written anywhere else |
| 2026-12-15 | Phase 0 review corrections **P0.1–P0.4** applied: production now **throws** on missing/short `SESSION_SECRET` (new `src/lib/session-secret.ts`, `DATABASE_URL` fallback removed from production, dev-only fallback isolated); guest lookup/cancel responses reduced to tracking data via `toPublicOrder()` (no customer PII; email match documented as knowledge match, not verification; account page re-attaches local details after sync); order cancellation made **atomic + idempotent** (conditional eligible→CANCELLED claim inside the transaction, stock restored only on `count === 1`, repeat/concurrent → 409); plan corrected sliding→**fixed-window**, XFF verified against the direct-`next start` deployment, single-instance scope documented; 12 new E2E + 9 new unit checks → **91/91 E2E, 19/19 unit**, build + `db:verify` green, no migration, no new dependency |
| 2026-12-15 | **Phase 1 browser interaction verification:** real-browser pass over temp `e2e-br-*` fixtures (11 signups, 16 orders, branches/reviews/rates — all removed, baseline re-restored exactly); admin nav/deep-link/refresh/back-forward/deferred+unknown fallbacks, confirm dialogs (both paths), success + error toasts (409/404 incl. stale-tab repeat), products/orders/shops search + pagination with real result changes, application approve/reject, analytics zero + populated states matched to `state.ts stats`; vendor multi-shop selector/URL/refresh/back-forward, per-shop scoping of all modules, foreign + garbage `?shop=` leak-free fallback, per-shop rates, localStorage restore. **Bug found & fixed:** panel state (rate inputs, open edit form) persisted across shop switches → `Dashboard` now keys its module-content `Fragment` by new optional `scopeKey` (`VendorDashboard` passes `shop.id`; admin unchanged). Post-fix: E2E **166/166**, 19/19 Phase 0 checks, `tsc` 0, build clean, `db:verify` green, zero leftovers |
| 2026-12-15 | **Phase 1 implemented:** grouped, `?m=`-addressable dashboard shell (deep-link/refresh/back-forward via `useSearchParams` + `router.push`, skeleton during module switches, deferred modules render disabled instead of dead ends, dead `usePersisted` removed, styled `ConfirmButton` replacing all bare `confirm()`, `Pagination`/`usePaging` helpers); server-side `AStats` inside `loadAdminData` — full-dataset aggregates (no metric reads the 200-row list), one shared 30-day cutoff for every "recent" figure, GMV excludes `CANCELLED`/`REFUNDED`, metric rules defined once in new `src/lib/metrics.ts` and shown next to the numbers, "Collected payments" is a text note until Phase 6; vendor `?shop=` resolved **server-side** against `staff.shopIds` (foreign/garbage id → first own shop) with products/branches/orders/reviews/rates/stats all scoped to that validated id (fixes mixed-shop orders/reviews), `ShopSelector` in the vendor header (URL + localStorage); search + pagination on Products/Orders/Shops; `Msg` → auto-dismissing toast (same `useApi` contract); Applications panel gained a Status column, phone, filenames-only note and PENDING-only actions; E2E extended 91 → **166/166** (deep-links, fallbacks, scoping, stats-vs-DB, application workflow), `tsc` + build + 19/19 Phase 0 checks + `db:verify` green, no migration, no new dependency |
| 2026-12-20 | **Phase 3 implemented:** pure SEO core (`src/lib/seo.ts` — field-by-field precedence SeoMeta → auto → `seo:global` → layout defaults, canonical validation with cross-host warning, robots parse/format, `/jewellery` parameter matrix, shared `matchCollection` predicate, JSON-LD builders) + capability-guarded storage (`src/lib/seo-store.ts` — memoized per-table `information_schema` probe, cached `seo:global`/SeoMeta reads, `seoPage`, truthful `entityLastmods`); `SeoMeta` model added to `schema.prisma` with the physical table deferred to a **review-only, NOT-executed** artifact `docs/migrations/PHASE_3_SEO_MIGRATION_REVIEW.sql` (SeoMeta DDL; `updatedAt` backfilled from `createdAt` for Product/Shop; **Category/Collection/SiteContent nullable with no backfill — discovered they have no `createdAt` at all, so backfilling would fabricate dates**; companion schema patch + pre/post-flight queries); `PUT/GET /api/admin/seo/global` (ADMIN) and `PUT/GET /api/admin/seo/meta` (validation → auth scope incl. `canManageShop` → 503 readiness order); admin **SEO Management** module enabled + vendor **Shop SEO** (preview, char counters, fallback badges, readiness banner; SeoMeta rows server-scoped to the vendor's own shops/products in `loadAdminData`); all storefront pages on `seoPage` with hardened JSON-LD (Organization/WebSite on `/` only without aggregates, absolute BreadcrumbList, Product without brand/GTIN/MPN, JewelryStore genuine-only, ItemList on 4 index surfaces); genuine-only ratings via one shared grouped `getRealRatingsRaw()` at 4 attachment points (sample→null, unrated sort last, `Stars` null-guard, seeded numbers removed everywhere incl. seed); `src/lib/cache-invalidation.ts` standing contract + `revalidateTag('catalog')` allowlist (4 files) + Review-writer import scan; sitemap rewritten (truthful lastmod from real timestamps only, eligible collections only, no `new Date()`), `robots.ts` byte-identical; new noindex layouts for cart/checkout/account; `checks:phase3` **108/108** added; E2E extended to **228/228** (3 consecutive runs) incl. 15 s invalidation regression (rating in ≤4.9 s / out ≤3.6 s); `tsc` 0, build clean, phase0 19/19, phase2 99/99, `db:verify` baseline exact, secret scan clean, **no migration executed**, no new dependency; report: `docs/PHASE_3_IMPLEMENTATION_REPORT.md` |
