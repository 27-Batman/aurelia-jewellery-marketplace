'use client';
import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useRouter } from 'next/navigation';
import type { AMedia } from '@/lib/admin-queries';
import { uploadMediaFile } from '@/lib/media-client';

/**
 * Media pickers for the dashboard forms: browse the media library in a dialog,
 * click an image to use its URL, or upload one on the spot. The underlying input
 * stays a normal editable field — pasting a URL by hand keeps working (that is
 * the "advanced" path), the picker is just the convenient one.
 */

type PickerProps = { items: AMedia[]; uploadShopId?: string | null };

function Dialog({ items, uploadShopId, onPick, onClose }: PickerProps & { onPick: (url: string) => void; onClose: () => void }) {
  const router = useRouter();
  const [q, setQ] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const needle = q.trim().toLowerCase();
  const shown = needle ? items.filter((m) => (m.filename + ' ' + (m.alt ?? '')).toLowerCase().includes(needle)) : items;

  async function upload(file: File) {
    setBusy(true);
    setErr(null);
    try {
      const res = await uploadMediaFile(file, uploadShopId);
      if (!res.ok) { setErr(res.text); return; }
      router.refresh(); // new item arrives with the refreshed server props
    } finally {
      setBusy(false);
      if (fileRef.current) fileRef.current.value = '';
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-ink/40 p-4" role="dialog" aria-modal="true" aria-label="Choose an image from the media library">
      <div className="flex max-h-[85vh] w-full max-w-3xl flex-col bg-white p-5">
        <div className="flex items-center justify-between gap-3">
          <h3 className="font-serif text-xl">Media library</h3>
          <button type="button" className="btn-line !px-3 !py-1.5" onClick={onClose}>Close</button>
        </div>
        <div className="mt-4 flex flex-wrap items-center gap-3">
          <label className={`btn-dark !py-2 ${busy ? 'pointer-events-none opacity-60' : ''}`}>
            {busy ? 'Uploading…' : 'Upload new'}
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
            className="field !w-auto min-w-[180px] flex-1"
            placeholder="Search images…"
            value={q}
            onChange={(e) => setQ(e.target.value)}
            aria-label="Search images"
          />
        </div>
        {err && <p role="alert" className="mt-3 border border-red-700/40 px-3 py-2 text-[12.5px] text-red-700">{err}</p>}
        <div className="mt-4 min-h-0 flex-1 overflow-y-auto">
          {shown.length === 0 ? (
            <p className="py-8 text-center text-[13px] text-muted">
              {needle ? 'No images match your search.' : 'No images yet — upload one above, or add images in the Media Library module.'}
            </p>
          ) : (
            <div className="grid grid-cols-3 gap-3 sm:grid-cols-4">
              {shown.map((m) => (
                <button
                  key={m.id}
                  type="button"
                  className="group border border-ink/10 text-left transition-colors hover:border-ink disabled:opacity-50"
                  disabled={!m.url}
                  title={`Use ${m.filename}`}
                  onClick={() => m.url && onPick(m.url)}
                >
                  <span className="block aspect-square overflow-hidden bg-bone">
                    {m.url && (
                      // eslint-disable-next-line @next/next/no-img-element -- remote storage URL outside next/image remotePatterns sizing
                      <img src={m.url} alt={m.alt ?? m.filename} loading="lazy" className="h-full w-full object-cover" />
                    )}
                  </span>
                  <span className="block truncate px-1.5 py-1 text-[10.5px] text-muted">{m.filename}</span>
                </button>
              ))}
            </div>
          )}
        </div>
        <p className="mt-3 text-[11px] text-muted">Click an image to use its URL. Pasting a URL directly into the field still works.</p>
      </div>
    </div>
  );
}

/** Button that opens the picker dialog and hands the chosen URL to `onPick`. */
export function MediaPickerButton({ items, uploadShopId, onPick, children }: PickerProps & { onPick: (url: string) => void; children?: React.ReactNode }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" className="btn-line whitespace-nowrap" onClick={() => setOpen(true)}>{children ?? 'Choose…'}</button>
      {/* Portalled to <body>: the dialog must never live inside a <form> (its
          search field's Enter would otherwise submit the surrounding form).
          `open` only ever becomes true after a client click, so document exists. */}
      {open && createPortal(
        <Dialog
          items={items}
          uploadShopId={uploadShopId}
          onPick={(u) => { setOpen(false); onPick(u); }}
          onClose={() => setOpen(false)}
        />,
        document.body,
      )}
    </>
  );
}

/**
 * Single-URL field: editable input + picker button. Controlled when both
 * `value` and `onChange` are given (homepage hero/partner), otherwise it keeps
 * its own state seeded from `defaultValue`. Submits through the surrounding
 * form via `name` (FormData picks up the current value).
 */
export function MediaPickerField({ name, defaultValue = '', value, onChange, items, uploadShopId, placeholder }: {
  name?: string;
  defaultValue?: string;
  value?: string;
  onChange?: (v: string) => void;
  placeholder?: string;
} & PickerProps) {
  const controlled = value !== undefined && onChange !== undefined;
  const [inner, setInner] = useState(defaultValue);
  const cur = controlled ? value : inner;
  const set = (v: string) => { if (controlled) onChange!(v); else setInner(v); };
  return (
    <div className="flex gap-2">
      <input
        className="field min-w-0 flex-1"
        name={name}
        value={cur}
        onChange={(e) => set(e.target.value)}
        placeholder={placeholder ?? 'Paste a URL or choose from the library'}
      />
      <MediaPickerButton items={items} uploadShopId={uploadShopId} onPick={set} />
    </div>
  );
}
