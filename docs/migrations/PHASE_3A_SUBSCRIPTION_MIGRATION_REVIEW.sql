/* ============================================================================
 * PHASE 3A — SUBSCRIPTIONS & ENTITLEMENTS
 * MIGRATION REVIEW ARTIFACT v3 — ** NOT EXECUTED — DO NOT RUN WITHOUT SEPARATE
 * EXPLICIT APPROVAL. Review is NOT approval to execute. **
 * ============================================================================
 *
 * File:    docs/migrations/PHASE_3A_SUBSCRIPTION_MIGRATION_REVIEW.sql
 * Version: 3 (2026-12-23) — review round 3, findings 1-4, PLUS the round-4
 *          corrections folded into this file: D20 independence from the Phase
 *          3 SEO migration, first-install-only seed post-flight, explicit
 *          ok/FAIL rows, and the documented binary-MB unit convention
 *          (see §CHANGELOG).
 *
 * Status:  REVIEW ONLY. The live database does NOT contain any of the six
 *          subscription tables, either enum type, or any Plan/PlanFeature row
 *          (re-confirmed by read-only information_schema probes; no SQL from
 *          this file has been executed; no prisma migrate / db push).
 *
 * INDEPENDENCE: this artifact creates ONLY new objects. It does not touch the
 *   Phase 3 SEO artifact (PHASE_3_SEO_MIGRATION_REVIEW.sql, Version 3) — that
 *   file remains unexecuted and unmodified, and neither migration depends on
 *   the other. Both are review artifacts executed only on separate approval.
 *
 * TRANSACTION BOUNDARIES (explicit and consistent — THIS FILE OWNS ITS OWN
 *   TRANSACTION; the client must not add a second one):
 *   Section 0  runs OUTSIDE any transaction (read-only, autocommit).
 *   Section A  opens the transaction:  BEGIN;
 *   Section A  guards + Section B DDL + Section C seed run INSIDE it.
 *   Section C  ends with an explicit  COMMIT;   <-- the v1 file was missing it
 *   Section D  post-flight verification runs OUTSIDE (read-only, autocommit).
 *   Section E  rollback is commented out and inert — never executed.
 *
 *   DO NOT pass --single-transaction to psql. That client flag would wrap this
 *   file in a SECOND transaction around statements that already open their own
 *   (psql reports "there is already a transaction in progress") and would issue
 *   its own COMMIT at the end of the file — i.e. it would also commit before
 *   Section D, which must stay outside the transaction. One owner, one COMMIT.
 *
 *   EXACT COMMANDS — three psql sessions, each with ON_ERROR_STOP=1.
 *   ph3a-slice.awk (ships beside this file) cuts this artifact at its section
 *   banners, so each slice is a complete, syntactically valid script. The
 *   leading " * " on the lines below is this comment's decoration — delete it
 *   when copy-pasting.
 *
 *     FILE=docs/migrations/PHASE_3A_SUBSCRIPTION_MIGRATION_REVIEW.sql
 *     SLICE=docs/migrations/ph3a-slice.awk
 *
 *     # 1) PRE-FLIGHT — Section 0 only (read-only, autocommit, NO transaction)
 *     awk -f "$SLICE" -v a="SECTION 0" -v b="SECTION A" "$FILE" | psql "$DATABASE_URL" -v ON_ERROR_STOP=1
 *
 *     # 2) MIGRATION — Sections A + B + C in ONE transaction (the file's own
 *     #    BEGIN ... COMMIT). The guards run BEFORE any DDL; an error aborts
 *     #    the open transaction and the server rolls it back on disconnect, so
 *     #    A+B+C are all-or-nothing — a partially committed schema is not
 *     #    possible, and a foreign/partial database is rejected by Section A.
 *     awk -f "$SLICE" -v a="SECTION A" -v b="SECTION D" "$FILE" | psql "$DATABASE_URL" -v ON_ERROR_STOP=1
 *
 *     # 3) POST-FLIGHT — Section D only (read-only; re-running it is safe)
 *     awk -f "$SLICE" -v a="SECTION D" -v b="SECTION E" "$FILE" | psql "$DATABASE_URL" -v ON_ERROR_STOP=1
 *
 *   The same three phases run in ONE session (Section 0 still executes before
 *   BEGIN and Section D after COMMIT, so both remain outside the transaction):
 *     psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f "$FILE"
 *
 *   Reading the results: command 1 must print 0 tables / 0 enums; command 2
 *   exiting non-zero means NOTHING was committed; command 3 must print 'ok'
 *   on every always-on row and exit 0. Its first-install rows print
 *   'SKIP (run Sections A-D in one session)' in this split flow
 *   (ph3a_state is session-scoped) — run the one-session variant to have
 *   them asserted: 'ok' on a fresh database, 'ok (re-run: …)' when re-run.
 *
 * WHAT IT DOES
 *   Section 0  Pre-flight: read-only inventory of the current database.
 *   Section A  Guards: classifies the database as FRESH / APPLIED / FOREIGN /
 *              PARTIAL and REJECTS anything that is not exactly what this file
 *              would produce — exact column names, counts, data types,
 *              nullability, timestamp precision, defaults, primary keys,
 *              unique AND secondary indexes (ordered columns, uniqueness,
 *              validity and the full index definition), foreign keys with
 *              their referenced table / columns / ON DELETE / ON UPDATE
 *              actions, CHECK constraints with their FULL expression and
 *              validation status, and the exact enum labels IN ORDER. Only
 *              exactly (0 tables / 0 enums) or (6 tables / 2 enums) is ever
 *              accepted; every partial or foreign state RAISES before DDL.
 *   Section B  Idempotent DDL: 2 enum types, 6 tables, 8+6 indexes, 8 FKs,
 *              7 CHECK constraints. Every ADD is existence-guarded, so a re-run
 *              of B alone never errors and never redefines anything — and
 *              B3.1 / B5.1 then ASSERT the definitions, so a pre-existing
 *              same-named index or CHECK with the wrong shape is rejected
 *              instead of silently skipped by IF NOT EXISTS / has_con.
 *   Section C  Seed: 3 plans (Free 0 / Growth 1499 / Professional 3499 NPR —
 *              prices unchanged) and 57 PlanFeature rows (19 keys x 3 plans)
 *              for the APPROVED plan matrix, ON CONFLICT DO NOTHING.
 *   Section D  Post-flight, in TWO tiers:
 *              ALWAYS (exact schema/integrity — unchanged by any admin edit):
 *                the six tables, both enum label orders, 8 FKs, the seven
 *                CHECK definitions, seed SHAPE (3 plans / 57 rows / 19 keys
 *                each), referential integrity, the six unique indexes and the
 *                eight secondary index definitions.
 *              FIRST-INSTALL (the approved seed VALUES): prices, enabled
 *                counts, the matrix rows, and "the seed created no rows" —
 *                asserted exactly when this run classified the database
 *                FRESH. On a re-run (APPLIED) they report 'ok (re-run: …)'
 *                instead of failing, because Super Admin may legitimately
 *                have edited plan prices/entitlements, or the system may now
 *                hold live subscription rows.
 *              Every row prints an explicit 'ok' / 'FAIL' (a failing check
 *              can never vanish as a missing row).
 *   Section E  Rollback (review only): requires an explicit pg_dump export
 *              first and prints a data-loss warning.
 *
 * CHANGELOG v1 -> v2 (every reviewer correction):
 *   1. Plan matrix corrected to the approved values (published 30/250/1000,
 *      branches 1/3/10, staff 0/2/10, media 500MB/5GB/20GB, landing pages
 *      0/5/20, homepage sections 4/10/unlimited, SEO-managed pages
 *      Basic/250/1000, redirects 0/50/500) + 4 new entitlement keys
 *      (branches.limit, landingpages.limit, homepagesections.limit,
 *      seo.pages_limit) => 19 keys x 3 plans = 57 feature rows.
 *      Monthly prices NOT changed (0 / 1499 / 3499).
 *   2. Lifecycle expanded to the nine agreed states — enum now carries FREE,
 *      PENDING, GRACE_PERIOD and SUSPENDED alongside the original five.
 *   3. Transaction handling fixed: Section A opens BEGIN; Section C now ends
 *      with the promised COMMIT (v1 declared a transaction and never closed it).
 *   4. Guards strengthened from table-existence to exact schema introspection
 *      (columns/types/nullability/precision/defaults/PK/unique indexes/FKs/
 *      enum labels+order), with FOREIGN and PARTIAL states rejected.
 *   5. Foreign keys validated against pg_catalog (referenced table, key
 *      columns, confupdtype/confdeltype) — a duplicate constraint name is no
 *      longer accepted as proof of correctness.
 *   6. SubscriptionPayment now references its Subscription (nullable FK, so a
 *      first payment can still precede lazy materialisation) and stores the
 *      billing period it covered (periodStart/periodEnd) — planId stays a
 *      snapshot, so renewals and plan changes remain auditable.
 *   7. Database-level integrity: CHECK constraints reject negative prices,
 *      amounts and limits, out-of-range coversMonths (1..12) and inverted
 *      billing periods — the same rules the application enforces.
 *
 * CHANGELOG v2 -> v3 (review round 3, findings 1-4):
 *   1. [Critical] Section A2 classification made explicit. The mixed state
 *      "zero subscription tables but exactly one of the two enum types" now
 *      has its own branch with a dedicated REJECT message; only exactly
 *      (0 tables / 0 enums = FRESH) and (6 tables / 2 enums = APPLIED) are
 *      accepted, and EVERY other combination — partial, foreign, or this
 *      mixed state — raises before any DDL runs.
 *   2. [High] CHECK guards compare the FULL definition, not just the name.
 *      pg_temp.ph3a_checks() now returns 'name|pg_get_constraintdef|
 *      convalidated'; all seven expected definitions are asserted in the
 *      APPLIED schema guard (A3.5) and again after the guarded ADDs (B5.1),
 *      and Section D5 verifies them post-flight. A same-named CHECK carrying
 *      a wrong expression (or added NOT VALID) is rejected instead of being
 *      silently skipped by ph3a_has_con().
 *   3. [Medium] All eight secondary (non-unique) indexes are verified
 *      exactly — name, indexed table, ordered key columns, indisunique,
 *      indisvalid and the full pg_get_indexdef — by the new
 *      pg_temp.ph3a_idxs(): in the APPLIED guard (A3.7), right after the
 *      guarded CREATE INDEX IF NOT EXISTS statements (B3.1) and post-flight
 *      (D21). A same-named index with the wrong definition is rejected
 *      instead of accepted via IF NOT EXISTS.
 *   4. Storage-unit terminology unified: media.storage_limit is MB EVERYWHERE
 *      — UI label, entitlement registry, this seed and the enforcement
 *      conversion — with one documented conversion (1 MB = 1,048,576 bytes,
 *      the same binary MB every upload cap uses; GB = 1024 MB). The stray
 *      "MEBIBYTES" wording is gone. Values (500 / 5120 / 20480 = the
 *      APPROVED 500 MB / 5 GB / 20 GB matrix) are unchanged.
 *   5. New guard arrays sort with COLLATE "C" so their expected order never
 *      depends on the server's collation.
 *      (Expected definition strings were captured from pg_get_constraintdef /
 *      pg_get_indexdef on PostgreSQL 17.5 by running this file's B1/B2/B3/B5
 *      DDL in an ephemeral throwaway cluster — the PROJECT database was never
 *      touched.)
 *   6. Latent guard bugs found by exercising the helpers in that scratch
 *      cluster (the guards had never executed before — the live database has
 *      never had these tables):
 *      a. ph3a_fks concatenated pg_catalog "char" action codes without an
 *         explicit cast — ambiguous operator on PostgreSQL 17 — so
 *         confupdtype/confdeltype are now cast to text (A1 CREATE failed).
 *      b. A3.4's expected action letters were transposed (del|upd) for the
 *         three asymmetric FKs, so the guard would have rejected its own
 *         correct DDL: they are now upd|del per the helper's documented
 *         order — Subscription_planId c|r, SubscriptionPayment_planId c|r,
 *         SubscriptionPayment_subscriptionId c|n — matching the DDL, which
 *         matches prisma/schema.prisma (Restrict / Restrict / SetNull).
 *
 * CHANGELOG — v3 corrections (review round 4, 2026-12-23):
 *   1. [D20 independence] D20 used to verify that the PHASE 3 SEO artifact's
 *      SeoMeta table existed — a dependency on a SEPARATE, unexecuted
 *      migration: on any database where Phase 3 SEO has not run (i.e. every
 *      database today), D20 silently returned no row at all. D20 now
 *      verifies Phase 3A's OWN six unique indexes (name + ordered columns)
 *      and no SQL in this file references any Phase 3 SEO object (this
 *      changelog is the only place the old dependency is named, in past
 *      tense). Both migrations stay independent; neither probes the other.
 *   2. [Post-flight first-install vs re-run] D9-D15 (approved prices /
 *      enabled counts / matrix values) and D16-D17 ("the seed created no
 *      rows") are FIRST-INSTALL checks. They assert the approved seed
 *      exactly when this run classified the database FRESH; on a re-run
 *      against an already-applied database they report
 *      'ok (re-run: …)' and never fail because Super Admin legitimately
 *      edited plan prices/entitlements or live subscription rows now exist.
 *      Exact SCHEMA verification (D1-D8, D18-D21) is unchanged and stays
 *      enforced on every run. The run state comes from pg_temp.ph3a_state,
 *      which is now kept for the whole session (NOT ON COMMIT DROP) so it
 *      survives the COMMIT that closes Section C; if Section D runs in a
 *      separate session a prologue (D0) stamps it 'UNKNOWN' and the gated
 *      rows report SKIP (same convention as D5/D21). The prologue exists
 *      because PostgreSQL resolves pg_temp relations/functions at PLAN time —
 *      it creates only session-local TEMP objects, never project data.
 *   3. [Explicit rows] Every Section D row now prints 'ok' or 'FAIL' via
 *      CASE — the WHERE-style rows (the defect class D20 exhibited) could
 *      disappear silently when their predicate failed.
 *   4. [Trial rules — application layer, docs and tests; NO schema change]
 *      one trial per SHOP (not per owner), Professional entitlements for
 *      exactly 14 days, automatic return to Free when the trial expires,
 *      and the paid-renewal grace window (PAST_DUE / GRACE_PERIOD) can
 *      never extend a trial. See docs/SUBSCRIPTION_LIFECYCLE.md §3.
 *   5. [Storage unit] "Aurelia's binary MB convention" is now documented
 *      explicitly wherever the unit appears: MB always means the BINARY
 *      megabyte (1 MB = 1,048,576 bytes) and GB = 1024 MB, matching every
 *      upload cap. APPROVED VALUES UNCHANGED (500 / 5120 / 20480).
 *
 * CHANGELOG — v3 corrections (final engineering pass, 2026-12-24):
 *   6. [Operator instructions — no schema change] The header recommended
 *      `psql --single-transaction` while this file opens BEGIN and executes
 *      COMMIT itself: a conflicting, nested transaction wrapper that would
 *      also issue its own COMMIT at the end of the file — i.e. it would commit
 *      before Section D, which must run outside the transaction. The flag is
 *      gone: this file owns its single transaction, ON_ERROR_STOP=1 stays on
 *      every command, and the exact pre-flight / migration / post-flight
 *      commands are now spelled out (ph3a-slice.awk ships beside this file).
 *      An error still aborts Sections A-C as one unit; rollback stays
 *      commented and inert.
 *   7. [Trial expiry vs a pending payment — application layer, docs and tests;
 *      NO schema change] docs/SUBSCRIPTION_LIFECYCLE.md claimed
 *      TRIALING -> PENDING when a payment is submitted during a trial. The
 *      service deliberately never does this, and doing it would be WRONG: a
 *      lapsed trial sitting in PENDING falls into the paid-renewal grace window
 *      (PAST_DUE with graceEnd = trialEnd + 7 days) and would hand out seven
 *      extra days of Professional entitlements. The rule is now explicit in the
 *      service (a trial is never moved to PENDING — the PENDING payment row IS
 *      the record; the lifecycle clock is applied before any status decision),
 *      stated in the lifecycle doc, and covered by tests.
 *
 * SOURCE OF TRUTH: prisma/schema.prisma (validated). This file was written
 *   FROM the schema, not the reverse; checks-subscriptions.ts asserts the two
 *   agree on column counts per table and on the approved matrix.
 *
 * PROCEDURE (operator, after approval) — the exact psql commands are the
 *   three in TRANSACTION BOUNDARIES above (pre-flight / migration /
 *   post-flight); ON_ERROR_STOP=1 on every one of them:
 *   0. Back up the database first (pg_dump) — Section E has no undo.
 *   1. Run command 1 (pre-flight, Section 0) and confirm the FRESH profile:
 *      "Plan tables present" = 0, "Enum types present" = 0.
 *   2. Run command 2 (Sections A + B + C in ONE transaction, BEGIN ... COMMIT).
 *      A non-zero exit means nothing was committed — fix and re-run.
 *   3. Run command 3 (post-flight, Section D) and confirm every always-on
 *      check returns 'ok' with exit code 0; first-install rows print
 *      'SKIP (run Sections A-D in one session)' in this split flow. For the
 *      full seed assertion run the one-session variant once below: 'ok' on a
 *      fresh database, 'ok (re-run: …)' when re-run.
 *   4. Run `npm run db:generate` ONLY if the Prisma client needs regenerating
 *      (never `prisma migrate`, never `prisma db push`).
 *   5. RESTART the Next server: the subscription capability probe is memoized
 *      per process, so a running server keeps answering pre-migration until
 *      restarted.
 *   6. Run `npm run checks:subscriptions:live` (behavioural suite) and the
 *      E2E harness.
 * ========================================================================== */


