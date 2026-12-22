import 'server-only';
import { db } from './queries';

/**
 * DB-backed upload caps (Revision 3): file count + byte caps are enforced by the
 * database, never by in-process memory.
 *
 * Pattern (reserve -> upload -> commit):
 *  1. `reserveUpload` locks the owning row (ShopApplication / Shop) with
 *     SELECT … FOR UPDATE, checks caps against MediaAsset rows PLUS active
 *     (non-expired) UploadReservation rows, and inserts a reservation for the
 *     incoming bytes — all in one short transaction. Concurrent uploads
 *     serialise on the lock, so the caps are exact under concurrency.
 *  2. The caller uploads the object and writes the MediaAsset row, then MUST
 *     `releaseReservation`. On any failure the reservation is released too; if
 *     the process dies first, it expires after 15 minutes and is swept by
 *     `media:reconcile`.
 *
 * Admin platform-media uploads (uploadedBy set, no Shop row) intentionally keep
 * the plain count check in the media route: the schema has no reservation
 * column for that scope and the super-admin path is low-risk.
 */

export class UploadCapsError extends Error {
  readonly kind: 'files' | 'bytes' | 'missing';
  constructor(kind: 'files' | 'bytes' | 'missing', message: string) {
    super(message);
    this.name = 'UploadCapsError';
    this.kind = kind;
  }
}

export type UploadScope = { shopApplicationId: string } | { shopId: string };
export type UploadCaps = { maxFiles: number; maxBytes: number; bucket: 'media' | 'documents' };
export type ReserveOpts = {
  /** An ACTIVE asset of the same singular role that this upload replaces — subtracted from the check. */
  replacing?: { id: string; bytes: number };
};

const RESERVATION_TTL_MS = 15 * 60_000;

export async function reserveUpload(scope: UploadScope, incomingBytes: number, caps: UploadCaps, opts?: ReserveOpts): Promise<string> {
  const isApp = 'shopApplicationId' in scope;
  let reservationId = '';
  await db.$transaction(async (tx) => {
    if (isApp) {
      const rows = await tx.$queryRaw<{ id: string }[]>`SELECT id FROM "ShopApplication" WHERE id = ${scope.shopApplicationId} FOR UPDATE`;
      if (!rows.length) throw new UploadCapsError('missing', 'Application not found.');
    } else {
      const rows = await tx.$queryRaw<{ id: string }[]>`SELECT id FROM "Shop" WHERE id = ${scope.shopId} FOR UPDATE`;
      if (!rows.length) throw new UploadCapsError('missing', 'Shop not found.');
    }
    const assetWhere = { ...scope, bucket: caps.bucket, status: { not: 'DELETED' as const } };
    const [count, sized, reserved] = await Promise.all([
      tx.mediaAsset.count({ where: assetWhere }),
      tx.mediaAsset.aggregate({ where: assetWhere, _sum: { bytes: true } }),
      tx.uploadReservation.aggregate({ where: { ...scope, expiresAt: { gt: new Date() } }, _sum: { bytes: true } }),
    ]);
    let usedFiles = count;
    let usedBytes = (sized._sum.bytes ?? 0) + (reserved._sum.bytes ?? 0);
    if (opts?.replacing) {
      usedFiles -= 1;
      usedBytes -= opts.replacing.bytes;
    }
    if (usedFiles >= caps.maxFiles) throw new UploadCapsError('files', 'File limit reached.');
    if (usedBytes + incomingBytes > caps.maxBytes) throw new UploadCapsError('bytes', 'Upload size limit reached.');
    const r = await tx.uploadReservation.create({ data: { ...scope, bytes: incomingBytes, expiresAt: new Date(Date.now() + RESERVATION_TTL_MS) } });
    reservationId = r.id;
  });
  return reservationId;
}

/** Releases a reservation (idempotent: an already-swept row is fine). */
export async function releaseReservation(id: string): Promise<void> {
  if (!id) return;
  await db.uploadReservation.deleteMany({ where: { id } }).catch(() => {});
}
