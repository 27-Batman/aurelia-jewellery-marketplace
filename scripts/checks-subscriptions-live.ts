/* Subscription behavioral suite — LIVE / GATED.
 *
 * This script NEVER executes a migration and never modifies anything outside
 * records it creates itself. Behaviour by state:
 *   - Pre-migration (the six subscription tables are absent): every scenario is
 *     reported as PENDING and the script exits 0 — the PHASE_3A artifact is a
 *     review-only file that requires separate explicit approval before use.
 *   - Post-migration: runs the REAL behavioural suite against a running server
 *     (BASE, default http://localhost:3100): API authorization, one-time trial
 *     (per shop), trial expiry straight back to Free (no grace), write-time
 *     publish limits under
 *     CONCURRENCY, media entitlement caps, manual payment verification,
 *     signed duplicate webhook callbacks, downgrade with data preservation,
 *     entitlement overrides and Super Admin independence.
 *     Setup/teardown uses its own vendor account + shop and restores the
 *     baseline counts (users/shops/products/…) captured at start.
 *
 * Env: SUPER_ADMIN_EMAIL, SUPER_ADMIN_PASSWORD (admin login),
 *      PAYMENT_WEBHOOK_SECRET (server-side; webhook checks go PENDING if the
 *      server is not configured with it — value never printed).
 * Run: npm run build && npm run start   (in one shell)
 *      npm run checks:subscriptions:live   (in another)
 */
import { config } from 'dotenv';
import { PrismaClient } from '@prisma/client';
import { signPayload } from '../src/lib/payment-webhook';

config({ path: '.env.local' });
config({ path: '.env' });

type Result = { name: string; ok: boolean; detail: string };
const results: Result[] = [];
const check = (name: string, ok: boolean, detail = '') => {
  results.push({ name, ok, detail });
  if (!ok) console.error(`  FAIL  ${name} ${detail}`);
};
const pending = (name: string, why: string) => results.push({ name, ok: true, detail: `PENDING — ${why}` });

const BASE = process.env.E2E_BASE ?? 'http://localhost:3100';
const TABLES = ['Plan', 'PlanFeature', 'Subscription', 'SubscriptionPayment', 'SubscriptionEvent', 'EntitlementOverride'];

/** Every scenario name (used for the pre-migration PENDING report too). */
const SCENARIOS = [
  'readiness: vendor GET subscription returns available + 3 seeded plans (0/1499/3499)',
  'auth: unauthenticated vendor subscription GET → 401',
  'auth: unauthenticated admin subscription POST → 401',
  'auth: vendor blocked from admin plans + subscriptions APIs (403)',
  'auth: vendor cannot act on a foreign shop (POST 403, GET 400)',
  'trial: start 14-day Professional trial → TRIALING + entitlements of Professional',
  'trial: second trial attempt on the same shop → 409 (one-time rule)',
  'trial expiry: lapsed period → FREE immediately (no PAST_DUE, no grace) + Free entitlements',
  'trial expiry: returns to the Free plan (planCode free, graceEnd null, stays FREE)',
  'data preservation: products/slugs survive trial expiry to FREE (nothing deleted or unpublished)',
  'limit: vendor publishes up to the Free cap (30), 31st create → 403',
  'concurrency: 3 simultaneous publishes at the boundary → exactly 1 succeeds (Shop FOR UPDATE)',
  'limit: over-limit vendor create → 403 after override cleared',
  'admin: Super Admin bypasses the published-product cap (independent of entitlements)',
  'media: storage_limit disabled → 403; tiny limit → 413; cleared → upload OK + delete',
  'plan: admin assign_plan growth → ACTIVE, periodEnd ≈ now+30d, data untouched',
  'payment: manual submit 201, duplicate idempotency key → duplicate:true, wrong amount → 422',
  'payment: admin overview lists the pending payment for review',
  'payment: admin verify → activated + extended; verify again → already:true',
  'events: audit log records trial_started and payment_verified',
  'webhook: unsigned / wrongly-signed callback → 401 (no activation)',
  'webhook: signed succeeded callback activates; duplicate event_id → no-op (periodEnd unchanged)',
  'webhook: underpayment → PENDING without activation; failed → REJECTED',
  'cancel: vendor cancel → cancelAtPeriodEnd; lapsed → CANCELLED with Free entitlements, data kept',
  'downgrade: vendor choose_free → FREE on Free, every product preserved',
  'override: admin grants domains.custom → visible to vendor; clear → gone',
  'plans: admin plan re-save accepted; prices stay 0/1499/3499',
  'admin: subscription overview + audit events available to Super Admin only',
  'admin: suspend → vendor writes blocked (403), data kept; unsuspend → writes restored',
  'baseline: database counts restored exactly (users/shops/products/…)',
];

const snippet = (s: string) => (s ? s.replace(/\s+/g, ' ').slice(0, 180) : '');

