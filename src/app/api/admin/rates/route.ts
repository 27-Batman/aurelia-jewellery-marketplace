import { NextResponse } from 'next/server';
import { z } from 'zod';
import { db } from '@/lib/queries';
import { canManageShop } from '@/lib/auth';
import { err, guard, isRes } from '@/lib/admin-api';

const schema = z.object({ shopId: z.string(), rates: z.record(z.string().min(1).max(20), z.number().int().min(0)) });

export async function PUT(req: Request) {
  const s = await guard(); if (isRes(s)) return s;
  const p = schema.safeParse(await req.json().catch(() => null));
  if (!p.success) return err('Enter valid rates.', 422);
  if (!canManageShop(s, p.data.shopId)) return err('This is not your shop.', 403);
  await db.$transaction(Object.entries(p.data.rates).map(([metal, perGram]) =>
    db.metalRate.upsert({ where: { shopId_metal: { shopId: p.data.shopId, metal } }, update: { perGram, updatedAt: new Date() }, create: { shopId: p.data.shopId, metal, perGram } })));
  return NextResponse.json({ ok: true });
}
