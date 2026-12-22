'use client';
import { useRef, useState } from 'react';
import { CheckCircle2 } from 'lucide-react';
import { Breadcrumbs } from '@/components/ui';
import { z } from 'zod';
import { vendorApplicationSchema } from '@/lib/vendor-schema';

const fields: { k: string; label: string; type?: string; opt?: boolean; wide?: boolean }[] = [
  { k: 'ownerName', label: 'Owner name' }, { k: 'shopName', label: 'Shop name' },
  { k: 'email', label: 'Email (your login)', type: 'email' }, { k: 'password', label: 'Create password (8+ characters)', type: 'password' }, { k: 'phone', label: 'Phone', type: 'tel' },
  { k: 'address', label: 'Shop address', wide: true }, { k: 'city', label: 'City' }, { k: 'district', label: 'District' },
  { k: 'registration', label: 'Business registration no.' }, { k: 'panVat', label: 'PAN / VAT no. (if applicable)', opt: true },
];

const MAX_IMAGE = 5 * 1024 * 1024;
const MAX_DOC = 10 * 1024 * 1024;

type Draft = { id: string; ticket: string };

/**
 * Registration with REAL file uploads (Revision 3 lifecycle):
 * 1. POST /api/vendor/signup { draft: true } — creates the account + PENDING shop
 *    immediately (sign-in works at once) and returns a one-time upload ticket.
 * 2. Each file is uploaded with the ticket to /api/applications/<id>/documents
 *    (logo/cover images, verification PDFs — stored privately, admin-only).
 * 3. Finalize submits the application (one-way; the ticket is consumed).
 * A lost ticket (page reload / failed attempt) is recovered by signing in and
 * letting /api/applications reissue it — never a second account or application.
 */
