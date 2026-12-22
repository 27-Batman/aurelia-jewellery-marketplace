import 'server-only';
import { createHmac, timingSafeEqual } from 'node:crypto';
import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import { db } from './queries';
import { verifyPassword } from './password';
import { MIN_SESSION_SECRET_LENGTH, resolveSessionSecret } from './session-secret';

export { hashPassword, verifyPassword } from './password';

const COOKIE = 'aurelia_session';
const MAX_AGE = 60 * 60 * 24 * 7;

let warnedFallback = false;
const secret = () => {
  // Production is enforced inside resolveSessionSecret: a missing/short
  // SESSION_SECRET throws a configuration error there — no fallback exists.
  if (
    process.env.NODE_ENV !== 'production' &&
    !warnedFallback &&
    !(process.env.SESSION_SECRET && process.env.SESSION_SECRET.length >= MIN_SESSION_SECRET_LENGTH)
  ) {
    warnedFallback = true;
    console.warn('[auth] SESSION_SECRET is not set or too short (< 16 chars) — using the development-only fallback derived from DATABASE_URL. Production refuses to sign sessions without SESSION_SECRET.');
  }
  return resolveSessionSecret();
};
const sign = (v: string) => createHmac('sha256', secret()).update(v).digest('base64url');

export async function startSession(userId: string) {
  const exp = Date.now() + MAX_AGE * 1000;
  const body = `${userId}.${exp}`;
  (await cookies()).set(COOKIE, `${body}.${sign(body)}`, { httpOnly: true, sameSite: 'lax', secure: process.env.NODE_ENV === 'production', path: '/', maxAge: MAX_AGE });
}
export async function endSession() { (await cookies()).delete(COOKIE); }

export type Staff = { id: string; email: string; name: string | null; role: 'ADMIN' | 'VENDOR'; shopIds: string[] };

export async function currentStaff(): Promise<Staff | null> {
  const raw = (await cookies()).get(COOKIE)?.value;
  if (!raw) return null;
  const [id, exp, sig] = raw.split('.');
  if (!id || !exp || !sig || Number(exp) < Date.now()) return null;
  const expected = sign(`${id}.${exp}`);
  if (sig.length !== expected.length || !timingSafeEqual(Buffer.from(sig), Buffer.from(expected))) return null;
  const u = await db.user.findUnique({ where: { id }, include: { shops: { select: { id: true } } } });
  if (!u || (u.role !== 'ADMIN' && u.role !== 'VENDOR')) return null;
  return { id: u.id, email: u.email, name: u.name, role: u.role, shopIds: u.shops.map((s) => s.id) };
}

/** For pages: redirect to the login screen when not allowed. */
export async function requireStaff(role?: 'ADMIN' | 'VENDOR') {
  const s = await currentStaff();
  if (!s) redirect('/login');
  if (role && s.role !== role) redirect(s.role === 'ADMIN' ? '/admin' : '/vendor');
  return s;
}

/** For API routes: returns the staff member or null (caller answers 401). */
export const apiStaff = currentStaff;
export const canManageShop = (s: Staff, shopId: string) => s.role === 'ADMIN' || s.shopIds.includes(shopId);