/* ===========================================================================
 * SECTION 0 — PRE-FLIGHT INVENTORY (read-only, outside the transaction)
 * -------------------------------------------------------------------------
 * Expectation BEFORE first apply:
 *   "Plan tables present"            = 0
 *   "Enum types present"             = 0
 *   "Subscription columns on Shop"   = 0
 * =========================================================================== */

SELECT 'Plan tables present' AS check,
       COUNT(*)::text AS value
  FROM information_schema.tables
 WHERE table_schema = 'public'
   AND table_name IN ('Plan','PlanFeature','Subscription','SubscriptionPayment',
                      'SubscriptionEvent','EntitlementOverride')
UNION ALL
SELECT 'Enum types present', COUNT(*)::text
  FROM pg_type t
  JOIN pg_namespace n ON n.oid = t.typnamespace
 WHERE n.nspname = 'public'
   AND t.typname IN ('SubscriptionStatus','PaymentStatus')
UNION ALL
SELECT 'Subscription columns on Shop', COUNT(*)::text
  FROM information_schema.columns
 WHERE table_schema = 'public'
   AND table_name = 'Shop'
   AND column_name IN ('subscriptionId','subscriptionStatus','planId');

/* ===========================================================================
 * SECTION A — GUARDS (inside the transaction: BEGIN is opened here)
 * -------------------------------------------------------------------------
 * A1  Helper functions in pg_temp (session-scoped, never touch "public").
 * A2  Classify the database: FRESH / APPLIED / FOREIGN / PARTIAL — only
 *      (0/0) and (6/2) are accepted; every other state RAISES here.
 * A3  Exact schema verification of everything this file would create:
 *      columns, PKs, unique indexes, secondary index definitions, FKs,
 *      CHECK definitions + validation status, enum labels, seed shape.
 *
 * Any deviation raises an exception, which aborts the whole transaction
 * (Sections B and C included) — a foreign or partially applied schema is
 * never silently accepted.
 * =========================================================================== */

BEGIN;

-- ------------------------------------------------------------- A1 helpers

-- Column signature: 'name|type|nullable|default' in ordinal order.
CREATE FUNCTION pg_temp.ph3a_cols(tbl text) RETURNS text[] AS $$
  SELECT ARRAY(
    SELECT c.column_name
           || '|' ||
           CASE
             WHEN c.data_type = 'timestamp without time zone'
               THEN 'timestamp(' || c.datetime_precision || ')'
             WHEN c.data_type = 'USER-DEFINED' THEN c.udt_name
             ELSE c.data_type
           END
           || '|' || c.is_nullable
           || '|' || COALESCE(c.column_default, '<none>')
      FROM information_schema.columns c
     WHERE c.table_schema = 'public' AND c.table_name = tbl
     ORDER BY c.ordinal_position)
$$ LANGUAGE sql STABLE;

-- Primary key columns in key order ('<none>' when absent).
CREATE FUNCTION pg_temp.ph3a_pk(tbl text) RETURNS text AS $$
  SELECT COALESCE((
    SELECT string_agg(a.attname, ',' ORDER BY k.ord)
      FROM pg_index i
      JOIN pg_class c ON c.oid = i.indrelid
      JOIN unnest(i.indkey) WITH ORDINALITY AS k(attnum, ord) ON true
      JOIN pg_attribute a ON a.attrelid = c.oid AND a.attnum = k.attnum
     WHERE c.relname = tbl AND i.indisprimary), '<none>')
$$ LANGUAGE sql STABLE;

-- Unique indexes (excluding the PK): 'indexname|col1,col2'.
CREATE FUNCTION pg_temp.ph3a_uqs(tbl text) RETURNS text[] AS $$
  SELECT ARRAY(
    SELECT ix.relname || '|' || (
             SELECT string_agg(a.attname, ',' ORDER BY k.ord)
               FROM unnest(i.indkey) WITH ORDINALITY AS k(attnum, ord)
               JOIN pg_attribute a ON a.attrelid = i.indrelid AND a.attnum = k.attnum)
      FROM pg_index i
      JOIN pg_class c ON c.oid = i.indrelid
      JOIN pg_class ix ON ix.oid = i.indexrelid
     WHERE c.relname = tbl AND i.indisunique AND NOT i.indisprimary
     ORDER BY ix.relname)
$$ LANGUAGE sql STABLE;

