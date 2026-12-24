/**
 * Subscription & entitlement service (server-only): capability flags, effective
 * subscription resolution, lifecycle actions, payment verification and the
 * write-time limit gates used by vendor API routes.
 *
 * MIGRATION-DEPENDENT: docs/migrations/PHASE_3A_SUBSCRIPTION_MIGRATION_REVIEW.sql
 * has NOT been executed (execution requires separate approval), so none of the
 * subscription tables exist yet. `subscriptionFlags()` probes the live schema once
 * per process and every function honours it:
 *   - gates pass through unchanged pre-migration (identical behaviour today),
 *   - mutation routes answer 503 with the artifact name (the Phase 3 pattern).
 * After applying the migration, RESTART the Next server so flags re-probe.
 *
 * Rules enforced here (product decisions):
 *  - Super Admin never consults vendor entitlements (role check first).
 *  - Limits are write-time only — expiry/downgrade NEVER deletes or unpublishes
 *    vendor data (docs/SUBSCRIPTION_LIFECYCLE.md).
 *  - Activation always flows through a verified payment row: browser callbacks
 *    cannot activate anything; gateway callbacks must be HMAC-signed.
 */
import 'server-only';
import { Prisma } from '@prisma/client';
import type { Staff } from './auth';
import { db } from './queries';
import { usingSampleData } from './db-url';
import {
  ENTITLEMENT_LABELS,
  ENTITLEMENT_KEYS,
  FREE_PLAN_CODE,
  GRACE_DAYS,
  MB,
  PAID_PERIOD_DAYS,
  TRIAL_DAYS,
  TRIAL_PLAN_CODE,
  checkLimit,
  entitlementApplies,
  freeEntitlements,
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
  type EntitlementKey,
  type EntitlementMap,
  type LimitKey,
  type SubscriptionStatusName,
} from './entitlements';

// ---------------------------------------------------------------- capability

export type SubscriptionFlags = { tables: boolean };
let flagsMemo: SubscriptionFlags | null = null;

/** One information_schema probe per server process (all six tables must exist). */
export async function subscriptionFlags(): Promise<SubscriptionFlags> {
  if (flagsMemo) return flagsMemo;
  if (usingSampleData()) {
    flagsMemo = { tables: false };
    return flagsMemo;
  }
  try {
    const rows = await db.$queryRaw<{ n: bigint }[]>`
      SELECT COUNT(*)::bigint AS n FROM information_schema.tables
      WHERE table_schema = 'public'
        AND table_name IN ('Plan', 'PlanFeature', 'Subscription', 'SubscriptionPayment', 'SubscriptionEvent', 'EntitlementOverride')`;
    flagsMemo = { tables: Number(rows[0]?.n ?? 0) === 6 };
  } catch {
    flagsMemo = { tables: false };
  }
  return flagsMemo;
}

export class SubscriptionError extends Error {
  readonly status: number;
  constructor(message: string, status = 400) {
    super(message);
    this.name = 'SubscriptionError';
    this.status = status;
  }
}

/** Thrown by the in-transaction limit gate; routes map it to 403. */
export class EntitlementLimitError extends Error {
  readonly key: LimitKey;
  readonly limit: number | null;
  readonly used: number;
  constructor(key: LimitKey, limit: number | null, used: number) {
    super(
      limit === null
        ? `${ENTITLEMENT_LABELS[key]} limit reached.`
        : `${ENTITLEMENT_LABELS[key]} limit reached (${used}/${limit}). Upgrade your plan in Subscription & Billing.`,
    );
    this.name = 'EntitlementLimitError';
    this.key = key;
    this.limit = limit;
    this.used = used;
  }
}

const flagsOrThrow = async (): Promise<void> => {
  const f = await subscriptionFlags();
  if (!f.tables) {
    throw new SubscriptionError(
      'Subscriptions are not available until PHASE_3A_SUBSCRIPTION_MIGRATION_REVIEW.sql is applied (separate approval required).',
      503,
    );
  }
};

// ---------------------------------------------------------------- effective view

export type EffectiveSubscription = {
  /** false → subscription tables absent (pre-migration): everything passes through. */
  available: boolean;
  shopId: string;
  status: SubscriptionStatusName;
  /** Plan the row is on (kept for history even when entitlements fall back to Free). */
  planCode: string;
  planName: string;
  priceMonthly: number;
  periodStart: string | null;
  periodEnd: string | null;
  graceEnd: string | null;
  cancelAtPeriodEnd: boolean;
  trialUsed: boolean;
  trialEligible: boolean;
  /** true → no Subscription row yet (implicit Free, never written implicitly). */
  virtual: boolean;
  entitlements: EntitlementMap;
};

type SubRow = Prisma.SubscriptionGetPayload<{
  include: { plan: { include: { features: true } } };
}>;

const unavailable = (shopId: string): EffectiveSubscription => ({
  available: false,
  shopId,
  status: 'FREE',
  planCode: FREE_PLAN_CODE,
  planName: 'Free',
  priceMonthly: 0,
  periodStart: null,
  periodEnd: null,
  graceEnd: null,
  cancelAtPeriodEnd: false,
  trialUsed: false,
  trialEligible: false,
  virtual: true,
  entitlements: freeEntitlements(),
});

const iso = (d: Date | null) => (d ? d.toISOString() : null);

// ---------------------------------------------------------------- lifecycle clock

