import { NextResponse } from 'next/server';
import { randomBytes } from 'node:crypto';
import { db } from '@/lib/queries';
import { ticketFrom, ticketMatches } from '@/lib/application-ticket';
import { clientIp, rateLimit, tooMany } from '@/lib/rate-limit';
import { MultipartError, parseMultipart, readBodyCapped, RequestTooLargeError } from '@/lib/multipart';
import { getStorageConfig, putStorageObject, deleteStorageObject, bucketId, StorageConfigError, StorageError } from '@/lib/storage';
import { APPLICATION_ROLES, MediaValidationError, MEDIA_CAPS, MIME_EXT, sanitizeFilename, validateUpload, type ApplicationRole } from '@/lib/media';
import { releaseReservation, reserveUpload, UploadCapsError } from '@/lib/upload-caps';

/**
 * Anonymous application uploads (logo / cover / documents) — the private bucket.
 *
 * Auth = the one-time ticket from draft creation (`x-upload-ticket`), verified
 * against the stored SHA-256 hash on every call, only while the application is
 * still a draft. One file per request; caps (6 files / 40 MB) are DB-authoritative
 * via reserveUpload. Re-uploading logo/cover replaces the previous asset
 * atomically (old object removed after commit).
 */

type Ctx = { params: Promise<{ id: string }> };

// Largest single file (10 MB PDF) + multipart framing; the stream aborts past this.
const MAX_BODY = MEDIA_CAPS.maxDocumentBytes + 64 * 1024;

const json = (body: unknown, status: number) => NextResponse.json(body, { status });

