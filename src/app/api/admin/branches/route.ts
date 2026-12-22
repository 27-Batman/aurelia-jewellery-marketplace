import { NextResponse } from 'next/server';
import { z } from 'zod';
import { db } from '@/lib/queries';
import { canManageShop } from '@/lib/auth';
import { err, guard, isRes } from '@/lib/admin-api';
import { branchSchema } from '@/lib/admin-schemas';


export async function POST(req: Request) {
  const s = await guard(); if (isRes(s)) return s;
  const body = await req.json().catch(() => null);
  const p = branchSchema.extend({ shopId: z.string() }).safeParse(body);
  if (!p.success) return err('Enter the branch name, address and city.', 422);
  const { shopId, ...d } = p.data;
  if (!canManageShop(s, shopId)) return err('This is not your shop.', 403);
  const row = await db.branch.create({ data: { ...d, phone: d.phone || null, shopId } });
  return NextResponse.json({ id: row.id }, { status: 201 });
}
