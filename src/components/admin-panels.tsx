'use client';
import { useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { ConfirmButton, Pagination, Table, usePaging } from '@/components/dashboard';
import { MediaPickerButton, MediaPickerField } from '@/components/media-picker';
import { deleteMediaAsset, uploadMediaFile } from '@/lib/media-client';
import { npr, SITE } from '@/lib/data';
import type { AApp, ABranch, AMedia, AOrder, AProduct, AShop, ATax, ASeo } from '@/lib/admin-queries';
import type { AboutContent, HomeContent, HomeReview } from '@/lib/queries';
import { ROBOTS_OPTIONS, SEO_STATIC_KEYS, composeTitle, type SeoGlobal } from '@/lib/seo';

/** Char-count suffix for the SEO form labels, e.g. " (12/60)". */
const Count = ({ n, max }: { n: number; max: number }) => ` (${n}/${max})`;

/** One place for every admin write: sends JSON, shows a toast, refreshes the server data. */
export function useApi() {
  const router = useRouter();
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => { if (timer.current) clearTimeout(timer.current); }, []);
  async function call(method: string, url: string, body?: unknown, okText = 'Saved.') {
    setBusy(true); setMsg(null);
    if (timer.current) clearTimeout(timer.current);
    try {
      const r = await fetch(url, { method, headers: { 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
      const j = await r.json().catch(() => ({}));
      if (r.status === 401) { window.location.href = '/login'; return null; }
      if (!r.ok) { setMsg({ ok: false, text: j.error ?? 'Something went wrong.' }); return null; }
      setMsg({ ok: true, text: okText });
      // Auto-dismiss the toast; the message stays available via `msg` until then.
      timer.current = setTimeout(() => setMsg(null), 4000);
      router.refresh();
      return j;
    } finally { setBusy(false); }
  }
  return { call, msg, busy, setMsg };
}

/** Floating status toast (same `{ ok, text } | null` contract the panels already use). */
export const Msg = ({ m }: { m: { ok: boolean; text: string } | null }) =>
  m ? (
    <p role="status" className={`fixed bottom-5 right-5 z-50 max-w-sm border bg-white px-4 py-3 text-[13px] shadow-sm ${m.ok ? 'border-green-700/40 text-green-700' : 'border-red-700/40 text-red-700'}`}>
      {m.text}
    </p>
  ) : null;

const Field = ({ label, children, wide }: { label: string; children: React.ReactNode; wide?: boolean }) =>
  <div className={wide ? 'sm:col-span-2' : ''}><label className="label">{label}</label>{children}</div>;
const lines = (s: string) => s.split('\n').map((x) => x.trim()).filter(Boolean);

// ---------- Products ----------
const MATERIALS = ['Gold', 'Rose Gold', 'Silver', 'Platinum', 'Pearl'];

function ProductForm({ p, shops, branches, categories, collections, media = [], uploadShopId, onDone }: { p?: AProduct; shops: AShop[]; branches: ABranch[]; categories: ATax[]; collections: ATax[]; media?: AMedia[]; uploadShopId?: string | null; onDone: () => void }) {
  const { call, msg, busy } = useApi();
  const [images, setImages] = useState(p?.images.join('\n') ?? '');
  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const g = (k: string) => String(f.get(k) ?? '').trim();
    const body = {
      name: g('name'), categorySlug: g('category'), ...(p ? {} : { shopId: g('shop') || undefined }), description: g('description'), branchId: g('branch') || null,
      price: Math.round(Number(g('price'))), compareAt: g('compareAt') ? Math.round(Number(g('compareAt'))) : null,
      material: g('material'), purity: g('purity'), weightGrams: Number(g('weight')), stone: g('stone') || null,
      sizes: g('sizes').split(',').map((x) => x.trim()).filter(Boolean), stock: Math.round(Number(g('stock'))),
      collection: g('collection') || null, images: lines(g('images')), badge: g('badge') || null, published: f.get('published') === 'on',
    };
    const r = await call(p ? 'PATCH' : 'POST', p ? `/api/admin/products/${p.id}` : '/api/admin/products', body, p ? 'Product updated.' : 'Product added.');
    if (r) onDone();
  }
  return (
    <form onSubmit={submit} className="grid gap-4 border border-ink/10 p-5 sm:grid-cols-2">
      <Msg m={msg} />
      <Field label="Name" wide><input name="name" required defaultValue={p?.name} className="field" /></Field>
      {!p && shops.length > 1 && <Field label="Shop"><select name="shop" className="field">{shops.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select></Field>}
      {branches.length > 0 && <Field label="Branch"><select name="branch" defaultValue={p?.branchId ?? ''} className="field"><option value="">All branches</option>{branches.filter((b) => !p || b.shopId === p.shopId).map((b) => <option key={b.id} value={b.id}>{b.name} - {b.city}</option>)}</select></Field>}
      <Field label="Category"><select name="category" defaultValue={p?.categorySlug} className="field">{categories.map((c) => <option key={c.slug} value={c.slug}>{c.name}</option>)}</select></Field>
      <Field label="Price (Rs.)"><input name="price" type="number" min={0} required defaultValue={p?.price} className="field" /></Field>
      <Field label="Original price (Rs., optional)"><input name="compareAt" type="number" min={0} defaultValue={p?.compareAt ?? ''} className="field" /></Field>
      <Field label="Material"><select name="material" defaultValue={p?.material ?? 'Gold'} className="field">{MATERIALS.map((m) => <option key={m}>{m}</option>)}</select></Field>
      <Field label="Purity (e.g. 22K, 925)"><input name="purity" required defaultValue={p?.purity} className="field" /></Field>
      <Field label="Weight (grams)"><input name="weight" type="number" step="0.01" min={0} required defaultValue={p?.weightGrams} className="field" /></Field>
      <Field label="Stone"><input name="stone" defaultValue={p?.stone} placeholder="None" className="field" /></Field>
      <Field label="Stock"><input name="stock" type="number" min={0} required defaultValue={p?.stock ?? 1} className="field" /></Field>
      <Field label="Sizes (comma separated)"><input name="sizes" defaultValue={p?.sizes.join(', ')} placeholder="6, 7, 8" className="field" /></Field>
      <Field label="Collection"><input name="collection" list="collection-names" defaultValue={p?.collection} className="field" /><datalist id="collection-names">{collections.map((c) => <option key={c.id} value={c.name} />)}</datalist></Field>
      <Field label="Badge (optional)"><input name="badge" defaultValue={p?.badge} placeholder="New, Bestseller" className="field" /></Field>
      <Field label="Image links (one per line)" wide>
        <textarea name="images" rows={3} value={images} onChange={(e) => setImages(e.target.value)} className="field" />
        <div className="mt-2 flex flex-wrap items-center gap-2">
          <MediaPickerButton
            items={media}
            uploadShopId={uploadShopId}
            onPick={(url) => setImages((v) => (v.trim() ? v.trimEnd() + '\n' + url : url))}
          >
            Choose from library
          </MediaPickerButton>
          <span className="text-[11.5px] text-muted">Or paste URLs directly — one per line.</span>
        </div>
      </Field>
      <Field label="Description" wide><textarea name="description" rows={4} required defaultValue={p?.description} className="field" /></Field>
      <label className="flex items-center gap-2 text-sm sm:col-span-2"><input name="published" type="checkbox" defaultChecked={p?.published ?? true} /> Visible on the storefront</label>
      <div className="flex gap-3 sm:col-span-2"><button className="btn-dark" disabled={busy}>{p ? 'Save changes' : 'Add product'}</button><button type="button" className="btn-line" onClick={onDone}>Cancel</button></div>
    </form>
  );
}

export function ProductsPanel({ products, shops, branches = [], categories, collections, showShop, media = [], uploadShopId }: { products: AProduct[]; shops: AShop[]; branches?: ABranch[]; categories: ATax[]; collections: ATax[]; showShop: boolean; media?: AMedia[]; uploadShopId?: string | null }) {
  const { call, msg } = useApi();
  const [editing, setEditing] = useState<AProduct | 'new' | null>(null);
  const [q, setQ] = useState('');
  const filtered = products.filter((p) => p.name.toLowerCase().includes(q.toLowerCase()));
  const paging = usePaging(filtered.length);
  const list = filtered.slice(paging.from, paging.to);
  if (editing) return <ProductForm p={editing === 'new' ? undefined : editing} shops={shops} branches={branches} categories={categories} collections={collections} media={media} uploadShopId={uploadShopId} onDone={() => setEditing(null)} />;
  return (
    <div>
      <Msg m={msg} />
      <div className="mb-4 flex flex-wrap items-center gap-3">
        <button className="btn-dark !py-2" onClick={() => setEditing('new')}>Add product</button>
        <input className="field max-w-xs" placeholder="Search products…" value={q} onChange={(e) => { setQ(e.target.value); paging.setPage(0); }} aria-label="Search products" />
      </div>
      <Table head={['Product', ...(showShop ? ['Shop'] : []), ...(branches.length ? ['Branch'] : []), 'Category', 'Price', 'Stock', 'Status', '']}
        rows={list.map((p) => [p.name, ...(showShop ? [p.shopName] : []), ...(branches.length ? [p.branchName || 'All'] : []), p.categoryName, npr(p.price), p.stock, p.published ? 'Live' : 'Hidden',
          <span key={p.id} className="flex gap-2 whitespace-nowrap">
            <button className="btn-line !px-3 !py-1.5" onClick={() => setEditing(p)}>Edit</button>
            <button className="btn-line !px-3 !py-1.5" onClick={() => call('PATCH', `/api/admin/products/${p.id}`, { published: !p.published }, p.published ? 'Hidden from the storefront.' : 'Now live.')}>{p.published ? 'Hide' : 'Show'}</button>
            <ConfirmButton className="btn-line !px-3 !py-1.5" message={`Delete “${p.name}”? Products that were ordered are only hidden.`}
              onConfirm={() => call('DELETE', `/api/admin/products/${p.id}`, undefined, 'Product removed.')}>Delete</ConfirmButton>
          </span>])} />
      {!list.length && <p className="py-6 text-center text-muted">{products.length ? 'No products match your search.' : 'No products yet.'}</p>}
      <Pagination page={paging.page} pages={paging.pages} onChange={paging.setPage} total={filtered.length} shown={list.length} />
    </div>
  );
}

// ---------- Inventory (quick stock / price edits) ----------
export function InventoryPanel({ products }: { products: AProduct[] }) {
  const { call, msg } = useApi();
  const [edits, setEdits] = useState<Record<string, { stock?: string; price?: string }>>({});
  const set = (id: string, k: 'stock' | 'price', v: string) => setEdits((e) => ({ ...e, [id]: { ...e[id], [k]: v } }));
  const save = async (p: AProduct) => {
    const e = edits[p.id] ?? {};
    const body: Record<string, number> = {};
    if (e.stock !== undefined && e.stock !== '') body.stock = Math.round(Number(e.stock));
    if (e.price !== undefined && e.price !== '') body.price = Math.round(Number(e.price));
    if (await call('PATCH', `/api/admin/products/${p.id}`, body, `${p.name} updated.`)) setEdits((x) => { const { [p.id]: _, ...rest } = x; return rest; });
  };
  return (
    <div><Msg m={msg} />
      <Table head={['Product', 'Stock', 'Price (Rs.)', '']} rows={products.map((p) => [p.name,
        <input key="s" type="number" min={0} className="field !w-24 !py-1.5" aria-label={`Stock for ${p.name}`} value={edits[p.id]?.stock ?? p.stock} onChange={(e) => set(p.id, 'stock', e.target.value)} />,
        <input key="p" type="number" min={0} className="field !w-32 !py-1.5" aria-label={`Price for ${p.name}`} value={edits[p.id]?.price ?? p.price} onChange={(e) => set(p.id, 'price', e.target.value)} />,
        edits[p.id] ? <button key="b" className="btn-dark !px-3 !py-1.5" onClick={() => save(p)}>Save</button> : <span key="b" className={p.stock <= 5 ? 'text-red-700' : 'text-muted'}>{p.stock <= 5 ? 'Low stock' : ''}</span>])} />
    </div>
  );
}

// ---------- Orders ----------
const STATUSES = ['PENDING', 'CONFIRMED', 'PACKED', 'SHIPPED', 'DELIVERED', 'CANCELLED', 'REFUNDED'];
export function OrdersPanel({ orders }: { orders: AOrder[] }) {
  const { call, msg } = useApi();
  const [q, setQ] = useState('');
  const needle = q.trim().toLowerCase();
  const filtered = needle
    ? orders.filter((o) => o.number.toLowerCase().includes(needle) || o.customer.toLowerCase().includes(needle) || o.city.toLowerCase().includes(needle))
    : orders;
  const paging = usePaging(filtered.length);
  const list = filtered.slice(paging.from, paging.to);
  if (!orders.length) return <p className="py-6 text-center text-muted">No orders yet.</p>;
  return (
    <div><Msg m={msg} />
      <div className="mb-4 flex flex-wrap items-center gap-3">
        <input className="field max-w-xs" placeholder="Search by order, customer or city…" value={q} onChange={(e) => { setQ(e.target.value); paging.setPage(0); }} aria-label="Search orders" />
      </div>
      <Table head={['Order', 'Customer', 'Items', 'Total', 'Status']} rows={list.map((o) => [
        <span key="n"><strong>{o.number}</strong><br /><span className="text-muted">{new Date(o.date).toLocaleDateString()}</span></span>,
        <span key="c">{o.customer}<br /><span className="text-muted">{o.phone} · {o.city}</span></span>,
        <span key="i">{o.items.map((i, k) => <span key={k} className="block">{i.qty}× {i.name}<span className="text-muted"> · {i.shopName}{i.branchName ? ` (${i.branchName})` : ''}</span></span>)}</span>,
        npr(o.total),
        <select key="s" className="field !py-1.5" aria-label={`Status of ${o.number}`} value={o.status} onChange={(e) => call('PATCH', `/api/admin/orders/${o.id}`, { status: e.target.value }, 'Order status updated.')}>
          {STATUSES.map((s) => <option key={s} value={s}>{s[0] + s.slice(1).toLowerCase()}</option>)}</select>])} />
      {!list.length && <p className="py-6 text-center text-muted">No orders match your search.</p>}
      <Pagination page={paging.page} pages={paging.pages} onChange={paging.setPage} total={filtered.length} shown={list.length} />
    </div>
  );
}

// ---------- Branches ----------
export function BranchesPanel({ shopId, branches }: { shopId: string; branches: ABranch[] }) {
  const { call, msg, busy } = useApi();
  const [editing, setEditing] = useState<ABranch | 'new' | null>(null);
  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget); const g = (k: string) => String(f.get(k) ?? '').trim();
    const body = { name: g('name'), address: g('address'), city: g('city'), phone: g('phone') || null };
    const r = editing === 'new' ? await call('POST', '/api/admin/branches', { ...body, shopId }, 'Branch added.') : await call('PATCH', `/api/admin/branches/${(editing as ABranch).id}`, body, 'Branch updated.');
    if (r) setEditing(null);
  }
  if (editing) {
    const b = editing === 'new' ? undefined : editing;
    return (
      <form onSubmit={submit} className="grid gap-4 border border-ink/10 p-5 sm:grid-cols-2">
        <Msg m={msg} />
        <Field label="Branch name"><input name="name" required defaultValue={b?.name} placeholder="e.g. New Road branch" className="field" /></Field>
        <Field label="Phone"><input name="phone" defaultValue={b?.phone} className="field" /></Field>
        <Field label="Address" wide><input name="address" required defaultValue={b?.address} className="field" /></Field>
        <Field label="City"><input name="city" required defaultValue={b?.city} className="field" /></Field>
        <div className="flex gap-3 sm:col-span-2"><button className="btn-dark" disabled={busy}>{b ? 'Save changes' : 'Add branch'}</button><button type="button" className="btn-line" onClick={() => setEditing(null)}>Cancel</button></div>
      </form>
    );
  }
  return (
    <div><Msg m={msg} />
      <button className="btn-dark mb-4 !py-2" onClick={() => setEditing('new')}>Add branch</button>
      {branches.length
        ? <Table head={['Branch', 'Address', 'Phone', '']} rows={branches.map((b) => [b.name, `${b.address}, ${b.city}`, b.phone || '-',
            <span key={b.id} className="flex gap-2 whitespace-nowrap">
              <button className="btn-line !px-3 !py-1.5" onClick={() => setEditing(b)}>Edit</button>
              <ConfirmButton className="btn-line !px-3 !py-1.5" message={`Delete branch "${b.name}"? Its products stay, set to all branches.`}
                onConfirm={() => call('DELETE', `/api/admin/branches/${b.id}`, undefined, 'Branch removed.')}>Delete</ConfirmButton>
            </span>])} />
        : <p className="py-6 text-center text-muted">No branches yet. Add your first branch to assign products and receive orders per branch.</p>}
    </div>
  );
}

// ---------- Shop profile (manager edits own shop; admin can edit any) ----------
export function ShopProfile({ shop, admin, media = [] }: { shop: AShop; admin: boolean; media?: AMedia[] }) {
  const { call, msg, busy } = useApi();
  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const g = (k: string) => String(f.get(k) ?? '').trim();
    await call('PATCH', `/api/admin/shops/${shop.id}`, {
      tagline: g('tagline') || null, about: g('about') || null, address: g('address'), city: g('city'), district: g('district'),
      phone: g('phone'), email: g('email'), hours: lines(g('hours')), policies: lines(g('policies')), coverUrl: g('cover') || null,
      ...(admin ? { status: g('status'), verified: f.get('verified') === 'on' } : {}),
    }, 'Shop updated.');
  }
  return (
    <form onSubmit={submit} className="grid gap-4 sm:grid-cols-2">
      <Msg m={msg} />
      <Field label="Tagline" wide><input name="tagline" defaultValue={shop.tagline} className="field" /></Field>
      <Field label="Address"><input name="address" required defaultValue={shop.address} className="field" /></Field>
      <Field label="City"><input name="city" required defaultValue={shop.city} className="field" /></Field>
      <Field label="District"><input name="district" required defaultValue={shop.district} className="field" /></Field>
      <Field label="Phone"><input name="phone" required defaultValue={shop.phone} className="field" /></Field>
      <Field label="Email"><input name="email" type="email" required defaultValue={shop.email} className="field" /></Field>
      <Field label="Cover image"><MediaPickerField name="cover" defaultValue={shop.coverUrl} items={media} uploadShopId={admin ? null : shop.id} /></Field>
      <Field label="Opening hours (one per line)"><textarea name="hours" rows={3} defaultValue={shop.hours.join('\n')} className="field" /></Field>
      <Field label="Shop policies (one per line)" wide><textarea name="policies" rows={4} defaultValue={shop.policies.join('\n')} className="field" /></Field>
      <Field label="About" wide><textarea name="about" rows={4} defaultValue={shop.about} className="field" /></Field>
      {admin && <>
        <Field label="Status"><select name="status" defaultValue={shop.status} className="field">{['PENDING', 'APPROVED', 'REJECTED', 'SUSPENDED'].map((s) => <option key={s}>{s}</option>)}</select></Field>
        <label className="flex items-center gap-2 self-end pb-3 text-sm"><input name="verified" type="checkbox" defaultChecked={shop.verified} /> Verified badge</label>
      </>}
      <div className="sm:col-span-2"><button className="btn-dark" disabled={busy}>Save shop</button></div>
    </form>
  );
}

