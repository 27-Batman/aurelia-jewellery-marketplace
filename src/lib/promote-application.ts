import { randomBytes } from 'node:crypto';
import type { Prisma } from '@prisma/client';
import { MIME_EXT } from './media';
import {
  getStorageConfig,
  getStorageObject,
  putStorageObject,
  publicObjectUrl,
  StorageError,
} from './storage';

export type PromotionOutcome = {
  /** true when the role's public copy exists and the shop points at it. */
  logo: boolean;
  cover: boolean;
  /** Roles whose source object is gone from the private bucket (reconcile's domain). */
  missingSource: string[];
};

/**
 * Approval-time promotion of a shop application's logo/cover (Revision 3).
 *
 * Copies each ACTIVE application asset with role "logo"/"cover" out of the
 * PRIVATE documents bucket into the PUBLIC media bucket, records the copy as a
 * MediaAsset owned by the shop (uploadedBy NULL, shopApplicationId set,
 * promotedFromId = source — the unique index makes a repeat a no-op) and points
 * shop.logoUrl / coverUrl at the public copy.
 *
 * Rules:
 *   - NEVER overwrites an existing logoUrl/coverUrl (the admin set it by hand).
 *   - Idempotent: a copy that already exists (promotedFromId hit) only re-points
 *     the shop when the field is still empty — safe to call again after a
 *     partial run.
 *   - A missing source object skips that role (the approval must not fail over
 *     an image; reconcile reports the missing object separately).
 *   - Storage/DB failures throw with a message the caller can surface; the
 *     source is never deleted here, so a later run can complete the copy.
 *
 * Takes the client (db or an interactive tx) so the caller controls atomicity;
 * every statement is written to be safe to re-run.
 */
export async function promoteApplicationAssets(
  db: Prisma.TransactionClient,
  applicationId: string,
  shopId: string,
): Promise<PromotionOutcome> {
  const outcome: PromotionOutcome = { logo: false, cover: false, missingSource: [] };
  const assets = await db.mediaAsset.findMany({
    where: { shopApplicationId: applicationId, bucket: 'documents', status: 'ACTIVE', role: { in: ['logo', 'cover'] } },
    select: { id: true, path: true, role: true, filename: true, mime: true, bytes: true, width: true, height: true },
    orderBy: { createdAt: 'asc' },
  });
  if (!assets.length) return outcome;
  const shop = await db.shop.findUnique({ where: { id: shopId }, select: { logoUrl: true, coverUrl: true } });
  if (!shop) return outcome;

  // Resolved on first use so an unconfigured storage setup fails here, before
  // any DB write, with the config error the route turns into a warning.
  let cfg: ReturnType<typeof getStorageConfig> | null = null;
  const conf = () => (cfg ??= getStorageConfig());

  for (const a of assets) {
    if (a.role !== 'logo' && a.role !== 'cover') continue;
    const isLogo = a.role === 'logo';
    if (isLogo ? shop.logoUrl : shop.coverUrl) continue; // never overwrite

    // Already copied by an earlier (possibly interrupted) run?
    const copy = await db.mediaAsset.findFirst({
      where: { promotedFromId: a.id, status: 'ACTIVE' },
      select: { id: true, url: true },
    });
    if (copy?.url) {
      await db.shop.update({
        where: { id: shopId },
        data: isLogo ? { logoUrl: copy.url } : { coverUrl: copy.url },
      });
      // Keep the in-memory row current: a second asset with the same role must
      // not promote again over the value just written.
      if (isLogo) { shop.logoUrl = copy.url; outcome.logo = true; }
      else { shop.coverUrl = copy.url; outcome.cover = true; }
      continue;
    }

    const c = conf();
    let bytes: Uint8Array;
    try {
      bytes = await getStorageObject(c, c.docsBucket, a.path);
    } catch (e) {
      if (e instanceof StorageError && e.status === 404) {
        outcome.missingSource.push(a.role);
        continue;
      }
      throw e; // transient storage failure — caller reports, nothing was written
    }

    const path = `shops/${shopId}/${a.role}-${randomBytes(12).toString('hex')}.${MIME_EXT[a.mime] ?? 'bin'}`;
    await putStorageObject(c, c.mediaBucket, path, bytes, a.mime);
    const url = publicObjectUrl(c, c.mediaBucket, path);
    await db.mediaAsset.create({
      data: {
        bucket: 'media',
        path,
        url,
        filename: a.filename,
        mime: a.mime,
        bytes: a.bytes,
        width: a.width,
        height: a.height,
        shopId,
        shopApplicationId: applicationId,
        uploadedBy: null,
        status: 'ACTIVE',
        promotedFromId: a.id,
      },
    });
    await db.shop.update({ where: { id: shopId }, data: isLogo ? { logoUrl: url } : { coverUrl: url } });
    if (isLogo) { shop.logoUrl = url; outcome.logo = true; }
    else { shop.coverUrl = url; outcome.cover = true; }
  }
  return outcome;
}