// ------------------------------------------------------------------ HTTP

class Session {
  private cookie = '';

  private absorb(res: Response) {
    const set = typeof res.headers.getSetCookie === 'function' ? res.headers.getSetCookie() : [];
    for (const c of set) {
      const pair = c.split(';')[0];
      if (pair) this.cookie = this.cookie ? `${this.cookie}; ${pair}` : pair;
    }
  }

  async raw(method: string, path: string, init?: RequestInit): Promise<Response> {
    const res = await fetch(BASE + path, {
      method,
      redirect: 'manual',
      signal: AbortSignal.timeout(30_000),
      ...(this.cookie ? { headers: { cookie: this.cookie } } : {}),
      ...init,
    });
    this.absorb(res);
    return res;
  }

  async call(method: string, path: string, body?: unknown): Promise<{ code: number; j: Record<string, unknown> | null; text: string }> {
    const res = await this.raw(method, path, body === undefined ? undefined : {
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });
    const text = await res.text();
    let j: Record<string, unknown> | null = null;
    try { j = JSON.parse(text) as Record<string, unknown>; } catch { /* non-JSON */ }
    return { code: res.status, j, text };
  }
}

// ------------------------------------------------------------------ suite

async function suite(db: PrismaClient) {
  const stamp = Date.now();
  const email = `sub-live-${stamp}@example.com`;
  const productIds: string[] = [];
  let shopId = '';
  let mediaId = '';

  const baseline = {
    users: await db.user.count(),
    vendors: await db.user.count({ where: { role: 'VENDOR' } }),
    shops: await db.shop.count(),
    categories: await db.category.count(),
    products: await db.product.count(),
    collections: await db.collection.count(),
    orders: await db.order.count(),
  };

  try {
    // ---------------- setup: admin + vendor sessions ----------------
    const adminEmail = process.env.SUPER_ADMIN_EMAIL?.trim().toLowerCase();
    const adminPassword = process.env.SUPER_ADMIN_PASSWORD;
    if (!adminEmail || !adminPassword) throw new Error('SUPER_ADMIN_EMAIL / SUPER_ADMIN_PASSWORD are not configured in .env.local.');

    const anon = new Session();
    const admin = new Session();
    const vendor = new Session();

    const adminLogin = await admin.call('POST', '/api/auth/login', { email: adminEmail, password: adminPassword });
    if (adminLogin.code !== 200 || (adminLogin.j as { role?: string } | null)?.role !== 'ADMIN') {
      throw new Error(`admin login failed (code ${adminLogin.code})`);
    }

    const signup = await vendor.call('POST', '/api/vendor/signup', {
      ownerName: 'Sub Live Vendor',
      email,
      password: 'Sub-live-pass123',
      phone: '9800000009',
      shopName: `Sub Live Shop ${stamp}`,
      address: '12 SubLive Street',
      city: 'Kathmandu',
      district: 'Bagmati',
      registration: `REG-SUBLIVE-${stamp}`,
      files: { logo: 'sub-live-logo.png', cover: 'sub-live-cover.png', documents: ['sub-live-reg.pdf'] },
    });
    if (signup.code !== 201) throw new Error(`vendor signup failed (code ${signup.code}): ${snippet(signup.text)}`);

    const owner = await db.user.findUnique({ where: { email }, select: { id: true } });
    const shop = await db.shop.findFirst({ where: { ownerId: owner!.id }, select: { id: true } });
    if (!shop) throw new Error('signup did not create a shop for the test vendor');
    shopId = shop.id;

    const application = await db.shopApplication.findFirst({ where: { email }, select: { id: true, status: true } });
    if (application && application.status === 'PENDING') {
      const approve = await admin.call('POST', `/api/admin/applications/${application.id}`, { action: 'approve' });
      check('setup: admin approves the test application (200)', approve.code === 200, `code=${approve.code}`);
    }

    const category = await db.category.findFirst({ select: { slug: true } });
    if (!category) throw new Error('no category in the database to attach test products to');
    let seq = 0;
    const mkProduct = (tag: string, published: boolean) => ({
      name: `SubLive ${tag} ${stamp}-${seq++}`,
      categorySlug: category.slug,
      shopId,
      description: 'Temporary product created by the subscription behavioral suite.',
      price: 1000,
      material: 'Gold',
      purity: '18K',
      weightGrams: 1,
      stock: 1,
      published,
      images: [],
      sizes: [],
    });
    const createProduct = async (tag: string, published: boolean) => {
      const r = await vendor.call('POST', '/api/admin/products', mkProduct(tag, published));
      if (r.code === 201 && r.j?.id) productIds.push(String(r.j.id));
      return r;
    };
    const subRow = () => db.subscription.findUnique({ where: { shopId } });

    // ---------------- readiness + auth ----------------
    const read0 = await vendor.call('GET', `/api/vendor/subscription?shop=${shopId}`);
    const eff0 = read0.j?.effective as Record<string, unknown> | undefined;
    const plans0 = (read0.j?.plans ?? []) as { code: string; priceMonthly: number }[];
    check(SCENARIOS[0],
      read0.code === 200 && read0.j?.available === true && plans0.length === 3 &&
      plans0.find((p) => p.code === 'free')?.priceMonthly === 0 &&
      plans0.find((p) => p.code === 'growth')?.priceMonthly === 1499 &&
      plans0.find((p) => p.code === 'professional')?.priceMonthly === 3499 &&
      eff0?.virtual === true && eff0?.status === 'FREE' && eff0?.planCode === 'free',
      `code=${read0.code} plans=${plans0.map((p) => `${p.code}:${p.priceMonthly}`).join(',')} eff=${snippet(JSON.stringify(eff0 ?? null))}`);

    const anonVendor = await anon.call('GET', `/api/vendor/subscription?shop=${shopId}`);
    check(SCENARIOS[1], anonVendor.code === 401, `code=${anonVendor.code}`);
    const anonAdmin = await anon.call('POST', `/api/admin/subscriptions/${shopId}`, { action: 'assign_plan', planCode: 'free' });
    check(SCENARIOS[2], anonAdmin.code === 401, `code=${anonAdmin.code}`);

    const vendorPlans = await vendor.call('GET', '/api/admin/plans');
    const vendorSubs = await vendor.call('GET', '/api/admin/subscriptions');
    const vendorAssign = await vendor.call('POST', `/api/admin/subscriptions/${shopId}`, { action: 'assign_plan', planCode: 'professional' });
    check(SCENARIOS[3],
      vendorPlans.code === 403 && vendorSubs.code === 403 && vendorAssign.code === 403,
      `plans=${vendorPlans.code} subs=${vendorSubs.code} assign=${vendorAssign.code}`);

    const foreignShop = await db.shop.findFirst({ where: { id: { not: shopId } }, select: { id: true } });
    const postForeign = await vendor.call('POST', '/api/vendor/subscription', { action: 'trial', shopId: foreignShop?.id ?? 'no-such-shop' });
    const getForeign = await vendor.call('GET', `/api/vendor/subscription?shop=${foreignShop?.id ?? 'no-such-shop'}`);
    check(SCENARIOS[4], postForeign.code === 403 && getForeign.code === 400,
      `post=${postForeign.code} get=${getForeign.code}`);

    // ---------------- trial ----------------
    const trial = await vendor.call('POST', '/api/vendor/subscription', { action: 'trial', shopId });
    const readTrial = await vendor.call('GET', `/api/vendor/subscription?shop=${shopId}`);
    const effT = readTrial.j?.effective as Record<string, unknown> | undefined;
    const entT = (effT?.entitlements ?? {}) as Record<string, { enabled: boolean; limit: number | null }>;
    const pEndT = Date.parse(String(effT?.periodEnd ?? ''));
    check(SCENARIOS[5],
      trial.code === 200 && effT?.status === 'TRIALING' && effT?.planCode === 'professional' &&
      effT?.trialUsed === true && effT?.trialEligible === false &&
      pEndT - Date.now() > 13 * 86_400_000 && pEndT - Date.now() <= 14 * 86_400_000 + 120_000 &&
      entT['products.published_limit']?.enabled === true && entT['products.published_limit']?.limit === null &&
      entT['seo.advanced']?.enabled === true && entT['domains.custom']?.enabled === true,
      `trial=${trial.code} eff=${snippet(JSON.stringify(effT ?? null))}`);

    const trial2 = await vendor.call('POST', '/api/vendor/subscription', { action: 'trial', shopId });
    check(SCENARIOS[6], trial2.code === 409, `code=${trial2.code} body=${snippet(trial2.text)}`);

    // ---------------- data preservation seed ----------------
    const seed = await createProduct('seed', true);
    const seedSlug = String(seed.j?.slug ?? '');
    check('data preservation seed: product exists before expiry (setup)', seed.code === 201, `code=${seed.code}`);
    const countProducts = () => db.product.count({ where: { shopId } });
    const snapshotCount = await countProducts();

    // ---------------- trial expiry (DB clock manipulation, test shop only) ----------------
    // Round 4: a lapsed trial returns to FREE immediately — no PAST_DUE, no
    // grace window, and the row goes back to the Free plan (Professional
    // entitlements last exactly 14 days).
    await db.subscription.update({ where: { shopId }, data: { periodEnd: new Date(Date.now() - 86_400_000), graceEnd: null } });
    const readTrialEnd = await vendor.call('GET', `/api/vendor/subscription?shop=${shopId}`);
    const effPD = readTrialEnd.j?.effective as Record<string, unknown> | undefined;
    const entPD = (effPD?.entitlements ?? {}) as Record<string, { enabled: boolean; limit: number | null }>;
    check(SCENARIOS[7],
      effPD?.status === 'FREE' && effPD?.graceEnd == null &&
      entPD['domains.custom']?.enabled === false && entPD['products.published_limit']?.limit === 30 &&
      entPD['seo.advanced']?.enabled === false && entPD['media.storage_limit']?.limit === 500,
      `eff=${snippet(JSON.stringify(effPD ?? null))}`);

    const effEX = effPD;
    const endRow = await db.subscription.findFirst({
      where: { shopId },
      select: { status: true, graceEnd: true, plan: { select: { code: true } } },
    });
    check(SCENARIOS[8],
      effEX?.planCode === 'free' && effEX?.planName === 'Free' && effEX?.priceMonthly === 0 &&
      effEX?.trialUsed === true && effEX?.trialEligible === false &&
      endRow?.status === 'FREE' && endRow.graceEnd === null && endRow.plan.code === 'free',
      `eff=${snippet(JSON.stringify(effEX ?? null))} db=${snippet(JSON.stringify(endRow ?? null))}`);

    const seedStillThere = await db.product.findFirst({ where: { shopId, slug: seedSlug }, select: { id: true, published: true } });
    check(SCENARIOS[9],
      Boolean(seedStillThere) && seedStillThere!.published && (await countProducts()) === snapshotCount,
      `slug=${seedSlug} found=${Boolean(seedStillThere)} count=${await countProducts()}/${snapshotCount}`);

    // ---------------- published limit + concurrency ----------------
    let blocked403 = false;
    let bulkCreates = 0;
    for (let i = 0; i < 40 && !blocked403; i++) {
      const r = await createProduct(`bulk${i}`, true);
      if (r.code === 201) bulkCreates++;
      else { blocked403 = r.code === 403; if (!blocked403) check('limit: unexpected create failure', false, `code=${r.code} body=${snippet(r.text)}`); }
    }
    const pubAfterBulk = await db.product.count({ where: { shopId, published: true } });
    check(SCENARIOS[10], blocked403 && pubAfterBulk === 30 && bulkCreates === 29,
      `403=${blocked403} published=${pubAfterBulk} created=${bulkCreates}`);

    // 3 drafts + raised cap, then 3 simultaneous publishes at the boundary.
    const draftIds: string[] = [];
    for (let i = 0; i < 3; i++) {
      const r = await createProduct(`draft${i}`, false);
      if (r.j?.id) draftIds.push(String(r.j.id));
    }
    const raise = await admin.call('POST', `/api/admin/subscriptions/${shopId}`,
      { action: 'set_override', key: 'products.published_limit', enabled: true, limitValue: 31 });
    const races = draftIds.length === 3 && raise.code === 200
      ? await Promise.all(draftIds.map((id) => vendor.call('PATCH', `/api/admin/products/${id}`, { published: true })))
      : [];
    const raceWins = races.filter((r) => r.code === 200).length;
    const pubAfterRace = await db.product.count({ where: { shopId, published: true } });
    check(SCENARIOS[11], raise.code === 200 && races.length === 3 && raceWins === 1 && pubAfterRace === 31,
      `raise=${raise.code} wins=${raceWins}/3 published=${pubAfterRace}`);

    const clearCap = await admin.call('POST', `/api/admin/subscriptions/${shopId}`, { action: 'clear_override', key: 'products.published_limit' });
    const overLimit = await createProduct('over-limit', true);
    check(SCENARIOS[12], clearCap.code === 200 && overLimit.code === 403,
      `clear=${clearCap.code} create=${overLimit.code}`);

    // ---------------- Super Admin independence ----------------
    const adminCreate = await admin.call('POST', '/api/admin/products', mkProduct('admin-bypass', true));
    if (adminCreate.j?.id) productIds.push(String(adminCreate.j.id));
    check(SCENARIOS[13], adminCreate.code === 201, `code=${adminCreate.code} body=${snippet(adminCreate.text)}`);
    if (adminCreate.j?.id) {
      const adminDelete = await admin.call('DELETE', `/api/admin/products/${adminCreate.j.id}`);
      const idx = productIds.indexOf(String(adminCreate.j.id));
      if (idx >= 0) productIds.splice(idx, 1);
      check('admin: the bypass product is cleaned up (200)', adminDelete.code === 200, `code=${adminDelete.code}`);
    }

    // ---------------- media entitlement ----------------
    const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
    const upload = async (): Promise<Response> => {
      const fd = new FormData();
      fd.append('file', new Blob([new Uint8Array(png)], { type: 'image/png' }), 'sub-live.png');
      fd.append('shopId', shopId);
      return vendor.raw('POST', '/api/media', { body: fd });
    };
    const denyOff = await admin.call('POST', `/api/admin/subscriptions/${shopId}`,
      { action: 'set_override', key: 'media.storage_limit', enabled: false });
    const rOff = await upload();
    const denyTiny = await admin.call('POST', `/api/admin/subscriptions/${shopId}`,
      { action: 'set_override', key: 'media.storage_limit', enabled: true, limitValue: 5 });
    const rTiny = await upload();
    const denyClear = await admin.call('POST', `/api/admin/subscriptions/${shopId}`,
      { action: 'clear_override', key: 'media.storage_limit' });
    const rOk = await upload();
    const okBody = await rOk.clone().json().catch(() => null) as { id?: string } | null;
    if (okBody?.id) mediaId = okBody.id;
    check(SCENARIOS[14],
      denyOff.code === 200 && rOff.status === 403 && denyTiny.code === 200 && rTiny.status === 413 &&
      denyClear.code === 200 && rOk.status === 201 && Boolean(mediaId),
      `off=${denyOff.code}/${rOff.status} tiny=${denyTiny.code}/${rTiny.status} ok=${rOk.status} id=${mediaId}`);
    if (mediaId) {
      const del = await vendor.call('DELETE', `/api/media/${mediaId}`);
      check('media: entitlement-cleared upload deleted again (200)', del.code === 200, `code=${del.code}`);
      for (let i = 0; i < 10; i++) {
        const row = await db.mediaAsset.findUnique({ where: { id: mediaId }, select: { status: true } });
        if (!row || row.status === 'DELETED') break;
        await new Promise((r) => setTimeout(r, 500));
      }
      await db.mediaAsset.deleteMany({ where: { id: mediaId, status: 'DELETED' } }); // drop our tombstone only
    }

    // ---------------- plan assignment ----------------
    const before = await subRow();
    const assign = await admin.call('POST', `/api/admin/subscriptions/${shopId}`, { action: 'assign_plan', planCode: 'growth' });
    const readPaid = await vendor.call('GET', `/api/vendor/subscription?shop=${shopId}`);
    const effP = readPaid.j?.effective as Record<string, unknown> | undefined;
    const pEndP = Date.parse(String(effP?.periodEnd ?? ''));
    check(SCENARIOS[15],
      assign.code === 200 && effP?.status === 'ACTIVE' && effP?.planCode === 'growth' &&
      effP?.cancelAtPeriodEnd === false &&
      pEndP - Date.now() > 29 * 86_400_000 && pEndP - Date.now() <= 30 * 86_400_000 + 120_000 &&
      (await countProducts()) === snapshotCount, // seed + 9 bulk + 3 drafts, all preserved
      `assign=${assign.code} eff=${snippet(JSON.stringify(effP ?? null))} prevEnd=${before?.periodEnd?.toISOString() ?? 'null'}`);

    // ---------------- manual payment ----------------
    const idemKey = `sublive-${stamp}-k1`;
    const pay1 = await vendor.call('POST', '/api/vendor/subscription',
      { action: 'submit_payment', shopId, planCode: 'growth', amount: 1499, reference: 'BANKREF-SUBLIVE', idempotencyKey: idemKey });
    const pay2 = await vendor.call('POST', '/api/vendor/subscription',
      { action: 'submit_payment', shopId, planCode: 'growth', amount: 1499, reference: 'BANKREF-SUBLIVE', idempotencyKey: idemKey });
    const payBad = await vendor.call('POST', '/api/vendor/subscription',
      { action: 'submit_payment', shopId, planCode: 'growth', amount: 1500, idempotencyKey: `${idemKey}-bad` });
    const paymentId = String((pay1.j?.paymentId as string | undefined) ?? '');
    check(SCENARIOS[16],
      pay1.code === 201 && pay1.j?.duplicate === false && Boolean(paymentId) &&
      pay2.code === 200 && pay2.j?.duplicate === true && pay2.j?.paymentId === paymentId &&
      payBad.code === 422,
      `p1=${pay1.code}/${paymentId} p2=${pay2.code}/${String(pay2.j?.duplicate)} bad=${payBad.code}`);

    const overview = await admin.call('GET', '/api/admin/subscriptions');
    const pendingList = (overview.j?.pendingPayments ?? []) as { id: string }[];
    check(SCENARIOS[17], overview.code === 200 && overview.j?.available === true &&
      pendingList.some((p) => p.id === paymentId),
      `code=${overview.code} pending=${pendingList.length}`);

    const endBeforeVerify = Date.parse(String(effP?.periodEnd ?? '0'));
    const verify1 = await admin.call('POST', `/api/admin/subscriptions/${shopId}`, { action: 'verify_payment', paymentId });
    const verify2 = await admin.call('POST', `/api/admin/subscriptions/${shopId}`, { action: 'verify_payment', paymentId });
    const readVerified = await vendor.call('GET', `/api/vendor/subscription?shop=${shopId}`);
    const effV = readVerified.j?.effective as Record<string, unknown> | undefined;
    const endAfterVerify = Date.parse(String(effV?.periodEnd ?? '0'));
    check(SCENARIOS[18],
      verify1.code === 200 && verify1.j?.already === false &&
      verify2.code === 200 && verify2.j?.already === true &&
      effV?.status === 'ACTIVE' && effV?.planCode === 'growth' && endAfterVerify > endBeforeVerify,
      `v1=${verify1.code}/${String(verify1.j?.already)} v2=${verify2.code}/${String(verify2.j?.already)} end ${endBeforeVerify} -> ${endAfterVerify}`);

    const overview2 = await admin.call('GET', '/api/admin/subscriptions');
    const eventTypes = ((overview2.j?.events ?? []) as { type: string }[]).map((e) => e.type);
    check(SCENARIOS[19], eventTypes.includes('trial_started') && eventTypes.includes('payment_verified'),
      `events=${[...new Set(eventTypes)].join(',').slice(0, 200)}`);

    // ---------------- webhook ----------------
    const secret = process.env.PAYMENT_WEBHOOK_SECRET ?? '';
    const whPost = async (raw: string | object, signature?: string) => {
      const body = typeof raw === 'string' ? raw : JSON.stringify(raw);
      return fetch(`${BASE}/api/webhooks/payments`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', ...(signature ? { 'x-payment-signature': signature } : {}) },
        body,
        signal: AbortSignal.timeout(30_000),
      });
    };
    if (!secret || secret.length < 16) {
      pending(SCENARIOS[20], 'PAYMENT_WEBHOOK_SECRET not configured for the server');
      pending(SCENARIOS[21], 'PAYMENT_WEBHOOK_SECRET not configured for the server');
      pending(SCENARIOS[22], 'PAYMENT_WEBHOOK_SECRET not configured for the server');
    } else {
      const mkWh = (over: Record<string, unknown>) => JSON.stringify({
        event_id: `sublive-evt-${stamp}-${Math.random().toString(36).slice(2, 8)}`,
        shop_id: shopId,
        plan_code: 'growth',
        amount: 1499,
        currency: 'NPR',
        provider: 'test-gateway',
        status: 'succeeded',
        ...over,
      });
      const unsigned = await whPost(mkWh({}));
      const wrongSig = await whPost(mkWh({}), `sha256=${'0'.repeat(64)}`);
      check(SCENARIOS[20], unsigned.status === 401 && wrongSig.status === 401,
        `unsigned=${unsigned.status} wrong=${wrongSig.status}`);

      const endBeforeWh = (await subRow())?.periodEnd?.getTime() ?? 0;
      const eventRaw = mkWh({});
      const good = await whPost(eventRaw, signPayload(eventRaw, secret));
      const goodBody = await good.json().catch(() => null) as { status?: string } | null;
      const endAfterWh = (await subRow())?.periodEnd?.getTime() ?? 0;
      const dup = await whPost(eventRaw, signPayload(eventRaw, secret));
      const dupBody = await dup.json().catch(() => null) as { duplicate?: boolean } | null;
      const endAfterDup = (await subRow())?.periodEnd?.getTime() ?? 0;
      check(SCENARIOS[21],
        good.status === 200 && goodBody?.status === 'VERIFIED' && endAfterWh > endBeforeWh &&
        dup.status === 200 && dupBody?.duplicate === true && endAfterDup === endAfterWh,
        `good=${good.status}/${goodBody?.status} end ${endBeforeWh}->${endAfterWh}; dup=${dup.status}/${String(dupBody?.duplicate)} end=${endAfterDup}`);

      const underRaw = mkWh({ amount: 1 });
      const under = await whPost(underRaw, signPayload(underRaw, secret));
      const underBody = await under.json().catch(() => null) as { status?: string } | null;
      const endAfterUnder = (await subRow())?.periodEnd?.getTime() ?? 0;
      const failRaw = mkWh({ status: 'failed' });
      const failed = await whPost(failRaw, signPayload(failRaw, secret));
      const failBody = await failed.json().catch(() => null) as { status?: string } | null;
      check(SCENARIOS[22],
        under.status === 200 && underBody?.status === 'PENDING' && endAfterUnder === endAfterWh &&
        failed.status === 200 && failBody?.status === 'REJECTED',
        `under=${under.status}/${underBody?.status} end=${endAfterUnder} failed=${failed.status}/${failBody?.status}`);
    }

    // ---------------- cancel + downgrade ----------------
    const cancel1 = await vendor.call('POST', '/api/vendor/subscription', { action: 'cancel', shopId });
    const cancel2 = await vendor.call('POST', '/api/vendor/subscription', { action: 'cancel', shopId });
    const readCancelFlag = await vendor.call('GET', `/api/vendor/subscription?shop=${shopId}`);
    const effC = readCancelFlag.j?.effective as Record<string, unknown> | undefined;
    check(SCENARIOS[23] + ' (flag)',
      cancel1.code === 200 && cancel1.j?.already === false &&
      cancel2.code === 200 && cancel2.j?.already === true &&
      effC?.cancelAtPeriodEnd === true,
      `c1=${cancel1.code}/${String(cancel1.j?.already)} c2=${cancel2.code}/${String(cancel2.j?.already)}`);

    const countBeforeDowngrade = await countProducts();
    await db.subscription.update({ where: { shopId }, data: { periodEnd: new Date(Date.now() - 86_400_000) } });
    const readCancelled = await vendor.call('GET', `/api/vendor/subscription?shop=${shopId}`);
    const effCX = readCancelled.j?.effective as Record<string, unknown> | undefined;
    const entCX = (effCX?.entitlements ?? {}) as Record<string, { enabled: boolean; limit: number | null }>;
    check(SCENARIOS[23],
      effCX?.status === 'CANCELLED' && entCX['products.published_limit']?.limit === 30 &&
      entCX['domains.custom']?.enabled === false && (await countProducts()) === countBeforeDowngrade,
      `eff=${snippet(JSON.stringify(effCX ?? null))} count=${await countProducts()}/${countBeforeDowngrade}`);

    const chooseFree = await vendor.call('POST', '/api/vendor/subscription', { action: 'choose_free', shopId });
    const readFree = await vendor.call('GET', `/api/vendor/subscription?shop=${shopId}`);
    const effF = readFree.j?.effective as Record<string, unknown> | undefined;
    check(SCENARIOS[24],
      chooseFree.code === 200 && effF?.planCode === 'free' && effF?.status === 'FREE' &&
      (await countProducts()) === countBeforeDowngrade,
      `choose=${chooseFree.code} eff=${snippet(JSON.stringify(effF ?? null))} count=${await countProducts()}`);

    // ---------------- overrides ----------------
    const grant = await admin.call('POST', `/api/admin/subscriptions/${shopId}`,
      { action: 'set_override', key: 'domains.custom', enabled: true });
    const readGrant = await vendor.call('GET', `/api/vendor/subscription?shop=${shopId}`);
    const granted = ((readGrant.j?.effective as { entitlements?: Record<string, { enabled: boolean }> } | undefined)?.entitlements ?? {})['domains.custom']?.enabled;
    const revoke = await admin.call('POST', `/api/admin/subscriptions/${shopId}`, { action: 'clear_override', key: 'domains.custom' });
    const readRevoke = await vendor.call('GET', `/api/vendor/subscription?shop=${shopId}`);
    const revoked = ((readRevoke.j?.effective as { entitlements?: Record<string, { enabled: boolean }> } | undefined)?.entitlements ?? {})['domains.custom']?.enabled;
    check(SCENARIOS[25], grant.code === 200 && granted === true && revoke.code === 200 && revoked === false,
      `grant=${grant.code}/${granted} revoke=${revoke.code}/${revoked}`);

    // ---------------- plan re-save (prices untouched) ----------------
    const plansGet1 = await admin.call('GET', '/api/admin/plans');
    const growthPlan = ((plansGet1.j?.plans ?? []) as Record<string, unknown>[]).find((p) => p.code === 'growth');
    const resave = await admin.call('PUT', '/api/admin/plans', {
      code: 'growth',
      name: String(growthPlan?.name ?? 'Growth'),
      description: (growthPlan?.description as string | null) ?? null,
      priceMonthly: 1499,
      active: true,
      features: ((growthPlan?.features ?? []) as { key: string; enabled: boolean; limit: number | null }[])
        .map((f) => ({ key: f.key, enabled: f.enabled, limit: f.limit })),
    });
    const plansGet2 = await admin.call('GET', '/api/admin/plans');
    const prices = Object.fromEntries(((plansGet2.j?.plans ?? []) as { code: string; priceMonthly: number }[])
      .map((p) => [p.code, p.priceMonthly]));
    check(SCENARIOS[26],
      resave.code === 200 && prices.free === 0 && prices.growth === 1499 && prices.professional === 3499,
      `resave=${resave.code} prices=${JSON.stringify(prices)}`);

    // ---------------- suspend / unsuspend (Super Admin cut-off) ----------------
    const suspend = await admin.call('POST', `/api/admin/subscriptions/${shopId}`, { action: 'suspend' });
    const suspendedWrite = await createProduct('while-suspended', true);
    const suspendedMedia = await upload();
    const readSuspended = await vendor.call('GET', `/api/vendor/subscription?shop=${shopId}`);
    const effS = readSuspended.j?.effective as Record<string, unknown> | undefined;
    const unsuspend = await admin.call('POST', `/api/admin/subscriptions/${shopId}`, { action: 'unsuspend' });
    // Draft create: the published cap is already over its Free limit (31/30 kept
    // by the data-preservation rule), but drafts are only gated by products.manage.
    const afterReinstate = await createProduct('after-reinstate', false);
    check(SCENARIOS[28],
      suspend.code === 200 && suspendedWrite.code === 403 && suspendedMedia.status === 403 &&
      effS?.status === 'SUSPENDED' && unsuspend.code === 200 && afterReinstate.code === 201 &&
      (await countProducts()) === countBeforeDowngrade + 1, // data kept, write restored
      `suspend=${suspend.code} write=${suspendedWrite.code}/${suspendedMedia.status} eff=${String(effS?.status)} unsuspend=${unsuspend.code} after=${afterReinstate.code}`);
    if (afterReinstate.j?.id) {
      const clean = await admin.call('DELETE', `/api/admin/products/${afterReinstate.j.id}`);
      check('suspend: reinstated-write test product cleaned up (200)', clean.code === 200, `code=${clean.code}`);
    }

    // ---------------- overview visibility ----------------
    const finalOverview = await admin.call('GET', '/api/admin/subscriptions');
    const rows = (finalOverview.j?.subscriptions ?? []) as { shopId: string; planCode: string }[];
    const vendorBlocked = await vendor.call('GET', '/api/admin/subscriptions');
    check(SCENARIOS[27],
      finalOverview.code === 200 && rows.some((r) => r.shopId === shopId) && vendorBlocked.code === 403,
      `code=${finalOverview.code} listed=${rows.some((r) => r.shopId === shopId)} vendor=${vendorBlocked.code}`);
  } finally {
    // ---------------- teardown: remove every record this suite created ----------------
    try {
      if (shopId) {
        const products = await db.product.findMany({ where: { shopId }, select: { id: true } });
        await db.wishlist.deleteMany({ where: { productId: { in: products.map((p) => p.id) } } });
        await db.review.deleteMany({ where: { productId: { in: products.map((p) => p.id) } } });
        await db.product.deleteMany({ where: { shopId } });
        // Only fully-deleted tombstones (object already removed via the API) —
        // never hard-delete an ACTIVE row or the stored object would leak.
        await db.mediaAsset.deleteMany({ where: { shopId, status: 'DELETED' } });
        const mediaLeft = await db.mediaAsset.count({ where: { shopId } });
        if (mediaLeft > 0) {
          check('teardown: no media rows left behind', false, `${mediaLeft} row(s) still ACTIVE/PENDING_DELETE for the test shop`);
        }
        // Subscription / payments / events / overrides cascade with the shop.
        await db.shop.deleteMany({ where: { id: shopId } });
      }
      await db.shopApplication.deleteMany({ where: { email } });
      await db.user.deleteMany({ where: { email } });
    } catch (e) {
      check('teardown: test records removed cleanly', false, e instanceof Error ? e.message : String(e));
    }

    const after = {
      users: await db.user.count(),
      vendors: await db.user.count({ where: { role: 'VENDOR' } }),
      shops: await db.shop.count(),
      categories: await db.category.count(),
      products: await db.product.count(),
      collections: await db.collection.count(),
      orders: await db.order.count(),
    };
    const diffs = (Object.keys(baseline) as (keyof typeof baseline)[])
      .filter((k) => after[k] !== baseline[k])
      .map((k) => `${k}: ${baseline[k]} -> ${after[k]}`);
    check(SCENARIOS[29], diffs.length === 0, diffs.join('; ') || JSON.stringify(after));
    void productIds;
  }
}

