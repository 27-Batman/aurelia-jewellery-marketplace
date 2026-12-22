/* ============================================================================
 * PHASE 3 — FULL SEO MANAGEMENT
 * MIGRATION REVIEW ARTIFACT — ** NOT EXECUTED — DO NOT RUN WITHOUT SEPARATE
 * EXPLICIT APPROVAL. Review is NOT approval to execute. **
 * ============================================================================
 *
 * File:    docs/migrations/PHASE_3_SEO_MIGRATION_REVIEW.sql
 * Version: 3 (2026-12-20) — second review round, findings 7-9:
 *          (7) timestamp precision: A0 now requires datetime_precision = 3 on
 *              SeoMeta.createdAt/updatedAt AND on all five updatedAt columns,
 *              so a stray TIMESTAMP(6)/TIMESTAMP(0) stops the migration;
 *          (8) SeoMeta primary key must be EXACTLY the single column "key"
 *              (PK column count = 1 AND that column is "key");
 *          (9) rollback export prefers CLIENT-SIDE pg_dump / \copy: plain
 *              `COPY ... TO 'file'` writes to the database SERVER's
 *              filesystem (unusable on managed hosts) and is now explicitly
 *              warned against.
 * Version: 2 (2026-12-20) — first review round, findings 1-6:
 *          (1) precondition guards RAISE EXCEPTION on unexpected existing
 *              tables/columns instead of silently skipping;
 *          (2) every pre-flight query runs cleanly on the expected
 *              pre-migration database (no references to the absent SeoMeta
 *              table — uses to_regclass / information_schema only);
 *          (3) rollback section documents permanent data loss + the mandatory
 *              export/backup step;
 *          (4) section C gives the exact final Prisma models / focused diffs
 *              and a field-by-field SQL <-> Prisma verification table;
 *          (5) backfill safety restated and enforced by guards + checks:
 *              Product/Shop updatedAt := createdAt ONLY; Category, Collection
 *              and SiteContent stay NULLable with NO fabricated timestamps;
 *          (6) validated with `npm run db:validate` (= `node scripts/prisma-cli.mjs
 *              validate`, which loads .env.local/.env — a bare `npx prisma validate`
 *              fails on missing DATABASE_URL) on the live schema AND on a patched
 *              copy containing the section C final state; read-only check suites
 *              (checks:phase0/2/3, db:verify) re-run green. No SQL from this
 *              file has been executed; no migrate/db push; no DB writes.
 *          Self-review hardening in the same round: the A0 column-set check is
 *          collation-independent (COUNT + membership, no ORDER BY string compare),
 *          and BEGIN now opens the transaction BEFORE A0 so guards + DDL commit
 *          or abort together, as the apply procedure documents.
 *
 * Status:  REVIEW ONLY. The live database does NOT contain the SeoMeta table
 *          or any updatedAt column added below (re-confirmed by read-only
 *          information_schema probes after this revision).
 *
 * WHAT IT DOES
 *   Section 0  read-only pre-flight (safe pre-migration)
 *   Section A0 precondition guards (stop on unexpected state; re-run safe)
 *   Section A  create SeoMeta
 *   Section B  updatedAt columns (Product/Shop backfilled from createdAt;
 *              Category/Collection/SiteContent nullable, no backfill)
 *   Section C  exact Prisma schema reconciliation (diff + verification table)
 *   Section D  post-flight verification (read-only)
 *   Section E  rollback (with mandatory export step and data-loss warnings)
 *
 * WHY SOME COLUMNS ARE NOT BACKFILLED (deviation from the original plan text)
 *   The plan said "updatedAt backfilled from createdAt for Product/Shop/
 *   Category/Collection". Probes of the live schema showed:
 *     - Product  : has createdAt  -> backfill is truthful, done below.
 *     - Shop     : has createdAt  -> backfill is truthful, done below.
 *     - Category : has NEITHER createdAt NOR updatedAt. There is no creation
 *                  timestamp to copy and inventing one (e.g. now()) would
 *                  fabricate a lastmod date — forbidden by the Phase 3
 *                  truthful-lastmod rule. Added NULLable, NO backfill:
 *                  existing rows keep NULL ("date unknown") and the sitemap
 *                  omits lastModified for them; later writes get real dates.
 *     - Collection: same as Category.
 *     - SiteContent: plan already specifies NULLable, no backfill.
 *
 * APPLICATION PROCEDURE (operator — NOT performed by Phase 3)
 *   0. Backup the database.
 *   1. Run section 0 pre-flight; confirm the expected rows.
 *   2. Execute sections A0, A and B in ONE transaction (A0 runs first and
 *      aborts the transaction on any unexpected state).
 *   3. Apply the section C Prisma patch, then `npx prisma generate`
 *      (client only — do NOT run prisma migrate / db push).
 *   4. Run section D post-flight verification.
 *   5. RESTART the Next server: seoFlags() memoizes the information_schema
 *      probe per process, so the running server must restart to see SeoMeta.
 *   6. Re-run: npm run checks:phase0 / checks:phase2 / checks:phase3, then
 *      the E2E suite (seo/meta PUT flips 503 -> 200; SeoMeta round-trip
 *      assertions become live).
 * ==========================================================================*/