export default function RegisterShopPage() {
  const [v, setV] = useState<Record<string, string>>({});
  const [files, setFiles] = useState<{ logo?: File; cover?: File; docs?: File[] }>({});
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [state, setState] = useState<'idle' | 'sending' | 'done' | 'fail'>('idle');
  const [msg, setMsg] = useState('');
  const draftRef = useRef<Draft | null>(null);

  const fileError = (m: string) => { setState('fail'); setMsg(m); };

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    // Client pre-checks for a friendly message; the server re-validates every limit.
    if (files.logo && files.logo.size > MAX_IMAGE) return fileError('The logo image is too large (5 MB maximum).');
    if (files.cover && files.cover.size > MAX_IMAGE) return fileError('The cover image is too large (5 MB maximum).');
    for (const f of files.docs ?? []) {
      if (f.size > MAX_DOC) return fileError(`“${f.name}” is too large (10 MB maximum).`);
      if (f.type && f.type !== 'application/pdf') return fileError(`“${f.name}” is not a PDF.`);
    }
    if ((files.docs ?? []).length > 6) return fileError('Please attach at most 6 verification documents.');

    const nameFiles = {
      ...(files.logo ? { logo: files.logo.name } : {}),
      ...(files.cover ? { cover: files.cover.name } : {}),
      ...(files.docs?.length ? { documents: files.docs.map((f) => f.name) } : {}),
    };
    const parsed = vendorApplicationSchema.extend({ password: z.string().min(8, 'Use at least 8 characters') }).safeParse({ ...v, files: nameFiles });
    if (!parsed.success) {
      const out: Record<string, string> = {};
      for (const i of parsed.error.issues) out[String(i.path[0])] = i.message;
      setErrors(out); return;
    }
    setErrors({}); setState('sending'); setMsg('');

    try {
      // 1) Account + draft + upload ticket.
      let draft = draftRef.current;
      if (!draft) {
        const r = await fetch('/api/vendor/signup', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ...parsed.data, draft: true }) });
        const b = (await r.json().catch(() => ({}))) as { error?: string; id?: string; ticket?: string };
        if (r.status === 409) {
          // A previous attempt already created this account: sign in and reissue
          // the draft's ticket (only when that draft is still unsubmitted).
          const lr = await fetch('/api/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email: parsed.data.email, password: parsed.data.password }) });
          if (!lr.ok) { fileError(b.error ?? 'An account with this email already exists. Please sign in.'); return; }
          const rr = await fetch('/api/applications', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(parsed.data) });
          const rb = (await rr.json().catch(() => ({}))) as { error?: string; id?: string; ticket?: string; reissued?: boolean };
          if (!rr.ok || !rb.reissued || !rb.id || !rb.ticket) { fileError('An application for this email has already been submitted. We will be in touch by email.'); return; }
          draft = { id: rb.id, ticket: rb.ticket };
        } else if (!r.ok || !b.id || !b.ticket) {
          fileError(b.error ?? 'Something went wrong.'); return;
        } else {
          draft = { id: b.id, ticket: b.ticket };
        }
        draftRef.current = draft;
      }

      // 2) Real uploads — one file per request, each authorised by the ticket.
      const uploads: { role: string; file: File }[] = [];
      if (files.logo) uploads.push({ role: 'logo', file: files.logo });
      if (files.cover) uploads.push({ role: 'cover', file: files.cover });
      for (const f of files.docs ?? []) uploads.push({ role: 'document', file: f });
      for (const u of uploads) {
        const fd = new FormData();
        fd.set('file', u.file);
        fd.set('role', u.role);
        const r = await fetch(`/api/applications/${draft.id}/documents`, { method: 'POST', headers: { 'x-upload-ticket': draft.ticket }, body: fd });
        if (!r.ok) {
          const b = (await r.json().catch(() => ({}))) as { error?: string };
          // The ticket stays valid (only finalize consumes it), so pressing the
          // button again retries the uploads without creating anything twice.
          if (r.status === 401) draftRef.current = null; // expired/lost ticket -> reissue on retry
          fileError(b.error ?? `Could not upload “${u.file.name}”. Please try again.`); return;
        }
      }

      // 3) Finalize: one-way draft -> submitted (ticket consumed).
      const fr = await fetch(`/api/applications/${draft.id}/finalize`, { method: 'POST', headers: { 'x-upload-ticket': draft.ticket } });
      if (!fr.ok) {
        const b = (await fr.json().catch(() => ({}))) as { error?: string };
        if (fr.status === 401) draftRef.current = null;
        fileError(b.error ?? 'Could not submit your application. Please try again.'); return;
      }
      draftRef.current = null;
      window.location.href = '/vendor';
    } catch {
      fileError('Network error — please check your connection and try again.');
    }
  };

  if (state === 'done') {
    return (
      <div className="wrap max-w-xl py-24 text-center">
        <CheckCircle2 size={44} className="mx-auto text-gold" />
        <h1 className="mt-4 text-4xl">Application received</h1>
        <p className="mt-3 text-muted">Our team reviews every shop before it goes live. We will contact you by email to confirm approval.</p>
      </div>
    );
  }

  return (
    <>
      <Breadcrumbs items={[{ name: 'Home', href: '/' }, { name: 'Register your shop' }]} />
      <div className="wrap max-w-3xl pb-20">
        <h1 className="text-4xl sm:text-5xl">Register Your Jewellery Shop</h1>
        <p className="mt-3 text-sm text-muted">Create your shop account, then manage products, branches and orders from your own dashboard. Your shop goes public after an administrator approves it.</p>
        <form onSubmit={submit} noValidate className="mt-8 grid gap-5 sm:grid-cols-2">
          {fields.map((f) => (
            <div key={f.k} className={f.wide ? 'sm:col-span-2' : ''}>
              <label className="label" htmlFor={f.k}>{f.label}</label>
              <input id={f.k} type={f.type ?? 'text'} className="field" value={v[f.k] ?? ''} onChange={(e) => setV({ ...v, [f.k]: e.target.value })} aria-invalid={!!errors[f.k]} />
              {errors[f.k] && <p className="mt-1 text-[12px] text-red-700">{errors[f.k]}</p>}
            </div>
          ))}
          <div className="sm:col-span-2 border border-dashed border-ink/25 bg-ivory p-5">
            <p className="label">Logo, cover image and verification documents</p>
            <div className="grid gap-3 sm:grid-cols-3 text-[12px]">
              <label className="field cursor-pointer">
                {files.logo ? files.logo.name : 'Choose logo image…'}
                <input type="file" accept="image/png,image/jpeg,image/webp" aria-label="Shop logo" className="hidden"
                  onChange={(e) => setFiles({ ...files, logo: e.target.files?.[0] })} />
              </label>
              <label className="field cursor-pointer">
                {files.cover ? files.cover.name : 'Choose cover image…'}
                <input type="file" accept="image/png,image/jpeg,image/webp" aria-label="Cover image" className="hidden"
                  onChange={(e) => setFiles({ ...files, cover: e.target.files?.[0] })} />
              </label>
              <label className="field cursor-pointer">
                {files.docs?.length ? `${files.docs.length} document${files.docs.length === 1 ? '' : 's'} chosen` : 'Choose PDF documents…'}
                <input type="file" accept="application/pdf" multiple aria-label="Verification documents" className="hidden"
                  onChange={(e) => setFiles({ ...files, docs: Array.from(e.target.files ?? []) })} />
              </label>
            </div>
            <p className="mt-3 text-[12px] text-muted">
              Images up to 5 MB each; PDF documents up to 10 MB each (at most 6). Files are uploaded securely and stored privately —
              only administrators can view them while reviewing your application.
            </p>
          </div>
          <div className="sm:col-span-2">
            <button className="btn-dark" disabled={state === 'sending'}>{state === 'sending' ? 'Submitting application…' : 'Create shop account'}</button>
            {state === 'fail' && <p className="mt-3 text-sm text-red-700" role="alert">{msg}</p>}
          </div>
        </form>
      </div>
    </>
  );
}