/** Row shape the lifecycle clock needs (the slim payment reads satisfy it too). */
type ClockRow = {
  id: string;
  shopId: string;
  status: SubscriptionStatusName;
  periodEnd: Date | null;
  graceEnd: Date | null;
  cancelAtPeriodEnd: boolean;
  plan: { priceMonthly: number };
};

type ClockOutcome = 'unchanged' | 'applied' | 'lost';

/**
 * Persist the lifecycle clock for ONE Subscription row inside `tx`.
 *
 * The write is guarded by `status` (`where: { id, status }`), so a given
 * transition — and its single `system` audit event — is applied by exactly one
 * concurrent caller. Returning to FREE (a lapsed trial, an expired period) also
 * returns the row to the Free PLAN: free planId, `periodEnd` NULL (permanent),
 * no grace — the same shape `assignPlan`'s Free path writes, and the reason a
 * lapsed trial can never inherit a grace window from a pending payment.
 *
 * Returns:
 *  - `'unchanged'` — nothing was due; the caller's snapshot is still valid.
 *  - `'applied'`   — THIS caller wrote the transition; the snapshot's status,
 *                    graceEnd and planId are now stale → re-read before reporting.
 *  - `'lost'`      — a concurrent writer (payment verification, admin action,
 *                    another reader) got there first → re-read before reporting.
 *                    We never overwrite a state someone else just wrote.
 */
async function applyLifecycleClock(
  tx: Prisma.TransactionClient,
  row: ClockRow,
  now: Date,
): Promise<ClockOutcome> {
  const next = nextSubscriptionState(row, now, GRACE_DAYS);
  const graceChanged = (next.graceEnd?.getTime() ?? null) !== (row.graceEnd?.getTime() ?? null);
  if (next.status === row.status && !graceChanged) return 'unchanged';

  const toFree = next.status === 'FREE' && row.status !== 'FREE' && row.plan.priceMonthly > 0;
  const freePlan = toFree ? await tx.plan.findUnique({ where: { code: FREE_PLAN_CODE }, select: { id: true } }) : null;
  const u = await tx.subscription.updateMany({
    where: { id: row.id, status: row.status },
    data: {
      status: next.status,
      graceEnd: next.graceEnd,
      ...(freePlan ? { planId: freePlan.id, periodEnd: null, cancelAtPeriodEnd: false } : {}),
    },
  });
  if (u.count !== 1) return 'lost'; // a concurrent writer won
  if (next.status !== row.status) {
    await tx.subscriptionEvent.create({
      data: {
        shopId: row.shopId,
        type: next.status.toLowerCase(), // past_due | grace_period | expired | cancelled | ...
        actor: 'system',
        detail: { from: row.status, to: next.status },
      },
    });
  }
  return 'applied';
}

/**
 * Effective subscription for a shop, transitioned to "now" truthfully (lazy
 * expiry — no cron needed: the first read after periodEnd/graceEnd moves the row
 * and writes a `system` event exactly once, guarded by status in UPDATE WHERE).
 */
export async function getEffectiveSubscription(
  shopId: string,
  opts?: { trialEligibility?: boolean },
): Promise<EffectiveSubscription> {
  const flags = await subscriptionFlags();
  if (!flags.tables) return unavailable(shopId);

  const now = new Date();
  let [row, overrides] = await Promise.all([
    db.subscription.findUnique({
      where: { shopId },
      include: { plan: { include: { features: true } } },
    }) as Promise<SubRow | null>,
    // Overrides hang off the Shop (they exist even without a Subscription row).
    db.entitlementOverride.findMany({ where: { shopId } }),
  ]);

  // No row = the documented implicit FREE state (never written implicitly).
  let status: SubscriptionStatusName = 'FREE';
  let graceEnd: Date | null = null;
  if (row) {
    const snapshot = row;
    const next = nextSubscriptionState(snapshot, now, GRACE_DAYS);
    const graceChanged = (next.graceEnd?.getTime() ?? null) !== (snapshot.graceEnd?.getTime() ?? null);
    if (next.status !== snapshot.status || graceChanged) {
      // Persist the transition, then read the row back: this response must
      // report the state that ACTUALLY exists. A payment verified or an admin
      // action landing between our snapshot and our write is never answered
      // with a status (or plan) the database no longer has — that is what
      // keeps "concurrent expiry vs payment" consistent.
      const outcome = await db.$transaction((tx) => applyLifecycleClock(tx, snapshot, now));
      if (outcome !== 'unchanged') {
        row = (await db.subscription.findUnique({
          where: { shopId },
          include: { plan: { include: { features: true } } },
        })) as SubRow | null;
      }
    }
    if (row) {
      const s = nextSubscriptionState(row, now, GRACE_DAYS);
      status = s.status;
      graceEnd = s.graceEnd;
    }
  }

  const expired = isFallbackStatus(status);
  const features = row && !expired ? row.plan.features : [];
  const entitlements = resolveEntitlements(features, overrides, now);

  let trialEligible = false;
  if (opts?.trialEligibility) {
    const blockedByState = row
      ? row.trialUsed ||
        row.status === 'TRIALING' ||
        row.status === 'PAST_DUE' ||
        row.status === 'GRACE_PERIOD' || // failed-renewal grace still open
        row.status === 'PENDING' || // a payment is already awaiting review
        row.status === 'SUSPENDED' ||
        (row.status === 'ACTIVE' && row.plan.priceMonthly > 0)
      : false;
    // One-time rule is PER SHOP: `trialUsed` on this shop's row is the single
    // source of truth (covered by blockedByState above). There is deliberately
    // no owner-wide "did this owner trial anywhere else" query — an owner with
    // two shops may trial each shop once.
    trialEligible = !blockedByState;
  }

  return {
    available: true,
    shopId,
    status,
    planCode: row?.plan.code ?? FREE_PLAN_CODE,
    planName: row?.plan.name ?? 'Free',
    priceMonthly: row?.plan.priceMonthly ?? 0,
    periodStart: iso(row?.periodStart ?? null),
    periodEnd: iso(row?.periodEnd ?? null),
    graceEnd: iso(graceEnd),
    cancelAtPeriodEnd: row?.cancelAtPeriodEnd ?? false,
    trialUsed: row?.trialUsed ?? false,
    trialEligible,
    virtual: !row,
    entitlements,
  };
}