// ---------- Metal rates ----------
export function RatesPanel({ shopId, rates }: { shopId: string; rates: Record<string, number> }) {
  const { call, msg, busy } = useApi();
  const [r, setR] = useState<Record<string, number>>({ '24K': 0, '22K': 0, '18K': 0, Silver: 0, ...rates });
  return (
    <div className="max-w-md"><Msg m={msg} />
      <p className="mb-4 text-[13px] text-muted">Today’s per-gram rates in NPR for your shop.</p>
      <div className="grid gap-4">
        {Object.entries(r).map(([k, v]) => (
          <div key={k}><label className="label" htmlFor={`r${k}`}>{k} (Rs. / g)</label>
            <input id={`r${k}`} type="number" min={0} className="field" value={v} onChange={(e) => setR({ ...r, [k]: Number(e.target.value) })} /></div>
        ))}
        <button className="btn-dark" disabled={busy} onClick={() => call('PUT', '/api/admin/rates', { shopId, rates: Object.fromEntries(Object.entries(r).map(([k, v]) => [k, Math.round(v)])) }, 'Rates saved.')}>Save rates</button>
      </div>
    </div>
  );
}

// ---------- Categories & collections (super admin) ----------
export function TaxonomyPanel({ kind, items, media = [] }: { kind: 'categories' | 'collections'; items: ATax[]; media?: AMedia[] }) {
  const { call, msg, busy } = useApi();
  const [edit, setEdit] = useState<ATax | null>(null);
  const [adding, setAdding] = useState(false);
  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const body = { name: String(f.get('name')).trim(), blurb: String(f.get('blurb')).trim() || null, image: String(f.get('image')).trim() || null };
    if (await call(edit ? 'PATCH' : 'POST', edit ? `/api/admin/taxonomy/${kind}/${edit.id}` : `/api/admin/taxonomy/${kind}`, body, 'Saved.')) { setEdit(null); setAdding(false); }
  }
  if (edit || adding) return (
    <form onSubmit={submit} className="grid max-w-xl gap-4"><Msg m={msg} />
      <Field label="Name"><input name="name" required defaultValue={edit?.name} className="field" /></Field>
      <Field label="Short description"><input name="blurb" defaultValue={edit?.blurb} className="field" /></Field>
      <Field label="Image"><MediaPickerField name="image" defaultValue={edit?.image ?? ''} items={media} /></Field>
      <div className="flex gap-3"><button className="btn-dark" disabled={busy}>Save</button><button type="button" className="btn-line" onClick={() => { setEdit(null); setAdding(false); }}>Cancel</button></div>
    </form>
  );
  return (
    <div><Msg m={msg} />
      <button className="btn-dark mb-4 !py-2" onClick={() => setAdding(true)}>Add {kind === 'categories' ? 'category' : 'collection'}</button>
      <Table head={['Name', 'Description', ...(kind === 'categories' ? ['Products'] : []), '']} rows={items.map((c) => [c.name, <span key="b" className="text-muted">{c.blurb}</span>, ...(kind === 'categories' ? [c.count ?? 0] : []),
        <span key="a" className="flex gap-2"><button className="btn-line !px-3 !py-1.5" onClick={() => setEdit(c)}>Edit</button>
          <ConfirmButton className="btn-line !px-3 !py-1.5" message={`Delete “${c.name}”?`}
            onConfirm={() => call('DELETE', `/api/admin/taxonomy/${kind}/${c.id}`, undefined, 'Deleted.')}>Delete</ConfirmButton></span>])} />
    </div>
  );
}

