import { NextResponse } from 'next/server';
import { db } from '@/lib/queries';
import { err, guard, isRes, model, publish, slugify } from '@/lib/admin-api';
import { taxonomySchema } from '@/lib/admin-schemas';
import { assertMediaReferenceable, MediaReferenceError } from '@/lib/media-refs';

// Categories and homepage collections share one shape; `kind` is "categories" or "collections".

export async function POST(req: Request, { params }: { params: Promise<{ kind: string }> }) {
  const s = await guard('ADMIN'); if (isRes(s)) return s;
  const kind = (await params).kind;
  const m = model(kind);
  if (!m) return err('Not found.', 404);
  const p = taxonomySchema.safeParse(await req.json().catch(() => null));
  if (!p.success) return err('Enter a name (and a full image URL if you add one).', 422);
  const slug = slugify(p.data.name);
  if (await (m as any).findUnique({ where: { slug } })) return err('That name already exists.', 409);
  try {
    await db.$transaction(async (tx) => {
      await assertMediaReferenceable(tx, [p.data.image]);
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const t: any = kind === 'categories' ? tx.category : tx.collection;
      await t.create({ data: { ...p.data, slug, sortOrder: p.data.sortOrder ?? (await t.count()) } });
    });
  } catch (e) {
    if (e instanceof MediaReferenceError) return err(e.message, 409);
    throw e;
  }
  publish();
  return NextResponse.json({ ok: true }, { status: 201 });
}