// ---------------------------------------------------------------- gates

export type GateResult = { ok: true } | { ok: false; status: number; message: string };

/**
 * Boolean entitlement gate for a vendor operation. Order: Super Admin bypass →
 * capability pass-through (pre-migration) → effective entitlements. The caller
 * has already checked authentication + shop membership + role.
 */
export async function entitlementGate(s: Staff, shopId: string, key: EntitlementKey): Promise<GateResult> {
  if (!entitlementApplies(s.role)) return { ok: true };
  const flags = await subscriptionFlags();
  if (!flags.tables) return { ok: true };
  const eff = await getEffectiveSubscription(shopId);
  // SUSPENDED is an admin cut-off: every vendor write is refused, whatever the
  // entitlement says. Reads and existing data are untouched.
  if (isSuspended(eff.status)) {
    return {
      ok: false,
      status: 403,
      message: 'This shop is suspended. Contact the marketplace administrator to restore access.',
    };
  }
  if (hasEntitlement(eff.entitlements, key)) return { ok: true };
  return {
    ok: false,
    status: 403,
    message: `${ENTITLEMENT_LABELS[key]} is not included in your current plan (${eff.planName}). Open Subscription & Billing to upgrade.`,
  };
}

/**
 * SUSPENDED blocks every vendor write that is not already behind an
 * entitlementGate (media uploads are byte/file-capped, not key-gated). Reads,
 * downloads and deletions of existing rows stay untouched — only NEW writes
 * are refused. Pre-migration → allowed (pass-through, like every gate here).
 */
export async function vendorWriteAllowed(shopId: string): Promise<{ ok: true } | { ok: false; status: number; message: string }> {
  const flags = await subscriptionFlags();
  if (!flags.tables) return { ok: true };
  const eff = await getEffectiveSubscription(shopId);
  if (isSuspended(eff.status)) {
    return {
      ok: false,
      status: 403,
      message: 'This shop is suspended. Contact the marketplace administrator to restore access.',
    };
  }
  return { ok: true };
}

/**
 * Effective media byte cap for a shop: the plan's `media.storage_limit` (0 when
 * disabled). The entitlement is stored in MB — the single unit used by the UI,
 * the registry, the seed and here — under **Aurelia's binary MB convention**
 * (1 MB = 1,048,576 bytes, GB = 1024 MB; 20 GB in bytes
 * would overflow the INTEGER column), so it is converted to bytes HERE — the
 * only place that interprets the unit — before being handed to
 * `reserveUpload`, whose Shop-row lock makes the byte check atomic. Only the
 * cap VALUE can be stale against a concurrent plan change (documented
 * trade-off). Pre-migration → { enabled: true, limit: null } (pass-through;
 * the existing hard caps in MEDIA_CAPS still apply).
 */
export async function mediaStorageLimit(shopId: string): Promise<{ enabled: boolean; limit: number | null }> {
  const flags = await subscriptionFlags();
  if (!flags.tables) return { enabled: true, limit: null };
  const eff = await getEffectiveSubscription(shopId);
  const v = eff.entitlements['media.storage_limit'];
  if (!v.enabled) return { enabled: false, limit: 0 };
  return { enabled: true, limit: v.limit === null ? null : v.limit * MB };
}

/**
 * In-transaction capacity gate for `products.published_limit`. The caller runs
 * this INSIDE its write transaction; the Shop row lock it takes serialises
 * concurrent publish attempts for the same shop, so two simultaneous creates
 * cannot both slip past the last free slot (exact under concurrency).
 * `applies` = entitlementApplies(role): Super Admin bypasses by product rule.
 * Pre-migration → no-op.
 */
export async function assertPublishedCapacity(
  tx: Prisma.TransactionClient,
  shopId: string,
  applies: boolean = true,
): Promise<void> {
  const flags = await subscriptionFlags();
  if (!flags.tables || !applies) return;
  const locked = await tx.$queryRaw<{ id: string }[]>`SELECT id FROM "Shop" WHERE id = ${shopId} FOR UPDATE`;
  if (!locked.length) return; // missing shop → the FK on the write itself fails

  const now = new Date();
  const [row, overrides] = await Promise.all([
    tx.subscription.findUnique({ where: { shopId }, include: { plan: { include: { features: true } } } }),
    tx.entitlementOverride.findMany({ where: { shopId } }),
  ]);
  const status: SubscriptionStatusName = row ? nextSubscriptionState(row, now, GRACE_DAYS).status : 'ACTIVE';
  const features = row && !isFallbackStatus(status) ? row.plan.features : [];
  const ents = resolveEntitlements(features, overrides, now);

  const used = await tx.product.count({ where: { shopId, published: true } });
  const check = checkLimit(ents, 'products.published_limit', used, 1);
  if (!check.allowed) throw new EntitlementLimitError('products.published_limit', check.limit, check.used);
}