// ---------- Shops, managers and applications (super admin) ----------
export function ShopsPanel({ shops, media = [] }: { shops: AShop[]; media?: AMedia[] }) {
  const { call, msg, busy } = useApi();
  const [open, setOpen] = useState<AShop | null>(null);
  const [mgr, setMgr] = useState<AShop | null>(null);
  const [q, setQ] = useState('');
  const needle = q.trim().toLowerCase();
  const filtered = needle
    ? shops.filter((s) => s.name.toLowerCase().includes(needle) || s.city.toLowerCase().includes(needle) || s.status.toLowerCase().includes(needle))
    : shops;
  const paging = usePaging(filtered.length);
  const page = filtered.slice(paging.from, paging.to);
  async function addManager(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    if (await call('POST', '/api/admin/managers', { shopId: mgr!.id, name: f.get('name'), email: f.get('email'), password: f.get('password') }, 'Manager login saved.')) setMgr(null);
  }
  if (open) return <div><button className="btn-line mb-5 !py-2" onClick={() => setOpen(null)}>← All shops</button><ShopProfile shop={open} admin media={media} /></div>;
  if (mgr) return (
    <form onSubmit={addManager} className="grid max-w-md gap-4"><Msg m={msg} />
      <p className="text-[13px] text-muted">Set the shop manager login for <strong>{mgr.name}</strong>. Current manager: {mgr.managerEmail}.</p>
      <Field label="Manager name"><input name="name" required className="field" /></Field>
      <Field label="Email"><input name="email" type="email" required className="field" /></Field>
      <Field label="Password (min. 8 characters)"><input name="password" type="password" minLength={8} required autoComplete="new-password" className="field" /></Field>
      <div className="flex gap-3"><button className="btn-dark" disabled={busy}>Save login</button><button type="button" className="btn-line" onClick={() => setMgr(null)}>Cancel</button></div>
    </form>
  );
  // Status-aware actions: PENDING shops can be approved/rejected straight from this list
  // (they arrive here from register-shop), everything else keeps the suspend/reinstate flow.
  const statusActions = (s: AShop) => {
    const patch = (status: string, okText: string) => call('PATCH', `/api/admin/shops/${s.id}`, { status }, okText);
    if (s.status === 'PENDING') return (
      <>
        <button className="btn-dark !px-3 !py-1.5" disabled={busy} onClick={() => patch('APPROVED', 'Shop approved and published.')}>Approve</button>
        <ConfirmButton className="btn-line !px-3 !py-1.5" disabled={busy} message={`Reject “${s.name}”? It will not appear on the storefront.`}
          onConfirm={() => patch('REJECTED', 'Shop rejected.')}>Reject</ConfirmButton>
      </>
    );
    if (s.status === 'REJECTED') return <button className="btn-line !px-3 !py-1.5" disabled={busy} onClick={() => patch('APPROVED', 'Shop reinstated.')}>Reinstate</button>;
    return <button className="btn-line !px-3 !py-1.5" disabled={busy} onClick={() => patch(s.status === 'SUSPENDED' ? 'APPROVED' : 'SUSPENDED', 'Shop status updated.')}>{s.status === 'SUSPENDED' ? 'Reinstate' : 'Suspend'}</button>;
  };
  return (
    <div><Msg m={msg} />
      <div className="mb-4 flex flex-wrap items-center gap-3">
        <input className="field max-w-xs" placeholder="Search shops by name, city or status…" value={q} onChange={(e) => { setQ(e.target.value); paging.setPage(0); }} aria-label="Search shops" />
      </div>
      <Table head={['Shop', 'City', 'Manager', 'Products', 'Status', '']} rows={page.map((s) => [s.name, s.city, <span key="m" className="text-muted">{s.managerEmail}</span>, s.productCount, s.status + (s.verified ? ' · Verified' : ''),
        <span key="a" className="flex gap-2 whitespace-nowrap"><button className="btn-line !px-3 !py-1.5" onClick={() => setOpen(s)}>Edit</button><button className="btn-line !px-3 !py-1.5" onClick={() => setMgr(s)}>Manager login</button>
          {statusActions(s)}</span>])} />
      {!page.length && <p className="py-6 text-center text-muted">No shops match your search.</p>}
      <Pagination page={paging.page} pages={paging.pages} onChange={paging.setPage} total={filtered.length} shown={page.length} />
    </div>
  );
}

