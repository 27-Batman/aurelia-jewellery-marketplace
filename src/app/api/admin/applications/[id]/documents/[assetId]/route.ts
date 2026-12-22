import { NextResponse } from 'next/server';
import { db } from '@/lib/queries';
import { err, guard, isRes } from '@/lib/admin-api';
import { bucketId, getStorageConfig, getStorageObject, StorageConfigError, StorageError } from '@/lib/storage';

/**
 * The ONLY read path for private application documents: an admin-authenticated
 * streaming proxy. Documents are never exposed through public or signed URLs.
 * Every response carries Content-Disposition: attachment + nosniff.
 */
export async function GET(_: Request, { params }: { params: Promise<{ id: string; assetId: string }> }) {
  const s = await guard('ADMIN');
  if (isRes(s)) return s;
  const { id, assetId } = await params;
  const asset = await db.mediaAsset.findUnique({ where: { id: assetId } });
  if (!asset || asset.bucket !== 'documents' || asset.shopApplicationId !== id || asset.status === 'DELETED') {
    return err('Document not found.', 404);
  }

  let cfg;
  try {
    cfg = getStorageConfig();
  } catch (e) {
    if (e instanceof StorageConfigError) return err('Media storage is not configured on this server.', 503);
    throw e;
  }

  let bytes: Uint8Array;
  try {
    bytes = await getStorageObject(cfg, bucketId(cfg, asset.bucket), asset.path);
  } catch (e) {
    if (e instanceof StorageError && e.status === 404) return err('The stored file is missing.', 404);
    if (e instanceof StorageError) return err('The storage service is unavailable right now.', 502);
    throw e;
  }

  const ascii = asset.filename.replace(/[^\x20-\x7e]/g, '_').replace(/["\\]/g, '_');
  return new Response(bytes as unknown as BodyInit, {
    status: 200,
    headers: {
      'Content-Type': asset.mime,
      'Content-Disposition': `attachment; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(asset.filename)}`,
      'X-Content-Type-Options': 'nosniff',
      'Cache-Control': 'private, no-store',
      'Cross-Origin-Resource-Policy': 'same-origin',
      'Content-Length': String(bytes.length),
    },
  });
}
