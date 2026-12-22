import { NextResponse } from 'next/server';
import { randomBytes } from 'node:crypto';
import { db } from '@/lib/queries';
import { err, guard, isRes } from '@/lib/admin-api';
import { clientIp, rateLimit, tooMany } from '@/lib/rate-limit';
import { MultipartError, parseMultipart, readBodyCapped, RequestTooLargeError } from '@/lib/multipart';
import { getStorageConfig, publicObjectUrl, putStorageObject, deleteStorageObject, StorageConfigError, StorageError } from '@/lib/storage';
import { MediaValidationError, MEDIA_CAPS, MIME_EXT, ownershipError, sanitizeFilename, validateUpload } from '@/lib/media';
import { releaseReservation, reserveUpload, UploadCapsError } from '@/lib/upload-caps';
import { mediaStorageLimit, vendorWriteAllowed } from '@/lib/subscription';

/**
 * Staff media uploads (super admin = platform media, vendor = the chosen shop's media).
 * Anonymous application uploads live on /api/applications/[id]/documents instead.
 */

// file (5 MB image cap; PDFs are rejected by validation) + multipart framing
// overhead; the stream aborts past this cap.
const MAX_BODY = MEDIA_CAPS.maxImageBytes + 64 * 1024;

const json = (body: unknown, status: number) => NextResponse.json(body, { status });

export async function POST(req: Request) {
  const s = await guard();
  if (isRes(s)) return s;
  const rl = rateLimit(`media:upload:${clientIp(req)}`, 30, 60_000);
  if (!rl.ok) {
    const t = tooMany(rl.retryAfter);
    return NextResponse.json(t.body, t.init);
  }

  let fields: Record<string, string>;
  let files: ReturnType<typeof parseMultipart>['files'];
  try {
    const body = await readBodyCapped(req, MAX_BODY);
    ({ fields, files } = parseMultipart(body, req.headers.get('content-type')));
  } catch (e) {
    if (e instanceof RequestTooLargeError) return err('That image is too large (5 MB maximum).', 413);
    if (e instanceof MultipartError) return err(e.message, 422);
    throw e;
  }
  const file = files.find((f) => f.field === 'file');
  if (!file || file.data.length === 0) return err('Choose an image to upload.', 422);
  if (files.length > 1) return err('Upload one image at a time.', 422);

  // Ownership scope: vendors must name one of their shops; admins upload platform media.
  const wantShop = (fields.shopId ?? '').trim();
  let shopId: string | null = null;
  if (s.role === 'VENDOR') {
    if (!wantShop) return err('Choose a shop before uploading.', 422);
    if (!s.shopIds.includes(wantShop)) return err('You cannot upload images for that shop.', 403);
    shopId = wantShop;
  } else if (wantShop) {
    return err('Super admin uploads are platform media and do not belong to a shop.', 422);
  }

  // SUSPENDED = admin cut-off: no NEW writes for the shop (existing media and
  // deletions stay untouched). Super Admin platform media is never affected.
  if (shopId) {
    const allowed = await vendorWriteAllowed(shopId);
    if (!allowed.ok) return err(allowed.message, allowed.status);
  }

  let v: { mime: string; width: number | null; height: number | null; data: Buffer };
  try {
    v = await validateUpload(file.data);
  } catch (e) {
    if (e instanceof MediaValidationError) return err(e.message, 422);
    throw e;
  }
  if (v.mime === 'application/pdf') return err('The media library accepts images only (PDFs go with an application).', 422);

  // Caps are DB-authoritative. Vendor uploads take a row-locked reservation
  // (Shop row FOR UPDATE + UploadReservation row), exact under concurrency;
  // super-admin platform media keeps the plain count check — no Shop row and no
  // reservation column exist for that scope (documented in upload-caps.ts).
  // The plan's `media.storage_limit` tightens the byte cap before the locked
  // check (pass-through pre-PHASE_3A; disabled plan → 403 below).
  let reservationId = '';
  if (shopId) {
    const storage = await mediaStorageLimit(shopId);
    if (!storage.enabled) return err('Media storage is not included in your current plan. Upgrade in Subscription & Billing.', 403);
    const byteCap = storage.limit === null ? MEDIA_CAPS.maxShopBytes : Math.min(MEDIA_CAPS.maxShopBytes, storage.limit);
    try {
      reservationId = await reserveUpload({ shopId }, v.data.length, {
        maxFiles: MEDIA_CAPS.maxFilesPerShop,
        maxBytes: byteCap,
        bucket: 'media',
      });
    } catch (e) {
      if (e instanceof UploadCapsError) {
        if (e.kind === 'files') return err('This shop’s media library is full.', 413);
        if (e.kind === 'bytes') return err('This shop’s media storage is full.', 413);
        return err('Shop not found.', 404);
      }
      throw e;
    }
  } else {
    const scope = { uploadedBy: s.id, shopId: null };
    const [used, sized] = await Promise.all([
      db.mediaAsset.count({ where: { ...scope, bucket: 'media', status: { not: 'DELETED' } } }),
      db.mediaAsset.aggregate({ where: { ...scope, bucket: 'media', status: { not: 'DELETED' } }, _sum: { bytes: true } }),
    ]);
    const usedBytes = sized._sum.bytes ?? 0;
    if (used >= MEDIA_CAPS.maxFilesPerShop) return err('Your platform media library is full.', 413);
    if (usedBytes + file.data.length > MEDIA_CAPS.maxShopBytes) return err('Your platform media storage is full.', 413);
  }

  let cfg;
  try {
    cfg = getStorageConfig();
  } catch (e) {
    await releaseReservation(reservationId);
    if (e instanceof StorageConfigError) return err('Media storage is not configured on this server.', 503);
    throw e;
  }

  const path = `media/${randomBytes(16).toString('hex')}.${MIME_EXT[v.mime] ?? 'bin'}`;
  const url = publicObjectUrl(cfg, cfg.mediaBucket, path);
  const ownership = { bucket: 'media', shopId, shopApplicationId: null, uploadedBy: s.id, role: null, url };
  const invariant = ownershipError(ownership);
  if (invariant) return err('Upload rejected (internal ownership rule).', 500);

  try {
    await putStorageObject(cfg, cfg.mediaBucket, path, v.data, v.mime);
  } catch (e) {
    await releaseReservation(reservationId);
    if (e instanceof StorageConfigError) return err('Media storage is not configured on this server.', 503);
    if (e instanceof StorageError) return err('The storage service is unavailable right now.', 502);
    throw e;
  }

  try {
    const alt = (fields.alt ?? '').trim().slice(0, MEDIA_CAPS.maxAltLength) || null;
    const row = await db.$transaction(async (tx) => {
      const r = await tx.mediaAsset.create({
        data: {
          bucket: 'media',
          path,
          url,
          filename: sanitizeFilename(file.filename || 'image'),
          mime: v.mime,
          bytes: v.data.length,
          width: v.width,
          height: v.height,
          alt,
          shopId,
          uploadedBy: s.id,
        },
      });
      if (reservationId) await tx.uploadReservation.deleteMany({ where: { id: reservationId } }); // consume atomically
      return r;
    });
    return json({ id: row.id, url: row.url, filename: row.filename, mime: row.mime, bytes: row.bytes, width: row.width, height: row.height, alt: row.alt, shopId: row.shopId }, 201);
  } catch {
    // Compensate: never leave an object without its row, and never strand a reservation.
    await releaseReservation(reservationId);
    await deleteStorageObject(cfg, cfg.mediaBucket, path).catch(() => {});
    return err('Could not save that upload. Please try again.', 500);
  }
}