export function ApplicationsPanel({ apps }: { apps: AApp[] }) {
  const { call, msg } = useApi();
  const [info, setInfo] = useState('');
  async function act(a: AApp, action: 'approve' | 'reject') {
    const j = await call('POST', `/api/admin/applications/${a.id}`, { action }, action === 'approve' ? 'Shop approved and published.' : 'Application rejected.');
    const notes: string[] = [];
    if (j?.tempPassword) notes.push(`Manager login for ${j.email} — temporary password: ${j.tempPassword}. Copy it now; it is shown only once.`);
    // Approval-time promotion can fail (storage hiccup / vanished source file):
    // the shop still goes live, but the admin must know the images need a manual set.
    if (j?.warning) notes.push(String(j.warning));
    if (notes.length) setInfo(notes.join(' '));
  }
  // Documents: real uploads (private bucket) download through the admin proxy as
  // attachments; applications filed before uploads existed show the typed names.
  const docs = (a: AApp) => {
    if (a.docs.length) {
      return (
        <span className="flex max-w-[190px] flex-col gap-0.5">
          {a.docs.slice(0, 4).map((d) => (
            <a
              key={d.id}
              className="truncate text-[12px] underline"
              href={`/api/admin/applications/${a.id}/documents/${d.id}`}
              title={`${d.filename} — ${d.role} (${Math.max(1, Math.round(d.bytes / 1024))} KB)`}
              download
            >
              {`${d.role === 'document' ? '' : `${d.role}: `}${d.filename}`}
            </a>
          ))}
          {a.docs.length > 4 && <span className="text-[11px] text-muted">+{a.docs.length - 4} more</span>}
        </span>
      );
    }
    const names = [a.files?.logo, a.files?.cover, ...(a.files?.documents ?? [])].filter((x): x is string => !!x);
    if (!names.length) return <span className="text-[12px] text-muted">None submitted</span>;
    return <span className="block max-w-[170px] truncate text-[12px] text-muted" title={names.join(', ')}>{names.slice(0, 2).join(', ')}{names.length > 2 ? ` +${names.length - 2}` : ''}</span>;
  };
  return (
    <div><Msg m={msg} />
      {info && <p className="mb-4 border border-gold bg-ivory p-3 text-[13px]">{info}</p>}
      <p className="mb-4 border border-ink/15 bg-ivory p-3 text-[12px] leading-relaxed text-muted">
        <strong>Documents:</strong> uploaded files are stored privately and download here as attachments (admin only — never a public URL);
        older applications list the file names typed into the registration form. Review the shop’s details and approve or reject; retries are safe
        (an already-reviewed application cannot be approved twice).
      </p>
      {!apps.length ? <p className="py-6 text-center text-muted">No applications yet.</p> :
        <Table head={['Shop', 'Owner', 'City', 'Registration', 'Documents', 'Applied', 'Status', '']} rows={apps.map((a) => [
          a.shopName,
          <span key="o">{a.ownerName}<br /><span className="text-muted">{a.email}</span><br /><span className="text-muted">{a.phone}</span></span>,
          a.city, a.registration, docs(a), new Date(a.date).toLocaleDateString(),
          <span key="st" className="whitespace-nowrap text-[12px]">{a.status[0] + a.status.slice(1).toLowerCase()}</span>,
          <span key="x" className="flex gap-2 whitespace-nowrap">
            {a.status === 'PENDING' ? (
              <>
                <button className="btn-dark !px-3 !py-1.5" onClick={() => act(a, 'approve')}>Approve</button>
                <button className="btn-line !px-3 !py-1.5" onClick={() => act(a, 'reject')}>Reject</button>
              </>
            ) : <span className="text-[12px] text-muted">Reviewed</span>}
          </span>])} />}
    </div>
  );
}

