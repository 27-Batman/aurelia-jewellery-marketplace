'use client';
import { useState } from 'react';
import { ConfirmButton, Table } from '@/components/dashboard';
import { Msg, useApi } from '@/components/admin-panels';
import { npr } from '@/lib/data';
import { ENTITLEMENT_KEYS, ENTITLEMENT_LABELS, type EntitlementKey } from '@/lib/entitlements';
import type { ASubscriptionBlock } from '@/lib/admin-queries';

/** Subscription & Entitlements panels (vendor billing + Super Admin controls).
 *  All data arrives as server-scoped props (loadAdminData); every mutation goes
 *  through the guarded APIs — the panel never decides access. */

const fmtBytes = (n: number): string => {
  if (n >= 1_073_741_824) return `${(n / 1_073_741_824).toFixed(n % 1_073_741_824 ? 1 : 0)} GB`;
  if (n >= 1_048_576) return `${(n / 1_048_576).toFixed(n % 1_048_576 ? 1 : 0)} MB`;
  if (n >= 1_024) return `${(n / 1_024).toFixed(0)} KB`;
  return `${n} B`;
};

const dayLabel = (iso: string | null): string => {
  if (!iso) return '—';
  const days = Math.ceil((Date.parse(iso) - Date.now()) / 86_400_000);
  const date = new Date(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
  return days > 0 ? `${date} (${days} day${days === 1 ? '' : 's'} left)` : date;
};

const STATUS_BADGE: Record<string, string> = {
  TRIALING: 'border-gold/60 bg-gold/10 text-ink',
  ACTIVE: 'border-green-700/40 bg-green-50 text-green-800',
  PAST_DUE: 'border-amber-600/50 bg-amber-50 text-amber-800',
  CANCELLED: 'border-ink/20 bg-ivory text-muted',
  EXPIRED: 'border-red-700/40 bg-red-50 text-red-800',
};
const badge = (status: string) => (
  <span className={`border px-2 py-0.5 text-[11.5px] ${STATUS_BADGE[status] ?? 'border-ink/15 bg-ivory'}`}>
    {status.replace('_', ' ').toLowerCase()}
  </span>
);

const NotReady = () => (
  <p className="border border-gold/40 bg-ivory p-3 text-[13px] leading-relaxed">
    <strong>Subscriptions are not enabled yet.</strong> The PHASE_3A subscription migration
    (<code>docs/migrations/PHASE_3A_SUBSCRIPTION_MIGRATION_REVIEW.sql</code>) is a review artifact and has
    not been applied — migration execution requires separate approval. Everything keeps working exactly as
    it does today until then.
  </p>
);

/** Entitlement value → display cell (boolean keys show ✓/✗, limit keys show the cap). */
const entCell = (v: { enabled: boolean; limit: number | null }, key: EntitlementKey) => {
  if (!v.enabled) return <span className="text-muted">Not included</span>;
  // `media.storage_limit` is stored in MB (20 GB would overflow an INT column).
  if (key === 'media.storage_limit') return <span>{v.limit === null ? 'Unlimited' : `${v.limit} MB`}</span>;
  if (key.endsWith('_limit') || key.endsWith('.limit')) return <span>{v.limit === null ? 'Unlimited' : String(v.limit)}</span>;
  return <span className="text-green-800">Included</span>;
};

// ============================================================ vendor

export function VendorBillingPanel({ sub, shopId }: { sub: ASubscriptionBlock; shopId: string }) {
  const { call, msg, busy } = useApi();
  const [payFor, setPayFor] = useState<string | null>(null);

  if (!sub.available) return <div className="space-y-4"><NotReady /></div>;

  const eff = sub.effective;
  if (!eff) return <NotReady />;

  const pubLimit = eff.entitlements['products.published_limit'];
  const storLimit = eff.entitlements['media.storage_limit'];
  const usedPub = sub.usage?.publishedProducts ?? 0;
  const usedBytes = sub.usage?.mediaBytes ?? 0;
  const paidPlans = sub.plans.filter((p) => p.priceMonthly > 0 && p.active);

  const submitPayment = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (!payFor) return;
    const plan = sub.plans.find((p) => p.code === payFor);
    if (!plan) return;
    const f = new FormData(e.currentTarget);
    await call('POST', '/api/vendor/subscription', {
      action: 'submit_payment',
      shopId,
      planCode: plan.code,
      amount: plan.priceMonthly,
      reference: String(f.get('reference') ?? '').trim() || null,
      note: String(f.get('note') ?? '').trim() || null,
      idempotencyKey: crypto.randomUUID(),
    }, 'Payment submitted — an admin will verify it shortly.');
    setPayFor(null);
  };

  return (
    <div className="space-y-7">
      <Msg m={msg} />

      {/* ---- current plan ---- */}
      <div className="border border-ink/10 p-5">
        <div className="flex flex-wrap items-center gap-3">
          <p className="eyebrow">Current plan</p>
          {badge(eff.status)}
          {eff.virtual && <span className="text-[11.5px] text-muted">implicit Free (no billing yet)</span>}
        </div>
        <p className="mt-2 text-2xl">{eff.planName} <span className="text-[13px] text-muted">· {eff.priceMonthly === 0 ? 'free forever' : `${npr(eff.priceMonthly)}/month`}</span></p>
        <div className="mt-3 grid gap-3 text-[13px] sm:grid-cols-3">
          <p><span className="text-muted">Billing period ends:</span> {dayLabel(eff.periodEnd)}</p>
          <p><span className="text-muted">Trial:</span> {eff.trialUsed ? 'used' : eff.trialEligible ? 'eligible (one trial per shop, 14 days)' : 'not eligible'}</p>
          <p><span className="text-muted">Renewal:</span> {eff.cancelAtPeriodEnd ? 'cancelled — falls to Free at period end' : 'auto-renewing'}</p>
        </div>
        {eff.status === 'PAST_DUE' && (
          <p className="mt-3 border border-amber-600/40 bg-amber-50 p-3 text-[13px] text-amber-900">
            Payment is overdue — full access continues until {dayLabel(eff.graceEnd)}, then the plan falls back to Free.
            Your data is never removed.
          </p>
        )}
        {(eff.status === 'EXPIRED' || eff.status === 'CANCELLED') && (
          <p className="mt-3 border border-ink/15 bg-ivory p-3 text-[13px]">
            This subscription has ended — you are on the Free plan. Every product, URL and image is preserved;
            upgrade any time to restore your plan&apos;s limits.
          </p>
        )}

        <div className="mt-4 flex flex-wrap gap-2">
          {eff.trialEligible && (
            <button className="btn-dark" disabled={busy}
              onClick={() => call('POST', '/api/vendor/subscription', { action: 'trial', shopId }, 'Your 14-day Professional trial has started.')}>
              Start 14-day Professional trial
            </button>
          )}
          {eff.priceMonthly > 0 && !eff.cancelAtPeriodEnd && eff.periodEnd && (
            <ConfirmButton message="Cancel renewal? Your plan stays active until the period end, then falls to Free. Nothing is deleted."
              onConfirm={() => call('POST', '/api/vendor/subscription', { action: 'cancel', shopId }, 'Renewal cancelled — active until period end.')}>
              Cancel renewal
            </ConfirmButton>
          )}
          {eff.planCode !== 'free' && (
            <ConfirmButton message="Switch to the Free plan immediately? You keep every product and URL, but plan limits drop to Free now."
              onConfirm={() => call('POST', '/api/vendor/subscription', { action: 'choose_free', shopId }, 'Switched to the Free plan.')}>
              Switch to Free now
            </ConfirmButton>
          )}
        </div>
      </div>

      {/* ---- usage ---- */}
      <div className="grid gap-3 sm:grid-cols-2">
        <div className="border border-ink/10 p-4">
          <p className="eyebrow">Published products</p>
          <p className="mt-1 text-2xl">{usedPub} <span className="text-[13px] text-muted">/ {pubLimit.enabled ? (pubLimit.limit === null ? 'unlimited' : pubLimit.limit) : '0'}</span></p>
          <p className="text-[12px] text-muted">Drafts are always allowed; the cap applies to publishing.</p>
        </div>
        <div className="border border-ink/10 p-4">
          <p className="eyebrow">Media storage</p>
          <p className="mt-1 text-2xl">{fmtBytes(usedBytes)} <span className="text-[13px] text-muted">/ {storLimit.enabled ? (storLimit.limit === null ? 'unlimited' : fmtBytes(storLimit.limit)) : '0'}</span></p>
          <p className="text-[12px] text-muted">Platform hard cap also applies (500 files / 500 MB).</p>
        </div>
      </div>

      {/* ---- entitlements ---- */}
      <div>
        <p className="eyebrow">What your plan includes</p>
        <div className="mt-2">
          <Table head={['Feature', 'Your plan']}
            rows={ENTITLEMENT_KEYS.map((k) => [ENTITLEMENT_LABELS[k], entCell(eff.entitlements[k], k)])} />
        </div>
      </div>

      {/* ---- upgrade / manual payment ---- */}
      <div>
        <p className="eyebrow">Upgrade — manual payment</p>
        <p className="mt-1 text-[13px] text-muted">
          Submit your payment reference; a super admin verifies it and your plan activates immediately.
          Annual billing is not available yet.
        </p>
        {paidPlans.length === 0 ? (
          <p className="mt-3 text-[13px] text-muted">No paid plans are configured yet.</p>
        ) : (
          <div className="mt-3 grid gap-3 sm:grid-cols-2">
            {paidPlans.map((p) => (
              <div key={p.code} className="border border-ink/10 p-4">
                <p className="text-lg">{p.name}</p>
                <p className="text-[13px] text-muted">{npr(p.priceMonthly)}/month{p.description ? ` · ${p.description}` : ''}</p>
                {payFor === p.code ? (
                  <form onSubmit={submitPayment} className="mt-3 space-y-2">
                    <input name="reference" className="field" placeholder="Payment reference (bank ref / transaction id)" required />
                    <input name="note" className="field" placeholder="Note (optional)" />
                    <div className="flex gap-2">
                      <button className="btn-dark" disabled={busy}>Submit {npr(p.priceMonthly)} payment</button>
                      <button type="button" className="btn-line" onClick={() => setPayFor(null)}>Cancel</button>
                    </div>
                  </form>
                ) : (
                  <button className="btn-line mt-3" disabled={busy} onClick={() => setPayFor(p.code)}>Choose {p.name}</button>
                )}
              </div>
            ))}
          </div>
        )}
      </div>

      {/* ---- history ---- */}
      <div>
        <p className="eyebrow">Payment history</p>
        <div className="mt-2">
          {sub.payments.length ? (
            <Table head={['Date', 'Plan', 'Amount', 'Method', 'Reference', 'Status']}
              rows={sub.payments.map((p) => [
                new Date(p.createdAt).toLocaleDateString('en-GB'),
                p.planName,
                `${npr(p.amount)} ${p.currency}`,
                p.provider,
                p.reference ?? '—',
                badge(p.status),
              ])} />
          ) : <p className="py-4 text-[13px] text-muted">No payments submitted yet.</p>}
        </div>
      </div>

      <div>
        <p className="eyebrow">Subscription activity</p>
        <div className="mt-2">
          {sub.events.length ? (
            <Table head={['When', 'Event', 'By', 'Detail']}
              rows={sub.events.map((e) => [
                new Date(e.createdAt).toLocaleString('en-GB'),
                e.type.replace(/_/g, ' '),
                e.actor,
                e.detail ?? '—',
              ])} />
          ) : <p className="py-4 text-[13px] text-muted">No activity yet.</p>}
        </div>
      </div>
    </div>
  );
}