// ---------------------------------------------------------------- plan config

export type PlanFeatureView = { key: string; enabled: boolean; limit: number | null };
export type PlanConfig = {
  code: string;
  name: string;
  description: string | null;
  priceMonthly: number;
  currency: string;
  active: boolean;
  sortOrder: number;
  features: PlanFeatureView[];
};

export async function listPlansConfig(): Promise<{ available: boolean; plans: PlanConfig[] }> {
  const flags = await subscriptionFlags();
  if (!flags.tables) return { available: false, plans: [] };
  const rows = await db.plan.findMany({
    include: { features: true },
    orderBy: [{ sortOrder: 'asc' }, { priceMonthly: 'asc' }],
  });
  return {
    available: true,
    plans: rows.map((p) => ({
      code: p.code,
      name: p.name,
      description: p.description,
      priceMonthly: p.priceMonthly,
      currency: p.currency,
      active: p.active,
      sortOrder: p.sortOrder,
      features: p.features.map((f) => ({ key: f.key, enabled: f.enabled, limit: f.limitValue })),
    })),
  };
}

/** Super Admin plan definition edit (fields + full feature set upsert). */
export async function updatePlan(
  input: {
    code: string;
    name?: string;
    description?: string | null;
    priceMonthly?: number;
    active?: boolean;
    sortOrder?: number;
    features?: { key: string; enabled: boolean; limit: number | null }[];
  },
  adminId: string,
): Promise<void> {
  await flagsOrThrow();
  const plan = await db.plan.findUnique({ where: { code: input.code } });
  if (!plan) throw new SubscriptionError('Unknown plan.', 404);
  if (input.priceMonthly !== undefined && input.code === FREE_PLAN_CODE && input.priceMonthly !== 0) {
    throw new SubscriptionError('The Free plan price is fixed at 0.', 422);
  }
  if (input.features) {
    for (const f of input.features) {
      if (!isEntitlementKey(f.key)) throw new SubscriptionError(`Unknown entitlement key: ${f.key}.`, 422);
    }
  }
  await db.$transaction(async (tx) => {
    await tx.plan.update({
      where: { id: plan.id },
      data: {
        ...(input.name !== undefined ? { name: input.name } : {}),
        ...(input.description !== undefined ? { description: input.description } : {}),
        ...(input.priceMonthly !== undefined ? { priceMonthly: input.priceMonthly } : {}),
        ...(input.active !== undefined ? { active: input.active } : {}),
        ...(input.sortOrder !== undefined ? { sortOrder: input.sortOrder } : {}),
      },
    });
    if (input.features) {
      for (const f of input.features) {
        await tx.planFeature.upsert({
          where: { planId_key: { planId: plan.id, key: f.key } },
          update: { enabled: f.enabled, limitValue: f.limit },
          create: { planId: plan.id, key: f.key, enabled: f.enabled, limitValue: f.limit },
        });
      }
    }
  });
  void adminId; // plan edits are platform-level (no shop to attach an event to) — see report limitations
}

// ---------------------------------------------------------------- lifecycle actions

const logEvent = (
  tx: Prisma.TransactionClient,
  shopId: string,
  type: string,
  actor: string,
  detail?: Prisma.InputJsonValue,
) => tx.subscriptionEvent.create({ data: { shopId, type, actor, ...(detail !== undefined ? { detail } : {}) } });

const actorFor = (s: Staff) => `${s.role === 'ADMIN' ? 'admin' : 'vendor'}:${s.id}`;

/**
 * One-time 14-day Professional trial. The one-time rule is PER SHOP (a shop
 * gets at most one trial, ever) — NOT per owner: an owner with two shops may
 * trial each shop once. The Shop row is locked to serialise concurrent trial
 * attempts on the same shop; there is no owner-wide lookup anywhere in this
 * path.
 */
export async function startTrial(shopId: string, actor: string): Promise<void> {
  await flagsOrThrow();
  await db.$transaction(async (tx) => {
    const shop = await tx.shop.findUnique({ where: { id: shopId }, select: { id: true } });
    if (!shop) throw new SubscriptionError('Shop not found.', 404);
    // Serialise concurrent trial attempts for THIS shop (one-time-per-shop rule).
    await tx.$queryRaw`SELECT id FROM "Shop" WHERE id = ${shopId} FOR UPDATE`;

    const row = await tx.subscription.findUnique({ where: { shopId }, include: { plan: true } });
    if (row) {
      if (row.trialUsed) throw new SubscriptionError('This shop has already used its one-time 14-day trial.', 409);
      if (row.status === 'TRIALING') throw new SubscriptionError('A trial is already running for this shop.', 409);
      if (row.status === 'PAST_DUE' || row.status === 'GRACE_PERIOD') {
        throw new SubscriptionError('Clear the pending balance before starting a trial.', 409);
      }
      if (row.status === 'PENDING') throw new SubscriptionError('A payment is already awaiting review for this shop.', 409);
      if (row.status === 'SUSPENDED') throw new SubscriptionError('This shop is suspended.', 403);
      if ((row.status === 'ACTIVE' || row.status === 'FREE') && row.plan.priceMonthly > 0) {
        throw new SubscriptionError('This shop is already on a paid plan.', 409);
      }
    }
    const pro = await tx.plan.findUnique({ where: { code: TRIAL_PLAN_CODE } });
    if (!pro || !pro.active) throw new SubscriptionError('The trial plan is not available right now.', 503);

    const now = new Date();
    const data = {
      planId: pro.id,
      status: 'TRIALING' as const,
      trialUsed: true,
      periodStart: now,
      periodEnd: trialEnd(now),
      graceEnd: null,
      cancelAtPeriodEnd: false,
    };
    if (row) await tx.subscription.update({ where: { id: row.id }, data });
    else await tx.subscription.create({ data: { shopId, ...data } });
    await logEvent(tx, shopId, 'trial_started', actor, { plan: pro.code, days: TRIAL_DAYS });
  });
}

