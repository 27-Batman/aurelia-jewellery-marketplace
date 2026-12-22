# Aurelia — Multi-Tenant Architecture Assessment (Read-Only Audit)

**Date:** 2026-12-20 · **Mode:** READ-ONLY source audit · **Status:** assessment only — no implementation.

> **Integrity statement.** No application source, Prisma schema, environment variable or database
> record was modified. No SQL was executed and no database connection was opened for this report.
> No migration was created or run. The Phase 3 SEO implementation and
> `docs/migrations/PHASE_3_SEO_MIGRATION_REVIEW.sql` (Version 3) remain untouched.

## How to read this report

- **[VERIFIED]** — read directly from the cited file in this audit (file:line given). Sub-audit
  tables were produced by full reads of every file in their scope; the highest-impact claims were
  re-read personally and are marked **[VERIFIED ×2]**.
- **[RECOMMENDATION]** — design proposal, not current behaviour.
- **[OPEN]** — unresolved question that must be answered by experiment or product decision.

---

## 0. Scope & method — checks performed

**Direct full reads:** `prisma/schema.prisma` (349 lines), `src/lib/auth.ts`, `src/lib/cache-invalidation.ts`,
`src/app/sitemap.ts`, `src/app/robots.ts`, `src/app/layout.tsx`, `next.config.mjs`, `prisma/seed.ts`,
`src/lib/promote-application.ts`.

**Direct partial reads:** `src/lib/seo-store.ts` (getGlobalSeo/getSiteBase/getSeoOverride/listSeoOverrides),
`src/lib/queries.ts` (cache wrapper + shop reads + SiteContent reads), `src/lib/data.ts` (SITE),
`src/app/api/admin/seo/meta/route.ts` (GET, lines 80–91) **[VERIFIED ×2]**,
`src/app/api/applications/route.ts` (lines 30–59) **[VERIFIED ×2]**,
`src/app/api/admin/applications/[id]/route.ts` (approval → shop creation),
`src/app/api/admin/content/route.ts` (SiteContent keys), `src/lib/vendor-schema.ts`.

**Repository-wide greps/globs:** host/header usage (`headers()`, `x-forwarded-host`, `get('host')`
→ **0 matches in `src/`**), `middleware.ts` (**does not exist**), revalidate/`unstable_cache` sites,
`SiteContent` key usage, `slugify`/`uniqueSlug`, directory inventories of `src/app`, `src/lib`,
`docs/`, `scripts/`, root `*.md`, `src/app/**/route.ts` (28 files).

**Three sub-audits (every file in scope read in full):**

| Sub-audit | Scope |
|---|---|
| A — API authorization | all **28** `src/app/api/**/route.ts` + `src/lib/admin-api.ts` + `src/lib/auth.ts` |
| B — Caching/SEO/routing | every `revalidateTag`/`revalidatePath`/`unstable_cache`/`export const revalidate|dynamic` site, all `generateMetadata`, all JSON-LD emitters, `sitemap.ts`, `robots.ts`, route tree, `next.config.mjs`, `vercel.json` |
| C — Media/dashboards/auth | `src/lib/storage.ts`, `media.ts`, `reconcile.ts`, `upload-caps.ts`, all media/document routes, `vendor-dashboard.tsx`, `admin-panels.tsx`, `admin-queries.ts`, vendor signup + applications routes, session/rate-limit code |

**Environment:** variable *names* referenced by source recorded (names only, no secret values).

---

## 1. Current architecture — diagram (deliverable 2)

```mermaid
flowchart TB
    subgraph Client["Clients"]
        Browser["Browser — single host<br/>aurelia.com (NEXT_PUBLIC_SITE_URL)"]
    end

    subgraph App["Next.js single application (self-hosted next start / Vercel, vercel.json regions=[syd1])"]
        MW["middleware.ts: NONE<br/>host headers never read (0 matches in src/)"]
        Root["Root layout src/app/layout.tsx<br/>dynamic='force-dynamic' (:14)<br/>global chrome: SiteHeader/SiteFooter<br/>generateMetadata → getGlobalSeo (:25-34)"]
        Pub["Public pages (server)<br/>/ /jewellery /categories /shops /collections<br/>/products/[slug] /shops/[slug] /about<br/>export revalidate=60 on 9 pages"]
        Dash["Dashboards<br/>/admin (ADMIN) · /vendor (VENDOR, ?shop=)"]
        API["28 API routes<br/>guard() → apiStaff<br/>canManageShop(s, shopId) per write"]
    end

    subgraph Cache["Caching layer"]
        UC["unstable_cache 60 s<br/>STATIC keys: listProducts, getShop…<br/>queries.ts:220-221, seo-store.ts:122,154<br/>tags: ['catalog'] only"]
        Pub2["publish() admin-api.ts:23<br/>revalidateTag('catalog') + revalidatePath('/','layout')<br/>+ orders routes revalidateTag('catalog')"]
    end

    subgraph DB["PostgreSQL (Prisma)"]
        Tenant[("Shop — tenant candidate<br/>slug @unique, ownerId, status, verified<br/>NO domain field")]
        Scoped[("shopId-scoped:<br/>Product · Branch · MetalRate<br/>OrderItem · Review? · MediaAsset?")]
        Global[("GLOBAL:<br/>Category · Collection · SiteContent<br/>SeoMeta (string keys) · Order · User<br/>ShopApplication (no shopId)")]
    end

    subgraph Storage["Supabase Storage (server-side REST client)"]
        Buckets["aurelia-media (PUBLIC, all tenants)<br/>aurelia-documents (PRIVATE, admin proxy only)<br/>paths: media/&lt;rand&gt;, documents/&lt;appId&gt;/, shops/&lt;shopId&gt;/"]
    end

    Browser --> MW --> App
    Root --> Pub
    Root --> Dash
    Dash --> API
    Pub --> UC
    API -->|publish| Pub2 --> UC
    Pub --> DB
    API --> DB
    API --> Storage
```

---

## 2. Q1 — Tenant architecture

### Can `Shop` serve as the tenant boundary?

**[VERIFIED]** Yes for commerce data — it already is the scoping root in practice:

- `Shop` (`prisma/schema.prisma:56-90`): `slug @unique` (:58), `ownerId` → `User` (:82-83, single
  owner; no staff/members model exists), `status` `ShopStatus` (:79), `verified` (:80).
  **No domain/subdomain column of any kind.**
- Ownership is DB-authoritative: `currentStaff()` rebuilds `shopIds` from `user.shops` on every
  request (`src/lib/auth.ts:46-48`), and `canManageShop(s, shopId) = ADMIN || shopIds.includes(shopId)`
  (`src/lib/auth.ts:61`). Client-supplied `shopId` is always re-validated server-side — verified for
  every write route (see §5 and sub-audit A).

