import { NextResponse } from 'next/server';
import { z } from 'zod';
import { db } from '@/lib/queries';
import { startSession, verifyPassword } from '@/lib/auth';
import { clearRateLimit, clientIp, rateLimit, tooMany } from '@/lib/rate-limit';

const schema = z.object({ email: z.string().trim().toLowerCase().email(), password: z.string().min(1) });

export async function POST(req: Request) {
  const p = schema.safeParse(await req.json().catch(() => null));
  if (!p.success) return NextResponse.json({ error: 'Enter your email and password.' }, { status: 422 });

  // Brute-force protection: a narrow per-email window stops password guessing against one
  // account, a wider per-IP window stops credential stuffing across many accounts.
  const ipKey = `login:ip:${clientIp(req)}`;
  const emailKey = `login:email:${p.data.email}`;
  const ipRl = rateLimit(ipKey, 20, 5 * 60_000);
  if (!ipRl.ok) { const t = tooMany(ipRl.retryAfter, 'Too many sign-in attempts from this network. Please wait a moment.'); return NextResponse.json(t.body, t.init); }
  const emailRl = rateLimit(emailKey, 5, 15 * 60_000);
  if (!emailRl.ok) { const t = tooMany(emailRl.retryAfter, 'Too many sign-in attempts for this account. Please wait a moment before trying again.'); return NextResponse.json(t.body, t.init); }

  const u = await db.user.findUnique({ where: { email: p.data.email } });
  const ok = !!u && (u.role === 'ADMIN' || u.role === 'VENDOR') && verifyPassword(p.data.password, u.passwordHash);
  if (!ok) return NextResponse.json({ error: 'Incorrect email or password.' }, { status: 401 });
  clearRateLimit(emailKey); // a successful sign-in clears the account window
  await startSession(u!.id);
  return NextResponse.json({ ok: true, role: u!.role });
}