-- ===========================================================================
-- SECTION 0 — PRE-FLIGHT (read-only; executes successfully pre-migration)
-- ===========================================================================
-- 0.1 SeoMeta must not exist yet (to_regclass returns NULL instead of erroring):
SELECT to_regclass('public."SeoMeta"') AS seo_meta_table;   -- expected: (empty/NULL)

-- 0.2 Timestamp columns on the five tables (expected PRE-migration state):
--     'createdAt' ONLY on Product and Shop; NO 'updatedAt' anywhere;
--     datetime_precision 3 everywhere (Prisma TIMESTAMP(3)).
SELECT table_name, column_name, is_nullable, data_type, datetime_precision
FROM information_schema.columns
WHERE table_schema = 'public'
  AND table_name IN ('SeoMeta', 'Product', 'Shop', 'Category', 'Collection', 'SiteContent')
  AND (column_name IN ('createdAt', 'updatedAt') OR table_name = 'SeoMeta')
ORDER BY table_name, column_name;
-- Expected: Product.createdAt, Shop.createdAt (both NOT NULL, datetime_precision
--           3); nothing else.

-- 0.3 Backfill source present on Product and Shop (required by section B1):
SELECT table_name, column_name
FROM information_schema.columns
WHERE table_schema = 'public'
  AND table_name IN ('Product', 'Shop') AND column_name = 'createdAt'
ORDER BY table_name;
-- Expected: 2 rows. If either is missing, A0.2 below raises and stops.

-- 0.4 Row-count context (read-only):
SELECT (SELECT count(*) FROM "Product")     AS products,
       (SELECT count(*) FROM "Shop")        AS shops,
       (SELECT count(*) FROM "Category")    AS categories,
       (SELECT count(*) FROM "Collection")  AS collections,
       (SELECT count(*) FROM "SiteContent") AS site_content;