### Which tables/records are already scoped by `shopId` [VERIFIED]

| Table | Scoping | Evidence |
|---|---|---|
| `Product` | `shopId` NOT NULL + index | schema.prisma:140,150 |
| `Branch` | `shopId` NOT NULL, cascade | :95-96,105 |
| `MetalRate` | `shopId` + `@@unique([shopId, metal])` | :156,162 |
| `OrderItem` | `shopId` NOT NULL (multi-shop order) | :185 |
| `Review` | `shopId` **nullable** (shop- or product-level) | :202-203 |
| `MediaAsset` | `shopId` nullable (NULL ⇔ application upload) | :305-310 |
| `UploadReservation` | `shopId`/`shopApplicationId` nullable | :340-341 |

Public reads further restrict to `status: 'APPROVED'` shops only (`src/lib/queries.ts:200,212`).

### Which records are global [VERIFIED]

- **Shared marketplace taxonomy:** `Category` (:108-116), `Collection` (:248-255) — no `shopId`.
- **CMS:** `SiteContent` (:258-261) — single global key/value store; keys in use: `seo:global`
  (`seo-store.ts:90`), `page:about` (`queries.ts:311`), flat homepage keys
  (`api/admin/content/route.ts:8-10,47-48`).
- **SEO:** `SeoMeta` (:270-281) — string PK `key` (`product:<slug>`, `shop:<slug>`, `page:/route`,
  … `seo.ts:102`), **no ownership column**.
- **Commerce:** `Order` is customer-level with per-shop `OrderItem`s (:165-193) — correct for a
  marketplace cart. `Wishlist`, `User` global.
- **Pre-tenant:** `ShopApplication` (:224-245) has **no `shopId` and no FK to the `Shop` created
  from it** (`api/admin/applications/[id]/route.ts:79-80` creates the shop; the link is only
  re-established indirectly via `MediaAsset.shopApplicationId` + promoted copies).

### Tenant isolation gaps [VERIFIED]

1. **`GET /api/admin/seo/meta` returns every tenant's SEO overrides to any logged-in vendor** —
   bare `guard()` + unfiltered `listSeoOverrides()` (`api/admin/seo/meta/route.ts:88-91` →
   `seo-store.ts:157-159`) **[VERIFIED ×2]**. Dormant only because the SeoMeta table does not
   exist pre-migration; the design flaw is live in code.
2. **Shared cache keys cannot express a tenant** — `unstable_cache(fn, [key])` with a *static*
   key per function (`queries.ts:220-221`); once tenant filtering moves into ambient context the
   cached value would be keyed identically for all hosts → cross-tenant data bleed (see §8).
3. **`SiteContent`/`SeoMeta` have no tenant dimension** — a vendor storefront cannot own content
   or page SEO (PK `key` on both also collides across tenants for `page:/`-style keys).
4. **Order-level status write by a vendor** — item updates are correctly scoped
   (`{shopId: {in: s.shopIds}}`), but if all items agree the route writes the shared `Order.status`
   row (`api/admin/orders/[id]/route.ts:15-19`) — a deliberate shared-state write, not item-level
   leakage, but tenant-foreign.
5. **Vendor media upload does not check `Shop.status`** (`api/media/route.ts:46-54`,
   `upload-caps.ts`) — a PENDING/REJECTED shop can still upload.
6. **No host dimension anywhere** — 0 host reads in `src/`, no middleware: nothing today can even
   *express* "this request belongs to tenant X".

### Which relationships need modification [RECOMMENDATION]

- `SeoMeta`: add nullable `shopId` FK + index (ownership/scoping) **and** tenant-namespaced keys
  for static pages (§6 explains the PK collision).
- `SiteContent`: do **not** alter its PK; add a tenant content table beside it (§6).
- Add `ShopDomain`, `StorefrontSettings`, `StorefrontPage` (§6).
- `ShopApplication → Shop` FK: optional audit-trail fix, not required for tenancy.
- Everything else in the schema is reusable as-is.

---

## 3. Q2 — Domain architecture

### How `shopname.aurelia.com` should resolve [RECOMMENDATION]

1. Wildcard DNS `*.aurelia.com` + apex, wildcard TLS certificate (or edge-managed certs).
2. A new `src/middleware.ts` (none exists today) reads the `Host` header, normalises it
   (lowercase → strip port → strip trailing dot), and looks it up against `ShopDomain` (cached
   in-process with short TTL + tag invalidation on domain changes).
3. On hit with `status = ACTIVE` and shop `APPROVED`, it forwards an internal header
   (e.g. `x-aurelia-tenant: <shopId>`) that a server helper `getTenant()` converts into the
   request's tenant context (never a client-settable value — the header must be *stripped* from
   inbound public requests and set only by middleware).
4. On miss / inactive: see behaviour matrix below. The marketplace apex (`aurelia.com`) resolves
   to tenant = `null` (marketplace context) — the same route tree, unfiltered data.

### Domain mapping model [RECOMMENDATION]

```prisma
enum DomainKind    { SUBDOMAIN CUSTOM }
enum DomainStatus  { PENDING ACTIVE DISABLED }

model ShopDomain {
  id         String       @id @default(cuid())
  host       String       @unique        // normalised lowercase, no port
  shopId     String
  shop       Shop         @relation(fields: [shopId], references: [id], onDelete: Cascade)
  kind       DomainKind   @default(SUBDOMAIN)
  status     DomainStatus @default(ACTIVE)
  isPrimary  Boolean      @default(false)
  verifiedAt DateTime?                   // set by custom-domain challenge
  createdAt  DateTime     @default(now())
  @@index([shopId])
}
```

- **Subdomains are provisioned automatically:** on shop creation/approval insert
  `<Shop.slug>.aurelia.com` as `SUBDOMAIN`/`ACTIVE` (`Shop.slug` is already `@unique` and
  DNS-label-safe: `slugify` lowercases and maps `[^a-z0-9]+ → '-'`, slice 60, plus a 4-hex suffix —
  `admin-api.ts:25-26`; generated at `vendor/signup/route.ts:56` and
  `admin/applications/[id]/route.ts:80`).
- **Custom domains (later phase) use the same table** with `kind = CUSTOM`, created `PENDING`,
  activated only after a verification challenge (DNS TXT record or HTTP `.well-known` token)
  proves control; `verifiedAt` recorded. No redesign needed — this is why the mapping table exists
  up front.

### Behaviour matrix [RECOMMENDATION]