// ============================================================ admin: plans

export function PlansPanel({ sub }: { sub: ASubscriptionBlock }) {
  const { call, msg, busy } = useApi();
  if (!sub.available) return <NotReady />;

  const save = async (e: React.FormEvent<HTMLFormElement>, code: string) => {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const features = ENTITLEMENT_KEYS.map((k) => ({
      key: k,
      enabled: f.get(`f:${k}`) === 'on',
      limit: k.endsWith('_limit')
        ? (f.get(`l:${k}`) === null || f.get(`l:${k}`) === '' ? null : Math.max(0, Math.round(Number(f.get(`l:${k}`)))))
        : null,
    }));
    await call('PUT', '/api/admin/plans', {
      code,
      name: String(f.get('name') ?? '').trim(),
      description: String(f.get('description') ?? '').trim() || null,
      priceMonthly: Math.max(0, Math.round(Number(f.get('price')))),
      active: f.get('active') === 'on',
      features,
    }, 'Plan saved.');
  };

  return (
    <div className="space-y-6">
      <Msg m={msg} />
      <p className="text-[13px] text-muted">
        Plan definitions drive every vendor entitlement check. Keys are stable — renaming a plan never
        changes what it grants. The Free plan&apos;s price is fixed at 0.
      </p>
      {sub.plans.map((p) => (
        <form key={p.code} onSubmit={(e) => save(e, p.code)} className="border border-ink/10 p-5">
          <div className="grid gap-4 sm:grid-cols-2">
            <label className="label">Name<input name="name" defaultValue={p.name} required className="field" /></label>
            <label className="label">Price (NPR / month)<input name="price" type="number" min={0} defaultValue={p.priceMonthly} required className="field" /></label>
            <label className="label sm:col-span-2">Description<input name="description" defaultValue={p.description ?? ''} className="field" /></label>
            <label className="flex items-center gap-2 text-sm"><input name="active" type="checkbox" defaultChecked={p.active} /> Active (purchasable)</label>
          </div>
          <p className="eyebrow mt-4">Entitlements</p>
          <div className="mt-2 grid gap-2 sm:grid-cols-2">
            {ENTITLEMENT_KEYS.map((k) => {
              const f = p.features.find((x) => x.key === k);
              const enabled = f?.enabled ?? false;
              const limit = f?.limit ?? null;
              const isLimit = k.endsWith('_limit');
              return (
                <div key={k} className="flex items-center gap-2 border border-ink/10 px-3 py-2 text-[13px]">
                  <input id={`${p.code}:${k}`} name={`f:${k}`} type="checkbox" defaultChecked={enabled} className="accent-ink" />
                  <label htmlFor={`${p.code}:${k}`} className="flex-1">{ENTITLEMENT_LABELS[k]}</label>
                  {isLimit && (
                    <input name={`l:${k}`} type="number" min={0} defaultValue={limit ?? ''} placeholder="∞"
                      className="field !w-20 !py-1" title="Limit (empty = unlimited)" />
                  )}
                </div>
              );
            })}
          </div>
          <button className="btn-dark mt-4" disabled={busy}>Save {p.name}</button>
        </form>
      ))}
    </div>
  );
}