-- Foreign keys: 'constraint|referenced_table|ref_cols|local_cols|upd|del'
-- (upd/del are Postgres action letters: a=NO ACTION r=RESTRICT c=CASCADE
--  n=SET NULL d=SET DEFAULT) — a duplicate NAME is never accepted as proof.
CREATE FUNCTION pg_temp.ph3a_fks(tbl text) RETURNS text[] AS $$
  SELECT ARRAY(
    SELECT con.conname
           || '|' || rf.relname
           || '|' || (SELECT string_agg(a.attname, ',' ORDER BY k.ord)
                        FROM unnest(con.confkey) WITH ORDINALITY AS k(attnum, ord)
                        JOIN pg_attribute a ON a.attrelid = con.confrelid AND a.attnum = k.attnum)
           || '|' || (SELECT string_agg(a.attname, ',' ORDER BY k.ord)
                        FROM unnest(con.conkey) WITH ORDINALITY AS k(attnum, ord)
                        JOIN pg_attribute a ON a.attrelid = con.conrelid AND a.attnum = k.attnum)
           || '|' || con.confupdtype::text
           || '|' || con.confdeltype::text
      FROM pg_constraint con
      JOIN pg_class c ON c.oid = con.conrelid
      JOIN pg_class rf ON rf.oid = con.confrelid
     WHERE c.relname = tbl AND con.contype = 'f'
     ORDER BY con.conname)
$$ LANGUAGE sql STABLE;

-- CHECK constraints on a table: 'name|definition|validated'.
-- The FULL definition (pg_get_constraintdef) and the validation flag
-- (pg_constraint.convalidated) are part of the signature (round-3 finding 2):
-- a constraint that merely carries the right name but a different expression,
-- or that was added NOT VALID, is never accepted.
CREATE FUNCTION pg_temp.ph3a_checks(tbl text) RETURNS text[] AS $$
  SELECT ARRAY(
    SELECT con.conname
           || '|' || pg_get_constraintdef(con.oid)
           || '|' || con.convalidated::text
      FROM pg_constraint con
      JOIN pg_class c ON c.oid = con.conrelid
     WHERE c.relname = tbl AND con.contype = 'c'
     ORDER BY con.conname COLLATE "C")
$$ LANGUAGE sql STABLE;

-- Secondary (non-unique, non-PK) indexes across the six subscription tables:
-- 'indexname|table|col1,col2|unique|valid|definition'.
-- 'definition' is pg_get_indexdef — the whole CREATE INDEX statement — so an
-- index that carries the right name but points at different columns, is
-- unique when it should not be, or is INVALID, is rejected
-- (round-3 finding 3).
CREATE FUNCTION pg_temp.ph3a_idxs() RETURNS text[] AS $$
  SELECT ARRAY(
    SELECT ix.relname
           || '|' || c.relname
           || '|' || (
               SELECT string_agg(a.attname, ',' ORDER BY k.ord)
                 FROM unnest(i.indkey) WITH ORDINALITY AS k(attnum, ord)
                 JOIN pg_attribute a ON a.attrelid = i.indrelid AND a.attnum = k.attnum)
           || '|' || i.indisunique::text
           || '|' || i.indisvalid::text
           || '|' || pg_get_indexdef(i.indexrelid)
      FROM pg_index i
      JOIN pg_class c ON c.oid = i.indrelid
      JOIN pg_class ix ON ix.oid = i.indexrelid
     WHERE c.relname IN ('Plan','PlanFeature','Subscription','SubscriptionPayment',
                         'SubscriptionEvent','EntitlementOverride')
       AND NOT i.indisprimary
       AND NOT i.indisunique
     ORDER BY ix.relname COLLATE "C")
$$ LANGUAGE sql STABLE;

-- Enum labels IN ORDER (enumsortorder) — ordering is part of the contract.
CREATE FUNCTION pg_temp.ph3a_enum(enum_name text) RETURNS text[] AS $$
  SELECT ARRAY(
    SELECT e.enumlabel
      FROM pg_enum e
      JOIN pg_type t ON t.oid = e.enumtypid
      JOIN pg_namespace n ON n.oid = t.typnamespace
     WHERE n.nspname = 'public' AND t.typname = enum_name
     ORDER BY e.enumsortorder)
$$ LANGUAGE sql STABLE;

-- Does a named constraint already exist on tbl?
CREATE FUNCTION pg_temp.ph3a_has_con(tbl text, con text) RETURNS boolean AS $$
  SELECT EXISTS (
    SELECT 1 FROM pg_constraint
     WHERE conname = con
       AND conrelid = format('public.%I', tbl)::regclass)
$$ LANGUAGE sql STABLE;

-- Exact array comparison with a readable diff in the error.
CREATE FUNCTION pg_temp.ph3a_assert(actual text[], expected text[], label text) RETURNS void AS $$
BEGIN
  IF actual IS DISTINCT FROM expected THEN
    RAISE EXCEPTION E'PHASE_3A: % mismatch.\n  expected: %\n  actual:   %',
      label,
      array_to_string(expected, E'\n            '),
      array_to_string(actual,   E'\n            ');
  END IF;
END;
$$ LANGUAGE plpgsql;

-- All seven expected CHECK signatures ('name|definition|validated'), asserted
-- table by table so a mismatch prints a readable diff. Used by the APPLIED
-- guard (A3.5), by B5.1 after the guarded ADDs, and (via ph3a_checks_ok) by
-- Section D. Definition strings are pg_get_constraintdef output captured from
-- PostgreSQL 17.5 for exactly the constraints B5 creates.
CREATE FUNCTION pg_temp.ph3a_assert_checks() RETURNS void AS $$
BEGIN
  PERFORM pg_temp.ph3a_assert(pg_temp.ph3a_checks('Plan'),
    ARRAY['Plan_priceMonthly_ck|CHECK (("priceMonthly" >= 0))|true'],
    'Plan CHECKs (name|definition|validated)');
  PERFORM pg_temp.ph3a_assert(pg_temp.ph3a_checks('PlanFeature'),
    ARRAY['PlanFeature_limitValue_ck|CHECK ((("limitValue" IS NULL) OR ("limitValue" >= 0)))|true'],
    'PlanFeature CHECKs (name|definition|validated)');
  PERFORM pg_temp.ph3a_assert(pg_temp.ph3a_checks('Subscription'),
    ARRAY['Subscription_graceEnd_ck|CHECK ((("graceEnd" IS NULL) OR ("periodEnd" IS NOT NULL)))|true'],
    'Subscription CHECKs (name|definition|validated)');
  PERFORM pg_temp.ph3a_assert(pg_temp.ph3a_checks('SubscriptionPayment'), ARRAY[
    'SubscriptionPayment_amount_ck|CHECK ((amount >= 0))|true',
    'SubscriptionPayment_coversMonths_ck|CHECK ((("coversMonths" >= 1) AND ("coversMonths" <= 12)))|true',
    'SubscriptionPayment_period_ck|CHECK ((("periodStart" IS NULL) OR ("periodEnd" IS NULL) OR ("periodStart" <= "periodEnd")))|true'],
    'SubscriptionPayment CHECKs (name|definition|validated)');
  PERFORM pg_temp.ph3a_assert(pg_temp.ph3a_checks('EntitlementOverride'),
    ARRAY['EntitlementOverride_limitValue_ck|CHECK ((("limitValue" IS NULL) OR ("limitValue" >= 0)))|true'],
    'EntitlementOverride CHECKs (name|definition|validated)');
  PERFORM pg_temp.ph3a_assert(pg_temp.ph3a_checks('SubscriptionEvent'),
    ARRAY[]::text[], 'SubscriptionEvent CHECKs (name|definition|validated)');
END;
$$ LANGUAGE plpgsql;

-- Non-raising variant for Section D: true only when every CHECK matches
-- exactly (definition AND validation status).
CREATE FUNCTION pg_temp.ph3a_checks_ok() RETURNS boolean AS $$
BEGIN
  PERFORM pg_temp.ph3a_assert_checks();
  RETURN true;
EXCEPTION WHEN raise_exception THEN
  RETURN false;
END;
$$ LANGUAGE plpgsql;

-- The eight expected secondary-index signatures
-- ('name|table|columns|unique|valid|definition') in COLLATE "C" name order.
CREATE FUNCTION pg_temp.ph3a_assert_idxs() RETURNS void AS $$
BEGIN
  PERFORM pg_temp.ph3a_assert(pg_temp.ph3a_idxs(), ARRAY[
    'Plan_sortOrder_idx|Plan|sortOrder|false|true|CREATE INDEX "Plan_sortOrder_idx" ON public."Plan" USING btree ("sortOrder")',
    'SubscriptionEvent_shopId_createdAt_idx|SubscriptionEvent|shopId,createdAt|false|true|CREATE INDEX "SubscriptionEvent_shopId_createdAt_idx" ON public."SubscriptionEvent" USING btree ("shopId", "createdAt")',
    'SubscriptionEvent_type_idx|SubscriptionEvent|type|false|true|CREATE INDEX "SubscriptionEvent_type_idx" ON public."SubscriptionEvent" USING btree (type)',
    'SubscriptionPayment_planId_idx|SubscriptionPayment|planId|false|true|CREATE INDEX "SubscriptionPayment_planId_idx" ON public."SubscriptionPayment" USING btree ("planId")',
    'SubscriptionPayment_shopId_status_idx|SubscriptionPayment|shopId,status|false|true|CREATE INDEX "SubscriptionPayment_shopId_status_idx" ON public."SubscriptionPayment" USING btree ("shopId", status)',
    'SubscriptionPayment_subscriptionId_idx|SubscriptionPayment|subscriptionId|false|true|CREATE INDEX "SubscriptionPayment_subscriptionId_idx" ON public."SubscriptionPayment" USING btree ("subscriptionId")',
    'Subscription_planId_idx|Subscription|planId|false|true|CREATE INDEX "Subscription_planId_idx" ON public."Subscription" USING btree ("planId")',
    'Subscription_status_idx|Subscription|status|false|true|CREATE INDEX "Subscription_status_idx" ON public."Subscription" USING btree (status)'],
    '8 secondary indexes (name|table|columns|unique|valid|definition)');
END;
$$ LANGUAGE plpgsql;

-- Non-raising variant for Section D: true only when all eight secondary
-- indexes match exactly (name, table, ordered columns, uniqueness, validity
-- and definition).
CREATE FUNCTION pg_temp.ph3a_idxs_ok() RETURNS boolean AS $$
BEGIN
  PERFORM pg_temp.ph3a_assert_idxs();
  RETURN true;
EXCEPTION WHEN raise_exception THEN
  RETURN false;
END;
$$ LANGUAGE plpgsql;

-- ------------------------------------------------------------- A2 classify

DO $$
DECLARE
  v_tables   int;
  v_enums    int;
  v_expected_tables constant text[] := ARRAY['Plan','PlanFeature','Subscription',
        'SubscriptionPayment','SubscriptionEvent','EntitlementOverride'];
  v_state    text;