| Host state | Behaviour |
|---|---|
| Apex / marketplace host | Marketplace context (tenant = null) |
| Known `ShopDomain`, ACTIVE, shop APPROVED | Serve tenant storefront |
| Known domain, shop **PENDING/REJECTED** | 302 → marketplace (storefront not live yet) |
| Known domain, shop **SUSPENDED** | 302 → marketplace; existing caches purged; `noindex` never served |
| Known domain, `status = DISABLED` / unverified custom | 302 → marketplace (or 404 for custom), never render tenant |
| **Unknown** subdomain under `*.aurelia.com` | **404** — suffix matching alone must never grant tenant context |
| Unknown bare host / IP-direct | Marketplace (apex behaviour) only if host is in the explicit allowlist; otherwise 404 |

### Custom domains later

Covered by `kind = CUSTOM` above; the resolver, storefront rendering and SEO layers are
host-driven and domain-source-agnostic, so enabling custom domains is data + verification only.

### Host validation against spoofing [RECOMMENDATION]

- **Never trust `x-forwarded-host`** unless the deployment is behind a known proxy; the app
  currently reads no host headers at all (0 matches — verified), so this policy is greenfield.
  Parse `Host` first; use `x-forwarded-host` only when `x-forwarded-proto: https` and the proxy is
  configured (Next.js `allowedDevOrigins` for local multi-host dev).
- **Exact-match allowlist lookup** against `ShopDomain` + explicit apex list; never regex/suffix
  matching as the sole rule (prevents `evil.aurelia.com.attacker.tld` style confusion and
  unknown-subdomain fallback).
- **Strip-and-set the internal tenant header** in middleware so a client cannot inject
  `x-aurelia-tenant` directly.
- **Cache keys must include the tenant** (§8) — a crafted `Host` that reaches a shared cache is
  the classic cache-poisoning path.
- **Cookies stay host-only:** the session cookie is set without a `Domain` attribute
  (`auth.ts:33`), so `aurelia.com` sessions are never sent to `shopname.aurelia.com`. This is
  *good* isolation; the UX consequence (separate sign-in per host) is a product decision — see §16.

---

## 4. Q3 — Storefront architecture

**[RECOMMENDATION]** One Next.js app, ambient tenant context — no per-tenant deployments.

- **Shared routes:** every current route is shared and becomes tenant-aware via `getTenant()`.
  Public catalogue routes (`/`, `/jewellery…`, `/products/[slug]`, `/shops/[slug]`, `/categories`,
  `/collections`, `/about`) render marketplace data when tenant = null and tenant-filtered data
  otherwise. `/admin`, `/vendor`, `/login`, `/register-shop`, `/cart`, `/checkout`, `/account` are
  **platform routes served on the marketplace host only** (404/redirect on tenant hosts) — vendor
  back-offices must not live on customer-facing storefront hosts.
- **Brand/navigation resolution:** root layout (`layout.tsx:36-53`) currently renders one global
  `SiteHeader`/`SiteFooter` for all pages. It must resolve `StorefrontSettings` (name, logo,
  colors, nav items) for the tenant and fall back to marketplace chrome when tenant = null.
  The `SITE` constant (`data.ts:4-8`) is marketplace-only and must stop being the implicit
  default for tenant hosts.
- **Homepage sections:** marketplace home reads global `SiteContent` home keys
  (`queries.ts:174-177`); a storefront home should render tenant sections (hero = shop
  cover/logo, own products, own policies) from `StorefrontSettings`/`StorefrontPage`, not from
  the marketplace CMS.
- **Central marketplace stays separate** because it is simply tenant = null: unfiltered queries
  (the current behaviour), global `seo:global`, the existing sitemap/robots, and the platform
  chrome. No fork of the codebase is required — but the *default* path must remain byte-stable
  (the Phase 3 precedent: identical output until configured).

---

## 5. Q4 — Security

### Session & authentication [VERIFIED]

- Cookie `aurelia_session` = `userId.expiry.HMAC-SHA256`, `httpOnly`, `sameSite=lax`,
  `secure` in production, `path=/`, 7-day life (`auth.ts:11-34`); verification is timing-safe
  (`auth.ts:44-45`); user + `shopIds` reloaded from DB every request (`auth.ts:46-48`).
- `SESSION_SECRET` required in production (`session-secret.ts:25-32`); dev fallback never used
  in prod.
- Login: 20/5 min per IP + 5/15 min per email, `Retry-After` on 429
  (`api/auth/login/route.ts:15-25`). Limiter is **in-process fixed-window** — resets on restart,
  per-instance (`rate-limit.ts:1-28`) — a multi-instance tenant deployment would silently lose
  this protection unless moved to a shared store.
- Passwords verify only for `ADMIN`/`VENDOR` (`api/auth/login/route.ts:23`). Seeded demo vendor
  owners have **no password by design** (`prisma/seed.ts:22-25`, `DATABASE_SETUP.md:45`).

### Super Admin vs vendor access [VERIFIED]

- **ADMIN:** `canManageShop` passes unconditionally (`auth.ts:61`); platform operations are
  hard-gated `guard('ADMIN')`: taxonomy, global CMS, `seo:global`, applications queue, managers,
  application documents.
- **VENDOR:** every write re-validates `shopId` against `s.shopIds`: products
  (`admin/products/route.ts:14`, `[id]:17,46` — body `shopId` ignored, owner re-read),
  branches (`:15`, `:12,21`), rates (`:13`), shop profile (`:19`; `status`/`verified` fields
  ADMIN-only `:24-28`), media (`media/route.ts:50`), SEO per-key (`seo/meta/route.ts:38-44`
  with server-side slug→shop resolution).
- Dashboard data is scoped server-side in `loadAdminData` (`admin-queries.ts:213-261`):
  `?shop=` validated against `s.shopIds` with fallback-to-first-shop and empty-list-matches-nothing
  (`:215-216`); branches/products/orders/rates/reviews/stats scoped to the selected shop
  (`:227-231,243-244,98-101`); SEO rows filtered to own `shop:`/`product:` keys (`:256-261`).
  Vendor-facing lists that are global (categories, collections, home, about, `seo.global`) are
  public catalogue data — acceptable, noted for completeness.

### Cross-tenant data-access paths (complete, from all 28 routes) [VERIFIED]

| # | Path | Verdict |
|---|---|---|
| 1 | `GET /api/admin/seo/meta` — bare `guard()`, unfiltered rows | **GAP (design)** — any vendor reads all tenants' overrides; dormant only while the SeoMeta table is absent |
| 2 | `POST /api/applications` — upload ticket reissued to whoever posts a matching draft email (`applications/route.ts:40-51`) | **GAP** — unauthenticated takeover: rewrite fields at finalize + upload/replace documents |
| 3 | `POST /api/vendor/signup` — draft reuse/overwrite by email when no account exists (`vendor/signup/route.ts:61-76`) | **GAP (documented no-email-verification design)** — first claimer owns the draft |
| 4 | Vendor writes shared `Order.status` when all items agree (`admin/orders/[id]/route.ts:15-19`) | **Shared-state write** — no item-level cross-tenant modification; response leaks nothing |
| 5 | Vendor media upload ignores `Shop.status` (`api/media/route.ts:46-54`) | **Low** |
| 6 | Admin `GET /api/media?shopId=` filter unvalidated (`media/route.ts:161-164`) | Cosmetic (admin-only) |
| 7 | `admin/managers` resets any non-admin password by email (`managers/route.ts:18-23`) | Admin-trusted by design |
| 8 | Order lookup/cancel by number+email knowledge (`orders/route.ts:58-76`) | Documented as *not* email verification; 64-bit random numbers (`orders.ts:9-10`) |