/**
 * Set a shop's plan directly (Super Admin comp/assignment, or the vendor's
 * immediate switch to Free). Never touches products/media/URLs — downgrade is a
 * plan change only. `months` applies to paid plans (always 1 in the UI; annual
 * billing is deferred).
 */
export async function assignPlan(shopId: string, planCode: string, actor: string, months = 1): Promise<void> {
  await flagsOrThrow();
  await db.$transaction(async (tx) => {
    const plan = await tx.plan.findUnique({ where: { code: planCode } });
    if (!plan) throw new SubscriptionError('Unknown plan.', 404);
    if (!plan.active) throw new SubscriptionError('That plan is not active.', 409);
    const shop = await tx.shop.findUnique({ where: { id: shopId }, select: { id: true } });
    if (!shop) throw new SubscriptionError('Shop not found.', 404);

    const row = await tx.subscription.findUnique({ where: { shopId }, include: { plan: { select: { code: true } } } });
    const now = new Date();
    const free = plan.priceMonthly === 0;
    const data = {
      planId: plan.id,
      // Free assignment is the explicit FREE state (periodEnd NULL = permanent);
      // paid assignment is ACTIVE and the clock takes over from periodEnd.
      status: (free ? 'FREE' : 'ACTIVE') as SubscriptionStatusName,
      periodStart: row?.periodStart ?? now,
      periodEnd: free ? null : periodEndFrom(now, months * PAID_PERIOD_DAYS),
      graceEnd: null,
      cancelAtPeriodEnd: false,
    };
    if (row) await tx.subscription.update({ where: { id: row.id }, data });
    else await tx.subscription.create({ data: { shopId, trialUsed: false, ...data } });
    await logEvent(tx, shopId, 'plan_assigned', actor, {
      from: row?.plan.code ?? FREE_PLAN_CODE,
      to: plan.code,
      months: free ? 0 : months,
    });
  });
}

/** Vendor submits a one-time manual payment (bank transfer etc.) for admin review. */
export async function submitManualPayment(
  shopId: string,
  staff: Staff,
  input: { planCode: string; amount: number; reference?: string | null; note?: string | null; idempotencyKey?: string },
): Promise<{ duplicate: boolean; paymentId: string }> {
  await flagsOrThrow();
  const plan = await db.plan.findUnique({ where: { code: input.planCode } });
  if (!plan) throw new SubscriptionError('Unknown plan.', 404);
  if (!plan.active) throw new SubscriptionError('That plan is not active.', 409);
  if (plan.priceMonthly === 0) throw new SubscriptionError('The Free plan needs no payment.', 422);
  if (input.amount !== plan.priceMonthly) {
    throw new SubscriptionError(`Amount must be NPR ${plan.priceMonthly} for the ${plan.name} plan.`, 422);
  }
  try {
    const payment = await db.subscriptionPayment.create({
      data: {
        shopId,
        planId: plan.id,
        amount: input.amount,
        provider: 'manual',
        reference: input.reference ?? null,
        note: input.note ?? null,
        idempotencyKey: input.idempotencyKey ?? null,
        submittedBy: staff.id,
        status: 'PENDING',
        coversMonths: 1, // annual billing deferred
      },
    });
    await db.subscriptionEvent.create({
      data: { shopId, type: 'payment_submitted', actor: actorFor(staff), detail: { plan: plan.code, amount: input.amount, paymentId: payment.id } },
    });

    // Subscription → PENDING when the shop is NOT inside a live paid period
    // (first purchase, or a re-purchase after expiry/cancellation). A renewal of
    // an in-period plan leaves the status alone: the PENDING payment row is the
    // record there, and entitlements must not flicker. PENDING never changes
    // entitlements — planId stays where it is until the payment is VERIFIED.
    await db.$transaction(async (tx) => {
      const found = await tx.subscription.findUnique({
        where: { shopId },
        include: { plan: { select: { priceMonthly: true } } },
      });
      if (!found) {
        const freePlan = await tx.plan.findUnique({ where: { code: FREE_PLAN_CODE } });
        if (freePlan) {
          await tx.subscription.create({ data: { shopId, planId: freePlan.id, status: 'PENDING', trialUsed: false } });
        }
        return;
      }

      const now = new Date();
      // 1) Make the lifecycle clock TRUE first. A trial (or paid period) whose
      //    periodEnd has already passed resolves to its real state here — a
      //    lapsed trial becomes FREE + Free plan before we decide anything — so
      //    the PENDING rule below is evaluated against the state that EXISTS,
      //    never against a stale TRIALING snapshot that no read has caught up
      //    with yet. This is the deterministic trial-expiry rule (§5.1).
      const outcome = await applyLifecycleClock(tx, found, now);
      const sub =
        outcome === 'unchanged'
          ? found
          : ((await tx.subscription.findUnique({
              where: { shopId },
              include: { plan: { select: { priceMonthly: true } } },
            })) as typeof found);
      if (!sub) return;

      const live =
        sub.plan.priceMonthly > 0 &&
        sub.periodEnd !== null &&
        sub.periodEnd.getTime() > now.getTime() &&
        (sub.status === 'ACTIVE' || sub.status === 'TRIALING');
      if (live) return;

      // 2) DETERMINISTIC TRIAL RULE: a trial NEVER becomes PENDING — the
      //    PENDING SubscriptionPayment row above IS the record of the payment.
      //    (Had a live trial been moved to PENDING, its lapsed periodEnd would
      //    fall into the paid-renewal grace window and hand out 7 extra days of
      //    Professional entitlements; the clock would also have had to guess.)
      //    A trial that already expired is FREE by step 1 and takes the normal
      //    "re-purchase after lapse" path below.
      if (sub.status === 'TRIALING') return;

      await tx.subscription.updateMany({
        where: { id: sub.id, status: { in: ['FREE', 'PAST_DUE', 'GRACE_PERIOD', 'EXPIRED', 'CANCELLED'] } },
        data: { status: 'PENDING' },
      });
    });

    return { duplicate: false, paymentId: payment.id };
  } catch (e) {
    // Retried submission with the same idempotency key → return the existing row.
    if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') {
      const existing = await db.subscriptionPayment.findFirst({
        where: { idempotencyKey: input.idempotencyKey },
        select: { id: true },
      });
      if (existing) return { duplicate: true, paymentId: existing.id };
    }
    throw e;
  }
}