/** Lists the caller's ACTIVE media: admin = all platform media, vendor = own shops only. */
export async function GET(req: Request) {
  const s = await guard();
  if (isRes(s)) return s;
  const u = new URL(req.url);
  const q = (u.searchParams.get('q') ?? '').trim().slice(0, 80);
  const page = Math.max(1, Number(u.searchParams.get('page') ?? '1') || 1);
  const pageSize = 48;
  const shopFilter = (u.searchParams.get('shopId') ?? '').trim();

  const scope =
    s.role === 'ADMIN'
      ? shopFilter
        ? { shopId: shopFilter }
        : {}
      : { shopId: { in: s.shopIds } };
  const where = {
    bucket: 'media',
    status: 'ACTIVE' as const,
    ...scope,
    ...(q
      ? {
          OR: [
            { filename: { contains: q, mode: 'insensitive' as const } },
            { alt: { contains: q, mode: 'insensitive' as const } },
            { path: { contains: q, mode: 'insensitive' as const } },
          ],
        }
      : {}),
  };
  const [total, rows] = await Promise.all([
    db.mediaAsset.count({ where }),
    db.mediaAsset.findMany({ where, orderBy: { createdAt: 'desc' }, skip: (page - 1) * pageSize, take: pageSize }),
  ]);
  return json({
    total,
    page,
    pageSize,
    items: rows.map((r) => ({ id: r.id, url: r.url, filename: r.filename, mime: r.mime, bytes: r.bytes, width: r.width, height: r.height, alt: r.alt, shopId: r.shopId, createdAt: r.createdAt })),
  }, 200);
}