export async function POST(req: Request, { params }: Ctx) {
  const appId = (await params).id;
  const ip = clientIp(req);
  const rl = rateLimit(`app:upload:${ip}`, 30, 60_000);
  if (!rl.ok) {
    const t = tooMany(rl.retryAfter, 'Too many uploads. Please wait a moment.');
    return json(t.body, t.init.status);
  }

  // Fast-fail auth before any parsing (re-verified under the row lock later).
  const app = await db.shopApplication.findUnique({ where: { id: appId }, select: { id: true, submittedAt: true, uploadTicketHash: true, uploadTicketExpiresAt: true } });
  if (!app) return json({ error: 'Application not found.' }, 404);
  if (app.submittedAt) return json({ error: 'This application has already been submitted.' }, 409);
  const ticket = ticketFrom(req);
  if (!ticketMatches(app.uploadTicketHash, ticket)) return json({ error: 'A valid upload ticket is required.' }, 401);
  if (app.uploadTicketExpiresAt && app.uploadTicketExpiresAt < new Date()) return json({ error: 'This upload ticket has expired.' }, 401);

  let fields: Record<string, string>;
  let files: ReturnType<typeof parseMultipart>['files'];
  try {
    const body = await readBodyCapped(req, MAX_BODY);
    ({ fields, files } = parseMultipart(body, req.headers.get('content-type')));
  } catch (e) {
    if (e instanceof RequestTooLargeError) return json({ error: 'That file is too large (10 MB maximum).' }, 413);
    if (e instanceof MultipartError) return json({ error: e.message }, 422);
    throw e;
  }
  const file = files.find((f) => f.field === 'file');
  if (!file || file.data.length === 0) return json({ error: 'Choose a file to upload.' }, 422);
  if (files.length > 1) return json({ error: 'Upload one file at a time.' }, 422);

  const roleRaw = (fields.role ?? 'document').trim();
  if (!(APPLICATION_ROLES as readonly string[]).includes(roleRaw)) return json({ error: 'Unknown file role.' }, 422);
  const role = roleRaw as ApplicationRole;

  let v: { mime: string; width: number | null; height: number | null; data: Buffer };
  try {
    v = await validateUpload(file.data);
  } catch (e) {
    if (e instanceof MediaValidationError) return json({ error: e.message }, 422);
    throw e;
  }

  let cfg;
  try {
    cfg = getStorageConfig();
  } catch (e) {
    if (e instanceof StorageConfigError) return json({ error: 'Media storage is not configured on this server.' }, 503);
    throw e;
  }

  // Existing asset of the same singular role (logo/cover) — subtracted from the
  // cap check because this upload replaces it atomically at commit.
  const oldAsset =
    role === 'document'
      ? null
      : await db.mediaAsset.findFirst({ where: { shopApplicationId: appId, role, status: 'ACTIVE' }, select: { id: true, bytes: true } });

  let reservationId = '';
  try {
    reservationId = await reserveUpload(
      { shopApplicationId: appId },
      v.data.length,
      { maxFiles: MEDIA_CAPS.maxFilesPerApplication, maxBytes: MEDIA_CAPS.maxApplicationBytes, bucket: 'documents' },
      oldAsset ? { replacing: oldAsset } : undefined,
    );
  } catch (e) {
    if (e instanceof UploadCapsError) {
      if (e.kind === 'files') return json({ error: 'This application allows at most 6 files.' }, 413);
      if (e.kind === 'bytes') return json({ error: 'This application allows at most 40 MB of files.' }, 413);
      return json({ error: 'Application not found.' }, 404);
    }
    throw e;
  }

  const path = `documents/${appId}/${role}-${randomBytes(12).toString('hex')}.${MIME_EXT[v.mime] ?? 'bin'}`;
  try {
    await putStorageObject(cfg, bucketId(cfg, 'documents'), path, v.data, v.mime);
  } catch (e) {
    await releaseReservation(reservationId);
    if (e instanceof StorageConfigError) return json({ error: 'Media storage is not configured on this server.' }, 503);
    if (e instanceof StorageError) return json({ error: 'The storage service is unavailable right now.' }, 502);
    throw e;
  }

  // Commit: re-verify draft + ticket under the row lock, replace same-role rows,
  // create the asset row, and consume the reservation — one transaction.
  let created: { id: string } | null = null;
  let replaced: { id: string; path: string }[] = [];
  try {
    created = await db.$transaction(async (tx) => {
      const rows = await tx.$queryRaw<{ submittedAt: Date | null; uploadTicketHash: string | null; uploadTicketExpiresAt: Date | null }[]>`
        SELECT "submittedAt", "uploadTicketHash", "uploadTicketExpiresAt" FROM "ShopApplication" WHERE id = ${appId} FOR UPDATE`;
      if (!rows.length) throw new UploadCapsError('missing', 'Application not found.');
      const cur = rows[0];
      if (cur.submittedAt) throw new UploadCapsError('missing', 'This application has already been submitted.');
      if (!ticketMatches(cur.uploadTicketHash, ticket)) throw new UploadCapsError('missing', 'A valid upload ticket is required.');
      if (cur.uploadTicketExpiresAt && cur.uploadTicketExpiresAt < new Date()) throw new UploadCapsError('missing', 'This upload ticket has expired.');

      if (role !== 'document') {
        const olds = await tx.mediaAsset.findMany({ where: { shopApplicationId: appId, role, status: 'ACTIVE' }, select: { id: true, path: true } });
        if (olds.length) {
          await tx.mediaAsset.updateMany({
            where: { id: { in: olds.map((o) => o.id) } },
            data: { status: 'DELETED', statusReason: 'replaced-by-newer-upload', deletedAt: new Date() },
          });
          replaced = olds;
        }
      }
      const row = await tx.mediaAsset.create({
        data: {
          bucket: 'documents',
          path,
          url: null, // private documents never get a URL
          filename: sanitizeFilename(file.filename || 'file'),
          mime: v.mime,
          bytes: v.data.length,
          width: v.width,
          height: v.height,
          shopApplicationId: appId,
          role,
        },
      });
      await tx.uploadReservation.deleteMany({ where: { id: reservationId } });
      return { id: row.id };
    });
  } catch (e) {
    await releaseReservation(reservationId);
    await deleteStorageObject(cfg, bucketId(cfg, 'documents'), path).catch(() => {});
    if (e instanceof UploadCapsError) {
      if (e.message.includes('submitted')) return json({ error: e.message }, 409);
      if (e.message.includes('ticket')) return json({ error: e.message }, 401);
      if (e.message.includes('expired')) return json({ error: e.message }, 401);
      return json({ error: e.message }, 404);
    }
    throw e;
  }

  // Best-effort removal of replaced objects; failures stay visible on the row
  // (lastDeleteError) for media:reconcile.
  for (const r of replaced) {
    try {
      await deleteStorageObject(cfg, bucketId(cfg, 'documents'), r.path);
    } catch (e2) {
      const message = e2 instanceof Error ? e2.message : String(e2);
      await db.mediaAsset
        .update({ where: { id: r.id }, data: { deleteAttempts: { increment: 1 }, lastDeleteError: message.slice(0, 300) } })
        .catch(() => {});
    }
  }

  return json(
    {
      id: created.id,
      role,
      filename: sanitizeFilename(file.filename || 'file'),
      mime: v.mime,
      bytes: v.data.length,
      width: v.width,
      height: v.height,
      replaced: replaced.length > 0,
    },
    201,
  );
}