export function SignOut() {
  return <button className="btn-line !py-2" onClick={async () => { await fetch('/api/auth/logout', { method: 'POST' }); window.location.href = '/login'; }}>Sign out</button>;
}

// ---------- Homepage + page content (super admin) ----------
export function HomepagePanel({ home, about, media = [] }: { home: HomeContent; about: AboutContent; media?: AMedia[] }) {
  const { call, msg, busy } = useApi();
  const [hero, setHero] = useState(home.heroImage);
  const [partner, setPartner] = useState(home.partnerImage);
  const [reviews, setReviews] = useState<HomeReview[]>(home.reviews);
  const upd = (i: number, k: keyof HomeReview, v: string | number) => setReviews((r) => r.map((x, j) => (j === i ? { ...x, [k]: v } : x)));
  // About page copy (SiteContent `page:about`): paragraphs are edited as one
  // blank-line-separated textarea; features are a small add/remove list.
  const [ab, setAb] = useState<AboutContent>(about);
  const abSet = <K extends keyof AboutContent>(k: K, v: AboutContent[K]) => setAb((a) => ({ ...a, [k]: v }));
  return (
    <div className="max-w-2xl space-y-5"><Msg m={msg} />
      <Field label="Hero image (top of the home page)"><MediaPickerField value={hero} onChange={setHero} items={media} /></Field>
      <Field label="Partner image (“Become a partner” section and About page)"><MediaPickerField value={partner} onChange={setPartner} items={media} /></Field>
      <h3 className="pt-2 font-serif text-xl">Customer reviews</h3>
      {reviews.map((r, i) => (
        <div key={i} className="grid gap-3 border border-ink/10 p-4 sm:grid-cols-2">
          <Field label="Name"><input className="field" value={r.name} onChange={(e) => upd(i, 'name', e.target.value)} /></Field>
          <Field label="Rating (1–5)"><input className="field" type="number" min={1} max={5} value={r.rating} onChange={(e) => upd(i, 'rating', Number(e.target.value))} /></Field>
          <Field label="Shop"><input className="field" value={r.shop} onChange={(e) => upd(i, 'shop', e.target.value)} /></Field>
          <Field label="Date"><input className="field" value={r.date} onChange={(e) => upd(i, 'date', e.target.value)} /></Field>
          <Field label="Review" wide><textarea className="field" rows={2} value={r.text} onChange={(e) => upd(i, 'text', e.target.value)} /></Field>
          <button className="btn-line !py-1.5 sm:col-span-2 sm:justify-self-start" onClick={() => setReviews(reviews.filter((_, j) => j !== i))}>Remove review</button>
        </div>
      ))}
      <div className="flex gap-3">
        <button className="btn-line" onClick={() => setReviews([...reviews, { name: '', rating: 5, text: '', date: '', shop: '' }])}>Add review</button>
        <button className="btn-dark" disabled={busy} onClick={() => call('PUT', '/api/admin/content', { heroImage: hero, partnerImage: partner, reviews }, 'Homepage updated.')}>Save homepage</button>
      </div>

      <h3 className="pt-4 font-serif text-xl">About page (/about)</h3>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Browser tab title"><input className="field" maxLength={70} value={ab.metaTitle} onChange={(e) => abSet('metaTitle', e.target.value)} /></Field>
        <Field label="Meta description"><input className="field" maxLength={170} value={ab.metaDescription} onChange={(e) => abSet('metaDescription', e.target.value)} /></Field>
        <Field label="Eyebrow"><input className="field" maxLength={60} value={ab.eyebrow} onChange={(e) => abSet('eyebrow', e.target.value)} /></Field>
        <Field label="Heading"><input className="field" maxLength={160} value={ab.heading} onChange={(e) => abSet('heading', e.target.value)} /></Field>
      </div>
      <Field label="Story paragraphs (blank line between paragraphs)">
        <textarea className="field" rows={5} value={ab.story.join('\n\n')} onChange={(e) => abSet('story', e.target.value.split('\n\n').map((s) => s.trim()).filter(Boolean))} />
      </Field>
      {ab.features.map((f, i) => (
        <div key={i} className="grid gap-3 border border-ink/10 p-4 sm:grid-cols-2">
          <Field label={`Card ${i + 1} title`}><input className="field" maxLength={80} value={f.title} onChange={(e) => abSet('features', ab.features.map((x, j) => (j === i ? { ...x, title: e.target.value } : x)))} /></Field>
          <Field label="Body"><textarea className="field" rows={2} maxLength={500} value={f.body} onChange={(e) => abSet('features', ab.features.map((x, j) => (j === i ? { ...x, body: e.target.value } : x)))} /></Field>
          <button className="btn-line !py-1.5 sm:col-span-2 sm:justify-self-start" onClick={() => abSet('features', ab.features.filter((_, j) => j !== i))}>Remove card</button>
        </div>
      ))}
      <div className="flex gap-3">
        <button className="btn-line" onClick={() => abSet('features', [...ab.features, { title: '', body: '' }])}>Add card</button>
        <button className="btn-dark" disabled={busy} onClick={() => call('PUT', '/api/admin/content', { about: ab }, 'About page updated.')}>Save About page</button>
      </div>
    </div>
  );
}

