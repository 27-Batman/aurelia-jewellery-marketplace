import { NextResponse } from 'next/server';
import { z } from 'zod';
import { db } from '@/lib/queries';
import { hashPassword } from '@/lib/auth';
import { err, guard, isRes } from '@/lib/admin-api';

const schema = z.object({ shopId: z.string(), email: z.string().trim().toLowerCase().email(), name: z.string().trim().min(2), password: z.string().min(8).max(100) });

// Super admin: create (or update) a shop manager login and make them the manager of a shop.
export async function POST(req: Request) {
  const s = await guard('ADMIN'); if (isRes(s)) return s;
  const p = schema.safeParse(await req.json().catch(() => null));
  if (!p.success) return err('Enter a name, a valid email and a password of at least 8 characters.', 422);
  const { shopId, email, name, password } = p.data;
  if (!(await db.shop.findUnique({ where: { id: shopId }, select: { id: true } }))) return err('Shop not found.', 404);
  const existing = await db.user.findUnique({ where: { email } });
  if (existing?.role === 'ADMIN') return err('That email belongs to a super admin.', 409);
  const u = await db.user.upsert({
    where: { email },
    update: { name, role: 'VENDOR', passwordHash: hashPassword(password) },
    create: { email, name, role: 'VENDOR', passwordHash: hashPassword(password) },
  });
  await db.shop.update({ where: { id: shopId }, data: { ownerId: u.id } });
  return NextResponse.json({ ok: true });
}