/**
 * Activate/extend a subscription from a VERIFIED payment — shared by the admin
 * verify action and the signed gateway webhook. Caller has already locked and
 * status-checked the payment row.
 */
export async function applyPaymentActivation(
  tx: Prisma.TransactionClient,
  payment: { id: string; shopId: string; planId: string; coversMonths: number; amount: number },
  opts: { actor: string; verifiedBy: string | null; planCode: string },
): Promise<void> {
  const now = new Date();
  const row = await tx.subscription.findUnique({ where: { shopId: payment.shopId } });
  // The EXACT period this money buys (pure rule, entitlements.paidPeriodFor):
  // from the current period end when that is still in the future (a renewal, or
  // a trial that has not expired yet → paying on day 3 buys [trialEnd, +30d]),
  // otherwise from now (first purchase, or verification AFTER a trial expired →
  // never retroactive). The Subscription row keeps its own periodStart (the
  // start of the current assignment/tenure) and takes this period's end.
  const paid = paidPeriodFor(row?.periodEnd ?? null, now, payment.coversMonths);
  const periodStart = row?.periodStart ?? now;
  const periodEnd = paid.end;
  const data = {
    planId: payment.planId,
    status: 'ACTIVE' as const,
    periodStart,
    periodEnd,
    graceEnd: null,
    cancelAtPeriodEnd: false, // paying = intent to continue (clears a pending cancellation)
  };
  let subscriptionId = row?.id;
  if (row) await tx.subscription.update({ where: { id: row.id }, data });
  else {
    const created = await tx.subscription.create({ data: { shopId: payment.shopId, trialUsed: false, ...data } });
    subscriptionId = created.id;
  }

  // The payment now records WHO it belongs to and the exact billing period it
  // bought — history survives later plan changes and renewals. `paid.start` is
  // the period start, NOT the shop's whole billing history: a payment verified
  // after a lapsed trial covers [now, +30d], one verified before it covers
  // [trialEnd, trialEnd + 30d].
  await tx.subscriptionPayment.update({
    where: { id: payment.id },
    data: {
      status: 'VERIFIED',
      verifiedBy: opts.verifiedBy,
      verifiedAt: now,
      subscriptionId: subscriptionId ?? null,
      periodStart: paid.start,
      periodEnd: paid.end,
    },
  });
  await logEvent(tx, payment.shopId, 'payment_verified', opts.actor, {
    amount: payment.amount,
    plan: opts.planCode,
    coversMonths: payment.coversMonths,
  });
}

/** Super Admin verifies a pending payment (idempotent on already-verified). */
export async function verifyPayment(paymentId: string, adminId: string): Promise<{ already: boolean }> {
  await flagsOrThrow();
  return db.$transaction(async (tx) => {
    const locked = await tx.$queryRaw<{ id: string }[]>`SELECT id FROM "SubscriptionPayment" WHERE id = ${paymentId} FOR UPDATE`;
    if (!locked.length) throw new SubscriptionError('Payment not found.', 404);
    const payment = await tx.subscriptionPayment.findUnique({ where: { id: paymentId }, include: { plan: true } });
    if (!payment) throw new SubscriptionError('Payment not found.', 404);
    if (payment.status === 'VERIFIED') return { already: true };
    if (payment.status === 'REJECTED') {
      throw new SubscriptionError('That payment was rejected — ask the vendor to submit a new one.', 409);
    }
    if (payment.plan.priceMonthly === 0) throw new SubscriptionError('Free-plan payments are never activated.', 422);
    await applyPaymentActivation(tx, payment, {
      actor: `admin:${adminId}`,
      verifiedBy: adminId,
      planCode: payment.plan.code,
    });
    return { already: false };
  });
}