// ---------- Phase 3 SEO (super admin; vendor sees only own shops/products) ----------
/** Public path a key resolves to — used by the canonical preview. */
const seoPathFor = (key: string): string => {
  if (key.startsWith('page:')) return key.slice(5);
  const [kind, slug] = key.split(':');
  if (kind === 'product') return `/products/${slug}`;
  if (kind === 'shop') return `/shops/${slug}`;
  if (kind === 'category') return `/jewellery/${slug}`;
  return `/jewellery?collection=${slug}`;
};

type SeoKeyOpt = { group: string; key: string; label: string };
type OverrideForm = { title: string; description: string; canonical: string; robots: string; ogImage: string; ogTitle: string; ogDescription: string };
const blankOverride: OverrideForm = { title: '', description: '', canonical: '', robots: '', ogImage: '', ogTitle: '', ogDescription: '' };

/** Site-wide `seo:global` editor (super admin only — hidden from the vendor panel). */
function SeoGlobalForm({ global, media }: { global: SeoGlobal; media: AMedia[] }) {
  const { call, msg, busy } = useApi();
  const [g, setG] = useState<SeoGlobal>(global);
  const [sameAs, setSameAs] = useState(global.organization.sameAs.join('\n'));
  const set = <K extends keyof SeoGlobal>(k: K, v: SeoGlobal[K]) => setG((x) => ({ ...x, [k]: v }));
  const setOrg = <K extends keyof SeoGlobal['organization']>(k: K, v: SeoGlobal['organization'][K]) =>
    setG((x) => ({ ...x, organization: { ...x.organization, [k]: v } }));

  return (
    <form
      className="grid gap-4 border border-ink/10 p-5 sm:grid-cols-2"
      onSubmit={(e) => {
        e.preventDefault();
        call('PUT', '/api/admin/seo/global', {
          ...g,
          organization: { ...g.organization, sameAs: sameAs.split('\n').map((x) => x.trim()).filter(Boolean) },
        }, 'Site SEO saved.');
      }}
    >
      <Msg m={msg} />
      <h3 className="font-serif text-xl sm:col-span-2">Site-wide SEO (seo:global)</h3>
      <Field label={`Site name${Count({ n: g.siteName.length, max: 60 })}`}>
        <input className="field" maxLength={60} value={g.siteName} onChange={(e) => set('siteName', e.target.value)} />
      </Field>
      <Field label={`Default title${Count({ n: g.defaultTitle.length, max: 70 })}`}>
        <input className="field" maxLength={70} value={g.defaultTitle} onChange={(e) => set('defaultTitle', e.target.value)} />
      </Field>
      <Field label={`Title separator${Count({ n: g.titleSeparator.length, max: 10 })}`}>
        <input className="field" maxLength={10} value={g.titleSeparator} onChange={(e) => set('titleSeparator', e.target.value)} />
      </Field>
      <Field label="Default robots">
        <select className="field" value={g.defaultRobots} onChange={(e) => set('defaultRobots', e.target.value as SeoGlobal['defaultRobots'])}>
          {ROBOTS_OPTIONS.map((r) => <option key={r} value={r}>{r}</option>)}
        </select>
      </Field>
      <Field label={`Default description${Count({ n: g.defaultDescription.length, max: 170 })}`} wide>
        <textarea className="field" rows={2} maxLength={170} value={g.defaultDescription} onChange={(e) => set('defaultDescription', e.target.value)} />
      </Field>
      <Field label="Default social image"><MediaPickerField value={g.defaultOgImage ?? ''} onChange={(v) => set('defaultOgImage', v || null)} items={media} /></Field>
      <Field label="Base URL (absolute site address, optional)">
        <input className="field" placeholder="https://example.com" value={g.baseUrl ?? ''} onChange={(e) => set('baseUrl', e.target.value || null)} />
      </Field>
      <Field label="Twitter card">
        <select className="field" value={g.defaultTwitterCard} onChange={(e) => set('defaultTwitterCard', e.target.value as SeoGlobal['defaultTwitterCard'])}>
          <option value="summary_large_image">summary_large_image</option>
          <option value="summary">summary</option>
        </select>
      </Field>
      <div className="border-t border-ink/10 pt-3 sm:col-span-2"><p className="eyebrow">Marketplace identity (Organization JSON-LD)</p></div>
      <Field label="Legal name"><input className="field" maxLength={120} value={g.organization.legalName} onChange={(e) => setOrg('legalName', e.target.value)} /></Field>
      <Field label="Logo"><MediaPickerField value={g.organization.logo ?? ''} onChange={(v) => setOrg('logo', v || null)} items={media} /></Field>
      <Field label="Contact email"><input className="field" type="email" maxLength={120} value={g.organization.contactEmail ?? ''} onChange={(e) => setOrg('contactEmail', e.target.value || null)} /></Field>
      <Field label="Contact phone"><input className="field" maxLength={30} value={g.organization.contactPhone ?? ''} onChange={(e) => setOrg('contactPhone', e.target.value || null)} /></Field>
      <Field label="SameAs profiles (one full URL per line)" wide>
        <textarea className="field" rows={2} value={sameAs} onChange={(e) => setSameAs(e.target.value)} />
      </Field>
      <div className="sm:col-span-2"><button className="btn-dark" disabled={busy}>Save site SEO</button></div>
    </form>
  );
}