BEGIN
  SELECT COUNT(*) INTO v_tables
    FROM information_schema.tables
   WHERE table_schema = 'public'
     AND table_name IN ('Plan','PlanFeature','Subscription','SubscriptionPayment',
                        'SubscriptionEvent','EntitlementOverride');

  SELECT COUNT(*) INTO v_enums
    FROM pg_type t JOIN pg_namespace n ON n.oid = t.typnamespace
   WHERE n.nspname = 'public'
     AND t.typname IN ('SubscriptionStatus','PaymentStatus');

  -- EXACTLY two states are acceptable; every other combination RAISES here,
  -- before any DDL runs:
  --   tables=0 enums=0  -> FRESH    (first apply)
  --   tables=6 enums=2  -> APPLIED  (re-run; Sections B+C become no-ops)
  -- Everything else is PARTIAL/FOREIGN — including the mixed state where ZERO
  -- subscription tables exist but EXACTLY ONE of the two enum types does
  -- (round-3 finding 1: an interrupted earlier apply, or a foreign type
  -- carrying one of these names). That state is NOT a fresh database and is
  -- rejected by its own branch below; no partial state ever reaches Section B.
  IF v_tables = 0 AND v_enums = 0 THEN
    v_state := 'FRESH';
  ELSIF v_tables = 6 AND v_enums = 2 THEN
    v_state := 'APPLIED';
  ELSIF v_tables = 0 AND v_enums = 1 THEN
    RAISE EXCEPTION 'PHASE_3A: PARTIAL — tables=0/6, enums=1/2: no subscription tables exist but exactly one of the two subscription enum types does. This is NOT a fresh database — an earlier apply was interrupted after creating an enum, or a foreign type carries one of these names. Inspect pg_type/pg_enum by hand and drop or complete it before re-running; this artifact will not proceed.';
  ELSIF v_tables = 0 THEN
    RAISE EXCEPTION 'PHASE_3A: PARTIAL — tables=0/6, enums=%/2: enum type(s) exist without any of the six tables. Resolve by hand before running this artifact.', v_enums;
  ELSIF v_enums <> 2 THEN
    RAISE EXCEPTION 'PHASE_3A: PARTIAL/FOREIGN — tables=%/6, enums=%/2: expected exactly 6 tables AND 2 enum types together, and one side does not match. Resolve by hand before running this artifact.', v_tables, v_enums;
  ELSE
    RAISE EXCEPTION 'PHASE_3A: FOREIGN/PARTIAL — only % of the 6 subscription tables exist (enums=%/2). Inspect by hand; this artifact will not proceed.', v_tables, v_enums;
  END IF;

  IF v_state = 'APPLIED' THEN
    RAISE NOTICE 'PHASE_3A: fully applied state detected — Sections B+C become verified no-ops.';
  ELSE
    RAISE NOTICE 'PHASE_3A: % database detected — guards passed, proceeding to DDL.', v_state;
  END IF;

  -- Stash for A3/A4 and for Section D's first-install vs re-run distinction.
  -- A plain TEMP table — NOT ON COMMIT DROP — so it SURVIVES the COMMIT that
  -- closes Section C; it lives exactly as long as this psql session (dropped
  -- automatically when the session ends). DROP first so a second run in the
  -- same session re-stamps instead of erroring.
  DROP TABLE IF EXISTS pg_temp.ph3a_state;
  CREATE TEMP TABLE ph3a_state AS SELECT v_state AS state;
END $$;

-- --------------------------------------------------- A3 exact verification

-- A3.1 Enum types: exact labels IN ORDER. A2 only accepts their presence on
--      the APPLIED path (fresh requires 0/0), so whenever either type exists
--      here it must match exactly — a foreign or half-created enum is rejected.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_type t JOIN pg_namespace n ON n.oid = t.typnamespace
              WHERE n.nspname = 'public' AND t.typname = 'SubscriptionStatus') THEN
    PERFORM pg_temp.ph3a_assert(
      pg_temp.ph3a_enum('SubscriptionStatus'),
      ARRAY['FREE','TRIALING','PENDING','ACTIVE','PAST_DUE','GRACE_PERIOD','CANCELLED','EXPIRED','SUSPENDED'],
      'enum SubscriptionStatus (labels + order)');
  END IF;

  IF EXISTS (SELECT 1 FROM pg_type t JOIN pg_namespace n ON n.oid = t.typnamespace
              WHERE n.nspname = 'public' AND t.typname = 'PaymentStatus') THEN
    PERFORM pg_temp.ph3a_assert(
      pg_temp.ph3a_enum('PaymentStatus'),
      ARRAY['PENDING','VERIFIED','REJECTED'],
      'enum PaymentStatus (labels + order)');
  END IF;
END $$;

-- A3.2 Column names, counts, order, data types, nullability, timestamp
--      precision and defaults — only when the tables already exist.
DO $$
BEGIN
  IF (SELECT state FROM ph3a_state) <> 'APPLIED' THEN RETURN; END IF;

  PERFORM pg_temp.ph3a_assert(pg_temp.ph3a_cols('Plan'), ARRAY[
    'id|text|NO|<none>',
    'code|text|NO|<none>',
    'name|text|NO|<none>',
    'description|text|YES|<none>',
    'priceMonthly|integer|NO|0',
    'currency|text|NO|''NPR''::text',
    'active|boolean|NO|true',
    'sortOrder|integer|NO|0',
    'createdAt|timestamp(3)|NO|CURRENT_TIMESTAMP',
    'updatedAt|timestamp(3)|NO|<none>'], 'Plan columns');

  PERFORM pg_temp.ph3a_assert(pg_temp.ph3a_cols('PlanFeature'), ARRAY[
    'id|text|NO|<none>',
    'planId|text|NO|<none>',
    'key|text|NO|<none>',
    'enabled|boolean|NO|true',
    'limitValue|integer|YES|<none>',
    'createdAt|timestamp(3)|NO|CURRENT_TIMESTAMP',
    'updatedAt|timestamp(3)|NO|<none>'], 'PlanFeature columns');

  PERFORM pg_temp.ph3a_assert(pg_temp.ph3a_cols('Subscription'), ARRAY[
    'id|text|NO|<none>',
    'shopId|text|NO|<none>',
    'planId|text|NO|<none>',
    'status|SubscriptionStatus|NO|<none>',
    'trialUsed|boolean|NO|false',
    'periodStart|timestamp(3)|YES|<none>',
    'periodEnd|timestamp(3)|YES|<none>',
    'graceEnd|timestamp(3)|YES|<none>',
    'cancelAtPeriodEnd|boolean|NO|false',
    'startedAt|timestamp(3)|NO|CURRENT_TIMESTAMP',
    'updatedAt|timestamp(3)|NO|<none>'], 'Subscription columns');

  PERFORM pg_temp.ph3a_assert(pg_temp.ph3a_cols('SubscriptionPayment'), ARRAY[
    'id|text|NO|<none>',
    'shopId|text|NO|<none>',
    'subscriptionId|text|YES|<none>',
    'planId|text|NO|<none>',
    'periodStart|timestamp(3)|YES|<none>',
    'periodEnd|timestamp(3)|YES|<none>',
    'amount|integer|NO|<none>',
    'currency|text|NO|''NPR''::text',
    'provider|text|NO|<none>',
    'reference|text|YES|<none>',
    'coversMonths|integer|NO|1',
    'status|PaymentStatus|NO|''PENDING''::"PaymentStatus"',
    'externalEventId|text|YES|<none>',
    'idempotencyKey|text|YES|<none>',
    'note|text|YES|<none>',
    'submittedBy|text|YES|<none>',
    'verifiedBy|text|YES|<none>',
    'verifiedAt|timestamp(3)|YES|<none>',
    'rejectedAt|timestamp(3)|YES|<none>',
    'createdAt|timestamp(3)|NO|CURRENT_TIMESTAMP',
    'updatedAt|timestamp(3)|NO|<none>'], 'SubscriptionPayment columns');

  PERFORM pg_temp.ph3a_assert(pg_temp.ph3a_cols('SubscriptionEvent'), ARRAY[
    'id|text|NO|<none>',
    'shopId|text|NO|<none>',
    'type|text|NO|<none>',
    'actor|text|NO|<none>',
    'detail|jsonb|YES|<none>',
    'createdAt|timestamp(3)|NO|CURRENT_TIMESTAMP'], 'SubscriptionEvent columns');

  PERFORM pg_temp.ph3a_assert(pg_temp.ph3a_cols('EntitlementOverride'), ARRAY[
    'id|text|NO|<none>',
    'shopId|text|NO|<none>',
    'key|text|NO|<none>',
    'enabled|boolean|NO|true',
    'limitValue|integer|YES|<none>',
    'expiresAt|timestamp(3)|YES|<none>',
    'updatedBy|text|YES|<none>',
    'createdAt|timestamp(3)|NO|CURRENT_TIMESTAMP',
    'updatedAt|timestamp(3)|NO|<none>'], 'EntitlementOverride columns');
END $$;

-- A3.3 Primary keys and unique indexes.
DO $$
BEGIN
  IF (SELECT state FROM ph3a_state) <> 'APPLIED' THEN RETURN; END IF;

  PERFORM pg_temp.ph3a_assert(ARRAY[pg_temp.ph3a_pk('Plan')], ARRAY['id'], 'Plan primary key');
  PERFORM pg_temp.ph3a_assert(ARRAY[pg_temp.ph3a_pk('PlanFeature')], ARRAY['id'], 'PlanFeature primary key');
  PERFORM pg_temp.ph3a_assert(ARRAY[pg_temp.ph3a_pk('Subscription')], ARRAY['id'], 'Subscription primary key');
  PERFORM pg_temp.ph3a_assert(ARRAY[pg_temp.ph3a_pk('SubscriptionPayment')], ARRAY['id'], 'SubscriptionPayment primary key');
  PERFORM pg_temp.ph3a_assert(ARRAY[pg_temp.ph3a_pk('SubscriptionEvent')], ARRAY['id'], 'SubscriptionEvent primary key');
  PERFORM pg_temp.ph3a_assert(ARRAY[pg_temp.ph3a_pk('EntitlementOverride')], ARRAY['id'], 'EntitlementOverride primary key');

  PERFORM pg_temp.ph3a_assert(pg_temp.ph3a_uqs('Plan'),
    ARRAY['Plan_code_key|code'], 'Plan unique indexes');
  PERFORM pg_temp.ph3a_assert(pg_temp.ph3a_uqs('PlanFeature'),
    ARRAY['PlanFeature_planId_key_key|planId,key'], 'PlanFeature unique indexes');
  PERFORM pg_temp.ph3a_assert(pg_temp.ph3a_uqs('Subscription'),
    ARRAY['Subscription_shopId_key|shopId'], 'Subscription unique indexes');
  PERFORM pg_temp.ph3a_assert(pg_temp.ph3a_uqs('SubscriptionPayment'), ARRAY[
    'SubscriptionPayment_externalEventId_key|externalEventId',
    'SubscriptionPayment_idempotencyKey_key|idempotencyKey'], 'SubscriptionPayment unique indexes');
  PERFORM pg_temp.ph3a_assert(pg_temp.ph3a_uqs('SubscriptionEvent'),
    ARRAY[]::text[], 'SubscriptionEvent unique indexes');
  PERFORM pg_temp.ph3a_assert(pg_temp.ph3a_uqs('EntitlementOverride'),
    ARRAY['EntitlementOverride_shopId_key_key|shopId,key'], 'EntitlementOverride unique indexes');
