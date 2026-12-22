'use client';
import Link from 'next/link';
import { useRouter, usePathname } from 'next/navigation';
import { useEffect, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import clsx from 'clsx';
import { Heart, Menu, Search, ShoppingBag, User, X } from 'lucide-react';
import { useStore } from '@/lib/store';

const nav = [
  { href: '/', label: 'Home' },
  { href: '/jewellery', label: 'Jewellery' },
  { href: '/categories', label: 'Categories' },
  { href: '/shops', label: 'Jewellery Shops' },
  { href: '/collections', label: 'Collections' },
  { href: '/about', label: 'About Us' },
];

export function Logo({ className = '' }: { className?: string }) {
  return (
    <Link href="/" aria-label="Aurelia home" className={`group inline-flex items-center gap-2.5 font-serif tracking-[0.32em] ${className}`}>
      <svg aria-hidden viewBox="0 0 24 24" className="h-5 w-5 transition-transform duration-700 ease-lux group-hover:rotate-180" fill="none" stroke="currentColor" strokeWidth="1.2">
        <path d="M12 2 20 9l-8 13L4 9z" /><path d="M4 9h16M12 2 9 9l3 13 3-13z" />
      </svg>
      AURELIA
    </Link>
  );
}

function Badge({ n }: { n: number }) {
  return (
    <AnimatePresence>
      {n > 0 && (
        <motion.span key={n} initial={{ scale: 0 }} animate={{ scale: 1 }} exit={{ scale: 0 }} transition={{ type: 'spring', stiffness: 500, damping: 20 }}
          className="absolute right-0.5 top-0.5 grid h-4 min-w-4 place-items-center rounded-full bg-gold px-1 text-[10px] font-semibold text-noir">
          {n}
        </motion.span>
      )}
    </AnimatePresence>
  );
}

export function SiteHeader() {
  const { cartCount, wishlist } = useStore();
  const [open, setOpen] = useState(false);
  const [searching, setSearching] = useState(false);
  const [q, setQ] = useState('');
  const [scrolled, setScrolled] = useState(false);
  const [hidden, setHidden] = useState(false);
  const router = useRouter();
  const path = usePathname();
  const overHero = path === '/' && !scrolled && !searching;

  useEffect(() => { setOpen(false); setSearching(false); }, [path]);
  useEffect(() => {
    document.body.style.overflow = open ? 'hidden' : '';
    return () => { document.body.style.overflow = ''; };
  }, [open]);
  useEffect(() => {
    let last = window.scrollY;
    const on = () => {
      const y = window.scrollY;
      setScrolled(y > 40);
      if (y > 400 && y > last + 4) setHidden(true);
      else if (y < last - 4 || y <= 400) setHidden(false);
      last = y;
    };
    on();
    window.addEventListener('scroll', on, { passive: true });
    return () => window.removeEventListener('scroll', on);
  }, []);
  useEffect(() => { if (searching || open) setHidden(false); }, [searching, open]);

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    router.push(q.trim() ? `/jewellery?q=${encodeURIComponent(q.trim())}` : '/jewellery');
  };
  const active = (h: string) => (h === '/' ? path === '/' : path.startsWith(h));
  const icon = 'relative grid h-11 w-11 place-items-center rounded-full transition-colors duration-300 hover:text-gold';

  return (
    <>
      <header
        className={clsx(
          'fixed inset-x-0 top-0 z-40 transition-[transform,background-color,color,box-shadow] duration-500 ease-lux',
          hidden && '-translate-y-full',
          overHero ? 'bg-transparent text-white' : 'bg-white/80 text-ink shadow-[0_1px_0_rgba(37,37,37,0.08)] backdrop-blur-xl backdrop-saturate-150',
        )}
      >
        <div className={clsx('overflow-hidden text-center text-[10.5px] uppercase tracking-[0.24em] transition-all duration-500',
          scrolled ? 'max-h-0 opacity-0' : 'max-h-10 py-2 opacity-100', overHero ? 'bg-white/10 text-white/85 backdrop-blur' : 'bg-noir text-gold-light')}>
          Insured delivery across Nepal<span className="hidden sm:inline"> <span className="mx-2 text-gold">◆</span> Hallmarked jewellery from verified shops</span>
        </div>
        <div className="wrap relative flex h-[72px] items-center justify-between gap-6">
          <button className={clsx(icon, '-ml-3 xl:hidden')} aria-label="Open menu" onClick={() => setOpen(true)}><Menu size={22} /></button>
          <Logo className="text-xl max-xl:absolute max-xl:left-1/2 max-xl:-translate-x-1/2 sm:text-[22px]" />
          <nav className="hidden flex-1 items-center justify-center gap-8 xl:flex" aria-label="Primary">
            {nav.map((n) => (
              <Link key={n.href} href={n.href} aria-current={active(n.href) ? 'page' : undefined}
                className="group relative py-2 text-[11px] font-medium uppercase tracking-[0.2em] whitespace-nowrap">
                {n.label}
                <span className={clsx('absolute inset-x-0 -bottom-0.5 h-px origin-left bg-gold transition-transform duration-500 ease-lux',
                  active(n.href) ? 'scale-x-100' : 'scale-x-0 group-hover:scale-x-100')} />
              </Link>
            ))}
          </nav>
          <div className="-mr-3 flex items-center justify-end">
            <button aria-label="Search" aria-expanded={searching} className={icon} onClick={() => setSearching((s) => !s)}>{searching ? <X size={19} /> : <Search size={19} />}</button>
            <Link href="/account#wishlist" aria-label={`Wishlist, ${wishlist.length} items`} className={clsx(icon, 'hidden sm:grid')}><Heart size={19} /><Badge n={wishlist.length} /></Link>
            <Link href="/account" aria-label="Account" className={clsx(icon, 'hidden sm:grid')}><User size={19} /></Link>
            <Link href="/cart" aria-label={`Cart, ${cartCount} items`} className={icon}><ShoppingBag size={19} /><Badge n={cartCount} /></Link>
          </div>
        </div>
        <AnimatePresence>
          {searching && (
            <motion.form initial={{ height: 0, opacity: 0 }} animate={{ height: 'auto', opacity: 1 }} exit={{ height: 0, opacity: 0 }} transition={{ duration: 0.35 }}
              onSubmit={submit} className="overflow-hidden border-t border-ink/10 bg-ivory text-ink">
              <div className="wrap flex items-center gap-4 py-5">
                <Search size={20} className="text-gold-dark" aria-hidden />
                <input autoFocus value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search rings, necklaces, shops…"
                  className="w-full bg-transparent font-serif text-2xl outline-none placeholder:text-muted/60" aria-label="Search jewellery" />
                <button className="btn-dark">Search</button>
              </div>
            </motion.form>
          )}
        </AnimatePresence>
      </header>
      {path !== '/' && <div aria-hidden className="h-[104px]" />}

      <AnimatePresence>
        {open && (
          <motion.div className="fixed inset-0 z-50 xl:hidden" role="dialog" aria-modal="true" aria-label="Menu" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}>
            <div className="absolute inset-0 bg-noir/60 backdrop-blur-sm" onClick={() => setOpen(false)} />
            <motion.div initial={{ x: '-100%' }} animate={{ x: 0 }} exit={{ x: '-100%' }} transition={{ type: 'spring', stiffness: 260, damping: 32 }}
              className="absolute left-0 top-0 flex h-full w-[86%] max-w-sm flex-col overflow-y-auto bg-noir p-7 text-white">
              <div className="mb-10 flex items-center justify-between">
                <Logo className="text-xl text-gold-light" />
                <button aria-label="Close menu" onClick={() => setOpen(false)} className="grid h-11 w-11 place-items-center"><X size={22} /></button>
              </div>
              <nav className="flex flex-col" aria-label="Mobile">
                {nav.map((n, i) => (
                  <motion.div key={n.href} initial={{ opacity: 0, x: -20 }} animate={{ opacity: 1, x: 0 }} transition={{ delay: 0.08 + i * 0.05 }}>
                    <Link href={n.href} className={clsx('flex items-center justify-between border-b border-white/10 py-4 font-serif text-3xl', active(n.href) ? 'text-gold-light' : 'text-white')}>
                      {n.label}<span className="text-[11px] font-sans tracking-[0.2em] text-white/40">0{i + 1}</span>
                    </Link>
                  </motion.div>
                ))}
              </nav>
              <div className="mt-auto grid gap-3 pt-10">
                <Link href="/account#wishlist" className="btn-ghost-light">Wishlist ({wishlist.length})</Link>
                <Link href="/account" className="btn-ghost-light">Account</Link>
                <Link href="/register-shop" className="btn-gold">Become a partner</Link>
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>
    </>
  );
}