/** One page/entity override editor with live preview, char counts and fallback badges. */
function SeoOverrideForm({ seo, options, media }: { seo: ASeo; options: SeoKeyOpt[]; media: AMedia[] }) {
  const { call, msg, busy } = useApi();
  const [key, setKey] = useState(options[0]?.key ?? '');
  const existing = seo.overrides.find((o) => o.key === key) ?? null;
  const [f, setF] = useState<OverrideForm>(blankOverride);
  const set = (k: keyof OverrideForm, v: string) => setF((x) => ({ ...x, [k]: v }));

  // Load the stored row (or start blank) whenever the selected key changes.
  useEffect(() => {
    setF(existing
      ? {
          title: existing.title ?? '', description: existing.description ?? '', canonical: existing.canonical ?? '',
          robots: existing.robots ?? '', ogImage: existing.ogImage ?? '', ogTitle: existing.ogTitle ?? '', ogDescription: existing.ogDescription ?? '',
        }
      : blankOverride);
  }, [key, existing]);

  const g = seo.global;
  const base = g.baseUrl ?? SITE.url;
  const groups = new Map<string, SeoKeyOpt[]>();
  for (const o of options) (groups.get(o.group) ?? groups.set(o.group, []).get(o.group)!).push(o);
  const previewTitle = f.title ? composeTitle(f.title, g) : null;
  const fallbacks = [
    !f.title && 'title → page’s automatic title',
    !f.description && 'description → seo:global default',
    !f.robots && 'robots → seo:global default',
    !f.ogImage && 'image → page/social default',
  ].filter(Boolean) as string[];

  const save = () => call('PUT', '/api/admin/seo/meta', {
    key,
    title: f.title || null, description: f.description || null, canonical: f.canonical || null,
    robots: f.robots || null, ogImage: f.ogImage || null, ogTitle: f.ogTitle || null, ogDescription: f.ogDescription || null,
    clear: false,
  }, 'Page SEO saved.');

  return (
    <form className="grid gap-4 border border-ink/10 p-5 sm:grid-cols-2" onSubmit={(e) => { e.preventDefault(); save(); }}>
      <Msg m={msg} />
      <h3 className="font-serif text-xl sm:col-span-2">Page &amp; entity SEO (SeoMeta overrides)</h3>
      <Field label="Page" wide>
        <select className="field" value={key} onChange={(e) => setKey(e.target.value)}>
          {[...groups.entries()].map(([group, opts]) => (
            <optgroup key={group} label={group}>{opts.map((o) => <option key={o.key} value={o.key}>{o.label}</option>)}</optgroup>
          ))}
        </select>
      </Field>

      {/* Live preview — what the browser tab / SERP snippet will show. */}
      <div className="border border-ink/10 bg-ivory p-4 text-[13px] sm:col-span-2">
        <p className="eyebrow">Preview</p>
        <p className="mt-2 truncate text-[15px] font-medium">{previewTitle ?? 'Automatic page title (no override)'}</p>
        <p className="mt-1 line-clamp-2 text-muted">{f.description || 'Uses the seo:global default description.'}</p>
        <p className="mt-1.5 truncate text-[11.5px] text-muted">{base}{f.canonical || seoPathFor(key)}</p>
        <div className="mt-2.5 flex flex-wrap gap-1.5">
          {fallbacks.map((x) => (
            <span key={x} className="border border-ink/15 bg-white px-2 py-0.5 text-[11px] text-muted">{x}</span>
          ))}
        </div>
      </div>

      <Field label={`Meta title${Count({ n: f.title.length, max: 70 })}`}>
        <input className="field" maxLength={70} value={f.title} onChange={(e) => set('title', e.target.value)} />
      </Field>
      <Field label="Robots">
        <select className="field" value={f.robots} onChange={(e) => set('robots', e.target.value)}>
          <option value="">(inherit site default)</option>
          {ROBOTS_OPTIONS.map((r) => <option key={r} value={r}>{r}</option>)}
        </select>
      </Field>
      <Field label={`Meta description${Count({ n: f.description.length, max: 170 })}`} wide>
        <textarea className="field" rows={2} maxLength={170} value={f.description} onChange={(e) => set('description', e.target.value)} />
      </Field>
      <Field label="Canonical path (must start with /)" wide>
        <input className="field" maxLength={500} placeholder={seoPathFor(key)} value={f.canonical} onChange={(e) => set('canonical', e.target.value)} />
      </Field>
      <Field label="Social image"><MediaPickerField value={f.ogImage} onChange={(v) => set('ogImage', v)} items={media} /></Field>
      <Field label={`Social title${Count({ n: f.ogTitle.length, max: 100 })}`}>
        <input className="field" maxLength={100} value={f.ogTitle} onChange={(e) => set('ogTitle', e.target.value)} />
      </Field>
      <Field label={`Social description${Count({ n: f.ogDescription.length, max: 200 })}`} wide>
        <textarea className="field" rows={2} maxLength={200} value={f.ogDescription} onChange={(e) => set('ogDescription', e.target.value)} />
      </Field>

      <div className="flex flex-wrap gap-3 sm:col-span-2">
        <button className="btn-dark" disabled={busy || !key}>Save override</button>
        <button
          type="button"
          className="btn-line"
          disabled={busy || !existing}
          onClick={() => call('PUT', '/api/admin/seo/meta', { key, clear: true }, 'Override removed.')}
        >
          Clear override
        </button>
        {!seo.ready && <span className="self-center text-[12px] text-muted">Saving answers 503 until the Phase 3 migration is applied.</span>}
      </div>

      {seo.overrides.length > 0 && (
        <div className="sm:col-span-2">
          <p className="eyebrow">Stored overrides ({seo.overrides.length})</p>
          <div className="mt-2">
            <Table
              head={['Page', 'Title', 'Robots', 'Updated']}
              rows={seo.overrides.map((o) => [
                o.key,
                o.title ?? '—',
                o.robots ?? '—',
                o.updatedAt?.slice(0, 10) ?? '—',
              ])}
            />
          </div>
        </div>
      )}
    </form>
  );
}

/**
 * SEO Management module (admin) / Shop SEO module (vendor).
 * Vendor scope passes only their own shops and selected-shop products, so every
 * key offered here passes canManageShop() server-side as well.
 */