-- ===========================================================================
-- SECTION A0 — PRECONDITION GUARDS (runs FIRST, inside the same transaction
-- as A + B: BEGIN is immediately below, COMMIT is at the end of section B.
-- Any unexpected existing object raises an exception and aborts the whole
-- transaction — the migration never silently continues over a foreign or
-- half-applied schema. Conversely, a fully applied (correct) schema is
-- detected here and the DDL in A/B becomes a no-op, so a re-run is safe.
-- Column-set checks are order-independent (COUNT + membership, never a
-- collation-sensitive ORDER BY string comparison).
-- ===========================================================================
BEGIN;

DO $$
DECLARE
  tbl        text;
  col_count  int;
  pk_total   int;
  pk_key     int;
  expected   constant text[] := ARRAY['key','title','description','canonical','robots','ogImage','ogTitle','ogDescription','createdAt','updatedAt'];
BEGIN
  -- A0.1 SeoMeta: absent (expected) OR exactly the expected shape (re-run).
  IF to_regclass('public."SeoMeta"') IS NOT NULL THEN
    SELECT count(*) INTO col_count
      FROM information_schema.columns
      WHERE table_schema = 'public' AND table_name = 'SeoMeta';
    IF col_count <> 10 THEN
      RAISE EXCEPTION 'SeoMeta already exists with % columns (expected 10) — refusing to continue.', col_count;
    END IF;
    IF EXISTS (
      SELECT 1 FROM information_schema.columns
      WHERE table_schema = 'public' AND table_name = 'SeoMeta'
        AND column_name <> ALL(expected)) THEN
      RAISE EXCEPTION 'SeoMeta already exists with unexpected column(s) — refusing to continue.';
    END IF;
    IF EXISTS (
      SELECT 1 FROM information_schema.columns
      WHERE table_schema = 'public' AND table_name = 'SeoMeta'
        AND (
          (column_name IN ('key', 'createdAt', 'updatedAt') AND is_nullable <> 'NO')
          OR (column_name IN ('title','description','canonical','robots','ogImage','ogTitle','ogDescription')
              AND (is_nullable <> 'YES' OR data_type <> 'text'))
          OR (column_name IN ('createdAt', 'updatedAt')
              AND (data_type <> 'timestamp without time zone'
                   OR datetime_precision <> 3
                   OR column_default IS DISTINCT FROM
                   CASE WHEN column_name = 'createdAt' THEN 'CURRENT_TIMESTAMP' ELSE NULL END))
          OR (column_name = 'key' AND data_type <> 'text')
        )) THEN
      RAISE EXCEPTION 'SeoMeta exists with unexpected types/precision/nullability/defaults — refusing to continue.';
    END IF;
    -- EXACT primary key: precisely ONE PK column, and it must be "key"
    -- (a composite PK such as (key, createdAt) fails this check).
    SELECT count(*), count(*) FILTER (WHERE kcu.column_name = 'key')
      INTO pk_total, pk_key
      FROM information_schema.table_constraints tc
      JOIN information_schema.key_column_usage kcu
        ON kcu.constraint_name = tc.constraint_name AND kcu.table_schema = tc.table_schema
      WHERE tc.table_schema = 'public' AND tc.table_name = 'SeoMeta'
        AND kcu.table_name = 'SeoMeta'
        AND tc.constraint_type = 'PRIMARY KEY';
    IF pk_total <> 1 OR pk_key <> 1 THEN
      RAISE EXCEPTION 'SeoMeta primary key must be exactly the single column "key" (found % PK column(s), % named "key") — refusing to continue.', pk_total, pk_key;
    END IF;
  END IF;

  -- A0.2 Product / Shop: updatedAt absent (pre-migration), or exactly
  --      TIMESTAMP(3) NOT NULL with no default (already applied) — precision
  --      3 included. Anything else — wrong type, wrong precision, unexpected
  --      nullability — stops the migration. The backfill source createdAt
  --      MUST exist (truthfulness requirement).
  FOREACH tbl IN ARRAY ARRAY['Product', 'Shop'] LOOP
    IF NOT EXISTS (
      SELECT 1 FROM information_schema.columns
      WHERE table_schema = 'public' AND table_name = tbl AND column_name = 'createdAt') THEN
      RAISE EXCEPTION '%.createdAt is missing — the truthful backfill source does not exist; refusing.', tbl;
    END IF;
    IF EXISTS (
      SELECT 1 FROM information_schema.columns
      WHERE table_schema = 'public' AND table_name = tbl AND column_name = 'updatedAt') THEN
      IF NOT EXISTS (
        SELECT 1 FROM information_schema.columns
        WHERE table_schema = 'public' AND table_name = tbl AND column_name = 'updatedAt'
          AND data_type = 'timestamp without time zone' AND datetime_precision = 3
          AND is_nullable = 'NO' AND column_default IS NULL) THEN
        RAISE EXCEPTION '%.updatedAt exists but is not TIMESTAMP(3) NOT NULL DEFAULT-less — refusing.', tbl;
      END IF;
    END IF;
  END LOOP;

  -- A0.3 Category / Collection / SiteContent: updatedAt absent (pre-migration),
  --      or NULLable TIMESTAMP(3) with no default — precision 3 included
  --      (already applied). A NOT NULL value here would mean someone
  --      fabricated historical dates — stop.
  FOREACH tbl IN ARRAY ARRAY['Category', 'Collection', 'SiteContent'] LOOP
    IF EXISTS (
      SELECT 1 FROM information_schema.columns
      WHERE table_schema = 'public' AND table_name = tbl AND column_name = 'updatedAt') THEN
      IF NOT EXISTS (
        SELECT 1 FROM information_schema.columns
        WHERE table_schema = 'public' AND table_name = tbl AND column_name = 'updatedAt'
          AND data_type = 'timestamp without time zone' AND datetime_precision = 3
          AND is_nullable = 'YES' AND column_default IS NULL) THEN
        RAISE EXCEPTION '%.updatedAt exists but is not NULLable TIMESTAMP(3) DEFAULT-less — refusing (no fabricated timestamps).', tbl;
      END IF;
    END IF;
  END LOOP;
END $$;


-- ===========================================================================
-- SECTION A — SeoMeta (guarded by A0.1: absent or already correct;
-- already inside the transaction opened above A0)
-- ===========================================================================

CREATE TABLE IF NOT EXISTS "SeoMeta" (
    "key"           TEXT NOT NULL,
    "title"         TEXT,
    "description"   TEXT,
    "canonical"     TEXT,
    "robots"        TEXT,
    "ogImage"       TEXT,
    "ogTitle"       TEXT,
    "ogDescription" TEXT,
    "createdAt"     TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    -- no DEFAULT: matches Prisma `@updatedAt` (the client always writes it)
    "updatedAt"     TIMESTAMP(3) NOT NULL,

    CONSTRAINT "SeoMeta_pkey" PRIMARY KEY ("key")
);

-- ===========================================================================
-- SECTION B — updatedAt columns
--   B1. Product / Shop: add -> backfill from createdAt (ONLY source) -> NOT NULL.
--       The UPDATE targets `WHERE "updatedAt" IS NULL`, so a re-run never
--       overwrites a real edit timestamp.
--   B2. Category / Collection / SiteContent: NULLable, NO backfill — there is
--       no createdAt to copy and no date may be fabricated. NULL = "date
--       unknown" -> the sitemap omits lastModified (truthful omission).
-- ===========================================================================

-- B1a. Product -------------------------------------------------------------
ALTER TABLE "Product" ADD COLUMN IF NOT EXISTS "updatedAt" TIMESTAMP(3);
UPDATE "Product" SET "updatedAt" = "createdAt" WHERE "updatedAt" IS NULL;
ALTER TABLE "Product" ALTER COLUMN "updatedAt" SET NOT NULL;

-- B1b. Shop ----------------------------------------------------------------
ALTER TABLE "Shop" ADD COLUMN IF NOT EXISTS "updatedAt" TIMESTAMP(3);
UPDATE "Shop" SET "updatedAt" = "createdAt" WHERE "updatedAt" IS NULL;
ALTER TABLE "Shop" ALTER COLUMN "updatedAt" SET NOT NULL;

-- B2a. Category (no createdAt exists — intentionally NOT backfilled) --------
ALTER TABLE "Category" ADD COLUMN IF NOT EXISTS "updatedAt" TIMESTAMP(3);

-- B2b. Collection (no createdAt exists — intentionally NOT backfilled) ------
ALTER TABLE "Collection" ADD COLUMN IF NOT EXISTS "updatedAt" TIMESTAMP(3);

-- B2c. SiteContent (plan: NULLable, no backfill) ---------------------------
ALTER TABLE "SiteContent" ADD COLUMN IF NOT EXISTS "updatedAt" TIMESTAMP(3);

COMMIT;


-- ===========================================================================
-- SECTION C — PRISMA SCHEMA RECONCILIATION (apply together with A + B, then
-- `npx prisma generate`). Verified with `npm run db:validate` (the dotenv-loading
-- wrapper `node scripts/prisma-cli.mjs validate`; a bare `npx prisma validate`
-- cannot resolve env("DATABASE_URL")) on the live
-- schema AND on a patched copy containing these exact definitions (Prisma
-- 6.19.3). Do NOT run prisma migrate / db push for Phase 3.
--
-- C.1 FOCUSED DIFF — the only changes to existing models
-- ---------------------------------------------------------------
--   model Product {                       model Shop {
--     ...                                  ...
--     createdAt DateTime @default(now())   createdAt    DateTime   @default(now())
--   + updatedAt DateTime @updatedAt      + updatedAt   DateTime   @updatedAt
--   }                                    }
--
--   model Category {                      model Collection {
--     ...                                  ...
--   + updatedAt DateTime? @updatedAt     + updatedAt   DateTime? @updatedAt
--   }                                    }
--
--   model SiteContent {                   (SeoMeta already exists in
--     key   String @id                      schema.prisma — unchanged)
--     value Json
--   + updatedAt DateTime? @updatedAt
--   }
--
-- C.2 EXACT FINAL MODELS — SeoMeta and SiteContent (small, verbatim)
-- ---------------------------------------------------------------
--   model SeoMeta {
--     key           String   @id
--     title         String?
--     description   String?
--     canonical     String?
--     robots        String?
--     ogImage       String?
--     ogTitle       String?
--     ogDescription String?
--     createdAt     DateTime @default(now())
--     updatedAt     DateTime @updatedAt
--   }
--
--   model SiteContent {
--     key       String    @id
--     value     Json
--     updatedAt DateTime? @updatedAt
--   }
--
-- C.3 SQL <-> PRISMA VERIFICATION TABLE
-- ---------------------------------------------------------------
--   Object          | SQL (final state)                        | Prisma field            | Match
--   ----------------+------------------------------------------+-------------------------+------
--   SeoMeta.key     | TEXT NOT NULL, PRIMARY KEY               | String @id              | yes
--   SeoMeta.title..ogDescription (7) | TEXT NULL               | String?                 | yes
--   SeoMeta.createdAt | TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP | DateTime @default(now()) | yes
--   SeoMeta.updatedAt | TIMESTAMP(3) NOT NULL (no default)      | DateTime @updatedAt     | yes
--   Product.updatedAt | TIMESTAMP(3) NOT NULL (backfilled)      | DateTime @updatedAt     | yes
--   Shop.updatedAt    | TIMESTAMP(3) NOT NULL (backfilled)      | DateTime @updatedAt     | yes
--   Category.updatedAt  | TIMESTAMP(3) NULL (no backfill)       | DateTime? @updatedAt    | yes
--   Collection.updatedAt| TIMESTAMP(3) NULL (no backfill)       | DateTime? @updatedAt    | yes
--   SiteContent.updatedAt| TIMESTAMP(3) NULL (no backfill)      | DateTime? @updatedAt    | yes
--
--   @updatedAt semantics: the Prisma client writes the value on every create/
--   update — hence no DB default and NOT NULL on Product/Shop/SeoMeta, and a
--   NULLable column (still client-written on create/update) where no
--   historical date exists. `timestamp without time zone` is Prisma's mapping
--   for TIMESTAMP(3)/DateTime. createdAt keeps DEFAULT CURRENT_TIMESTAMP to
--   match @default(now()) for raw inserts.
--
--   The §A0 guards enforce exactly this table: datetime_precision = 3 on
--   every TIMESTAMP(3) column listed above (SeoMeta.createdAt/updatedAt and
--   all five updatedAt columns), the nullability/defaults as shown, and the
--   SeoMeta primary key as precisely the single column "key".
-- ===========================================================================


-- ===========================================================================
-- SECTION D — POST-FLIGHT (read-only; run after A + B + C)
-- ===========================================================================
-- D1. SeoMeta exists with exactly the expected 10 columns:
SELECT column_name, data_type, is_nullable, column_default
FROM information_schema.columns
WHERE table_schema = 'public' AND table_name = 'SeoMeta'
ORDER BY ordinal_position;
-- Expected: key/title/description/canonical/robots/ogImage/ogTitle/ogDescription
--           (text), createdAt (timestamp, NOT NULL, default CURRENT_TIMESTAMP),
--           updatedAt (timestamp, NOT NULL, no default).

-- D2. updatedAt present on all five tables; NOT NULL only on Product/Shop:
SELECT table_name, is_nullable, column_default
FROM information_schema.columns
WHERE table_schema = 'public'
  AND column_name = 'updatedAt'
  AND table_name IN ('Product', 'Shop', 'Category', 'Collection', 'SiteContent')
ORDER BY table_name;
-- Expected: Product NO, Shop NO (both default NULL); Category/Collection/
--           SiteContent YES (all default NULL).

-- D3. Backfill truthfulness: Product/Shop updatedAt equals createdAt for
--     every row (the only permitted source; no other value may exist):
SELECT (SELECT count(*) FROM "Product" WHERE "updatedAt" <> "createdAt") AS product_mismatches,
       (SELECT count(*) FROM "Shop"    WHERE "updatedAt" <> "createdAt") AS shop_mismatches;
-- Expected: 0 and 0 (right after application; they diverge only on later edits).

-- D4. No fabricated dates anywhere else:
SELECT (SELECT count(*) FROM "Category"    WHERE "updatedAt" IS NOT NULL) AS category_dated,
       (SELECT count(*) FROM "Collection"  WHERE "updatedAt" IS NOT NULL) AS collection_dated,
       (SELECT count(*) FROM "SiteContent" WHERE "updatedAt" IS NOT NULL) AS sitecontent_dated;
-- Expected: 0, 0, 0 immediately after application.

-- D5. SeoMeta is empty until admins save overrides through the API/UI:
SELECT count(*) AS seo_meta_rows FROM "SeoMeta";
-- Expected: 0.


-- ===========================================================================
-- SECTION E — ROLLBACK (only what this file creates/extends)
-- ===========================================================================
-- !! WARNING — PERMANENT DATA LOSS !!
--   * DROP TABLE "SeoMeta" PERMANENTLY DESTROYS every page/entity SEO
--     override saved after this migration (titles, descriptions, canonicals,
--     robots directives, OG fields). There is NO undo: Prisma soft-deletes
--     nothing here, and the rows exist only in this table.
--   * Dropping "updatedAt" on Product/Shop permanently loses the Phase 3
--     edit timestamps (createdAt stays intact, so lastmod falls back to it).
--   * Dropping "updatedAt" on Category/Collection/SiteContent loses whatever
--     dates were written since the migration (usually all NULL).
--
-- MANDATORY BEFORE ANY ROLLBACK AFTER THE FEATURE HAS BEEN USED:
--   1. Export SeoMeta first. PREFER CLIENT-SIDE TOOLS — the export must land
--      on a filesystem YOU can read:
--        pg_dump "$DATABASE_URL" --data-only --table='"SeoMeta"' \
--          --file=seo-meta-backup-$(date +%Y%m%d).sql
--      or the psql client command (runs locally, writes to your path):
--        \copy (SELECT * FROM "SeoMeta") TO 'seo-meta-export.csv' WITH (FORMAT csv, HEADER)
--      or a JSON snapshot, still client-side:
--        \copy (SELECT jsonb_agg(to_jsonb(m)) FROM "SeoMeta" m) TO 'seo-meta-export.json'
--      CAUTION — server-side paths: plain SQL `COPY ... TO 'file'` (no
--      leading backslash) writes to the DATABASE SERVER's filesystem, not
--      yours. On managed hosts (Supabase/Neon/RDS/…) that directory is
--      typically not writable, not visible, or not retrievable by you, so the
--      statement fails — or succeeds into a location you can never read.
--      Always use \copy (psql) or pg_dump so the export exists where you can
--      actually open it before any rollback runs.
--   2. Take a full database backup (pg_dump of the whole DB) — this is the
--      only complete safety net for the updatedAt columns.
--   3. Store the export with your normal backup retention BEFORE running any
--      statement below. Without an export, rollback after real usage is
--      data-destructive and irreversible.
--
-- Statements (run only after 1-3, and revert the section C schema patch +
-- `npx prisma generate` afterwards; restart the Next server):
--   DROP TABLE IF EXISTS "SeoMeta";
--   ALTER TABLE "Product"     DROP COLUMN IF EXISTS "updatedAt";
--   ALTER TABLE "Shop"        DROP COLUMN IF EXISTS "updatedAt";
--   ALTER TABLE "Category"    DROP COLUMN IF EXISTS "updatedAt";
--   ALTER TABLE "Collection"  DROP COLUMN IF EXISTS "updatedAt";
--   ALTER TABLE "SiteContent" DROP COLUMN IF EXISTS "updatedAt";

/* END OF ARTIFACT — NOT EXECUTED. Execution requires separate explicit
   approval; this review cycle is not that approval. */