**No other cross-tenant read/write was found**: every other `shopId` from body/params is
re-validated against the session (`media/[id]/route.ts:14-18` answers 404, not 403 — no oracle).

### Media access & deletion authorization [VERIFIED]

- Upload: `guard()` + vendor `shopId ∈ shopIds` (`media/route.ts:23,50`); admin forced to
  platform scope (`:52-53`); DB-authoritative caps under row locks (`upload-caps.ts:42-71`).
- Read/alt-edit/delete: `visible()` — vendor sees only own-shop `bucket='media'` rows, else 404
  (`media/[id]/route.ts:14-18`); DELETE re-checks references in-transaction, soft-deletes
  (`PENDING_DELETE` → object removal → `DELETED`), 409 if referenced (`:56-75`).
- Private application documents: ADMIN-only streaming proxy with `no-store`/`nosniff`
  (`admin/applications/[id]/documents/[assetId]/route.ts:12,37-47`); no signed URLs exist.
- **Shared public bucket:** all tenants' objects live in one public `aurelia-media` bucket with
  unguessable server-generated keys (16 random bytes, `media/route.ts:105`) — no per-tenant CDN
  isolation. Acceptable today; a tenant takedown cannot be enforced at the CDN layer.

### Cache leakage risks [VERIFIED + OPEN]

- Single tag `'catalog'` clears **all** tenants' entries on any write (`cache-invalidation.ts:22-28`,
  `admin-api.ts:23`) → cross-tenant *invalidation* (perf/DoS-ish), not leakage.
- **[OPEN]** whether Next's full-route/HTML cache keys include the host: pages declare
  `export const revalidate = 60` while the root layout declares `dynamic = 'force-dynamic'`
  (`layout.tsx:14`) — which wins determines whether HTML is cached at all. Must be measured
  before any tenant HTML caching is relied on (§16, Q1).
- **[VERIFIED, critical]** the `unstable_cache` key scheme is static per function
  (`queries.ts:220-221`) — tenant-blind keys would serve tenant A's data to tenant B once
  filtering is ambient. This must be refactored *before* tenant data flows (§8).

### Server-side entitlement requirements for future subscriptions [RECOMMENDATION]

- No plan/subscription/entitlement model exists anywhere in `schema.prisma` (full read) — Phase 6
  payments are deferred (`AURELIA_DEVELOPMENT_PLAN.md` §8).
- When added, entitlements must be enforced **server-side in the same pipeline as `guard()`**:
  a `requireEntitlement(feature)` step inside API writes *and* a middleware check for serving
  storefront HTML (suspend-on-nonpayment = host 302 + purge), never in components or the client.
- Session/role (`auth.ts`) and shop status (`Shop.status`) are the existing precedent for
  entitlement checks: DB-authoritative, re-read per request.

---

## 6. Q5 — SEO architecture

**Verified current state:** precedence chain `SeoMeta > auto > seo:global > layout`
(`seo.ts:255-313`); keys `kind:slug` (`seo.ts:102`); private paths hardcoded noindex
(`seo.ts:123-128` + per-layout `robots.index:false`); `/jewellery` parameter matrix
(`seo.ts:355-372`); canonical validation with cross-host *warning* not error (`seo.ts:146-194`);
single origin from `seo:global.baseUrl || SITE.url` (`seo-store.ts:125-127`, `data.ts:7`);
`metadataBase` set once in root layout (`layout.tsx:27`); **`og:url` is never set** (sub-audit B);
one global sitemap (`sitemap.ts`, force-dynamic, truthful `entityLastmods`) and one global robots
(`robots.ts:6-7` → `SITE.url/sitemap.xml`); JSON-LD on 9 page groups (Organization/WebSite,
Product+Breadcrumb, JewelryStore, ItemList, BreadcrumbList — sub-audit B table).

### Separating marketplace vs storefront SEO [RECOMMENDATION]

- **`seo:global` must become marketplace-scoped** (tenant = null context only). Storefront
  defaults (site name, description, OG defaults, `baseUrl`) move to `StorefrontSettings.seo` —
  a single global row cannot serve N hosts (its `baseUrl` would rewrite every tenant's
  `metadataBase`).