END $$;

-- A3.4 Foreign keys — validated against the REFERENCED table, the referenced
--      and local columns and both referential actions. A constraint that merely
--      carries the right NAME but points elsewhere is rejected.
--      (a=NO ACTION, r=RESTRICT, c=CASCADE, n=SET NULL, d=SET DEFAULT)
DO $$
BEGIN
  IF (SELECT state FROM ph3a_state) <> 'APPLIED' THEN RETURN; END IF;

  PERFORM pg_temp.ph3a_assert(pg_temp.ph3a_fks('PlanFeature'), ARRAY[
    'PlanFeature_planId_fkey|Plan|id|planId|c|c'], 'PlanFeature FKs (table, columns, actions)');

  PERFORM pg_temp.ph3a_assert(pg_temp.ph3a_fks('Subscription'), ARRAY[
    'Subscription_planId_fkey|Plan|id|planId|c|r',
    'Subscription_shopId_fkey|Shop|id|shopId|c|c'], 'Subscription FKs (table, columns, actions)');

  PERFORM pg_temp.ph3a_assert(pg_temp.ph3a_fks('SubscriptionPayment'), ARRAY[
    'SubscriptionPayment_planId_fkey|Plan|id|planId|c|r',
    'SubscriptionPayment_shopId_fkey|Shop|id|shopId|c|c',
    'SubscriptionPayment_subscriptionId_fkey|Subscription|id|subscriptionId|c|n'],
    'SubscriptionPayment FKs (table, columns, actions)');

  PERFORM pg_temp.ph3a_assert(pg_temp.ph3a_fks('SubscriptionEvent'), ARRAY[
    'SubscriptionEvent_shopId_fkey|Shop|id|shopId|c|c'], 'SubscriptionEvent FKs (table, columns, actions)');

  PERFORM pg_temp.ph3a_assert(pg_temp.ph3a_fks('EntitlementOverride'), ARRAY[
    'EntitlementOverride_shopId_fkey|Shop|id|shopId|c|c'], 'EntitlementOverride FKs (table, columns, actions)');
END $$;

-- A3.5 Database-level CHECK constraints (correction 7) — the FULL definition
--      and the validation flag, not just the name (round-3 finding 2): a
--      same-named constraint carrying a different expression is rejected here,
--      on the APPLIED path, before Section B would skip over it.
DO $$
BEGIN
  IF (SELECT state FROM ph3a_state) <> 'APPLIED' THEN RETURN; END IF;

  PERFORM pg_temp.ph3a_assert_checks();
END $$;

-- A3.6 Seed shape: 3 plans and all 19 approved keys present on every plan.
--      (Values are admin-editable after the first apply, so only the shape is
--       asserted here — Section D reports the values for the operator.)
DO $$
DECLARE
  v_plans int;
  v_bad   text;
BEGIN
  IF (SELECT state FROM ph3a_state) <> 'APPLIED' THEN RETURN; END IF;

  SELECT COUNT(*) INTO v_plans FROM "Plan";
  IF v_plans <> 3 THEN
    RAISE EXCEPTION 'PHASE_3A: seed incomplete — Plan has % rows, expected 3.', v_plans;
  END IF;

  SELECT string_agg(p.code || '=' || COALESCE(k.n::text, 'MISSING'), ', ' ORDER BY p.code)
    INTO v_bad
    FROM "Plan" p
    LEFT JOIN (SELECT f."planId", COUNT(DISTINCT f.key) AS n
                 FROM "PlanFeature" f GROUP BY f."planId") k ON k."planId" = p.id
   WHERE k.n IS NULL OR k.n <> 19;
  IF v_bad IS NOT NULL THEN
    RAISE EXCEPTION 'PHASE_3A: seed incomplete — expected 19 entitlement keys per plan, got: %', v_bad;
  END IF;
END $$;

-- A3.7 Secondary (non-unique) indexes (round-3 finding 3): name, indexed
--      table, ordered key columns, uniqueness, validity and the FULL index
--      definition. A same-named index pointing at different columns (or an
--      INVALID one) is rejected on the APPLIED path, before Section B.
DO $$
BEGIN
  IF (SELECT state FROM ph3a_state) <> 'APPLIED' THEN RETURN; END IF;

  PERFORM pg_temp.ph3a_assert_idxs();
END $$;

/* ===========================================================================
 * SECTION B — DDL (inside the open transaction; every ADD is existence-guarded)
 * -------------------------------------------------------------------------
 * B1  Enum types
 * B2  Tables (6)
 * B3  Indexes (6 unique + 8 secondary) — B3.1 asserts the 8 secondary ones
 *     right after the guarded CREATE INDEX IF NOT EXISTS (rejects a
 *     same-named index with the wrong definition)
 * B4  Foreign keys (8) — table, columns and actions asserted by A3.4 on re-run
 * B5  CHECK constraints (7) — the database-level half of the app rules;
 *     B5.1 asserts every definition + validation status after the guarded
 *     ADDs (rejects a same-named CHECK with the wrong definition)
 * =========================================================================== */

-- ---------------------------------------------------------------- B1 enums
DO $$ BEGIN
  CREATE TYPE "SubscriptionStatus" AS ENUM
    ('FREE','TRIALING','PENDING','ACTIVE','PAST_DUE','GRACE_PERIOD','CANCELLED','EXPIRED','SUSPENDED');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE "PaymentStatus" AS ENUM ('PENDING','VERIFIED','REJECTED');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- --------------------------------------------------------------- B2 tables
CREATE TABLE IF NOT EXISTS "Plan" (
  "id"          TEXT PRIMARY KEY,
  "code"        TEXT NOT NULL,
  "name"        TEXT NOT NULL,
  "description" TEXT,
  "priceMonthly" INTEGER NOT NULL DEFAULT 0,
  "currency"    TEXT NOT NULL DEFAULT 'NPR',
  "active"      BOOLEAN NOT NULL DEFAULT true,
  "sortOrder"   INTEGER NOT NULL DEFAULT 0,
  "createdAt"   TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt"   TIMESTAMP(3) NOT NULL
);

CREATE TABLE IF NOT EXISTS "PlanFeature" (
  "id"         TEXT PRIMARY KEY,
  "planId"     TEXT NOT NULL,
  "key"        TEXT NOT NULL,
  "enabled"    BOOLEAN NOT NULL DEFAULT true,
  "limitValue" INTEGER,
  "createdAt"  TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt"  TIMESTAMP(3) NOT NULL
);

CREATE TABLE IF NOT EXISTS "Subscription" (
  "id"                TEXT PRIMARY KEY,
  "shopId"            TEXT NOT NULL,
  "planId"            TEXT NOT NULL,
  "status"            "SubscriptionStatus" NOT NULL,
  "trialUsed"         BOOLEAN NOT NULL DEFAULT false,
  "periodStart"       TIMESTAMP(3),
  "periodEnd"         TIMESTAMP(3),
  "graceEnd"          TIMESTAMP(3),
  "cancelAtPeriodEnd" BOOLEAN NOT NULL DEFAULT false,
  "startedAt"         TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt"         TIMESTAMP(3) NOT NULL
);

CREATE TABLE IF NOT EXISTS "SubscriptionPayment" (
  "id"              TEXT PRIMARY KEY,
  "shopId"          TEXT NOT NULL,
  "subscriptionId"  TEXT,
  "planId"          TEXT NOT NULL,
  "periodStart"     TIMESTAMP(3),
  "periodEnd"       TIMESTAMP(3),
  "amount"          INTEGER NOT NULL,
  "currency"        TEXT NOT NULL DEFAULT 'NPR',
  "provider"        TEXT NOT NULL,
  "reference"       TEXT,
  "coversMonths"    INTEGER NOT NULL DEFAULT 1,
  "status"          "PaymentStatus" NOT NULL DEFAULT 'PENDING',
  "externalEventId" TEXT,
  "idempotencyKey"  TEXT,
  "note"            TEXT,
  "submittedBy"     TEXT,
  "verifiedBy"      TEXT,
  "verifiedAt"      TIMESTAMP(3),
  "rejectedAt"      TIMESTAMP(3),
  "createdAt"       TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt"       TIMESTAMP(3) NOT NULL
);