/** Super Admin rejects a pending payment (idempotent on already-rejected). */
export async function rejectPayment(paymentId: string, adminId: string, reason?: string): Promise<{ already: boolean }> {
  await flagsOrThrow();
  return db.$transaction(async (tx) => {
    const locked = await tx.$queryRaw<{ id: string }[]>`SELECT id FROM "SubscriptionPayment" WHERE id = ${paymentId} FOR UPDATE`;
    if (!locked.length) throw new SubscriptionError('Payment not found.', 404);
    const payment = await tx.subscriptionPayment.findUnique({ where: { id: paymentId } });
    if (!payment) throw new SubscriptionError('Payment not found.', 404);
    if (payment.status === 'REJECTED') return { already: true };
    if (payment.status === 'VERIFIED') throw new SubscriptionError('That payment is already verified.', 409);
    await tx.subscriptionPayment.update({
      where: { id: payment.id },
      data: { status: 'REJECTED', rejectedAt: new Date(), verifiedBy: adminId },
    });
    // A rejected payment must not leave the shop stuck in PENDING: return it to
    // FREE (free plan — permanent, periodEnd NULL) or ACTIVE (paid plan; the
    // clock immediately re-derives PAST_DUE/EXPIRED if the period has lapsed) —
    // unless this was a FAILED RENEWAL of an overdue paid shop, which opens the
    // explicit seven-day GRACE_PERIOD instead (see openGraceForFailedRenewal).
    const sub = await tx.subscription.findUnique({
      where: { shopId: payment.shopId },
      include: { plan: { select: { priceMonthly: true } } },
    });
    const graceOpened = await openGraceForFailedRenewal(tx, payment.shopId, new Date());
    if (!graceOpened && sub && sub.status === 'PENDING') {
      await tx.subscription.update({
        where: { id: sub.id },
        data: { status: sub.plan.priceMonthly === 0 ? 'FREE' : 'ACTIVE' },
      });
    }
    await logEvent(tx, payment.shopId, 'payment_rejected', `admin:${adminId}`, reason ? { reason } : undefined);
    return { already: false };
  });
}

/**
 * A renewal payment FAILED (gateway `failed` callback or an admin rejection)
 * while the shop's paid period has already lapsed: this is the ONE place
 * GRACE_PERIOD is entered. The window runs seven days from the failure and
 * never shortens an existing later graceEnd. Returns true when grace opened.
 *
 * No-op (false) when: no Subscription row, a Free plan (nothing to renew),
 * the period is still running (a failed first attempt, not a failed renewal),
 * a TRIALING row (a trial is NEVER extended by the paid-renewal grace — it
 * ends by the clock and returns to Free), or the shop is in an IMMUTABLE
 * state (FREE/CANCELLED/EXPIRED/SUSPENDED —
 * those only leave by explicit action, never by a payment event).
 */
export async function openGraceForFailedRenewal(
  tx: Prisma.TransactionClient,
  shopId: string,
  failedAt: Date,
): Promise<boolean> {
  const sub = await tx.subscription.findUnique({
    where: { shopId },
    include: { plan: { select: { priceMonthly: true } } },
  });
  if (!sub || sub.plan.priceMonthly === 0) return false;
  if (sub.status === 'TRIALING') return false; // trials never open renewal grace
  if (!sub.periodEnd || sub.periodEnd.getTime() > failedAt.getTime()) return false;
  if (isFallbackStatus(sub.status) || isSuspended(sub.status)) return false;

  const next = openFailedRenewalGrace(
    { status: sub.status, periodEnd: sub.periodEnd, graceEnd: sub.graceEnd, cancelAtPeriodEnd: sub.cancelAtPeriodEnd },
    failedAt,
  );
  const u = await tx.subscription.updateMany({
    where: { id: sub.id, status: { notIn: ['TRIALING', 'FREE', 'CANCELLED', 'EXPIRED', 'SUSPENDED'] } },
    data: { status: 'GRACE_PERIOD', graceEnd: next.graceEnd },
  });
  if (u.count !== 1) return false; // a concurrent transition won
  await logEvent(tx, shopId, 'grace_period_opened', 'system', {
    reason: 'renewal payment failed',
    graceEnd: next.graceEnd?.toISOString() ?? null,
  });
  return true;
}

/** Vendor cancels: keeps everything, runs to period end, then falls back to Free. */
export async function cancelAtPeriodEnd(shopId: string, staff: Staff): Promise<{ already: boolean }> {
  await flagsOrThrow();
  return db.$transaction(async (tx) => {
    const row = await tx.subscription.findUnique({ where: { shopId } });
    if (!row || !row.periodEnd) {
      throw new SubscriptionError('This shop has no billing period to cancel (Free plan).', 422);
    }
    if (isFallbackStatus(row.status)) throw new SubscriptionError('This subscription has already ended.', 409);
    if (row.cancelAtPeriodEnd) return { already: true };
    await tx.subscription.update({ where: { id: row.id }, data: { cancelAtPeriodEnd: true } });
    await logEvent(tx, shopId, 'subscription_cancelled', actorFor(staff), { effectiveAt: row.periodEnd.toISOString() });
    return { already: false };
  });
}

/**
 * SUSPENDED — Super Admin cut-off (abuse, non-payment beyond terms, manual).
 * Distinct from EXPIRED/GRACE by CAUSE: it is admin-set, never clock-derived,
 * and only an admin action leaves it (the lifecycle clock ignores it). Vendor
 * writes are refused while suspended; every row, URL and media file is kept.
 * Suspending a shop with no Subscription row materialises one on the Free plan
 * (the only implicit state that ever gets written, and only explicitly).
 */