- **Per-entity overrides get ownership:** add nullable `shopId` to `SeoMeta` (index) so
  `GET /api/admin/seo/meta` can be scoped (fixes finding #1) — entity keys
  (`shop:<slug>`, `product:<slug>`) are already globally unique because slugs are, so they just
  gain an owner. **Static keys collide** (`page:/` exists once but both marketplace and a
  storefront need their own home override) → tenant static keys must be namespaced, e.g.
  `t:<shopId>:page:/`, parsed by `parseSeoKey` (`seo.ts:112`). A composite PK is *not* viable:
  `SiteContent`/`SeoMeta` primary keys cannot contain NULLs, so a sentinel tenant would be
  required — key namespacing is the lower-risk path.

### Product metadata: marketplace vs vendor page [RECOMMENDATION]

- Both hosts render `/products/<slug>` (slug globally unique — `schema.prisma:120`). The *auto*
  layer must become host-aware: canonical = the **current tenant's** absolute URL, OG/Twitter
  images and `og:url` (currently absent) built from the tenant base.
- **Duplicate-content policy [OPEN, product decision]:** two options:
  (a) *consolidate* — storefront product pages set `rel=canonical` to the marketplace product URL
  (storefronts are the shop's home; the marketplace remains the index authority) — safest for
  indexing at launch;
  (b) *self-canonical* — each host canonicalizes to itself, valid only if the pages are made
  materially distinct (different chrome, copy, structured data).
  **Recommendation: (a) at launch, per-tenant switchable via `StorefrontSettings.seo.canonicalMode`
  later.** Shop/home/about pages are distinct enough to self-canonical on both hosts.

### Per-vendor sitemap & robots [RECOMMENDATION]

- The `app/sitemap.ts` / `app/robots.ts` file conventions are single-origin by construction.
  Replace them with literal route handlers — `src/app/sitemap.xml/route.ts` and
  `src/app/robots.txt/route.ts` — that read the resolved tenant (middleware-set header) and emit:
  - **marketplace:** current behaviour, unchanged byte-for-byte;
  - **tenant:** only that tenant's URLs (`/`, its products, its shop page) on the tenant origin,
    plus `Sitemap: https://shopname.aurelia.com/sitemap.xml`;
  - **tenant robots:** same platform disallow list (`/admin`, `/vendor`, `/account`, `/cart`,
    `/checkout`, `/api` — `robots.ts:6`) with the tenant's own sitemap line.
- Suspend/disable states never emit an indexable sitemap (host redirects first).

### Structured data for independent storefronts [RECOMMENDATION]

- Storefront home/shop → tenant `Organization`/`JewelryStore` with the **tenant's** name, logo and
  `url` on the tenant host (marketplace `Organization` stays on `seo:global`, `layout` home JSON-LD
  unchanged for tenant = null).
- `Product` `offers.seller` → tenant organization URL instead of the marketplace (today the seller
  Organization is built against the marketplace base — sub-audit B, `products/[slug]/page.tsx:62-66`).
- Preserve the Phase 3 invariants: no `aggregateRating` without genuine reviews, no invented
  brand/GTIN/MPN, absolute `BreadcrumbList` — now per host.
- `sameAs` links can cross-reference marketplace ↔ storefront profiles (helps entity association).

### Indexing & duplicate content [RECOMMENDATION]

- PENDING/REJECTED/SUSPENDED shops: never serve indexable tenant HTML (redirect), matching the
  existing public-read rule that only `APPROVED` shops appear (`queries.ts:200,212`).
- Keep the `/jewellery` matrix and private-path noindex rules as-is (they are host-agnostic).
- Add `x-robots-tag` noindex on any transitional host state; unknown hosts 404 (never a soft
  duplicate of the marketplace).

---

## 7. Q6 — Database changes

### Minimum changes for tenant-aware storefronts [RECOMMENDATION]

| # | Change | Why (minimum?) | Risk |
|---|---|---|---|
| 1 | **`ShopDomain`** (new) | The only way to map host → shop; also carries future custom domains | Low — additive |
| 2 | **`StorefrontSettings`** (new, `shopId @unique` FK) | Branding/nav/homepage/SEO defaults per tenant; keeps `SiteContent` untouched | Low — additive |
| 3 | **`SeoMeta.shopId String?` + index** | Ownership for scoped reads (fixes finding #1) + tenant static-key namespacing | Medium — **requires the SeoMeta table to exist first** (§15) |
| 4 | **`StorefrontContent`** (new, `@@id([shopId, key])`) | Tenant CMS without touching `SiteContent`'s PK — avoids a data migration of existing keys | Low — additive |
| 5 | **`StorefrontPage`** (new, `shopId` + `slug` + `@@unique([shopId, slug])`) | Vendor content pages (about/policies) — can slip to Phase 3C | Low — additive |

**Evaluate `ShopDomain`:** required, exactly as modelled in §3. Reuse `Shop.slug` as the
subdomain label (already unique + DNS-safe) — no `Shop` column change needed.

**Evaluate `StorefrontSettings` vs extending `SiteContent`:** extending `SiteContent` requires
changing its `key @id` PK (composite keys cannot hold NULLs) → a data migration of every existing
row. A side table with `shopId @unique` gives 1:1 settings with zero surgery. **Choose the side
table.**

**Evaluate tenant SEO ownership:** nullable `shopId` on `SeoMeta` (reuse) + namespaced static keys
— rather than a parallel `ShopSeo` table (would duplicate the precedence machinery in `seo.ts`).

**Models reused unchanged:** `Shop` (tenant root), `Product`, `Branch`, `MetalRate`, `OrderItem`,
`Review`, `MediaAsset` (already `shopId`-scoped), `Category`/`Collection` as *shared* taxonomy with
per-tenant filtering (do **not** copy taxonomy per tenant), `SiteContent` (marketplace-global),
`Order` (marketplace cart; storefront checkout arrives with Phase 6), `User`/`Role`,
`ShopApplication`, `UploadReservation`.

**Deliberately not added:** per-tenant `Category`/`Collection` tables, per-tenant `User` rows,
a second sitemap table (generated, not stored).

---

## 8. Q7 — Caching & performance

### Existing mechanisms [VERIFIED]

| Mechanism | Where | Scope |
|---|---|---|
| `unstable_cache` 60 s, `tags:['catalog']`, **static keys** | `queries.ts:220-228` (7 fns), `seo-store.ts:122,154` | data |
| `publish()` → `revalidateTag('catalog')` + `revalidatePath('/','layout')` | `admin-api.ts:23`; callers: taxonomy, seo/meta, seo/global, shops, products, content, applications | all writes |
| `revalidateTag('catalog')` on stock changes | `api/orders/route.ts:3,50`, `api/orders/[number]/route.ts:3,50` | orders |
| `export const revalidate = 60` | 9 public pages (sub-audit B list) | routes |
| `export const dynamic = 'force-dynamic'` | root `layout.tsx:14`, `sitemap.ts:1`, `/admin`, `/vendor`, `/login` | routes |
| `no-store` fetches | `storage.ts:155`, private-doc proxy `Cache-Control: private, no-store` | storage |
| Standing contract: future Review writers must call `invalidateReviewDerived()` | `cache-invalidation.ts:7-13`, enforced by `scripts/checks-phase3.ts` source scan | reviews |

### How tenant isolation must work [RECOMMENDATION]

1. **Data cache keys must carry the tenant:** refactor `cached(fn, key)` →
   `cached(fn, key, tenantId)` so `unstable_cache` key parts become `['listProducts', tenantId]`
   (or split caches per tenant). **This is a hard prerequisite** — ambient (header-based)
   filtering with today's static keys is a cross-tenant bleed, not just a staleness bug.
2. **Tags become hierarchical:** keep `catalog` for marketplace-wide data and add
   `tenant:<shopId>`; `publish()` revalidates `tenant:<shopId>` (+ `catalog` only when the shared
   taxonomy/marketplace listing changes). A vendor edit must not rebuild every other tenant's
   pages.
3. **Route/HTML cache must be host-keyed:** [OPEN] verify Next's full-route cache key includes
   the host before enabling route caching on tenant hosts; until verified, keep tenant HTML
   per-request (root `force-dynamic` already does this) and rely on the data cache.
4. **`revalidatePath('/','layout')`** in `publish()` revalidates the marketplace root layout for
   everyone — must become tenant-scoped path+tag invalidation.
5. **Media:** unchanged (public bucket, immutable random keys, `next/image` remotePatterns);
   tenant branding images ride existing `shops/<shopId>/` paths (`promote-application.ts:96`).
6. **Sitemap/robots:** force-dynamic per request today (`sitemap.ts:1`) — per-host handlers
   inherit that; no extra invalidation needed beyond `catalog`.

### Invalidation requirements when a vendor changes store/SEO [RECOMMENDATION]

| Vendor action | Today | Required |
|---|---|---|
| Product/shop/rates/media write | `publish()` → global `catalog` | `tenant:<id>` + shared `catalog` (marketplace listing) |
| SEO override / `seo:global` save | `publish()` (`seo/meta:83`, `seo/global:33`) | per-tenant tags; `seo:global` stays marketplace-only |
| Domain added/changed | n/a | invalidate host-resolution cache + purge that tenant's route cache |
| Suspend shop | `admin/shops/[id]` `publish()` | additionally purge tenant route cache + DNS-level redirect |

---

## 9. Target architecture — diagram (deliverable 3)

```mermaid
flowchart TB
    subgraph DNS["DNS / TLS"]
        Apex["aurelia.com (marketplace)"]
        Wild["*.aurelia.com (vendor subdomains)"]
        Custom["custom domains (later, verified)"]
    end

    subgraph Edge["Next.js — one application"]
        MW["middleware.ts (NEW)<br/>normalise Host → ShopDomain lookup (cached)<br/>strip inbound x-aurelia-tenant, set internally<br/>unknown→404 · inactive/suspended→302 marketplace"]
        CTX["getTenant() request context<br/>tenant=null ⇒ marketplace"]
        Routes["Shared route tree<br/>public catalogue · products · shops · about<br/>platform routes (/admin /vendor /login …)<br/>marketplace host only"]
        Chrome["Tenant-aware root layout<br/>StorefrontSettings branding/nav<br/>metadataBase + generateMetadata per host"]
        Handlers["app/sitemap.xml/route.ts (NEW)<br/>app/robots.txt/route.ts (NEW)<br/>per-host emission"]
    end

    subgraph Cache2["Caching — tenant-scoped"]
        Keys["unstable_cache keys: fn + tenantId<br/>tags: catalog + tenant:&lt;shopId&gt;"]
        Pub3["publish(shopId) → revalidateTag(tenant:&lt;shopId&gt;)"]
    end

    subgraph DB2["PostgreSQL — additive models"]
        SD[("ShopDomain host @unique")]
        SS[("StorefrontSettings shopId @unique")]
        SP[("StorefrontPage / StorefrontContent")]
        SEO[("SeoMeta + shopId? + namespaced keys")]
        Core[("Existing scoped core:<br/>Shop Product Branch MetalRate<br/>OrderItem Review MediaAsset")]
        Global2[("Marketplace-global:<br/>Category Collection SiteContent Order User")]
    end

    subgraph Auth["Auth"]
        Cookie["aurelia_session host-only cookie (unchanged)<br/>canManageShop + requireEntitlement (future)"]
    end

    Apex --> MW
    Wild --> MW
    Custom --> MW
    MW --> CTX --> Routes
    CTX --> Chrome
    Routes --> Handlers
    Routes --> Cache2
    Routes --> DB2
    Routes --> Auth
    Pub3 -.->|vendor write| Cache2
```

---

## 10. Gap analysis — current vs required (deliverable 4)

| Capability | Current (verified) | Required | Gap |
|---|---|---|---|
| Tenant boundary | `Shop` + consistent `shopId` scoping on commerce tables | same, plus domain/settings/content/SEO ownership | **Small** — 4 additive models |
| Host resolution | 0 host reads, no middleware, no rewrites | middleware + `ShopDomain` lookup + tenant context | **Large** — greenfield |
| Domain mapping | none (no column anywhere) | `ShopDomain` incl. future custom domains | **Large** |
| Storefront branding | single `SITE` constant + global chrome | per-tenant settings + tenant-aware layout | **Large** |
| CMS | global `SiteContent` only | tenant content (`StorefrontContent`) + pages | **Medium** |
| SEO ownership | `SeoMeta` no owner; single `seo:global`/`baseUrl` | `shopId` + namespaced keys + per-tenant defaults | **Medium** (blocked by Phase 3 migration) |
| Sitemap/robots | single-origin file conventions | per-host route handlers | **Medium** |
| Cache tenancy | static keys, one `catalog` tag | tenant keys + hierarchical tags | **Large** (correctness-critical) |
| Sessions | host-only cookie (good isolation) | explicit per-host sign-in policy | **Small** (decision) |
| Staff model | single `ownerId` per shop; staff module `soon` | multi-staff + roles (later) | Deferred |
| Subscriptions | no model at all | Plan/Subscription + server-side entitlements | **Large** (Phase 3C/6) |
| Media tenancy | `shopId`-scoped auth ✓, one shared public bucket | per-tenant bucket/CDN optional later | Small |
| Tests | `checks:phase0/2/3` (19/99/108), external E2E harness (`C:\Users\anura\AppData\Local\Temp\aurelia-e2e\run.ps1`, 228 checks) | tenancy/isolation checks + per-host E2E | **Medium** |
| Security findings | seo/meta GET, draft tickets, order-status write | fixed before tenant data flows | **Blocking** |

---

## 11. Security & tenant-isolation risk register (deliverable 6)

| ID | Risk | Evidence | Sev. | Mitigation |
|---|---|---|---|---|
| R1 | Any vendor reads all tenants' SEO overrides | `api/admin/seo/meta/route.ts:88-91` (bare `guard()`) → `seo-store.ts:157-159` **[×2]** | **High** (post-migration) | Scope GET to ADMIN or `canManageShop` per key |
| R2 | Unauthenticated draft-application takeover (ticket reissued by email alone) | `api/applications/route.ts:40-51` **[×2]**; enables finalize rewrite + document upload | **High** | Require proof (signed token emailed, or account session) before reissue |
| R3 | Draft hijack at signup (first claimer of an email owns it; no email verification by design) | `api/vendor/signup/route.ts:61-76` | **Medium** | Same as R2 + document as accepted risk or add verification |
| R4 | Cross-tenant data bleed via static `unstable_cache` keys once filtering is ambient | `queries.ts:220-221` | **High (latent)** | Tenant-aware cache keys **before** tenant data flows |
| R5 | Host-blind HTML cache → cache poisoning/serving wrong tenant | [OPEN] `layout.tsx:14` force-dynamic vs 9 pages `revalidate=60` | **Unknown → High if cached** | Empirically verify host-keying; keep tenant HTML dynamic until proven |
| R6 | Vendor writes shared `Order.status` | `api/admin/orders/[id]/route.ts:15-19` | **Low-Med** | Restrict order-row transition to ADMIN or per-tenant rule |
| R7 | Vendor media upload ignores `Shop.status` | `api/media/route.ts:46-54` | **Low** | Reject when shop not APPROVED |
| R8 | Global `catalog` tag: one tenant's write rebuilds all tenants | `cache-invalidation.ts:22-28`, `admin-api.ts:23` | **Low (perf/DoS)** | Hierarchical tags (§8) |
| R9 | Single public bucket: takedown not enforceable per tenant at CDN | `setup-storage.ts:20`, `storage.ts:105-107` | **Low** | Optional per-tenant bucket/prefix policy later |
| R10 | In-process rate limiter: resets on restart, per-instance | `rate-limit.ts:1-28` | **Low-Med** at scale | Shared store (Redis/DB) when multi-instance |
| R11 | Host spoofing via forwarded headers | no host handling exists yet (0 matches) | **Preventable** | Middleware policy in §3 (strip-and-set, exact allowlist) |
| R12 | No entitlement enforcement layer exists | no subscription model in schema | **Accepted (deferred)** | `requireEntitlement` inside `guard()` pipeline + middleware serve-check |
| R13 | Order lookup by number+email knowledge | `orders/route.ts:58-76`, `orders.ts:9-10` | **Low** (documented) | Phase 6 account-backed lookups |
| R14 | `admin/managers` password reset by email (admin-trusted) | `managers/route.ts:18-23` | **Low** (by design) | Keep ADMIN-only; audit-log later |

---

## 12. Recommended implementation sequence — Phase 3A / 3B / 3C (deliverable 7)

> Slots into `AURELIA_DEVELOPMENT_PLAN.md` after Phase 3 (SEO ✅) and **before** Phase 4 (AI SEO),
> which would otherwise need rework for tenant context.

### Phase 3A — Tenancy foundations (no user-visible change)

1. **Security fixes first (independent of tenancy):** R1 seo/meta GET scoping, R2/R3 draft-ticket
   issuance, R6 order-status write, R7 media shop-status check.
2. **Schema:** `ShopDomain`, `StorefrontSettings`, `SeoMeta.shopId` (+ namespaced static keys),
   `StorefrontContent` — as a **review-only migration artifact** per project convention.
3. **Tenant context:** `src/middleware.ts` + `src/lib/tenant.ts` (`getTenant()`, host
   normalisation, allowlist, header strip-and-set). Marketplace host = tenant null; behaviour
   identical to today everywhere.
4. **Cache refactor:** tenant-aware `unstable_cache` keys + `tenant:<id>` tags + `publish(shopId)`.
5. **Checks:** new `checks:tenancy` script (host resolution, header spoofing, cache-key
   isolation, R1–R7 regressions).
   **Exit criteria:** all existing suites green (19/99/108 + 228 E2E), new tenancy checks green,
   marketplace output byte-stable.

### Phase 3B — Storefront rendering & SEO

1. Tenant-aware root layout (branding/nav/footer from `StorefrontSettings`), tenant homepage.
2. Tenant-scoped public queries (products/shops lists filtered by resolved tenant).
3. Host-aware SEO: `seoPage` base/canonical per host, per-tenant `StorefrontSettings.seo`
   defaults, `og:url`, canonical-mode option (start = consolidate, §6).
4. `app/sitemap.xml/route.ts` + `app/robots.txt/route.ts` (replacing the file conventions).
5. Tenant JSON-LD (Organization/JewelryStore/seller on tenant host), preserving Phase 3
   genuine-rating/no-invented-attribute invariants.
6. Admin/vendor UI: storefront settings editor + domain display.
   **Exit criteria:** a seeded vendor subdomain (via `hosts` file in dev) renders a branded,
   correctly-canonicalized storefront with its own sitemap/robots; marketplace unchanged.

### Phase 3C — Domains, content pages, operations, entitlements

1. Custom-domain flow (`kind=CUSTOM`, DNS TXT/HTTP challenge, `verifiedAt`, admin UI).
2. `StorefrontPage` vendor content pages (about/policies) + tenant `StorefrontContent` CMS UI.
3. Suspension/disable ops: host-level redirect + cache purge path from `admin/shops/[id]`.
4. Subscription model + `requireEntitlement` wired into `guard()`/middleware (server-side only).
5. Multi-instance rate limiting (R10) if scaling out; per-tenant bucket policy evaluation (R9).
6. Multi-staff vendor model evaluation (currently single `ownerId`; `staff` module is a
   `soon` placeholder in `vendor-dashboard.tsx:57-95`).
   **Exit criteria:** verified custom domain end-to-end; suspended tenant unreachable;
   entitlement blocks enforced server-side; full suite green.

---

## 13. Existing files that will need modification (deliverable 8)

| File | Change |
|---|---|
| `prisma/schema.prisma` | Add `ShopDomain`, `StorefrontSettings`, `StorefrontContent`, `StorefrontPage`; `SeoMeta.shopId` + index |
| `src/lib/queries.ts` | Tenant-scoped reads; tenant-aware `cached()` keys (:220-221) |
| `src/lib/seo-store.ts` | Per-tenant `getGlobalSeo`/`getSiteBase`/`getSeoOverride`; scoped `listSeoOverrides` (R1) |
| `src/lib/seo.ts` | Host-aware `resolveSeo`/`resolveSiteBase`; tenant key parsing (`t:<id>:`) |
| `src/lib/cache-invalidation.ts` | Hierarchical tags; `invalidateTenant(shopId)` |
| `src/lib/admin-api.ts` | `publish(shopId?)`; `requireEntitlement` hook point (:14-23) |
| `src/lib/auth.ts` | Unchanged core; entitlement step alongside `canManageShop` (:61) |
| `src/lib/data.ts` | `SITE` becomes marketplace-only default (:4-8) |
| `src/app/layout.tsx` | Tenant-aware chrome + per-host `metadataBase`/`generateMetadata` (:14,25-34,36-53) |
| `src/app/sitemap.ts` → replaced | Move to `app/sitemap.xml/route.ts` (§6) |
| `src/app/robots.ts` → replaced | Move to `app/robots.txt/route.ts` |
| `src/app/page.tsx` + 8 public pages | Consume tenant context; tenant JSON-LD/canonicals |
| `src/components/site-header.tsx`, `site-footer.tsx` | Tenant branding/nav |
| `src/app/api/admin/seo/meta/route.ts` | **R1 fix** — scoped GET (:88-91) |
| `src/app/api/applications/route.ts` | **R2 fix** — ticket reissue proof (:40-51) |
| `src/app/api/vendor/signup/route.ts` | **R3 fix** — draft reuse policy (:61-76) |
| `src/app/api/admin/orders/[id]/route.ts` | **R6 fix** — order-row write rule (:15-19) |
| `src/app/api/media/route.ts` | **R7 fix** — shop-status check (:46-54) |
| `src/app/api/admin/shops/[id]/route.ts` | Provision/invalidate `ShopDomain` on status changes |
| `src/lib/admin-queries.ts` | Load `StorefrontSettings`/domains for dashboards (:213-261) |
| `src/components/admin-panels.tsx`, `vendor-dashboard.tsx` | Settings/domains modules |
| `next.config.mjs` | `allowedDevOrigins` for multi-host dev |
| `scripts/checks-*.ts` (new checks) | Tenancy/isolation regressions |
| `AURELIA_DEVELOPMENT_PLAN.md` | Register Phase 3A/3B/3C |

## 14. Proposed new files (deliverable 9)

| File | Purpose |
|---|---|
| `src/middleware.ts` | Host normalisation, `ShopDomain` lookup, tenant header strip-and-set, unknown/inactive behaviour |
| `src/lib/tenant.ts` | `getTenant()` request context, host helpers, domain cache |
| `src/app/sitemap.xml/route.ts` | Per-host sitemap (replaces `app/sitemap.ts`) |
| `src/app/robots.txt/route.ts` | Per-host robots (replaces `app/robots.ts`) |
| `src/components/storefront-settings-panel.tsx` (or admin panel section) | Branding/SEO editor |
| `src/components/domain-panel.tsx` | Domain list/add/verify UI |
| `scripts/checks-tenancy.ts` | Host resolution, spoofing, cache-key isolation, R1–R7 regressions (`npm run checks:tenancy`) |
| `docs/migrations/PHASE_3A_TENANCY_MIGRATION_REVIEW.sql` | Review-only artifact (project convention: **not executed** without separate approval) |
| (later, 3C) `src/lib/entitlements.ts` | `requireEntitlement` implementation |

## 15. Migration dependencies & risks (deliverable 10)

**Dependencies**

1. **`PHASE_3_SEO_MIGRATION_REVIEW.sql` (Version 3) must be executed and approved first** — or
   folded into the 3A artifact — because `SeoMeta.shopId` cannot be added to a table that does not
   yet exist in the database (model exists in `schema.prisma`, physical table does not;
   `seo-store.ts` probes for it). **Ordering: Phase 3 SEO migration → Phase 3A migration.**
   Neither is executed by this audit.
2. Wildcard DNS + TLS certificates (ops, before 3B demos).
3. Cache refactor (3A.4) must land **before** any tenant-scoped query ships (R4).

**Risks**

| Risk | Level | Notes |
|---|---|---|
| `SeoMeta.shopId` addition depends on an unapplied table | **High ordering risk** | Documented above; guards in the Phase 3 artifact already validate unexpected state |
| Adding `shopId` backfill (parse `shop:`/`product:` keys → FK) | Medium | Rows are empty pre-migration → backfill is a no-op today; keep column nullable, index it |
| `SiteContent` PK change if someone extends it instead of side-table | **High — avoid** | Would migrate every existing key row; recommendation is side tables |
| Introducing middleware in front of 28 API routes + auth flows | Medium | Redirect loops on 401s, cookie paths, upload ticket flows must be regression-tested (existing 228-check E2E is the gate) |
| Cache key format change | Low | Cold cache only; no data at risk |
| Host-based rendering vs Next route-cache semantics | Medium (open) | R5 — verify before enabling route caching on tenant hosts |
| `ShopDomain` backfill from `Shop.slug` | Low | Deterministic `<slug>.aurelia.com`, additive, unique by construction |
| No git repository exists | Process | All Phase 0–3 + this report are uncommitted working-tree state |

---

## 16. Unresolved questions

1. **[OPEN]** Does Next's full-route/HTML cache key include the request host, and does the root
   layout's `force-dynamic` (`layout.tsx:14`) override the nine pages' `revalidate = 60`?
   Must be measured (two hosts, one path, differing content) before tenant HTML is ever cached.
2. **[OPEN — product]** Session policy across hosts: keep host-only cookies (strong isolation,
   separate sign-in per storefront) vs `Domain=.aurelia.com` (single sign-on, broader cookie
   blast radius). Recommendation: keep host-only initially.
3. **[OPEN — product]** Canonical mode for storefront product pages (consolidate vs self-canonical,
   §6) — default recommendation is consolidate at launch.
4. **[OPEN]** `Review.shopId` is nullable and no production route writes `Review` yet
   (`cache-invalidation.ts:7-13`) — the shop-vs-product scoping convention must be fixed when
   review submission is built.
5. **[OPEN]** No FK links `Shop` ↔ `ShopApplication` (approval creates the shop at
   `admin/applications/[id]/route.ts:79-80`) — audit trail relies on email/name matching.
6. **[OPEN]** `usingSampleData()` mode (`db-url.ts:8`, used across `queries.ts`) serves the static
   sample catalogue — tenancy must define it as marketplace-only (recommended) or be excluded.
7. **[OPEN]** Hosting target (`vercel.json` regions=[syd1] vs self-hosted `next start`) affects
   middleware/edge availability, wildcard cert handling and rate-limiter topology.

---

## 17. Final recommendation

**Aurelia is NOT yet ready to implement multi-tenant storefronts directly — but it is closer than
a greenfield build, and the blocking work is well-bounded. Must correct these foundations first:**

1. **Two live security findings must be fixed before any tenant data flows** — the cross-tenant
   SEO read (R1) and unauthenticated draft-ticket issuance (R2/R3), plus the smaller R6/R7 items.
   They are independent of tenancy and can ship immediately.
2. **The cache layer is tenant-blind by construction** (static `unstable_cache` keys,
   single `catalog` tag, host-unknown route cache). Refactoring keys/tags *before* tenant-scoped
   queries is mandatory — shipping tenancy on top of it would create cross-tenant data bleed (R4/R5).
3. **There is no request-level tenant concept at all** — no host reads, no middleware, no domain
   model. This is greenfield but additive: middleware + `ShopDomain` + `getTenant()` do not
   disturb existing behaviour.
4. **The Phase 3 SEO migration must be applied first** (or merged) before `SeoMeta` ownership can
   be added — a strict ordering dependency, not executed by this audit.

**What is already in good shape (verified):** the commerce data model is consistently
`shopId`-scoped; every API write re-validates ownership server-side via `canManageShop` with
DB-authoritative `shopIds`; media authorization answers 404 without oracles; sessions are
HMAC-signed, timing-safe and host-isolated; the SEO precedence machinery (`seo.ts`) is pure and
directly extensible to host-awareness; Phase 3's truthful-lastmod/capability-probe discipline
shows the codebase's verification habits hold.

**Verdict:** proceed with **Phase 3A (foundations + security + cache refactor)** as the next
phase; only after its exit criteria (all suites green, marketplace byte-stable, tenancy checks
passing) should **Phase 3B** begin storefront rendering. **Phase 3C** completes custom domains,
content pages, operations and subscription entitlements.

---

*Inspection performed read-only on 2026-12-20. No source, schema, environment or database record
was modified; no SQL or migration executed. Phase 3 SEO artifact Version 3 untouched.*
