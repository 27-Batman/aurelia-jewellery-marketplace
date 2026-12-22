import { NextResponse } from 'next/server';
import { db } from '@/lib/queries';
import { err, guard, isRes } from '@/lib/admin-api';
import type { Staff } from '@/lib/auth';
import { findMediaReferences, MediaReferenceError } from '@/lib/media-refs';
import { MEDIA_CAPS } from '@/lib/media';
import { bucketId, deleteStorageObject, getStorageConfig, StorageConfigError, StorageError } from '@/lib/storage';

type Ctx = { params: Promise<{ id: string }> };

const json = (body: unknown, status: number) => NextResponse.json(body, { status });

/** Admin sees everything; a vendor manages only assets of shops they own (else 404, no leak). */
function visible(s: Staff, a: { shopId: string | null; uploadedBy: string | null; bucket: string }): boolean {
  if (s.role === 'ADMIN') return true;
  if (a.bucket !== 'media') return false; // application documents are admin-only
  return !!a.shopId && s.shopIds.includes(a.shopId);
}

export async function GET(_: Request, { params }: Ctx) {
  const s = await guard();
  if (isRes(s)) return s;
  const a = await db.mediaAsset.findUnique({ where: { id: (await params).id } });
  if (!a || !visible(s, a)) return err('Media not found.', 404);
  return json({ id: a.id, url: a.url, filename: a.filename, mime: a.mime, bytes: a.bytes, width: a.width, height: a.height, alt: a.alt, shopId: a.shopId, status: a.status, createdAt: a.createdAt }, 200);
}

export async function PATCH(req: Request, { params }: Ctx) {
  const s = await guard();
  if (isRes(s)) return s;
  const a = await db.mediaAsset.findUnique({ where: { id: (await params).id } });
  if (!a || !visible(s, a)) return err('Media not found.', 404);
  if (a.status !== 'ACTIVE') return err('That media is queued for removal.', 409);
  const body = (await req.json().catch(() => null)) as { alt?: unknown } | null;
  if (!body || typeof body !== 'object' || !('alt' in body)) return err('Nothing to update.', 422);
  if (body.alt !== null && typeof body.alt !== 'string') return err('Alt text must be text or null.', 422);
  const alt = body.alt === null ? null : (body.alt as string).trim().slice(0, MEDIA_CAPS.maxAltLength);
  const row = await db.mediaAsset.update({ where: { id: a.id }, data: { alt: alt || null } });
  return json({ ok: true, alt: row.alt }, 200);
}

export async function DELETE(_: Request, { params }: Ctx) {
  const s = await guard();
  if (isRes(s)) return s;
  const id = (await params).id;
  const a = await db.mediaAsset.findUnique({ where: { id } });
  if (!a || !visible(s, a)) return err('Media not found.', 404);
  if (a.status === 'DELETED') return err('Media not found.', 404);
  if (!a.url || a.bucket !== 'media') return err('Only media-library images can be deleted here.', 422);

  // 1) Mark PENDING_DELETE under a row lock, after rechecking references in the same
  //    transaction. New references are impossible from this moment (write paths lock
  //    the same row and require ACTIVE).
  let refs: { kind: string; label: string }[] = [];
  try {
    await db.$transaction(async (tx) => {
      const rows = await tx.$queryRaw<{ status: string }[]>`SELECT status FROM "MediaAsset" WHERE id = ${id} FOR UPDATE`;
      if (!rows.length) throw new MediaReferenceError('Media not found.');
      if (rows[0].status === 'PENDING_DELETE') throw new MediaReferenceError('already queued');
      if (rows[0].status !== 'ACTIVE') throw new MediaReferenceError('Media not found.');
      refs = await findMediaReferences(tx, a.url!);
      if (refs.length) {
        const names = refs.slice(0, 3).map((r) => `${r.kind} “${r.label}”`).join(', ');
        throw new MediaReferenceError(`In use by ${names}${refs.length > 3 ? ' and more' : ''}.`);
      }
      await tx.mediaAsset.update({
        where: { id },
        data: { status: 'PENDING_DELETE', statusReason: 'awaiting-object-delete', deletedAt: new Date() },
      });
    });
  } catch (e) {
    if (e instanceof MediaReferenceError) {
      if (e.message === 'already queued') return json({ ok: true, queued: true }, 202); // idempotent retry
      if (e.message === 'Media not found.') return err(e.message, 404);
      return err(e.message, 409);
    }
    throw e;
  }

  // 2) Object removal AFTER commit; failure keeps the row retryable (never a dead URL).
  try {
    const cfg = getStorageConfig();
    await deleteStorageObject(cfg, bucketId(cfg, a.bucket), a.path);
    await db.mediaAsset.update({ where: { id }, data: { status: 'DELETED', statusReason: null, lastDeleteError: null } });
    return json({ ok: true }, 200);
  } catch (e) {
    const message = e instanceof StorageConfigError || e instanceof StorageError ? e.message : String(e);
    await db.mediaAsset
      .update({ where: { id }, data: { deleteAttempts: { increment: 1 }, lastDeleteError: message.slice(0, 300) } })
      .catch(() => {});
    return json({ ok: true, queued: true }, 202);
  }
}
