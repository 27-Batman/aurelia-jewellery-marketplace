'use client';
import { Fragment, useState, useTransition } from 'react';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import clsx from 'clsx';

export type Module = { id: string; label: string; group?: string; soon?: boolean; render?: () => React.ReactNode };

/** Rows per page for the dashboard tables (client-side, over the loaded rows). */
export const PAGE_SIZE = 15;

/**
 * Dashboard shell: grouped sidebar with the active module synced to `?m=` in the URL, so
 * every module is deep-linkable, survives refresh, and works with browser back/forward.
 * Unknown or deferred ("soon") module ids fall back to the first built module — there are
 * no dead-end links: deferred modules render as disabled items, never as clickable pages.
 */
export function Dashboard({ title, who, modules, actions, scopeKey }: { title: string; who: string; modules: Module[]; actions?: React.ReactNode; scopeKey?: string }) {
  const router = useRouter();
  const pathname = usePathname();
  const sp = useSearchParams();
  const [isPending, startNav] = useTransition();

  const built = modules.filter((m) => !m.soon);
  const requested = sp.get('m');
  const active = built.find((m) => m.id === requested) ?? built[0];

  const go = (id: string) => {
    if (!active || id === active.id) return;
    const p = new URLSearchParams(sp.toString());
    p.set('m', id);
    startNav(() => router.push(`${pathname}?${p.toString()}`, { scroll: false }));
  };

  // Group consecutive modules that share a `group` label (labels render only on lg+,
  // where the sidebar is a column).
  const groups: { label: string | null; items: Module[] }[] = [];
  for (const m of modules) {
    const last = groups[groups.length - 1];
    if (last && last.label === (m.group ?? null)) last.items.push(m);
    else groups.push({ label: m.group ?? null, items: [m] });
  }

  if (!active) return <div className="wrap py-16 text-center text-muted">This dashboard has no modules yet.</div>;

  return (
    <div className="min-h-[70vh] bg-ivory">
      <div className="wrap py-8">
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div><p className="eyebrow">{who}</p><h1 className="mt-1 text-4xl">{title}</h1></div>
          {actions}
        </div>
        <div className="mt-8 grid gap-6 lg:grid-cols-[230px_1fr]">
          <nav className="flex gap-1 overflow-x-auto bg-white p-2 lg:flex-col lg:overflow-visible" aria-label={`${title} modules`}>
            {groups.map((g, gi) => (
              <div key={g.label ?? `g${gi}`} className="contents lg:block">
                {g.label && <p className="hidden px-3 pb-1 pt-3 text-[9.5px] font-medium uppercase tracking-[0.16em] text-muted lg:block">{g.label}</p>}
                {g.items.map((m) => (m.soon ? (
                  <span key={m.id} aria-disabled="true" title="Coming soon"
                    className="flex cursor-not-allowed items-center justify-between gap-3 whitespace-nowrap px-3 py-2 text-left text-[13px] text-muted/60">
                    {m.label}<span className="text-[9px] uppercase tracking-[0.14em] opacity-70">soon</span>
                  </span>
                ) : (
                  <button key={m.id} onClick={() => go(m.id)} aria-current={active.id === m.id}
                    className={clsx('flex items-center justify-between gap-3 whitespace-nowrap px-3 py-2 text-left text-[13px] transition-colors', active.id === m.id ? 'bg-ink text-white' : 'hover:bg-bone')}>
                    {m.label}
                  </button>
                )))}
              </div>
            ))}
          </nav>
          <section className="min-w-0 bg-white p-5 sm:p-7" aria-label={active.label}>
            <h2 className="mb-5 text-2xl">{active.label}</h2>
            {/* Keyed by scope + module: changing either remounts the panel, so per-panel state
                (form drafts, rate inputs, search text) is never carried across a shop switch. */}
            <Fragment key={`${scopeKey ?? ''}:${active.id}`}>
              {isPending ? <Skeleton /> : (active.render ? active.render() : <p className="py-10 text-center text-muted">This module is not built yet.</p>)}
            </Fragment>
          </section>
        </div>
      </div>
    </div>
  );
}

/** Honest loading state while the next module's server render arrives (real pending, not fake). */
function Skeleton() {
  return (
    <div className="animate-pulse space-y-4" aria-hidden="true">
      <div className="h-6 w-1/3 bg-bone" />
      <div className="h-20 bg-bone" />
      <div className="h-20 bg-bone" />
    </div>
  );
}

export function Stat({ label, value, note }: { label: string; value: string; note?: string }) {
  return (
    <div className="border border-ink/10 p-4">
      <p className="eyebrow">{label}</p>
      <p className="mt-2 font-serif text-3xl">{value}</p>
      {note && <p className="mt-1 text-[11px] text-muted">{note}</p>}
    </div>
  );
}

export function Table({ head, rows }: { head: string[]; rows: React.ReactNode[][] }) {
  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[520px] text-left text-[13px]">
        <thead><tr className="border-b border-ink/15">{head.map((h) => <th key={h} className="py-2 pr-4 text-[10.5px] font-medium uppercase tracking-[0.14em] text-muted">{h}</th>)}</tr></thead>
        <tbody>{rows.map((r, i) => <tr key={i} className="border-b border-ink/10">{r.map((c, j) => <td key={j} className="py-2.5 pr-4">{c}</td>)}</tr>)}</tbody>
      </table>
    </div>
  );
}

/** Styled confirmation dialog — replaces bare `window.confirm()` in the panels. */
export function ConfirmButton({ message, onConfirm, className, disabled, children }: {
  message: string; onConfirm: () => void | Promise<void>; className?: string; disabled?: boolean; children: React.ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  async function accept() {
    setBusy(true);
    try { await onConfirm(); setOpen(false); } finally { setBusy(false); }
  }
  return (
    <>
      <button type="button" className={className} disabled={disabled} onClick={() => setOpen(true)}>{children}</button>
      {open && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-ink/40 p-4" role="dialog" aria-modal="true" aria-label={message}>
          <div className="w-full max-w-sm bg-white p-6">
            <p className="text-[14px] leading-relaxed">{message}</p>
            <div className="mt-5 flex justify-end gap-3">
              <button type="button" className="btn-line" disabled={busy} onClick={() => setOpen(false)}>Cancel</button>
              <button type="button" className="btn-dark" disabled={busy} onClick={accept}>Confirm</button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}

/** Client-side pager over the rows already loaded (search filters happen before paging). */
export function Pagination({ page, pages, onChange, total, shown }: { page: number; pages: number; onChange: (p: number) => void; total: number; shown: number }) {
  if (pages <= 1) return null;
  return (
    <div className="mt-4 flex flex-wrap items-center justify-between gap-3 text-[13px]">
      <span className="text-muted">Showing {shown} of {total}</span>
      <span className="flex items-center gap-2">
        <button type="button" className="btn-line !px-3 !py-1.5" disabled={page <= 0} onClick={() => onChange(page - 1)}>Previous</button>
        <span className="text-muted">Page {page + 1} of {pages}</span>
        <button type="button" className="btn-line !px-3 !py-1.5" disabled={page >= pages - 1} onClick={() => onChange(page + 1)}>Next</button>
      </span>
    </div>
  );
}

/** Simple paging state: resets to page 0 whenever the filter changes. */
export function usePaging(total: number) {
  const [page, setPage] = useState(0);
  const pages = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const safePage = Math.min(page, pages - 1);
  return { page: safePage, pages, setPage, from: safePage * PAGE_SIZE, to: safePage * PAGE_SIZE + PAGE_SIZE };
}
