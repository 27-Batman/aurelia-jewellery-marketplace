import { NextResponse } from 'next/server';
import { db } from '@/lib/queries';
import { err, guard, isRes } from '@/lib/admin-api';

/** Admin-only listing of an application's private documents (no URLs — downloads go
 *  through the attachment proxy, never a public or signed link). */
export async function GET(_: Request, { params }: { params: Promise<{ id: string }> }) {
  const s = await guard('ADMIN');
  if (isRes(s)) return s;
  const appId = (await params).id;
  const app = await db.shopApplication.findUnique({ where: { id: appId }, select: { id: true } });
  if (!app) return err('Application not found.', 404);
  const rows = await db.mediaAsset.findMany({
    where: { shopApplicationId: appId, bucket: 'documents', status: { not: 'DELETED' } },
    orderBy: [{ role: 'asc' }, { createdAt: 'asc' }],
  });
  return NextResponse.json({
    items: rows.map((r) => ({
      id: r.id,
      role: r.role,
      filename: r.filename,
      mime: r.mime,
      bytes: r.bytes,
      width: r.width,
      height: r.height,
      createdAt: r.createdAt,
      // Promoted logo/cover copies (public bucket) are referenced by their public URL.
      promotedUrl: r.promotedFromId ? (rows.find((x) => x.promotedFromId === r.id)?.url ?? null) : null,
    })),
  });
}