// ============================================================ admin: subscriptions

export function SubscriptionsPanel({ sub }: { sub: ASubscriptionBlock }) {
  const { call, msg, busy } = useApi();
  const [planPick, setPlanPick] = useState<Record<string, string>>({});
  if (!sub.available) return <NotReady />;

  const pending = sub.payments.filter((p) => p.status === 'PENDING');
  const paidPlans = sub.plans.filter((p) => p.active);

  const assign = (shopId: string) => {
    const planCode = planPick[shopId] ?? 'free';
    return call('POST', `/api/admin/subscriptions/${shopId}`, { action: 'assign_plan', planCode }, 'Plan assigned.');
  };

  const override = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const shopId = String(f.get('shop') ?? '');
    const key = String(f.get('key') ?? '');
    const enabled = f.get('enabled') === 'on';
    const rawLimit = f.get('limit');
    await call('POST', `/api/admin/subscriptions/${shopId}`, {
      action: 'set_override',
      key,
      enabled,
      limitValue: key.endsWith('_limit') && rawLimit !== null && rawLimit !== '' ? Math.max(0, Math.round(Number(rawLimit))) : null,
    }, 'Override saved.');
  };

  return (
    <div className="space-y-7">
      <Msg m={msg} />

      {/* ---- pending payments ---- */}
      <div>
        <p className="eyebrow">Pending payments{pending.length ? ` (${pending.length})` : ''}</p>
        {pending.length ? (
          <div className="mt-2 space-y-2">
            {pending.map((p) => (
              <div key={p.id} className="flex flex-wrap items-center gap-3 border border-ink/10 px-4 py-3 text-[13px]">
                <span className="font-medium">{p.shopName}</span>
                <span>{p.planName} · {npr(p.amount)} {p.currency}</span>
                <span className="text-muted">via {p.provider}{p.reference ? ` · ref ${p.reference}` : ''}</span>
                <span className="text-muted">{new Date(p.createdAt).toLocaleString('en-GB')}</span>
                <span className="ml-auto flex gap-2">
                  <button className="btn-dark !py-1.5" disabled={busy}
                    onClick={() => call('POST', `/api/admin/subscriptions/${p.shopId}`, { action: 'verify_payment', paymentId: p.id }, 'Payment verified — plan activated.')}>
                    Verify & activate
                  </button>
                  <ConfirmButton message="Reject this payment? The vendor can submit a new one."
                    onConfirm={() => call('POST', `/api/admin/subscriptions/${p.shopId}`, { action: 'reject_payment', paymentId: p.id }, 'Payment rejected.')}>
                    Reject
                  </ConfirmButton>
                </span>
              </div>
            ))}
          </div>
        ) : <p className="py-3 text-[13px] text-muted">No pending payments.</p>}
      </div>

      {/* ---- subscriptions ---- */}
      <div>
        <p className="eyebrow">Shop subscriptions</p>
        <div className="mt-2 overflow-x-auto">
          <Table head={['Shop', 'Plan', 'Status', 'Period end', 'Trial', 'Assign plan']}
            rows={sub.rows.map((r) => [
              r.shopName,
              `${r.planName}${r.virtual ? ' (implicit)' : ''}`,
              <span key={`b-${r.shopId}`}>{badge(r.status)}{r.cancelAtPeriodEnd && <span className="ml-1 text-[11px] text-muted">cancels at period end</span>}</span>,
              dayLabel(r.periodEnd),
              r.trialUsed ? 'used' : '—',
              <span key={`a-${r.shopId}`} className="flex gap-2">
                <select className="field !w-40 !py-1" value={planPick[r.shopId] ?? 'free'}
                  onChange={(e) => setPlanPick((v) => ({ ...v, [r.shopId]: e.target.value }))}>
                  {paidPlans.map((p) => <option key={p.code} value={p.code}>{p.name}</option>)}
                  <option value="free">Free</option>
                </select>
                <button className="btn-line !py-1" disabled={busy} onClick={() => assign(r.shopId)}>Assign</button>
              </span>,
            ])} />
        </div>
        <p className="mt-2 text-[12px] text-muted">
          Assigning a plan never touches products, media or URLs — downgrade only changes limits.
          Assigning a paid plan grants it immediately (comp); real purchases arrive as payments below.
        </p>
      </div>

      {/* ---- overrides ---- */}
      <form onSubmit={override} className="border border-ink/10 p-5">
        <p className="eyebrow">Entitlement override (per shop)</p>
        <div className="mt-3 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <label className="label">Shop
            <select name="shop" className="field">{sub.rows.map((r) => <option key={r.shopId} value={r.shopId}>{r.shopName}</option>)}</select>
          </label>
          <label className="label">Entitlement key
            <select name="key" className="field">{ENTITLEMENT_KEYS.map((k) => <option key={k} value={k}>{ENTITLEMENT_LABELS[k]}</option>)}</select>
          </label>
          <label className="label">Limit (limit keys; empty = unlimited)
            <input name="limit" type="number" min={0} className="field" placeholder="e.g. 100" />
          </label>
          <label className="flex items-end gap-2 pb-2 text-sm"><input name="enabled" type="checkbox" defaultChecked className="accent-ink" /> Enabled</label>
        </div>
        <div className="mt-3 flex gap-2">
          <button className="btn-dark" disabled={busy}>Save override</button>
        </div>
      </form>

      {/* ---- audit log ---- */}
      <div>
        <p className="eyebrow">Subscription audit log</p>
        <div className="mt-2">
          {sub.events.length ? (
            <Table head={['When', 'Shop', 'Event', 'Actor', 'Detail']}
              rows={sub.events.map((e) => [
                new Date(e.createdAt).toLocaleString('en-GB'),
                e.shopName,
                e.type.replace(/_/g, ' '),
                e.actor,
                e.detail ?? '—',
              ])} />
          ) : <p className="py-3 text-[13px] text-muted">No subscription events yet.</p>}
        </div>
      </div>
    </div>
  );
}