export function SeoPanel({ seo, shops, products, categories, collections, media = [], scope }: {
  seo: ASeo; shops: AShop[]; products: AProduct[]; categories: ATax[]; collections: ATax[]; media?: AMedia[]; scope: 'admin' | 'vendor';
}) {
  const admin = scope === 'admin';
  const options: SeoKeyOpt[] = [];
  if (admin) {
    for (const k of SEO_STATIC_KEYS) options.push({ group: 'Static pages', key: k, label: k.slice(5) });
    for (const c of categories) options.push({ group: 'Categories', key: `category:${c.slug}`, label: c.name });
    for (const c of collections) options.push({ group: 'Collections', key: `collection:${c.slug}`, label: c.name });
  }
  for (const s of shops) options.push({ group: 'Shops', key: `shop:${s.slug}`, label: s.name });
  for (const p of products) options.push({ group: 'Products', key: `product:${p.slug}`, label: p.name });

  // Vendors only ever see rows for the keys they could edit anyway.
  const visible: ASeo = admin ? seo : {
    ...seo,
    overrides: seo.overrides.filter((o) =>
      shops.some((s) => o.key === `shop:${s.slug}`) || products.some((p) => o.key === `product:${p.slug}`)),
  };

  return (
    <div className="max-w-3xl space-y-6">
      {!seo.ready && (
        <p className="border border-amber-600/40 bg-ivory p-3 text-[13px] leading-relaxed">
          Page overrides are pending the Phase 3 migration — apply <code>docs/migrations/PHASE_3_SEO_MIGRATION_REVIEW.sql</code> and restart the
          server to enable them. {admin ? 'The site-wide settings below save and apply right away.' : ''}
        </p>
      )}
      {admin && <SeoGlobalForm global={seo.global} media={media} />}
      <SeoOverrideForm seo={visible} options={options} media={media} />
    </div>
  );
}

// ---------- Media library (super admin; reused by the vendor dashboard) ----------
const fmtBytes = (n: number) => (n >= 1024 * 1024 ? `${(n / 1024 / 1024).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`);

/**
 * Image grid: upload (multipart to POST /api/media), search, copy URL, delete
 * (server re-checks references — a used image answers 409 with the reason).
 * `uploadShopId` scopes uploads for vendors; super admin uploads are platform media.
 * `shops` (admin only) adds a client-side shop filter over the loaded page —
 * the API also accepts `?shopId=` for server-side filtering.
 */
export function MediaLibraryPanel({ items, uploadShopId, shops }: { items: AMedia[]; uploadShopId?: string | null; shops?: AShop[] }) {
  const router = useRouter();
  const [q, setQ] = useState('');
  const [shopFilter, setShopFilter] = useState('');
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const fileRef = useRef<HTMLInputElement | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => { if (timer.current) clearTimeout(timer.current); }, []);

  const say = (ok: boolean, text: string) => {
    setMsg({ ok, text });
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => setMsg(null), 4000);
  };

  const needle = q.trim().toLowerCase();
  const filtered = items
    .filter((m) => !shopFilter || m.shopId === shopFilter)
    .filter((m) => !needle || (m.filename + ' ' + (m.alt ?? '')).toLowerCase().includes(needle));
  const { page, pages, setPage, from, to } = usePaging(filtered.length);
  const shown = filtered.slice(from, to);

  async function upload(file: File) {
    setBusy(true); setMsg(null);
    try {
      const res = await uploadMediaFile(file, uploadShopId);
      if (!res.ok) { say(false, res.text); return; }
      say(true, res.text);
      router.refresh();
    } finally {
      setBusy(false);
      if (fileRef.current) fileRef.current.value = '';
    }
  }

  async function remove(id: string) {
    setBusy(true); setMsg(null);
    try {
      const res = await deleteMediaAsset(id);
      if (!res.ok) { say(false, res.text); return; }
      say(true, res.text);
      router.refresh();
    } finally { setBusy(false); }
  }

  async function copy(url: string) {
    try {
      await navigator.clipboard.writeText(url);
      say(true, 'URL copied.');
    } catch {
      say(false, 'Could not copy automatically — open the image and copy its address.');
    }
  }

  return (
    <div className="space-y-5">
      <Msg m={msg} />
      <div className="flex flex-wrap items-center gap-3">
        <label className={`btn-dark ${busy ? 'pointer-events-none opacity-60' : ''}`}>
          {busy ? 'Working…' : 'Upload image'}
          <input
            ref={fileRef}
            type="file"
            accept="image/jpeg,image/png,image/webp,image/gif"
            className="hidden"
            disabled={busy}
            onChange={(e) => { const f = e.target.files?.[0]; if (f) upload(f); }}
          />
        </label>
        <input
          className="field !w-auto min-w-[200px] flex-1"
          placeholder="Search by file name or alt text…"
          value={q}
          onChange={(e) => { setQ(e.target.value); setPage(0); }}
          aria-label="Search media"
        />
        {shops && shops.length > 0 && (
          <select
            className="field !w-auto"
            value={shopFilter}
            onChange={(e) => { setShopFilter(e.target.value); setPage(0); }}
            aria-label="Filter media by shop"
          >
            <option value="">All shops</option>
            {shops.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
          </select>
        )}
        <span className="text-[12px] text-muted">{filtered.length} image{filtered.length === 1 ? '' : 's'}</span>
      </div>
      <p className="text-[11.5px] leading-relaxed text-muted">
        JPG, PNG, WebP or GIF up to 5 MB. Uploads are stored privately-scoped to your account and served from the storage CDN —
        copy a URL to use it in product, category or homepage fields. Files submitted with shop applications live in the
        approvals area, not here.
      </p>

      {shown.length === 0 ? (
        <p className="py-10 text-center text-[13px] text-muted">{needle || shopFilter ? 'No images match your filters.' : 'No images yet — upload the first one.'}</p>
      ) : (
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 xl:grid-cols-4">
          {shown.map((m) => (
            <div key={m.id} className="flex flex-col border border-ink/10">
              <div className="relative aspect-square overflow-hidden bg-bone">
                {m.url ? (
                  // eslint-disable-next-line @next/next/no-img-element -- remote storage URL outside next/image remotePatterns sizing
                  <img src={m.url} alt={m.alt ?? m.filename} loading="lazy" className="h-full w-full object-cover" />
                ) : (
                  <span className="flex h-full items-center justify-center text-[11px] text-muted">no preview</span>
                )}
              </div>
              <div className="flex flex-1 flex-col gap-1 p-2.5">
                <p className="truncate text-[12px]" title={m.filename}>{m.filename}</p>
                <p className="text-[11px] text-muted">
                  {m.width && m.height ? `${m.width}×${m.height} · ` : ''}{fmtBytes(m.bytes)}
                </p>
                <div className="mt-auto flex gap-2 pt-2">
                  <button
                    type="button"
                    className="btn-line !px-2 !py-1 text-[11px]"
                    disabled={!m.url}
                    onClick={() => m.url && copy(m.url)}
                  >
                    Copy URL
                  </button>
                  <ConfirmButton
                    message={`Delete “${m.filename}” from the media library? Images still used by a product or page cannot be deleted until they are unreferenced.`}
                    onConfirm={() => remove(m.id)}
                    className="btn-line !px-2 !py-1 text-[11px]"
                    disabled={busy}
                  >
                    Delete
                  </ConfirmButton>
                </div>
              </div>
            </div>
          ))}
        </div>
      )}
      <Pagination page={page} pages={pages} onChange={setPage} total={filtered.length} shown={Math.min(to, filtered.length) - from} />
    </div>
  );
}
