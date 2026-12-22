/* Read-only probe: proves the database was NOT modified by this workstream.
   Queries information_schema only — no writes, no migrations.
   Run: npx tsx scripts/db-unchanged-probe.ts */
import { config } from 'dotenv';
import { PrismaClient } from '@prisma/client';
config({ path: '.env.local' });
config({ path: '.env' });

const db = new PrismaClient();

async function main() {
  const tables = await db.$queryRaw<{ n: number }[]>`
    SELECT COUNT(*)::int AS n FROM information_schema.tables
    WHERE table_schema = 'public'
      AND table_name IN ('Plan','PlanFeature','Subscription','SubscriptionPayment','SubscriptionEvent','EntitlementOverride')`;
  const enums = await db.$queryRaw<{ n: number }[]>`
    SELECT COUNT(*)::int AS n FROM pg_type t
    JOIN pg_namespace n ON n.oid = t.typnamespace
    WHERE n.nspname = 'public' AND t.typname IN ('SubscriptionStatus','PaymentStatus')`;
  const constraints = await db.$queryRaw<{ n: number }[]>`
    SELECT COUNT(*)::int AS n FROM pg_constraint c
    JOIN pg_namespace n ON n.oid = c.connamespace
    WHERE n.nspname = 'public'
      AND c.conname IN ('Plan_priceMonthly_ck','PlanFeature_limitValue_ck','Subscription_graceEnd_ck',
                        'SubscriptionPayment_amount_ck','SubscriptionPayment_coversMonths_ck',
                        'SubscriptionPayment_period_ck','EntitlementOverride_limitValue_ck')`;
  const seo = await db.$queryRaw<{ n: number }[]>`
    SELECT COUNT(*)::int AS n FROM information_schema.tables
    WHERE table_schema = 'public' AND table_name IN ('SeoMeta','SeoOverride')`;

  const out = {
    subscriptionTables: Number(tables[0]?.n ?? 0),
    subscriptionEnums: Number(enums[0]?.n ?? 0),
    phase3aCheckConstraints: Number(constraints[0]?.n ?? 0),
    seoPhase3Tables: Number(seo[0]?.n ?? 0),
    unchanged: Number(tables[0]?.n ?? 0) === 0 && Number(enums[0]?.n ?? 0) === 0 &&
      Number(constraints[0]?.n ?? 0) === 0 && Number(seo[0]?.n ?? 0) === 0,
  };
  console.log(JSON.stringify(out, null, 2));
  if (!out.unchanged) process.exitCode = 1;
}

main().finally(() => db.$disconnect());