export async function setSuspended(
  shopId: string,
  suspended: boolean,
  adminId: string,
): Promise<{ already: boolean }> {
  await flagsOrThrow();
  return db.$transaction(async (tx) => {
    const shop = await tx.shop.findUnique({ where: { id: shopId }, select: { id: true } });
    if (!shop) throw new SubscriptionError('Shop not found.', 404);
    const row = await tx.subscription.findUnique({
      where: { shopId },
      include: { plan: { select: { priceMonthly: true } } },
    });

    if (suspended) {
      if (row?.status === 'SUSPENDED') return { already: true };
      if (row) {
        const u = await tx.subscription.updateMany({
          where: { id: row.id, status: { not: 'SUSPENDED' } },
          data: { status: 'SUSPENDED' },
        });
        if (u.count === 0) return { already: true }; // a concurrent suspend won
      } else {
        const freePlan = await tx.plan.findUnique({ where: { code: FREE_PLAN_CODE } });
        if (!freePlan) throw new SubscriptionError('The Free plan is not available right now.', 503);
        await tx.subscription.create({ data: { shopId, planId: freePlan.id, status: 'SUSPENDED', trialUsed: false } });
      }
      await logEvent(tx, shopId, 'suspended', `admin:${adminId}`);
      return { already: false };
    }

    if (!row || row.status !== 'SUSPENDED') return { already: true };
    // Back to FREE (free plan) or ACTIVE — if the paid period has meanwhile
    // lapsed, the next read's clock re-derives PAST_DUE/EXPIRED by itself.
    const back: SubscriptionStatusName = row.plan.priceMonthly === 0 ? 'FREE' : 'ACTIVE';
    await tx.subscription.update({ where: { id: row.id }, data: { status: back } });
    await logEvent(tx, shopId, 'reinstated', `admin:${adminId}`);
    return { already: false };
  });
}

// ---------------------------------------------------------------- overrides

export async function setOverride(
  shopId: string,
  input: { key: string; enabled: boolean; limitValue?: number | null; expiresAt?: string | null },
  adminId: string,
): Promise<void> {
  await flagsOrThrow();
  if (!isEntitlementKey(input.key)) throw new SubscriptionError(`Unknown entitlement key: ${input.key}.`, 422);
  const shop = await db.shop.findUnique({ where: { id: shopId }, select: { id: true } });
  if (!shop) throw new SubscriptionError('Shop not found.', 404);
  await db.entitlementOverride.upsert({
    where: { shopId_key: { shopId, key: input.key } },
    update: {
      enabled: input.enabled,
      limitValue: input.enabled ? input.limitValue ?? null : null,
      expiresAt: input.expiresAt ? new Date(input.expiresAt) : null,
      updatedBy: adminId,
    },
    create: {
      shopId,
      key: input.key,
      enabled: input.enabled,
      limitValue: input.enabled ? input.limitValue ?? null : null,
      expiresAt: input.expiresAt ? new Date(input.expiresAt) : null,
      updatedBy: adminId,
    },
  });
  await db.subscriptionEvent.create({
    data: {
      shopId,
      type: 'entitlement_override_set',
      actor: `admin:${adminId}`,
      detail: { key: input.key, enabled: input.enabled, limitValue: input.limitValue ?? null },
    },
  });
}

export async function clearOverride(shopId: string, key: string, adminId: string): Promise<{ cleared: number }> {
  await flagsOrThrow();
  if (!isEntitlementKey(key)) throw new SubscriptionError(`Unknown entitlement key: ${key}.`, 422);
  const res = await db.entitlementOverride.deleteMany({ where: { shopId, key } });
  if (res.count > 0) {
    await db.subscriptionEvent.create({
      data: { shopId, type: 'entitlement_override_cleared', actor: `admin:${adminId}`, detail: { key } },
    });
  }
  return { cleared: res.count };
}

// ---------------------------------------------------------------- history

export type PaymentView = {
  id: string;
  planCode: string;
  planName: string;
  amount: number;
  currency: string;
  provider: string;
  reference: string | null;
  status: string;
  note: string | null;
  createdAt: string;
  verifiedAt: string | null;
};
export type EventView = { id: string; type: string; actor: string; detail: string | null; createdAt: string };

export async function getSubscriptionHistory(shopId: string): Promise<{ payments: PaymentView[]; events: EventView[] }> {
  const flags = await subscriptionFlags();
  if (!flags.tables) return { payments: [], events: [] };
  const [payments, events] = await Promise.all([
    db.subscriptionPayment.findMany({
      where: { shopId },
      include: { plan: { select: { code: true, name: true } } },
      orderBy: { createdAt: 'desc' },
      take: 50,
    }),
    db.subscriptionEvent.findMany({ where: { shopId }, orderBy: { createdAt: 'desc' }, take: 50 }),
  ]);
  return {
    payments: payments.map((p) => ({
      id: p.id,
      planCode: p.plan.code,
      planName: p.plan.name,
      amount: p.amount,
      currency: p.currency,
      provider: p.provider,
      reference: p.reference,
      status: p.status,
      note: p.note,
      createdAt: p.createdAt.toISOString(),
      verifiedAt: p.verifiedAt ? p.verifiedAt.toISOString() : null,
    })),
    events: events.map((e) => ({
      id: e.id,
      type: e.type,
      actor: e.actor,
      detail: e.detail === null ? null : JSON.stringify(e.detail),
      createdAt: e.createdAt.toISOString(),
    })),
  };
}