async function main() {
  const db = new PrismaClient();
  try {
    const rows = await db.$queryRaw<{ n: number }[]>`
      SELECT COUNT(*)::int AS n FROM information_schema.tables
      WHERE table_schema = 'public'
        AND table_name IN ('Plan','PlanFeature','Subscription','SubscriptionPayment','SubscriptionEvent','EntitlementOverride')`;
    const present = Number(rows[0]?.n ?? 0);

    if (present !== 6) {
      for (const name of SCENARIOS) {
        pending(name, 'PHASE_3A_SUBSCRIPTION_MIGRATION_REVIEW.sql not applied — migration execution requires separate approval');
      }
      console.log(JSON.stringify(results));
      return; // exit 0: pre-migration state is expected, not a failure
    }

    const reach = await fetch(BASE + '/', { signal: AbortSignal.timeout(10_000) }).then(() => true).catch(() => false);
    if (!reach) {
      check('server reachable', false, `no server at ${BASE} — run "npm run build && npm run start" first`);
      console.log(JSON.stringify(results));
      process.exitCode = 1;
      return;
    }

    await suite(db);
    console.log(JSON.stringify(results));
    if (results.some((r) => !r.ok)) process.exitCode = 1;
  } finally {
    await db.$disconnect();
  }
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : String(e));
  process.exitCode = 1;
});
