import { NextResponse } from 'next/server';
import { db } from '@/lib/queries';
import { err, guard, isRes, model, publish } from '@/lib/admin-api';
import { taxonomySchema } from '@/lib/admin-schemas';
import { assertMediaReferenceable, MediaReferenceError } from '@/lib/media-refs';

type Ctx = { params: Promise<{ kind: string; id: string }> };

export async function PATCH(req: Request, { params }: Ctx) {
  const s = await guard('ADMIN'); if (isRes(s)) return s;
  const { kind, id } = await params;
  const m = model(kind);
  if (!m) return err('Not found.', 404);
  const p = taxonomySchema.partial().safeParse(await req.json().catch(() => null));
  if (!p.success) return err('Please check the details.', 422);
  try {
    await db.$transaction(async (tx) => {
      await assertMediaReferenceable(tx, [p.data.image]);
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const t: any = kind === 'categories' ? tx.category : tx.collection;
      await t.update({ where: { id }, data: p.data }).catch(() => null);
    });
  } catch (e) {
    if (e instanceof MediaReferenceError) return err(e.message, 409);
    throw e;
  }
  publish();
  return NextResponse.json({ ok: true });
}

export async function DELETE(_: Request, { params }: Ctx) {
  const s = await guard('ADMIN'); if (isRes(s)) return s;
  const { kind, id } = await params;
  const m = model(kind);
  if (!m) return err('Not found.', 404);
  if (kind === 'categories' && (await db.product.count({ where: { categoryId: id } }))) return err('Move or delete this category’s products first.', 409);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  await (m as any).delete({ where: { id } }).catch(() => null);
  publish();
  return NextResponse.json({ ok: true });
}