CREATE TABLE IF NOT EXISTS "SubscriptionEvent" (
  "id"        TEXT PRIMARY KEY,
  "shopId"    TEXT NOT NULL,
  "type"      TEXT NOT NULL,
  "actor"     TEXT NOT NULL,
  "detail"    JSONB,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS "EntitlementOverride" (
  "id"         TEXT PRIMARY KEY,
  "shopId"     TEXT NOT NULL,
  "key"        TEXT NOT NULL,
  "enabled"    BOOLEAN NOT NULL DEFAULT true,
  "limitValue" INTEGER,
  "expiresAt"  TIMESTAMP(3),
  "updatedBy"  TEXT,
  "createdAt"  TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt"  TIMESTAMP(3) NOT NULL
);

-- --------------------------------------------------------------- B3 indexes
-- Unique indexes double as the idempotency machinery (see Section C notes).
CREATE UNIQUE INDEX IF NOT EXISTS "Plan_code_key"                    ON "Plan"("code");
CREATE UNIQUE INDEX IF NOT EXISTS "Subscription_shopId_key"          ON "Subscription"("shopId");
CREATE UNIQUE INDEX IF NOT EXISTS "SubscriptionPayment_externalEventId_key" ON "SubscriptionPayment"("externalEventId");
CREATE UNIQUE INDEX IF NOT EXISTS "SubscriptionPayment_idempotencyKey_key"  ON "SubscriptionPayment"("idempotencyKey");
CREATE UNIQUE INDEX IF NOT EXISTS "PlanFeature_planId_key_key"       ON "PlanFeature"("planId","key");
CREATE UNIQUE INDEX IF NOT EXISTS "EntitlementOverride_shopId_key_key" ON "EntitlementOverride"("shopId","key");

CREATE INDEX IF NOT EXISTS "Plan_sortOrder_idx"                      ON "Plan"("sortOrder");
CREATE INDEX IF NOT EXISTS "Subscription_status_idx"                 ON "Subscription"("status");
CREATE INDEX IF NOT EXISTS "Subscription_planId_idx"                 ON "Subscription"("planId");
CREATE INDEX IF NOT EXISTS "SubscriptionPayment_planId_idx"          ON "SubscriptionPayment"("planId");
CREATE INDEX IF NOT EXISTS "SubscriptionPayment_shopId_status_idx"   ON "SubscriptionPayment"("shopId","status");
CREATE INDEX IF NOT EXISTS "SubscriptionPayment_subscriptionId_idx"  ON "SubscriptionPayment"("subscriptionId");
CREATE INDEX IF NOT EXISTS "SubscriptionEvent_shopId_createdAt_idx"  ON "SubscriptionEvent"("shopId","createdAt");
CREATE INDEX IF NOT EXISTS "SubscriptionEvent_type_idx"              ON "SubscriptionEvent"("type");

-- B3.1 Verify the eight secondary indexes (round-3 finding 3). The guarded
--      CREATE INDEX IF NOT EXISTS above would silently ACCEPT a pre-existing
--      same-named index with the wrong columns (or an INVALID one), so the
--      exact signature is asserted instead: name, table, ordered columns,
--      uniqueness, validity and the full pg_get_indexdef. A mismatch raises
--      and rolls this transaction back — nothing half-applied is committed.
DO $$ BEGIN
  PERFORM pg_temp.ph3a_assert_idxs();
END $$;

-- ---------------------------------------------------------- B4 foreign keys
-- Postgres has no ADD CONSTRAINT IF NOT EXISTS, so each one is wrapped in an
-- existence check on pg_catalog: a re-run adds nothing and never redefines.
DO $$ BEGIN
  IF NOT pg_temp.ph3a_has_con('PlanFeature','PlanFeature_planId_fkey') THEN
    ALTER TABLE "PlanFeature" ADD CONSTRAINT "PlanFeature_planId_fkey"
      FOREIGN KEY ("planId") REFERENCES "Plan"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
END $$;

DO $$ BEGIN
  IF NOT pg_temp.ph3a_has_con('Subscription','Subscription_shopId_fkey') THEN
    ALTER TABLE "Subscription" ADD CONSTRAINT "Subscription_shopId_fkey"
      FOREIGN KEY ("shopId") REFERENCES "Shop"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
  IF NOT pg_temp.ph3a_has_con('Subscription','Subscription_planId_fkey') THEN
    ALTER TABLE "Subscription" ADD CONSTRAINT "Subscription_planId_fkey"
      FOREIGN KEY ("planId") REFERENCES "Plan"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
  END IF;
END $$;

DO $$ BEGIN
  IF NOT pg_temp.ph3a_has_con('SubscriptionPayment','SubscriptionPayment_shopId_fkey') THEN
    ALTER TABLE "SubscriptionPayment" ADD CONSTRAINT "SubscriptionPayment_shopId_fkey"
      FOREIGN KEY ("shopId") REFERENCES "Shop"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
  IF NOT pg_temp.ph3a_has_con('SubscriptionPayment','SubscriptionPayment_planId_fkey') THEN
    ALTER TABLE "SubscriptionPayment" ADD CONSTRAINT "SubscriptionPayment_planId_fkey"
      FOREIGN KEY ("planId") REFERENCES "Plan"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
  END IF;
  -- Nullable on purpose: a first payment can arrive BEFORE the shop's
  -- Subscription row exists (lazy materialisation); it is backfilled on
  -- activation. Deleting the subscription never deletes the payment record.
  IF NOT pg_temp.ph3a_has_con('SubscriptionPayment','SubscriptionPayment_subscriptionId_fkey') THEN
    ALTER TABLE "SubscriptionPayment" ADD CONSTRAINT "SubscriptionPayment_subscriptionId_fkey"
      FOREIGN KEY ("subscriptionId") REFERENCES "Subscription"("id") ON DELETE SET NULL ON UPDATE CASCADE;
  END IF;
END $$;

DO $$ BEGIN
  IF NOT pg_temp.ph3a_has_con('SubscriptionEvent','SubscriptionEvent_shopId_fkey') THEN
    ALTER TABLE "SubscriptionEvent" ADD CONSTRAINT "SubscriptionEvent_shopId_fkey"
      FOREIGN KEY ("shopId") REFERENCES "Shop"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
END $$;

DO $$ BEGIN
  IF NOT pg_temp.ph3a_has_con('EntitlementOverride','EntitlementOverride_shopId_fkey') THEN
    ALTER TABLE "EntitlementOverride" ADD CONSTRAINT "EntitlementOverride_shopId_fkey"
      FOREIGN KEY ("shopId") REFERENCES "Shop"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
END $$;

-- -------------------------------------------------------- B5 CHECK constraints
-- The database enforces the same rules the application does, so no future code
-- path (or hand-run INSERT) can store a negative price/amount/limit or an
-- impossible billing duration. Prisma cannot express these — they live here.
DO $$ BEGIN
  IF NOT pg_temp.ph3a_has_con('Plan','Plan_priceMonthly_ck') THEN
    ALTER TABLE "Plan" ADD CONSTRAINT "Plan_priceMonthly_ck"
      CHECK ("priceMonthly" >= 0);
  END IF;
  IF NOT pg_temp.ph3a_has_con('PlanFeature','PlanFeature_limitValue_ck') THEN
    ALTER TABLE "PlanFeature" ADD CONSTRAINT "PlanFeature_limitValue_ck"
      CHECK ("limitValue" IS NULL OR "limitValue" >= 0);
  END IF;
END $$;

DO $$ BEGIN
  IF NOT pg_temp.ph3a_has_con('Subscription','Subscription_graceEnd_ck') THEN
    ALTER TABLE "Subscription" ADD CONSTRAINT "Subscription_graceEnd_ck"
      CHECK ("graceEnd" IS NULL OR "periodEnd" IS NOT NULL);
  END IF;
END $$;

DO $$ BEGIN
  IF NOT pg_temp.ph3a_has_con('SubscriptionPayment','SubscriptionPayment_amount_ck') THEN
    ALTER TABLE "SubscriptionPayment" ADD CONSTRAINT "SubscriptionPayment_amount_ck"
      CHECK ("amount" >= 0);
  END IF;
  IF NOT pg_temp.ph3a_has_con('SubscriptionPayment','SubscriptionPayment_coversMonths_ck') THEN
    ALTER TABLE "SubscriptionPayment" ADD CONSTRAINT "SubscriptionPayment_coversMonths_ck"
      CHECK ("coversMonths" >= 1 AND "coversMonths" <= 12);
  END IF;
  IF NOT pg_temp.ph3a_has_con('SubscriptionPayment','SubscriptionPayment_period_ck') THEN
    ALTER TABLE "SubscriptionPayment" ADD CONSTRAINT "SubscriptionPayment_period_ck"
      CHECK ("periodStart" IS NULL OR "periodEnd" IS NULL OR "periodStart" <= "periodEnd");
  END IF;
END $$;

DO $$ BEGIN
  IF NOT pg_temp.ph3a_has_con('EntitlementOverride','EntitlementOverride_limitValue_ck') THEN
    ALTER TABLE "EntitlementOverride" ADD CONSTRAINT "EntitlementOverride_limitValue_ck"
      CHECK ("limitValue" IS NULL OR "limitValue" >= 0);
  END IF;
END $$;

-- B5.1 Verify all seven CHECK definitions + validation status after the
--      guarded ADDs (round-3 finding 2). ph3a_has_con() above would otherwise
--      silently SKIP a same-named constraint whose definition is wrong; here
--      a mismatch raises and rolls the transaction back.
DO $$ BEGIN
  PERFORM pg_temp.ph3a_assert_checks();
END $$;

/* ===========================================================================
 * SECTION C — SEED (idempotent: ON CONFLICT DO NOTHING)  ... then COMMIT
 * -------------------------------------------------------------------------
 * C1  Three plans with the APPROVED prices — unchanged by review round 2:
 *     Free NPR 0 / Growth NPR 1,499 / Professional NPR 3,499 per month.
 * C2  57 PlanFeature rows (19 approved entitlement keys x 3 plans) carrying the
 *     APPROVED plan matrix:
 *       published products  30 / 250 / 1,000      branches   1 / 3 / 10
 *       staff seats         0 / 2 / 10             landing pg 0 / 5 / 20
 *       media storage       500 MB / 5 GB / 20 GB  homepage   4 / 10 / unlimited
 *       SEO-managed pages   Basic / 250 / 1,000    redirects  0 / 50 / 500
 *     Unit note: media.storage_limit is stored in MB — the SINGLE storage
 *     unit used by the UI label, the entitlement registry, this seed and the
 *     enforcement conversion (round-3 finding 4). This is "Aurelia's binary
 *     MB convention": 1 MB = 1,048,576 bytes —
 *     the same binary MB every upload cap in src/lib/media.ts uses — and
 *     GB = 1024 MB, so 500 / 5120 / 20480 MB are exactly the APPROVED
 *     500 MB / 5 GB / 20 GB matrix (values unchanged; round 4 confirmed the
 *     terminology only). 20 GB expressed in
 *     bytes (21,474,836,480) overflows the INTEGER column, so the value is
 *     stored as MB; src/lib/subscription.ts converts to bytes at the enforcement
 *     point. Every other *_limit key is a plain count.
 * C3  Nothing else: no shops, no subscriptions, no payments, no overrides.
 *     Existing shops are NOT touched — they stay implicitly FREE/ACTIVE until
 *     an explicit trial/payment/admin assignment materialises a row.
 *
 * updatedAt has NO default (matches @updatedAt) — the seed must set it itself.
 * =========================================================================== */

INSERT INTO "Plan" ("id", "code", "name", "description", "priceMonthly", "currency", "active", "sortOrder", "updatedAt")
VALUES
  ('plan_free',        'free',        'Free',        'Permanent free plan — every shop starts here.',                          0,    'NPR', true, 0, CURRENT_TIMESTAMP),
  ('plan_growth',      'growth',      'Growth',      'For growing shops: more published products, advanced SEO and staff.',   1499, 'NPR', true, 1, CURRENT_TIMESTAMP),
  ('plan_professional','professional','Professional','Everything: unlimited products, advanced analytics and custom domain.', 3499, 'NPR', true, 2, CURRENT_TIMESTAMP)
ON CONFLICT ("code") DO NOTHING;

-- 57 explicit rows (19 keys x 3 plans), joined to each plan by its code so the
-- seed stays correct even if the plan row ids differ from a re-run. NULLs are
-- typed (NULL::int) so Postgres can resolve the VALUES column types.
INSERT INTO "PlanFeature" ("id", "planId", "key", "enabled", "limitValue", "updatedAt")
SELECT 'pf_' || p."code" || '_' || replace(v.key, '.', '_'), p."id", v.key, v.enabled, v.lim, CURRENT_TIMESTAMP
FROM "Plan" p
CROSS JOIN (VALUES
  ('storefront.basic',            true,  NULL::int),
  ('storefront.advanced',         false, NULL::int),
  ('products.manage',             true,  NULL::int),
  ('products.published_limit',    true,  30),
  ('branches.limit',              true,  1),
  ('landingpages.limit',          false, 0),
  ('homepagesections.limit',      true,  4),
  ('media.storage_limit',         true,  500),              -- 500 MB (stored in MB)
  ('seo.basic',                   true,  NULL::int),
  ('seo.advanced',                false, NULL::int),
  ('seo.pages_limit',             false, 0),                -- Free = "Basic" SEO only
  ('seo.redirects',               false, NULL::int),
  ('seo.redirect_limit',          false, 0),
  ('analytics.basic',             true,  NULL::int),
  ('analytics.advanced',          false, NULL::int),
  ('integrations.search_console', false, NULL::int),
  ('staff.manage',                false, NULL::int),
  ('staff.seat_limit',            false, 0),
  ('domains.custom',              false, NULL::int)
) AS v(key, enabled, lim)
WHERE p."code" = 'free'
ON CONFLICT ("planId","key") DO NOTHING;

INSERT INTO "PlanFeature" ("id", "planId", "key", "enabled", "limitValue", "updatedAt")
SELECT 'pf_' || p."code" || '_' || replace(v.key, '.', '_'), p."id", v.key, v.enabled, v.lim, CURRENT_TIMESTAMP
FROM "Plan" p
CROSS JOIN (VALUES
  ('storefront.basic',            true,  NULL::int),
  ('storefront.advanced',         false, NULL::int),
  ('products.manage',             true,  NULL::int),
  ('products.published_limit',    true,  250),
  ('branches.limit',              true,  3),
  ('landingpages.limit',          true,  5),
  ('homepagesections.limit',      true,  10),
  ('media.storage_limit',         true,  5120),             -- 5 GB in MB
  ('seo.basic',                   true,  NULL::int),
  ('seo.advanced',                true,  NULL::int),
  ('seo.pages_limit',             true,  250),
  ('seo.redirects',               true,  NULL::int),
  ('seo.redirect_limit',          true,  50),
  ('analytics.basic',             true,  NULL::int),
  ('analytics.advanced',          false, NULL::int),
  ('integrations.search_console', false, NULL::int),
  ('staff.manage',                true,  NULL::int),
  ('staff.seat_limit',            true,  2),
  ('domains.custom',              false, NULL::int)
) AS v(key, enabled, lim)
WHERE p."code" = 'growth'
ON CONFLICT ("planId","key") DO NOTHING;

INSERT INTO "PlanFeature" ("id", "planId", "key", "enabled", "limitValue", "updatedAt")
SELECT 'pf_' || p."code" || '_' || replace(v.key, '.', '_'), p."id", v.key, v.enabled, v.lim, CURRENT_TIMESTAMP
FROM "Plan" p
CROSS JOIN (VALUES
  ('storefront.basic',            true,  NULL::int),
  ('storefront.advanced',         true,  NULL::int),
  ('products.manage',             true,  NULL::int),
  ('products.published_limit',    true,  1000),
  ('branches.limit',              true,  10),
  ('landingpages.limit',          true,  20),
  ('homepagesections.limit',      true,  NULL::int),        -- unlimited
  ('media.storage_limit',         true,  20480),            -- 20 GB in MB
  ('seo.basic',                   true,  NULL::int),
  ('seo.advanced',                true,  NULL::int),
  ('seo.pages_limit',             true,  1000),
  ('seo.redirects',               true,  NULL::int),
  ('seo.redirect_limit',          true,  500),
  ('analytics.basic',             true,  NULL::int),
  ('analytics.advanced',          true,  NULL::int),
  ('integrations.search_console', true,  NULL::int),
  ('staff.manage',                true,  NULL::int),
  ('staff.seat_limit',            true,  10),
  ('domains.custom',              true,  NULL::int)
) AS v(key, enabled, lim)
WHERE p."code" = 'professional'
ON CONFLICT ("planId","key") DO NOTHING;

-- The transaction opened in Section A ends here (correction 3: v1 never
-- committed). Everything above is atomic: guards, DDL and seed all land or
-- none of them do.
COMMIT;

/* ===========================================================================
 * SECTION D — POST-FLIGHT VERIFICATION (read-only, outside the transaction)
 * -------------------------------------------------------------------------
 * TWO TIERS; every row prints an explicit 'ok' or 'FAIL' — a failing check
 * can never vanish as a missing row (round-4 correction).
 *
 *   ALWAYS (D1-D8, D18-D21) — exact schema/integrity: tables, enum label
 *     orders, FKs, CHECK definitions, seed SHAPE (3 plans / 57 rows / 19
 *     keys each — the same shape A3.6 enforces), referential integrity and
 *     the unique + secondary index definitions. Unchanged by any admin
 *     edit. 'FAIL' means the apply is incomplete — roll back (Section E)
 *     or repair; do not start the server against it.
 *
 *   FIRST-INSTALL (D9-D17) — the approved seed VALUES (prices, enabled
 *     counts, matrix rows) and "the seed created no rows". Asserted
 *     exactly when this run classified the database FRESH
 *     (pg_temp.ph3a_state = 'FRESH'). On a RE-RUN against an
 *     already-applied database they report 'ok (re-run: …)' and never
 *     FAIL: Super Admin may legitimately have edited plan prices or
 *     entitlements, and the system may now hold live subscription rows
 *     the seed never created. The run state survives the Section C COMMIT
 *     because ph3a_state is a session-scoped temp table; when Section D is
 *     run in a separate session a prologue (D0) stamps ph3a_state 'UNKNOWN'
 *     and the gated rows report SKIP (the same convention as D5/D21).
 *
 * D20 deliberately checks Phase 3A's OWN objects only. This artifact never
 * probes the Phase 3 SEO migration's objects: that migration is separate,
 * unexecuted and independent — neither file depends on the other.
 * =========================================================================== */

-- D0 — session prologue (session-local TEMP objects ONLY; never touches the
-- project schema or data). PostgreSQL resolves pg_temp relations and functions
-- at PLAN time, so they must exist before the big SELECT below is parsed —
-- including in a session that runs Section D ALONE. A full run (Sections A-C
-- in this session) already has ph3a_state and both helpers: this block is a
-- no-op there (guarded by to_regclass / to_regprocedure). A split session gets
-- ph3a_state stamped 'UNKNOWN' (the gated rows then report SKIP) plus STUB
-- helpers that are never called while state = 'UNKNOWN'.
DO $$
BEGIN
  IF to_regclass('pg_temp.ph3a_state') IS NULL THEN
    EXECUTE 'CREATE TEMP TABLE ph3a_state AS SELECT ''UNKNOWN'' AS state';
  END IF;
  IF to_regprocedure('pg_temp.ph3a_checks_ok()') IS NULL THEN
    EXECUTE 'CREATE FUNCTION pg_temp.ph3a_checks_ok() RETURNS boolean LANGUAGE sql STABLE AS ''SELECT false''';
  END IF;
  IF to_regprocedure('pg_temp.ph3a_idxs_ok()') IS NULL THEN
    EXECUTE 'CREATE FUNCTION pg_temp.ph3a_idxs_ok() RETURNS boolean LANGUAGE sql STABLE AS ''SELECT false''';
  END IF;
END $$;

SELECT 'D1 all 6 tables exist' AS check,
       CASE WHEN (SELECT COUNT(*) FROM information_schema.tables
                   WHERE table_schema='public'
                     AND table_name IN ('Plan','PlanFeature','Subscription','SubscriptionPayment',
                                        'SubscriptionEvent','EntitlementOverride')) = 6
            THEN 'ok' ELSE 'FAIL' END AS result
UNION ALL
SELECT 'D2 SubscriptionStatus labels + order',
       CASE WHEN (SELECT ARRAY_TO_STRING(ARRAY(
                   SELECT e.enumlabel FROM pg_enum e
                   JOIN pg_type t ON t.oid=e.enumtypid JOIN pg_namespace n ON n.oid=t.typnamespace
                   WHERE n.nspname='public' AND t.typname='SubscriptionStatus'
                   ORDER BY e.enumsortorder), ','))
                 = 'FREE,TRIALING,PENDING,ACTIVE,PAST_DUE,GRACE_PERIOD,CANCELLED,EXPIRED,SUSPENDED'
            THEN 'ok' ELSE 'FAIL' END
UNION ALL
SELECT 'D3 PaymentStatus labels + order',
       CASE WHEN (SELECT ARRAY_TO_STRING(ARRAY(
                   SELECT e.enumlabel FROM pg_enum e
                   JOIN pg_type t ON t.oid=e.enumtypid JOIN pg_namespace n ON n.oid=t.typnamespace
                   WHERE n.nspname='public' AND t.typname='PaymentStatus'
                   ORDER BY e.enumsortorder), ','))
                 = 'PENDING,VERIFIED,REJECTED'
            THEN 'ok' ELSE 'FAIL' END
UNION ALL
SELECT 'D4 8 foreign keys present',
       CASE WHEN (SELECT COUNT(*) FROM pg_constraint con
                   JOIN pg_class c ON c.oid=con.conrelid
                   WHERE con.contype='f' AND c.relname IN
                     ('PlanFeature','Subscription','SubscriptionPayment','SubscriptionEvent','EntitlementOverride')) = 8
            THEN 'ok' ELSE 'FAIL' END
UNION ALL
SELECT 'D5 7 CHECK constraints: name + exact definition + validated',
       CASE WHEN (SELECT state FROM pg_temp.ph3a_state) = 'UNKNOWN'
              THEN 'SKIP (run Sections A-D in one session)'
            WHEN pg_temp.ph3a_checks_ok() THEN 'ok'
            ELSE 'FAIL' END
UNION ALL
SELECT 'D6 plan count = 3',
       CASE WHEN (SELECT COUNT(*) FROM "Plan") = 3 THEN 'ok' ELSE 'FAIL' END
UNION ALL
SELECT 'D7 feature count = 57 (19 keys x 3 plans)',
       CASE WHEN (SELECT COUNT(*) FROM "PlanFeature") = 57 THEN 'ok' ELSE 'FAIL' END
UNION ALL
SELECT 'D8 every plan has exactly 19 keys',
       CASE WHEN (SELECT COUNT(*) FROM (SELECT "planId" FROM "PlanFeature"
                    GROUP BY "planId" HAVING COUNT(DISTINCT key) = 19) t) = 3
            THEN 'ok' ELSE 'FAIL' END
UNION ALL
SELECT 'D9 prices 0/1499/3499 (approved seed — first-install check)',
       CASE WHEN (SELECT state FROM pg_temp.ph3a_state) = 'UNKNOWN'
              THEN 'SKIP (run Sections A-D in one session)'
            WHEN (SELECT state FROM pg_temp.ph3a_state) = 'APPLIED'
              THEN 'ok (re-run: seed values not re-verified — plan prices/entitlements may have been edited by Super Admin)'
            WHEN (SELECT STRING_AGG(code||'='||"priceMonthly"::text, ',' ORDER BY "sortOrder")
                    FROM "Plan") = 'free=0,growth=1499,professional=3499'
              THEN 'ok'
            ELSE 'FAIL' END
UNION ALL
SELECT 'D10 enabled key counts 8/15/19 (first-install check)',
       CASE WHEN (SELECT state FROM pg_temp.ph3a_state) = 'UNKNOWN'
              THEN 'SKIP (run Sections A-D in one session)'
            WHEN (SELECT state FROM pg_temp.ph3a_state) = 'APPLIED'
              THEN 'ok (re-run: seed values not re-verified — plan prices/entitlements may have been edited by Super Admin)'
            WHEN (SELECT STRING_AGG(p.code||'='||n::text, ',' ORDER BY p."sortOrder") FROM (
                  SELECT f."planId", COUNT(*) FILTER (WHERE f.enabled) AS n
                    FROM "PlanFeature" f GROUP BY f."planId") k
                  JOIN "Plan" p ON p.id = k."planId") = 'free=8,growth=15,professional=19'
              THEN 'ok'
            ELSE 'FAIL' END
UNION ALL
SELECT 'D11 matrix: published products 30/250/1000 (first-install check)',
       CASE WHEN (SELECT state FROM pg_temp.ph3a_state) = 'UNKNOWN'
              THEN 'SKIP (run Sections A-D in one session)'
            WHEN (SELECT state FROM pg_temp.ph3a_state) = 'APPLIED'
              THEN 'ok (re-run: seed values not re-verified — plan prices/entitlements may have been edited by Super Admin)'
            WHEN (SELECT STRING_AGG(p.code||'='||f."limitValue"::text, ',' ORDER BY p."sortOrder")
                    FROM "PlanFeature" f JOIN "Plan" p ON p.id=f."planId"
                   WHERE f.key='products.published_limit') = 'free=30,growth=250,professional=1000'
              THEN 'ok'
            ELSE 'FAIL' END
UNION ALL
SELECT 'D12 matrix: branches 1/3/10 and staff seats 0/2/10 (first-install check)',
       CASE WHEN (SELECT state FROM pg_temp.ph3a_state) = 'UNKNOWN'
              THEN 'SKIP (run Sections A-D in one session)'
            WHEN (SELECT state FROM pg_temp.ph3a_state) = 'APPLIED'
              THEN 'ok (re-run: seed values not re-verified — plan prices/entitlements may have been edited by Super Admin)'
            WHEN (SELECT COUNT(*) FROM "PlanFeature" f JOIN "Plan" p ON p.id=f."planId"
                   WHERE (f.key='branches.limit' AND ((p.code='free' AND f."limitValue"=1)
                                                   OR (p.code='growth' AND f."limitValue"=3)
                                                   OR (p.code='professional' AND f."limitValue"=10)))
                      OR (f.key='staff.seat_limit' AND ((p.code='free' AND f."limitValue"=0)
                                                   OR (p.code='growth' AND f."limitValue"=2)
                                                   OR (p.code='professional' AND f."limitValue"=10)))) = 6
              THEN 'ok'
            ELSE 'FAIL' END
UNION ALL
SELECT 'D13 matrix: media storage 500/5120/20480 MB (first-install check)',
       CASE WHEN (SELECT state FROM pg_temp.ph3a_state) = 'UNKNOWN'
              THEN 'SKIP (run Sections A-D in one session)'
            WHEN (SELECT state FROM pg_temp.ph3a_state) = 'APPLIED'
              THEN 'ok (re-run: seed values not re-verified — plan prices/entitlements may have been edited by Super Admin)'
            WHEN (SELECT COUNT(*) FROM "PlanFeature" f JOIN "Plan" p ON p.id=f."planId"
                   WHERE f.key='media.storage_limit' AND (
                         (p.code='free'         AND f."limitValue"=500) OR
                         (p.code='growth'       AND f."limitValue"=5120) OR
                         (p.code='professional' AND f."limitValue"=20480))) = 3
              THEN 'ok'
            ELSE 'FAIL' END
UNION ALL
SELECT 'D14 matrix: landing pages 0/5/20, homepage 4/10/unlimited (first-install check)',
       CASE WHEN (SELECT state FROM pg_temp.ph3a_state) = 'UNKNOWN'
              THEN 'SKIP (run Sections A-D in one session)'
            WHEN (SELECT state FROM pg_temp.ph3a_state) = 'APPLIED'
              THEN 'ok (re-run: seed values not re-verified — plan prices/entitlements may have been edited by Super Admin)'
            WHEN (SELECT COUNT(*) FROM "PlanFeature" f JOIN "Plan" p ON p.id=f."planId"
                   WHERE (f.key='landingpages.limit' AND ((p.code='free' AND f.enabled=false AND f."limitValue"=0)
                                                       OR (p.code='growth' AND f."limitValue"=5)
                                                       OR (p.code='professional' AND f."limitValue"=20)))
                      OR (f.key='homepagesections.limit' AND ((p.code='free' AND f."limitValue"=4)
                                                          OR (p.code='growth' AND f."limitValue"=10)
                                                          OR (p.code='professional' AND f.enabled=true AND f."limitValue" IS NULL)))) = 6
              THEN 'ok'
            ELSE 'FAIL' END
UNION ALL
SELECT 'D15 matrix: SEO-managed pages Basic/250/1000, redirects 0/50/500 (first-install check)',
       CASE WHEN (SELECT state FROM pg_temp.ph3a_state) = 'UNKNOWN'
              THEN 'SKIP (run Sections A-D in one session)'
            WHEN (SELECT state FROM pg_temp.ph3a_state) = 'APPLIED'
              THEN 'ok (re-run: seed values not re-verified — plan prices/entitlements may have been edited by Super Admin)'
            WHEN (SELECT COUNT(*) FROM "PlanFeature" f JOIN "Plan" p ON p.id=f."planId"
                   WHERE (f.key='seo.pages_limit' AND ((p.code='free' AND f.enabled=false AND f."limitValue"=0)
                                                   OR (p.code='growth' AND f."limitValue"=250)
                                                   OR (p.code='professional' AND f."limitValue"=1000)))
                      OR (f.key='seo.redirect_limit' AND ((p.code='free' AND f."limitValue"=0)
                                                      OR (p.code='growth' AND f."limitValue"=50)
                                                      OR (p.code='professional' AND f."limitValue"=500)))) = 6
              THEN 'ok'
            ELSE 'FAIL' END
UNION ALL
SELECT 'D16 no Subscription rows created by the seed (first-install check)',
       CASE WHEN (SELECT state FROM pg_temp.ph3a_state) = 'UNKNOWN'
              THEN 'SKIP (run Sections A-D in one session)'
            WHEN (SELECT state FROM pg_temp.ph3a_state) = 'APPLIED'
              THEN 'ok (re-run: live subscription data may exist — first-install check)'
            WHEN (SELECT COUNT(*) FROM "Subscription") = 0
              THEN 'ok'
            ELSE 'FAIL' END
UNION ALL
SELECT 'D17 no payment/event/override rows created by the seed (first-install check)',
       CASE WHEN (SELECT state FROM pg_temp.ph3a_state) = 'UNKNOWN'
              THEN 'SKIP (run Sections A-D in one session)'
            WHEN (SELECT state FROM pg_temp.ph3a_state) = 'APPLIED'
              THEN 'ok (re-run: live payment/event/override rows may exist — first-install check)'
            WHEN (SELECT (SELECT COUNT(*) FROM "SubscriptionPayment")
                    + (SELECT COUNT(*) FROM "SubscriptionEvent")
                    + (SELECT COUNT(*) FROM "EntitlementOverride")) = 0
              THEN 'ok'
            ELSE 'FAIL' END
UNION ALL
SELECT 'D18 every PlanFeature references a real plan',
       CASE WHEN (SELECT COUNT(*) FROM "PlanFeature" f
                   LEFT JOIN "Plan" p ON p.id = f."planId" WHERE p.id IS NULL) = 0
            THEN 'ok' ELSE 'FAIL' END
UNION ALL
SELECT 'D19 no orphan subscription objects',
       CASE WHEN (SELECT COUNT(*) FROM "Subscription" s
                   LEFT JOIN "Shop" sh ON sh.id = s."shopId" WHERE sh.id IS NULL) = 0
            THEN 'ok' ELSE 'FAIL' END
UNION ALL
SELECT 'D20 6 unique indexes: name + ordered columns (Phase 3A objects only)',
       CASE WHEN (SELECT STRING_AGG(ix.relname || '|' || (
                     SELECT string_agg(a.attname, ',' ORDER BY k.ord)
                       FROM unnest(i.indkey) WITH ORDINALITY AS k(attnum, ord)
                       JOIN pg_attribute a ON a.attrelid = i.indrelid AND a.attnum = k.attnum), ','
                     ORDER BY ix.relname COLLATE "C")
              FROM pg_index i
              JOIN pg_class c ON c.oid = i.indrelid
              JOIN pg_class ix ON ix.oid = i.indexrelid
             WHERE c.relname IN ('Plan','PlanFeature','Subscription','SubscriptionPayment',
                                 'SubscriptionEvent','EntitlementOverride')
               AND i.indisunique AND NOT i.indisprimary)
           = 'EntitlementOverride_shopId_key_key|shopId,key,PlanFeature_planId_key_key|planId,key,Plan_code_key|code,SubscriptionPayment_externalEventId_key|externalEventId,SubscriptionPayment_idempotencyKey_key|idempotencyKey,Subscription_shopId_key|shopId'
            THEN 'ok' ELSE 'FAIL' END
UNION ALL
SELECT 'D21 8 secondary indexes: name/table/columns/unique/valid/definition',
       CASE WHEN (SELECT state FROM pg_temp.ph3a_state) = 'UNKNOWN'
              THEN 'SKIP (run Sections A-D in one session)'
            WHEN pg_temp.ph3a_idxs_ok() THEN 'ok'
            ELSE 'FAIL' END;

-- Row counts of the seeded data, for the operator's record:
SELECT p.code, p."priceMonthly",
       COUNT(f.id) AS feature_rows,
       COUNT(f.id) FILTER (WHERE f.enabled) AS enabled_rows
  FROM "Plan" p LEFT JOIN "PlanFeature" f ON f."planId" = p.id
 GROUP BY p.code, p."priceMonthly", p."sortOrder"
 ORDER BY p."sortOrder";


/* ===========================================================================
 * SECTION E — ROLLBACK (REVIEW ONLY — not executed; requires approval too)
 * -------------------------------------------------------------------------
 * DROPS EVERY OBJECT THIS ARTIFACT CREATED, INCLUDING ALL PLAN EDITS,
 * SUBSCRIPTION ROWS, PAYMENTS, EVENTS AND OVERRIDES. THERE IS NO UNDO.
 *
 * PREREQUISITE (mandatory, performed by the operator before running E):
 *   pg_dump --data-only --table="Plan" --table="PlanFeature" \
 *           --table="Subscription" --table="SubscriptionPayment" \
 *           --table="SubscriptionEvent" --table="EntitlementOverride" \
 *           "$DATABASE_URL" > subscription-backup-$(date +%Y%m%d-%H%M%S).sql
 *
 * The statements below are inert until a human removes the leading hyphens
 * AND confirms the backup file exists.
 * =========================================================================== */

-- BEGIN;
--
-- DROP TABLE IF EXISTS "EntitlementOverride";
-- DROP TABLE IF EXISTS "SubscriptionEvent";
-- DROP TABLE IF EXISTS "SubscriptionPayment";
-- DROP TABLE IF EXISTS "Subscription";
-- DROP TABLE IF EXISTS "PlanFeature";
-- DROP TABLE IF EXISTS "Plan";
-- DROP TYPE IF EXISTS "PaymentStatus";
-- DROP TYPE IF EXISTS "SubscriptionStatus";
--
-- COMMIT;

/* END OF ARTIFACT v3 - NOT EXECUTED. Execution requires separate explicit
 * approval. The Phase 3 SEO artifact is independent and also unexecuted. */
