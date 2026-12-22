import { NextResponse } from 'next/server';
import { db } from '@/lib/queries';
import { canManageShop } from '@/lib/auth';
import { err, guard, isRes } from '@/lib/admin-api';
import { branchSchema } from '@/lib/admin-schemas';

async function owned(id: string) { return db.branch.findUnique({ where: { id }, select: { shopId: true } }); }

export async function PATCH(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const s = await guard(); if (isRes(s)) return s;
  const id = (await params).id; const b = await owned(id);
  if (!b || !canManageShop(s, b.shopId)) return err('Branch not found.', 404);
  const p = branchSchema.safeParse(await req.json().catch(() => null));
  if (!p.success) return err('Enter the branch name, address and city.', 422);
  await db.branch.update({ where: { id }, data: { ...p.data, phone: p.data.phone || null } });
  return NextResponse.json({ ok: true });
}
export async function DELETE(_: Request, { params }: { params: Promise<{ id: string }> }) {
  const s = await guard(); if (isRes(s)) return s;
  const id = (await params).id; const b = await owned(id);
  if (!b || !canManageShop(s, b.shopId)) return err('Branch not found.', 404);
  await db.branch.delete({ where: { id } });
  return NextResponse.json({ ok: true });
}
